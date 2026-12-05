import { resolve, relative } from 'node:path'
import {
  discoverModelFiles,
  discoverControllerFiles,
  discoverResourceFiles,
  discoverEventFiles,
  discoverJobFiles,
  discoverMiddlewareFiles,
  discoverListenerFiles,
  discoverValidatorFiles,
  discoverPolicyFiles,
  classNameFromPath,
  readIfExists,
  excludeBarrelFiles,
} from './discovery'
import { GUREN_API_DIGEST } from './api-digest'
import { staleHarnessNote } from './agent-harness'
import { discoverDeclaredCommandFiles } from './console-check'
import { ParseCache } from './parse-cache'
import { parseModelFile, type ModelInfo } from './model-parser'
import { loadContextRoutes, escapeMarkdownTableCell, type ContextRoute } from './context-route'
import { introspectApp } from './introspect'
import { listInertiaPageIds } from './inertia-pages'
import { readInstalledVersion } from './plugin-manifest'

export interface ProjectContext {
  framework: { name: string; version: string }
  models: ModelInfo[]
  routes: ContextRoute[]
  /** Why `routes` is empty, when it is empty because the load failed. */
  routesError?: string
  /** Why the routes are the routes file's although introspection was asked for (RFC 0026 §5). */
  routesNotIntrospected?: string
  pages: string[]
  controllers: string[]
  resources: string[]
  events: string[]
  jobs: string[]
  middleware: string[]
  listeners: string[]
  validators: string[]
  policies: string[]
  commands: string[]
}

export interface ContextOptions {
  cwd?: string
  json?: boolean
  routesFile?: string
  /**
   * List the introspected app's routes (RFC 0026 §5), a provider's included. `guren context` sets it
   * unless `--no-introspect`; `routesFile` turns it off, since the manifest describes the entry.
   */
  introspect?: boolean
}

/**
 * Guren releases are numbered after @guren/server, and @guren/core sits on its
 * own version line, so a core version is labelled as core rather than as Guren.
 * server arrives transitively and may not be hoisted, hence the fallbacks.
 */
async function resolveFrameworkVersion(cwd: string): Promise<{ name: string; version: string }> {
  const server = await readInstalledVersion(cwd, '@guren/server')
  if (server) return { name: 'Guren', version: server }

  const core = await readInstalledVersion(cwd, '@guren/core')
  if (core) return { name: '@guren/core', version: core }

  const pkgRaw = await readIfExists(cwd, 'package.json')
  if (pkgRaw) {
    const pkg = JSON.parse(pkgRaw) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
    const range = pkg.dependencies?.['@guren/core'] ?? pkg.devDependencies?.['@guren/core']
    if (range) return { name: '@guren/core', version: range }
  }
  return { name: 'Guren', version: 'unknown' }
}

export async function generateContext(options: ContextOptions = {}): Promise<ProjectContext> {
  const cwd = resolve(options.cwd ?? process.cwd())

  const collectModels = async (): Promise<ModelInfo[]> => {
    const modelFiles = await discoverModelFiles(cwd)
    const parsed = await Promise.all(modelFiles.map((file) => parseModelFile(file)))
    const models = parsed.flatMap((info, index) => {
      if (!info) return []
      info.filePath = relative(cwd, modelFiles[index])
      return [info]
    })
    return models.sort((a, b) => a.className.localeCompare(b.className))
  }

  const toNames = async (discover: (root: string) => Promise<string[]>) => {
    const files = excludeBarrelFiles(await discover(cwd))
    return files.map(classNameFromPath).sort()
  }

  const routeLoadErrors: string[] = []
  const routeFallbacks: string[] = []

  const [
    framework,
    models,
    routes,
    pages,
    controllers,
    resources,
    events,
    jobs,
    middleware,
    listeners,
    validators,
    policies,
    commands,
  ] = await Promise.all([
    resolveFrameworkVersion(cwd),
    collectModels(),
    loadContextRoutes(cwd, options.routesFile, routeLoadErrors, options.introspect && !options.routesFile ? () => introspectApp(cwd) : undefined, routeFallbacks),
    listInertiaPageIds(cwd),
    toNames(discoverControllerFiles),
    toNames(discoverResourceFiles),
    toNames(discoverEventFiles),
    toNames(discoverJobFiles),
    toNames(discoverMiddlewareFiles),
    toNames(discoverListenerFiles),
    toNames(discoverValidatorFiles),
    toNames(discoverPolicyFiles),
    // through the same predicate the registration check uses, so the context
    // map cannot list a helper module as a command the check knows isn't one
    discoverDeclaredCommandFiles(cwd, new ParseCache()).then((files) =>
      files.map(classNameFromPath).sort(),
    ),
  ])

  return {
    framework,
    models,
    routes,
    routesError: routeLoadErrors[0],
    routesNotIntrospected: routeFallbacks[0],
    pages,
    controllers,
    resources,
    events,
    jobs,
    middleware,
    listeners,
    validators,
    policies,
    commands,
  }
}

