import { readdir } from 'node:fs/promises'
import { dirname, extname, relative, resolve } from 'node:path'
import { API_ONLY_EVIDENCE, isConfirmedApiOnlyApp } from './app-surface'
import { walk, type BabelNode } from './ast-walk'
import { fileExists } from './discovery'
import { PAGE_COMPONENT_EXTENSIONS } from './inertia-pages'
import { parseSourceFile } from './parse-cache'
import { DEFAULT_ROUTES_FILE } from './route-registrar'
import { pascalCase, resolveAppRoot, writeGeneratedFileIn, type WriterOptions } from './utils'
import { extractPageProps, type ExtractedPageProps } from './page-props-extractor'

export type PageDefinition = {
  id: string
  path: string
  absolutePath?: string
}

export interface GeneratePageTypesOptions extends WriterOptions {
  appRoot?: string
  pagesDir?: string
  outputFile?: string
  extractProps?: boolean
}

const DEFAULT_PAGES_DIR = 'resources/js/pages'
/** The manifest's path, for everything that reports on it rather than writes it. */
export const PAGES_MANIFEST_FILE = '.guren/pages.gen.ts'

/** Where the pages live and where the manifest goes, as `--pages` / `--pages-out` set them. */
interface PagePathOptions {
  pagesDir?: string
  outputFile?: string
}

export interface PageManifestPlan {
  /**
   * `pages` — the app can render them, so codegen writes the manifest.
   * `no-pages` — nothing to describe; the shape of a fullstack app before its
   * first page. `api-only` — the app cannot render a page, see below.
   */
  reason: 'pages' | 'no-pages' | 'api-only'
  pageCount: number
  /** Effective paths, honouring `--pages` / `--pages-out`. */
  pagesDir: string
  manifestPath: string
  /** A manifest already on disk that codegen would not write. */
  staleManifest: boolean
}

/**
 * The one rule for "does this app get a `.guren/pages.gen.ts`?", which `check`
 * and `doctor` read rather than restate. Page components on disk are not
 * enough: the manifest imports `@guren/inertia-client`, which an api-blueprint
 * app never installs while its tsconfig still includes `.guren/**`. A suppressed
 * manifest is *reported* ({@link describePageManifestSuppression}); codegen never deletes one.
 */
export async function planPageManifest(appRoot: string, options: PagePathOptions = {}): Promise<PageManifestPlan> {
  return (await surveyPages(appRoot, options)).plan
}

/**
 * The plan with the page components it was decided from, so codegen does not
 * walk the pages directory a second time.
 */
async function surveyPages(
  appRoot: string,
  options: PagePathOptions,
): Promise<{ plan: PageManifestPlan; definitions: PageDefinition[] }> {
  const pagesDir = options.pagesDir ?? DEFAULT_PAGES_DIR
  const manifestPath = options.outputFile ?? PAGES_MANIFEST_FILE
  const definitions = await collectPageDefinitions(resolve(appRoot, pagesDir))
  // Asked before the page count, because a leftover manifest is what actually
  // breaks the typecheck and it outlives the components that caused it.
  const staleManifest = await fileExists(appRoot, manifestPath)
  const common = { pagesDir, manifestPath, pageCount: definitions.length }

  if (definitions.length === 0 && !staleManifest) {
    return { plan: { ...common, reason: 'no-pages', staleManifest: false }, definitions }
  }

  if (await isConfirmedApiOnlyApp(appRoot)) {
    return { plan: { ...common, reason: 'api-only', staleManifest }, definitions }
  }

  // A fullstack app's leftovers are its own business: its next codegen run
  // overwrites the manifest rather than declining to write one.
  return {
    plan: {
      ...common,
      reason: definitions.length > 0 ? 'pages' : 'no-pages',
      staleManifest: false,
    },
    definitions,
  }
}

