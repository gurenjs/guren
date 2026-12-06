/**
 * `guren release:check` (RFC 0040 §5, §9): what a deploy workflow runs before it deploys. Today one check: routes on
 * the prototype fixture, which a production boot refuses unless `prototype: { inProduction: 'skip' }` leaves them dark.
 * Judged from the introspected app, the one reading that sees the option; `GUREN_PROTOTYPE_ROUTES` on the deployed
 * process is not visible here, nor a route only the deployed environment's settings register. `refused` and `unread`
 * hold the release.
 */
import { DEFAULT_INTROSPECT_TIMEOUT_MS, introspectApp, type Introspection } from './introspect'
import { describeIntrospectionFailure, introspectedRoutes, skippedRegistrars } from './manifest-section'
import { appDeclaresPrototypeRoutes } from './prototype-check'

export const RELEASE_CHECK_VERSION = 1

export interface PrototypeRoute {
  method: string
  path: string
  name?: string
}

/** Routes on the fixture: none, all dark under `skip`, or a production boot would refuse them. */
export interface PrototypeVerdict {
  status: 'none' | 'dark' | 'refused'
  routes: PrototypeRoute[]
}

export interface ReleaseCheckPrototype {
  status: PrototypeVerdict['status'] | 'unread'
  /** Why it is `unread`, or what it was read from. */
  reason?: string
  routes: PrototypeRoute[]
}

export interface ReleaseCheck {
  checkVersion: typeof RELEASE_CHECK_VERSION
  prototype: ReleaseCheckPrototype
}

type PrototypeDefinition = Pick<PrototypeRoute, 'method' | 'path' | 'name'> & { prototype?: boolean; prototypeInProduction?: 'refuse' | 'skip' }

/**
 * The one rule `guren doctor`'s `prototype-routes` and `release:check` share. `fromManifest` is false for the routes
 * file read alone, which cannot see the option; an unnamed route fails every boot, `skip` or not.
 */
export function judgePrototypeRoutes(definitions: readonly PrototypeDefinition[], fromManifest: boolean): PrototypeVerdict {
  const backlog = definitions.filter((route) => route.prototype)
  const routes = backlog.map((route) => ({ method: route.method, path: route.path, ...(route.name ? { name: route.name } : {}) }))
  if (backlog.length === 0) return { status: 'none', routes }
  const dark = fromManifest && backlog.every((route) => route.prototypeInProduction === 'skip' && route.name)
  return { status: dark ? 'dark' : 'refused', routes }
}

export function describePrototypeRoute(route: PrototypeRoute): string {
  return `${route.method} ${route.path}${route.name ? ` (${route.name})` : ''}`
}

export interface ReleaseCheckOptions {
  /** Defaults to a fresh introspection of `cwd`, capped at the 30 s `guren introspect` waits. */
  introspect?: () => Promise<Introspection>
}

export async function runReleaseCheck(cwd: string, options: ReleaseCheckOptions = {}): Promise<ReleaseCheck> {
  return { checkVersion: RELEASE_CHECK_VERSION, prototype: await checkPrototypeRoutes(cwd, options) }
}

async function checkPrototypeRoutes(cwd: string, options: ReleaseCheckOptions): Promise<ReleaseCheckPrototype> {
  // Introspected whatever the source says, since a provider or a module registrar can add a route the routes
  // files never name. A failure holds only where the source passes the handler, so a deploy environment missing
  // what the app reads at import does not hold an app with no prototype route.
  const introspect = options.introspect ?? (() => introspectApp(cwd, { timeoutMs: DEFAULT_INTROSPECT_TIMEOUT_MS, fresh: true }))
  const read = await introspectedRoutes(introspect)
  if (read.status !== 'described') {
    const why = read.failure ? `introspection failed with ${describeIntrospectionFailure(read.failure)}` : read.reason ?? 'the app was not introspected'
    if (!(await appDeclaresPrototypeRoutes(cwd))) return { status: 'none', reason: `No routes file passes the prototype handler; the app was not read, so a provider's routes were not seen: ${why}.`, routes: [] }
    return { status: 'unread', reason: `The source passes the prototype handler, and the routes were not read: ${why}.`, routes: [] }
  }
  const verdict = judgePrototypeRoutes(read.manifest.routes, true)
  // Registration a production boot runs and introspection does not; named, not held, since most apps have one.
  const skipped = skippedRegistrars(read.manifest)
  return skipped.length > 0 ? { ...verdict, reason: `Not run by introspection, so a route it registers was not seen: ${skipped.join('; ')}.` } : verdict
}