export function renderContextMarkdown(ctx: ProjectContext): string {
  const lines: string[] = []

  lines.push(`# Project Context`)
  lines.push('')
  lines.push(`## Stack`)
  lines.push(`- Framework: ${ctx.framework.name} ${ctx.framework.version}`)
  lines.push(`- Runtime: Bun`)
  lines.push(`- ORM: Drizzle`)
  lines.push(`- Frontend: React + Inertia.js`)
  lines.push('')

  lines.push(`## Models (${ctx.models.length})`)
  if (ctx.models.length === 0) {
    lines.push('No models found.')
  }
  for (const model of ctx.models) {
    const traits: string[] = []
    if (model.usesAuth) traits.push('Authenticatable')
    if (model.hasSoftDeletes) traits.push('SoftDeletes')
    const traitStr = traits.length > 0 ? ` [${traits.join(', ')}]` : ''
    lines.push(`### ${model.className}${traitStr}`)
    if (model.tableName) lines.push(`- Table: \`${model.tableName}\``)
    if (model.relationships.length > 0) {
      for (const rel of model.relationships) {
        const target = rel.relatedModel ? ` → ${rel.relatedModel}` : ''
        lines.push(`- ${rel.type}: \`${rel.name}\`${target}`)
      }
    }
    lines.push('')
  }

  lines.push(`## Routes (${ctx.routes.length})`)
  if (ctx.routesNotIntrospected) lines.push(`Not introspected: ${ctx.routesNotIntrospected}`)
  if (ctx.routes.length > 0) {
    lines.push('| Method | Path | Name | Controller |')
    lines.push('|--------|------|------|------------|')
    for (const route of ctx.routes) {
      const controller = route.controller
        ? `${route.controller.name}.${route.controller.action}`
        : route.prototype
          ? '(prototype fixture)'
          : ''
      const cells = [route.method, route.path, route.name ?? '', controller]
      lines.push(`| ${cells.map(escapeMarkdownTableCell).join(' | ')} |`)
    }
    const backlog = ctx.routes.filter((route) => route.prototype)
    if (backlog.length > 0) {
      lines.push('')
      lines.push(`### Prototype backlog (${backlog.length})`)
      lines.push(backlog.every((route) => route.prototypeInProduction === 'skip' && route.name)
        ? "Routes still answered from resources/js/prototype/index.ts; under prototype: { inProduction: 'skip' } a production boot answers each 404 until it has a controller (RFC 0040 §5)."
        : 'Routes still answered from resources/js/prototype/index.ts; each needs a controller before the app can boot in production (RFC 0021).')
      for (const route of backlog) {
        lines.push(`- ${route.method} ${route.path}${route.name ? ` (${route.name})` : ''}`)
      }
    }
  } else if (ctx.routesError) {
    lines.push(`Routes could not be read: ${ctx.routesError}`)
    lines.push('This is not the same as the app having no routes — the list above is incomplete.')
  } else {
    lines.push('No routes loaded.')
  }
  lines.push('')

  lines.push(`## Pages (${ctx.pages.length})`)
  for (const page of ctx.pages) {
    lines.push(`- ${page}`)
  }
  lines.push('')

  const sections: [string, string[]][] = [
    ['Controllers', ctx.controllers],
    ['Resources', ctx.resources],
    ['Events', ctx.events],
    ['Jobs', ctx.jobs],
    ['Middleware', ctx.middleware],
    ['Listeners', ctx.listeners],
    ['Validators', ctx.validators],
    ['Policies', ctx.policies],
    ['Console Commands', ctx.commands],
  ]

  for (const [title, items] of sections) {
    if (items.length > 0) {
      lines.push(`## ${title} (${items.length})`)
      for (const item of items) {
        lines.push(`- ${item}`)
      }
      lines.push('')
    }
  }

  lines.push(GUREN_API_DIGEST)
  lines.push('')

  return lines.join('\n')
}

export async function displayContext(options: ContextOptions = {}): Promise<void> {
  const [ctx, note] = await Promise.all([
    generateContext(options),
    options.json ? undefined : staleHarnessNote(resolve(options.cwd ?? process.cwd())),
  ])

  if (options.json) {
    console.log(JSON.stringify(ctx, null, 2))
    return
  }

  const md = renderContextMarkdown(ctx)
  console.log(note ? `${note}\n\n${md}` : md)
}