export interface SuppressedPageManifest {
  message: string
  fix: string
  /**
   * A leftover manifest fails `tsc`, so `check --ci` gates on it. Page
   * components an API-only app simply never renders break nothing, and gating
   * CI on them would fail a build over unused files.
   */
  advisory: boolean
}

/**
 * What to tell the user about a manifest codegen declined to write, or `null`
 * when there is nothing to say. Owned here as whole sentences because
 * `codegen`, `check` and `doctor` all report this state; callers choose only
 * where it goes.
 */
export function describePageManifestSuppression(plan: PageManifestPlan): SuppressedPageManifest | null {
  if (plan.reason !== 'api-only') return null

  const fix =
    `If this app does render Inertia pages, add its @guren/inertia-client dependency and ${DEFAULT_ROUTES_FILE}. `
    + 'If it does not, the page components are unused.'
  const pages = plan.pageCount === 1 ? '1 page component' : `${plan.pageCount} page components`
  const why =
    plan.pageCount > 0
      ? `${pages} under ${plan.pagesDir}, but this app has ${API_ONLY_EVIDENCE}, so codegen writes no ${plan.manifestPath}`
      : `this app has ${API_ONLY_EVIDENCE}, so codegen writes no ${plan.manifestPath}`

  if (!plan.staleManifest) {
    return { message: `${why}.`, fix, advisory: true }
  }

  return {
    message: `${plan.manifestPath} is present but codegen would not write it: ${why}.`,
    fix: `Delete ${plan.manifestPath} — it imports @guren/inertia-client, so tsc fails on it. ${fix}`,
    advisory: false,
  }
}

export async function generatePageTypes(
  options: GeneratePageTypesOptions = {},
): Promise<{
  outputPath: string
  definitions: PageDefinition[]
  plan: PageManifestPlan
  /** Why nothing was written, for callers that only see the result (MCP). */
  skipped: SuppressedPageManifest | null
}> {
  // The app judged must be the app written into: `appRoot` is what MCP and
  // `--app` steer, and it may differ from `process.cwd()`.
  const appRoot = resolveAppRoot(options)
  const pagesDir = resolve(appRoot, options.pagesDir ?? DEFAULT_PAGES_DIR)
  const outputFile = resolve(appRoot, options.outputFile ?? PAGES_MANIFEST_FILE)
  const { plan, definitions } = await surveyPages(appRoot, options)

  if (plan.reason !== 'pages') {
    return { outputPath: '', definitions, plan, skipped: describePageManifestSuppression(plan) }
  }

  let propsMap: Map<string, ExtractedPageProps> | undefined
  if (options.extractProps !== false) {
    propsMap = new Map()
    const outputDirectory = dirname(outputFile)
    for (const def of definitions) {
      if (def.absolutePath && PAGE_COMPONENT_EXTENSIONS.has(extname(def.absolutePath))) {
        const extracted = await extractPageProps(def.absolutePath, def.id)
        if (extracted.rawType) {
          propsMap.set(def.id, {
            ...extracted,
            imports: extracted.imports.map((statement) =>
              rewriteImportStatement(statement, dirname(def.absolutePath!), outputDirectory),
            ),
          })
        }
      }
    }
  }

  const module = buildPageModuleContent(definitions, {
    source: relative(appRoot, pagesDir) || DEFAULT_PAGES_DIR,
    propsMap,
  })

  const outputPath = await writeGeneratedFileIn(appRoot, outputFile, module, { force: options.force })

  return { outputPath, definitions, plan, skipped: null }
}

interface BuildContext {
  source: string
  propsMap?: Map<string, ExtractedPageProps>
}

