import { resolve } from 'node:path'
import type { AgentRouteMetadata, RouteDefinition } from '@guren/server'
import { loadIntrospectedRouteDefinitions, routesFileFallbackMessage } from './app-routes'
import { loadRouteDefinitions, resolveRoutesFile } from './load-routes'
import type { IntrospectSource } from './manifest-section'
import { schemaToTypeString } from './schema-type-extractor'

/**
 * Optional fields this CLI's `ContextRoute` populates, as a runtime value.
 * `@guren/cli` is resolved from the *app*, so a consumer probes this list to
 * tell "nothing exposed" from "this CLI is too old to answer" — both look like
 * a route list with no `agent`. Append-only: other packages branch on a name here.
 */
export const CONTEXT_ROUTE_FEATURES: readonly string[] = ['agent']

/**
 * What a route's middleware chain authorizes, derived from the stamped
 * `capabilities.authorization` (RFC 0007): that shape is internal to `@guren/server`,
 * while `guren context --json` is a contract. The derivability rule lives only
 * here: `mode: 'mixed'` or an `abilityFor` callback means authorization is enforced
 * but the ability is not statically knowable, so consumers must say so.
 */
export interface ContextRouteAuthorization {
  /** The one ability this route enforces, present only when derivable. */
  ability?: string
  /** Ability names the chain checks, in check order. Empty when every check derives its ability at request time. */
  abilities: string[]
  mode: 'all' | 'any' | 'mixed'
  /** A check resolves its ability from the request method via the built-in verb map. */
  fromMethodMap?: boolean
}

function routeAuthorization(def: RouteDefinition): ContextRouteAuthorization | undefined {
  const authorization = def.capabilities?.authorization
  if (!authorization) return undefined

  const { abilities, mode, resource } = authorization
  const derivable = abilities.length === 1 && mode === 'all' && !resource

  return {
    ability: derivable ? abilities[0] : undefined,
    abilities: [...abilities],
    mode,
    ...(resource ? { fromMethodMap: resource.fromMethodMap } : {}),
  }
}

/**
 * Serializable route view shared by the whole-project context and the
 * entity bundle: `RouteDefinition` with its live Zod schema objects
 * replaced by rendered type strings, so `--json` output stays clean.
 */
export interface ContextRoute {
  method: string
  path: string
  name?: string
  controller?: { name: string; action: string }
  bindings?: Record<string, string>
  middleware?: string[]
  hasInlineMiddleware?: boolean
  params?: string
  query?: string
  body?: string
  output?: string
  /** Agent metadata as declared (RFC 0016); absence means the route is not an agent tool. */
  agent?: AgentRouteMetadata
  /** Still on its prototype fixture (RFC 0021): registered with the `prototype` handler, no controller yet. */
  prototype?: true
  /** On a prototype route the introspected app leaves dark in production (RFC 0040 §5); absent for the default refusal. */
  prototypeInProduction?: 'skip'
  authorization?: ContextRouteAuthorization
  summary?: string
  description?: string
  tags?: string[]
  operationId?: string
  deprecated?: boolean
}

export function routeDefinitionToContextRoute(def: RouteDefinition): ContextRoute {
  return {
    method: def.method.toUpperCase(),
    path: def.path,
    name: def.name,
    controller: def.controller,
    bindings: def.bindings,
    middleware: def.middlewareNames?.length ? def.middlewareNames : undefined,
    hasInlineMiddleware: def.hasInlineMiddleware || undefined,
    // `params`/`query` render what the controller ends up with (a coerced `:id`
    // reads as `number`); `body` is written by callers, so it renders the wire side.
    params: schemaToTypeString(def.schemas?.params, { io: 'output' }),
    query: schemaToTypeString(def.schemas?.query, { io: 'output' }),
    body: schemaToTypeString(def.schemas?.body, { io: 'input' }),
    output: schemaToTypeString(def.schemas?.output, { io: 'output' }),
    agent: def.agent,
    prototype: def.prototype,
    authorization: routeAuthorization(def),
    summary: def.summary,
    description: def.description,
    tags: def.tags,
    operationId: def.operationId,
    deprecated: def.deprecated,
  }
}

export { escapeMarkdownTableCell } from './docs-links'

/**
 * Every route as a `ContextRoute`, or `[]` with the reason in `loadErrors` when the routes
 * file can't be loaded (a failed load and a routeless app give the same list; a legitimately
 * absent file gives no reason, see `resolveRoutesFile()`). With `introspect`, the introspected
 * app's routes (RFC 0026 §5); one the routes file does not register has no schema types,
 * since those are rendered from its Zod.
 */
export async function loadContextRoutes(
  cwd: string,
  routesFile?: string,
  loadErrors?: string[],
  introspect?: IntrospectSource,
  /** Why the routes file's list stands in for the introspected app's, when `introspect` was given and not used. */
  fallbackReasons?: string[],
): Promise<ContextRoute[]> {
  const target = await resolveRoutesFile(cwd, routesFile)
  if (target.silentlyAbsent) return []

  try {
    const { definitions, source } = await loadIntrospectedRouteDefinitions(introspect, () => loadRouteDefinitions(resolve(cwd, target.path), cwd))
    if (introspect && source.evidence === 'static') {
      fallbackReasons?.push(routesFileFallbackMessage(source, 'Routes are listed from the routes file.'))
    }
    // The manifest's routes and the definitions share one order; only the manifest carries the production choice.
    const entries = source.evidence === 'manifest' ? source.manifest.routes : []
    return definitions.map((definition, index) => {
      const route = routeDefinitionToContextRoute(definition)
      // Only `skip` is named, so a default app lists each route as the routes file renders it.
      return route.prototype && entries[index]?.prototypeInProduction === 'skip' ? { ...route, prototypeInProduction: 'skip' as const } : route
    })
  } catch (error) {
    loadErrors?.push(error instanceof Error ? error.message : String(error))
    return []
  }
}