export function buildPageModuleContent(definitions: PageDefinition[], context: BuildContext): string {
  const sortedDefinitions = definitions
    .slice()
    .sort((left, right) => left.id.localeCompare(right.id))

  const manifestEntries = sortedDefinitions
    .map((definition) => `  '${esc(definition.id)}': '${esc(definition.path)}',`)
    .join('\n')

  const hasProps = context.propsMap && context.propsMap.size > 0
  const typeImports = hasProps ? collectTypeImports(context.propsMap!) : new Map<string, Set<string>>()
  const propsImportsBlock = buildTypeImportsBlock(typeImports)
  const propsBlock = hasProps ? buildPagePropsBlock(context.propsMap!, importedTypeNames(typeImports)) : ''

  const pageTree = buildPageTree(sortedDefinitions)
  const pageObject = renderPageTree(pageTree, 1, context.propsMap)

  return `// Generated from ${context.source} — DO NOT EDIT
// Run \`guren codegen\` to regenerate.

import type { PageContract, PagePropsRecord } from '@guren/inertia-client'
${propsImportsBlock}

export const pageManifest = {
${manifestEntries}
} as const

export type PageManifest = typeof pageManifest
export type PageId = keyof PageManifest
export type PagePath<TPage extends PageId = PageId> = PageManifest[TPage]

export const pageIds = Object.keys(pageManifest) as PageId[]

export function isPageId(value: string): value is PageId {
  return Object.prototype.hasOwnProperty.call(pageManifest, value)
}
${propsBlock}
function defineGeneratedPage<TId extends string, TProps extends PagePropsRecord = Record<string, never>>(
  id: TId,
  path: string,
): PageContract<TId, TProps> {
  return {
    id,
    component: id,
    path,
    props<TNextProps extends PagePropsRecord>() {
      return defineGeneratedPage(id, path) as PageContract<TId, TNextProps>
    },
  } as PageContract<TId, TProps>
}

export const pages = ${pageObject} as const
`
}

interface PageTypes {
  pageId: string
  rawType: string
  /** Declared name to its declaration, without `export`. */
  locals: Map<string, string>
  /** Names the page's types refer to without declaring them: an import, or a global. */
  outside: Set<string>
}

function readPageTypes(pageId: string, extracted: ExtractedPageProps): PageTypes {
  const rawType = extracted.rawType!
  const locals = new Map<string, string>()
  for (const typeDef of extracted.localTypes) {
    const name = typeDef.match(/^(?:export\s+)?(?:declare\s+)?(?:type|interface)\s+([A-Za-z0-9_]+)/)?.[1]
    const key = name ?? typeDef
    if (!locals.has(key)) locals.set(key, typeDef.replace(/^export\s+/, ''))
  }

  const referenced = new Set<string>()
  const parameters = new Set<string>()
  const ast = parseSourceFile([...locals.values(), `type PageProps = ${rawType}`].join('\n'), 'page.ts')
  walk(ast?.program.body, (node) => {
    if (node.type === 'TSTypeParameter' && typeof node.name === 'string') parameters.add(node.name)
    if (node.type === 'TSTypeReference') addLeftmostName(node.typeName, referenced)
    if (node.type === 'TSExpressionWithTypeArguments') addLeftmostName(node.expression, referenced)
  })
  const outside = new Set([...referenced].filter((name) => !locals.has(name) && !parameters.has(name)))
  return { pageId, rawType, locals, outside }
}

function addLeftmostName(name: unknown, into: Set<string>): void {
  let current = name as BabelNode
  while (current.type === 'TSQualifiedName') current = current.left as BabelNode
  if (current.type === 'Identifier') into.add(current.name as string)
}

/**
 * The pages whose types cannot sit at the top of the module, where every page would read them:
 * one declares a name an earlier page declares otherwise, or one that is an import or a global to
 * another page. Whole pages are separated, so a shared type never reads another page's declaration.
 */
function pagesToSeparate(pages: PageTypes[], importedNames: ReadonlySet<string>): Set<string> {
  const outsideNames = new Set([...importedNames, ...pages.flatMap((page) => [...page.outside])])
  const shared = new Map<string, string>()
  const separated = new Set<string>()
  for (const { pageId, locals } of pages) {
    const collides = [...locals].some(
      ([name, typeDef]) => outsideNames.has(name) || (shared.get(name) ?? typeDef) !== typeDef,
    )
    if (collides) {
      separated.add(pageId)
      continue
    }
    for (const [name, typeDef] of locals) shared.set(name, typeDef)
  }
  return separated
}

function unusedName(base: string, used: ReadonlySet<string>): string {
  let name = base
  for (let suffix = 2; used.has(name); suffix++) name = `${base}${suffix}`
  return name
}

function buildPagePropsBlock(propsMap: Map<string, ExtractedPageProps>, importedNames: ReadonlySet<string>): string {
  // `propsMap` follows readdir order, which differs per filesystem, and the first type of a name is the one kept.
  const pages = Array.from(propsMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([pageId, extracted]) => readPageTypes(pageId, extracted))

  const separated = pagesToSeparate(pages, importedNames)
  const usedNames = new Set([...importedNames, ...pages.flatMap((page) => [...page.locals.keys(), ...page.outside])])
  const sharedTypes = new Map<string, string>()
  const namespaces: string[] = []
  const propsTypes = new Map<string, string>()
  for (const { pageId, rawType, locals, outside } of pages) {
    if (!separated.has(pageId)) {
      for (const [name, typeDef] of locals) sharedTypes.set(name, typeDef)
      propsTypes.set(pageId, rawType)
      continue
    }
    const pageName = pascalCase(pageId.replaceAll('/', '-')).replace(/^(?![A-Za-z])/u, 'Page')
    const namespace = unusedName(`${pageName}PageTypes`, usedNames)
    usedNames.add(namespace)
    const propsName = unusedName('Props', new Set([...locals.keys(), ...outside]))
    const declarations = [...locals.values()].map((typeDef) => typeDef.replace(/^declare\s+/, ''))
    namespaces.push(
      '/** Kept apart: one of these names means another type in another page. */\n'
      + `declare namespace ${namespace} {\n${[...declarations, `type ${propsName} = ${rawType}`].join('\n\n')}\n}`,
    )
    propsTypes.set(pageId, `${namespace}.${propsName}`)
  }

  const localTypes = [...sharedTypes.values(), ...namespaces]
  const localTypesBlock = localTypes.length > 0 ? localTypes.join('\n\n') + '\n' : ''

  const entries = pages
    .map(({ pageId }) => `  '${esc(pageId)}': ${propsTypes.get(pageId)}`)
    .join('\n')

  return `
${localTypesBlock}/**
 * Auto-extracted Props types from page components.
 */
export interface PagePropsMap {
${entries}
}

export type InferPageProps<TId extends PageId> =
  TId extends keyof PagePropsMap ? PagePropsMap[TId] : Record<string, never>
`
}

/** Module path to the specifiers the generated file imports from it, as written (`X as Y` included). */
function collectTypeImports(propsMap: Map<string, ExtractedPageProps>): Map<string, Set<string>> {
  const imports = Array.from(propsMap.values())
    .flatMap((item) => item.imports)
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0)
    .filter((statement) => !statement.includes("from 'react'") && !statement.includes('from "react"'))

  const moduleImports = new Map<string, Set<string>>()
  for (const statement of imports) {
    const moduleMatch = statement.match(/from\s+['"]([^'"]+)['"]/u)
    if (!moduleMatch) continue
    const modulePath = moduleMatch[1]
    const specifierMatch = statement.match(/\{\s*([^}]+)\s*\}/)
    if (!specifierMatch) continue
    const specifiers = specifierMatch[1].split(',').map((s) => s.trim()).filter(Boolean)

    if (!moduleImports.has(modulePath)) {
      moduleImports.set(modulePath, new Set())
    }
    for (const specifier of specifiers) {
      moduleImports.get(modulePath)!.add(specifier)
    }
  }

  return moduleImports
}

function importedTypeNames(moduleImports: Map<string, Set<string>>): Set<string> {
  const specifiers = [...moduleImports.values()].flatMap((names) => [...names])
  return new Set(specifiers.map((specifier) => specifier.split(/\s+as\s+/u).at(-1)!))
}

function buildTypeImportsBlock(moduleImports: Map<string, Set<string>>): string {
  const merged = Array.from(moduleImports.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([modulePath, specifiers]) => {
      const sorted = Array.from(specifiers).sort()
      return `import type { ${sorted.join(', ')} } from '${modulePath}'`
    })

  if (merged.length === 0) {
    return ''
  }

  return `${merged.join('\n')}\n`
}

function rewriteImportStatement(statement: string, sourceDirectory: string, outputDirectory: string): string {
  const match = statement.match(/from\s+['"]([^'"]+)['"]/u)
  if (!match) return statement

  const [, importPath] = match
  if (!importPath.startsWith('.')) return statement

  const absoluteImportPath = resolve(sourceDirectory, importPath)
  const relativeImportPath = relative(outputDirectory, absoluteImportPath).replace(/\\/gu, '/')
  const normalizedPath =
    relativeImportPath.startsWith('.') ? relativeImportPath : `./${relativeImportPath}`

  return statement.replace(importPath, normalizedPath)
}

async function collectPageDefinitions(
  directory: string,
  relativeDirectory = '',
): Promise<PageDefinition[]> {
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch {
    return []
  }
  const definitions: PageDefinition[] = []

  for (const entry of entries) {
    const entryRelativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name
    const entryPath = resolve(directory, entry.name)

    if (entry.isDirectory()) {
      definitions.push(...await collectPageDefinitions(entryPath, entryRelativePath))
      continue
    }

    const extension = extname(entry.name)
    if (!PAGE_COMPONENT_EXTENSIONS.has(extension)) continue

    const normalized = entryRelativePath.replace(/\\/gu, '/')
    const id = normalized.slice(0, normalized.length - extension.length)

    definitions.push({ id, path: `./pages/${normalized}`, absolutePath: entryPath })
  }

  return definitions
}

type PageTreeNode = {
  children: Map<string, PageTreeNode>
  page?: PageDefinition
}

function createPageTreeNode(): PageTreeNode {
  return { children: new Map() }
}

function buildPageTree(definitions: PageDefinition[]): PageTreeNode {
  const root = createPageTreeNode()
  for (const definition of definitions) {
    let current = root
    for (const segment of definition.id.split('/')) {
      const next = current.children.get(segment) ?? createPageTreeNode()
      current.children.set(segment, next)
      current = next
    }
    current.page = definition
  }
  return root
}

function renderPageTree(node: PageTreeNode, depth: number, propsMap?: Map<string, ExtractedPageProps>): string {
  const indentation = '  '.repeat(depth)
  const entries = Array.from(node.children.entries()).map(([segment, child]) => {
    return `${indentation}${renderPageNode(segment, child, depth + 1, propsMap)}`
  })
  return `{\n${entries.join(',\n')}\n${'  '.repeat(depth - 1)}}`
}

function renderPageNode(segment: string, node: PageTreeNode, depth: number, propsMap?: Map<string, ExtractedPageProps>): string {
  const key = renderObjectKey(segment)

  if (node.page && node.children.size === 0) {
    const id = node.page.id
    const extracted = propsMap?.get(id)
    const hasTypedProps = Boolean(extracted)
    const typeArgs = hasTypedProps
      ? `<'${esc(id)}', PagePropsMap['${esc(id)}']>`
      : ''
    return `${key}: defineGeneratedPage${typeArgs}('${esc(id)}', pageManifest['${esc(id)}'])`
  }

  return `${key}: ${renderPageTree(node, depth, propsMap)}`
}

function renderObjectKey(value: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(value) ? value : `'${esc(value)}'`
}

function esc(value: string): string {
  return value.replace(/\\/gu, '\\\\').replace(/'/gu, "\\'")
}
