import { Hono } from 'hono'
import type { MiddlewareHandler, ExecutionContext } from 'hono'
import { Router, type RouteDefinition } from '../mvc/Router'
import { BootSequence } from './boot-sequence'
import { loadPrototypeFixture, PROTOTYPE_FIXTURE_BINDING, PROTOTYPE_FIXTURE_LOADER_BINDING, prototypeInProduction, prototypeLoader, type PrototypeOption } from '../mvc/prototype'
import { Container, mountModuleRoutes, type ServiceProvider, type GurenModule } from '../container'
import { ProviderManager, type ServiceProviderConstructor } from '../container/ServiceProvider'
import { AuthManager, DEFAULT_GUARD, DEFAULT_PROVIDER } from '../auth/AuthManager'
import type { PasswordHasherOption } from '../auth/password/configured-hasher'
import { AuthServiceProvider } from '../providers/AuthServiceProvider'
import { AuthorizationServiceProvider } from '../providers/AuthorizationServiceProvider'
import { ErrorServiceProvider } from '../providers/ErrorServiceProvider'
import { I18nServiceProvider } from '../providers/I18nServiceProvider'
import { InertiaServiceProvider } from '../providers/InertiaServiceProvider'
import { setAuthContext } from './middleware/auth'
import { SessionGuard } from '../auth/SessionGuard'
import { REGISTER_USER_PROVIDER_HINT, unconfiguredUserProvider } from '../auth/providers/unconfigured-user-provider'
import type { Authenticatable } from '../auth/types'
import type { CreateSessionMiddlewareOptions } from './middleware/session'
import type { DetectLocaleOptions } from './middleware/detect-locale'
import type { TranslationLoader } from '../i18n'
import { applyResponseHeaders } from './middleware/response-headers'
import { securityHeaderList, type SecurityHeadersOptions } from './middleware/security-headers'
import { expireConsumedValidationErrorsCookie } from './middleware/validation-errors-cookie'
import { createHostAuthorizationMiddleware, type HostAuthorizationOptions } from './middleware/host-authorization'
import { isMcpEndpointEnabled } from '../mcp/endpoint'
import { loadRuntimeErrorsModule, RUNTIME_ERRORS_BINDING } from '../mcp/runtime-error-capture'
import type { RuntimeErrorBuffer } from '../mcp/runtime-errors'
import { isDocsViewerEnabled } from '../docs-viewer/endpoint'
import type { DevBannerOptions } from './dev-banner'
import { formatHostPort, isWildcardHost } from './host-port'
import { readViteDevServerPort, startViteDevServer, type StartViteDevServerOptions } from './vite-dev-server'
import { DEFAULT_DEV_SERVER_URL } from './vite-manifest'
import { runInRequestScope } from '../support/request-deferrer'
import { isHotReloadRuntime } from '../hot-reload/hot-disposables'
import { adoptDefaultApplication } from './default-application'
import { CONTAINER_CONTEXT_KEY } from './request-container'
import type { InertiaDocumentOptions, InertiaSsrRenderer } from '../mvc/inertia/InertiaEngine'
import { appNameSharedProps } from '../mvc/inertia/app-name'
import { shareInertiaDefaultProps, shareInertiaProps, type SharedInertiaPropsResolver } from '../mvc/inertia/shared'
import type { EnvSchema } from '../config/env'
import type { ConfigDefinition } from '../config/define'
import { ConfigServiceProvider } from '../providers/ConfigServiceProvider'
import { IntrospectionListenError, isIntrospecting, runIntrospecting } from '../introspection/flag'
import type { AppManifest } from '../introspection/types'
import { buildAppManifest } from '../introspection/manifest'
import { misroutedToolCallRefusal } from '../agent/dispatched-route-guard'

import {
  adoptViteDevServer,
  closeOwnedViteDevServer,
  getGlobalState,
  hotReloadStopBound,
  MANAGED_VITE_ENV_FLAG,
  registerBunTeardown,
  releaseActiveBunServer,
  reusableActiveViteDevServer,
  setActiveBunServer,
  stopActiveBunServer,
  stopActiveViteDevServer,
  stopBunServerBounded,
  type BunServer,
} from './server-lifecycle'

export type { ActiveViteDevServer, GurenGlobalSlots } from './server-lifecycle'

// Bun is only available at runtime. The declaration keeps TypeScript happy while
// still allowing consumers to stub or polyfill it when running elsewhere.
declare const Bun:
  | {
    serve(options: {
      port?: number
      hostname?: string
      fetch: (request: Request, server: BunServer) => Response | Promise<Response>
      websocket?: unknown
    }): BunServer | undefined
  }
  | undefined

/**
 * Opt-in strict port binding. The env var can only *subtract* the port walk,
 * never switch it on, so an operator can pin a port from outside an app whose
 * entrypoint they cannot edit — a smoke script, a Playwright `webServer`, CI.
 */
const STRICT_PORT_ENV_FLAG = 'GUREN_STRICT_PORT'

/**
 * The requested port plus 19 more. Counts *attempts*, not offsets, to match the
 * loop in the starter templates one-for-one.
 */
const DEFAULT_PORT_WALK_ATTEMPTS = 20

function isAddressInUse(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: unknown }).code === 'EADDRINUSE',
  )
}

/**
 * How many ports `listen()` may try, counting the requested one. `PORT=0` never
 * walks: the OS already picked a free port, and walking would march into the
 * privileged 1, 2, 3.
 */
function resolvePortAttempts(option: boolean | undefined, port: number): number {
  if (port === 0) {
    return 1
  }

  if (typeof process !== 'undefined' && process.env?.[STRICT_PORT_ENV_FLAG] === '1') {
    return 1
  }

  if (typeof option === 'boolean') {
    return option ? DEFAULT_PORT_WALK_ATTEMPTS : 1
  }

  // Unset: walk in development, fail fast in production. No optional chain, so
  // the deploy plugins' `--define` can settle it at bundle time.
  return typeof process !== 'undefined' && process.env.NODE_ENV === 'production'
    ? 1
    : DEFAULT_PORT_WALK_ATTEMPTS
}

/**
 * A wildcard bind is reached through a loopback address of the same family.
 * Not `localhost`: it resolves to whichever family the host prefers, so an
 * IPv4-only `0.0.0.0` bind could hand back a URL a client tries over `::1`.
 */
function toConnectableUrl(hostname: string, port: number): string {
  const host = isWildcardHost(hostname) ? (hostname === '::' ? '::1' : '127.0.0.1') : hostname
  return `http://${formatHostPort(host, port)}`
}

type DevBannerModule = typeof import('./dev-banner')

let devBanner: DevBannerModule | undefined

/**
 * The banner module brings figlet and chalk, so it is loaded outside production
 * only. The NODE_ENV test guards the import directly, in plain member access: a
 * deploy bundle's `--define` folds it to `false` and drops the module. Neither
 * Bun nor esbuild folds it behind a function call, or beside a runtime value in
 * `||` (as `shouldLogBanner` has); an `&&` with such a value still folds.
 */
async function loadDevBanner(): Promise<DevBannerModule | undefined> {
  if (typeof process === 'undefined') {
    return devBanner
  }

  if (process.env.NODE_ENV !== 'production') {
    devBanner ??= await import('./dev-banner')
  }

  return devBanner
}

export type BootCallback = (app: Hono) => void | Promise<void>

export type { ServiceProviderConstructor } from '../container/ServiceProvider'
export type RouteRegistration = (router: Router) => void | Promise<void>
export type ApplicationFeatures = Record<string, unknown>

export interface ApplicationOptions {
  readonly boot?: BootCallback
  readonly providers?: Array<ServiceProviderConstructor>
  readonly auth?: AuthPluginOptions
  /** When set, {@link I18nServiceProvider} is registered automatically. */
  readonly i18n?: I18nPluginOptions
  readonly routes?: RouteRegistration
  /**
   * Application modules (RFC 0002). Their providers are appended to `providers`
   * and their route registrars run after `routes`, under the module's prefix.
   */
  readonly modules?: GurenModule[]
  readonly features?: ApplicationFeatures
  /** Enabled by default with Rails-matching defaults; `false` disables it. */
  readonly securityHeaders?: SecurityHeadersOptions | false
  /** DNS rebinding protection. Off unless configured; the template configures it. */
  readonly hostAuthorization?: HostAuthorizationOptions | false
  /**
   * The fixture module routes registered with the `prototype` handler answer
   * from (RFC 0021): `() => import('../resources/js/prototype/index.js')`, or
   * `{ load, inProduction: 'skip' }` to boot in production with those routes dark (RFC 0040 §5).
   * Loaded at boot only when such a route exists.
   */
  readonly prototype?: PrototypeOption
  /**
   * App-wide Inertia rendering defaults, bound as `inertia.document` and
   * `inertia.ssrRenderer` on this app's container (RFC 0023 §1) and read by
   * `Controller.inertia()` ahead of the process-wide setters.
   */
  readonly inertia?: InertiaApplicationOptions
  /** The schema `config/env.ts` exports, validated at boot and bound as `env` (RFC 0027 §1). */
  readonly env?: EnvSchema
  /**
   * The definitions `config/*.ts` export, resolved against `env` and bound before
   * any provider registers (RFC 0027 §2). One definition per key, counting the
   * `config` of every module.
   */
  readonly config?: ReadonlyArray<ConfigDefinition>
}

/** A config definition and where it was listed: `createApp({ config })[index]`, or a module's `config[index]`. */
export interface ConfiguredDefinition {
  readonly definition: ConfigDefinition
  readonly index: number
  /** The listing module's name; absent for `createApp({ config })`. */
  readonly module?: string
}

export interface InertiaApplicationOptions {
  /** Document defaults for server-rendered responses; each per-response {@link InertiaOptions} field overrides its own. */
  readonly document?: InertiaDocumentOptions
  /** Default SSR renderer, for a bundle that cannot resolve a runtime path; per-call `ssr.render` still wins. */
  readonly ssrRenderer?: InertiaSsrRenderer
  /** Props merged into every Inertia response, scoped to this app's container: `shareInertiaProps(share, container)`. */
  readonly share?: SharedInertiaPropsResolver
}

export interface I18nPluginOptions {
  /** Detection only resolves to one of these; all are preloaded during `boot()`. */
  readonly supported: readonly string[]
  /** Defaults to the first supported locale. */
  readonly fallback?: string
  /**
   * Directory of `<path>/<locale>/*.json` files. Defaults to `'lang'`; ignored
   * when `loader` is set. Framework tooling (typed keys, `check --i18n`, the
   * Vite watch) assumes `lang/`, so a custom path or loader opts out of it.
   */
  readonly path?: string
  /** Takes precedence over `path` — e.g. `MemoryLoader` on a filesystem-less target. */
  readonly loader?: TranslationLoader
  /** `detectLocaleMiddleware` is mounted automatically; `false` to do it yourself. */
  readonly detect?: Omit<DetectLocaleOptions, 'supported' | 'fallback' | 'i18n'> | false
  /** Share the locale and its messages with Inertia as `_i18n`. Defaults to `true`. */
  readonly share?: boolean
}

export interface AuthPluginOptions {
  /**
   * The format new password hashes are written in. `'scrypt'` (the default)
   * verifies on every runtime; `'argon2'` uses `Bun.password` and is for
   * Bun-only deployments. Rows in the other format still verify and are
   * rehashed on their next login. A `PasswordHasher` replaces both.
   */
  hasher?: PasswordHasherOption
  autoSession?: boolean
  sessionOptions?: CreateSessionMiddlewareOptions
  /** Defaults to `true` when session is enabled. */
  autoCsrf?: boolean
  csrfOptions?: import('./middleware/csrf').CsrfOptions
}

export interface ApplicationListenOptions {
  port?: number
  hostname?: string
  assetsUrl?: string
  vite?: StartViteDevServerOptions | false
  /**
   * `true` walks forward through the next 20 ports, `false` fails fast on
   * EADDRINUSE, unset walks outside production. `GUREN_STRICT_PORT=1` forces
   * fail-fast regardless, and `port: 0` never walks.
   */
  portFallback?: boolean
}

/**
 * Where the server actually ended up listening — with a port walk or `PORT=0`
 * in play, not the port that was asked for. Read-only because
 * {@link Application.address} hands back this very object.
 */
export interface ListenAddress {
  /** What the runtime reports, falling back to the port `Bun.serve` succeeded on. */
  readonly port: number
  readonly hostname: string
  /** A URL that reaches the server, with a wildcard bind resolved to localhost. */
  readonly url: string
}

/**
 * Wires an app-local router and a DI container into a running Hono instance.
 *
 * Lifecycle rule for `listen()`/`stop()` and their helpers: re-check ownership
 * after every `await`. A concurrent call may have superseded any server or slot
 * they remembered, and only the current owner may clear shared state.
 */
export class Application {
  readonly hono: Hono
  readonly container: Container
  readonly router: Router
  private readonly providerManager: ProviderManager
  private readonly authManager: AuthManager
  private bunServer?: BunServer
  private boundAddress?: ListenAddress
  /**
   * Detaches the Bun half's process teardown handlers, and doubles as the "are
   * they attached?" memo — one field, because a memo and an undo that disagree
   * leave handlers attached while a flag says otherwise. The Vite half's
   * disposer lives in {@link ActiveViteDevServer}, since adoption moves that
   * server to an owner reachable only through the slot.
   */
  private disposeBunTeardown?: () => void
  private autoSessionAttached = false
  private readonly cookielessAuthPaths = new Set<string>()
  private readonly agentEndpointPaths = new Set<string>()
  private darkRoutes: Array<{ method: string; path: string; name?: string }> = []
  private prototypeFixtureDeferred = false
  /** {@link configDefinitions} with where each was listed, which ConfigServiceProvider's errors name. */
  readonly configEntries: ReadonlyArray<ConfiguredDefinition>
  private routeRegistration?: BootSequence
  private bootSequence?: BootSequence
  private bootPromise?: Promise<void>
  private manifestPromise?: Promise<AppManifest>
  private bootAttempted = false
  /** Settles once the dev-only runtime error buffer is bound; boot waits for it so McpServiceProvider sees the binding. */
  private runtimeErrorsLoaded?: Promise<void>

  constructor(private readonly options: ApplicationOptions = {}) {
    this.configEntries = [
      ...(options.config ?? []).map((definition, index) => ({ definition, index })),
      ...(options.modules ?? []).flatMap((gurenModule) =>
        (gurenModule.config ?? []).map((definition, index) => ({ definition, index, module: gurenModule.name })),
      ),
    ]
    this.hono = new Hono()
    this.container = new Container()
    this.router = new Router()
    this.authManager = new AuthManager({ hasher: options.auth?.hasher })
    this.authManager.setAgentEndpoints(() => this.agentEndpointPaths)
    this.providerManager = new ProviderManager(this.container)

    // Not in boot(): Hono composes matched handlers in registration order, and
    // the scaffolded templates register asset routes at module scope, before
    // boot() runs. Registering first here is the one ordering an app cannot
    // get in front of.
    this.mountFrameworkMiddleware()

    this.container.instance('app', this as Application)
    this.container.instance('hono', this.hono)
    this.container.instance('auth', this.authManager)
    this.container.instance('router', this.router)
    const runtimeErrors = loadRuntimeErrorsModule()
    if (runtimeErrors) {
      const root = process.cwd()
      this.runtimeErrorsLoaded = runtimeErrors.then(
        ({ RuntimeErrorBuffer }) => { this.container.instance(RUNTIME_ERRORS_BINDING, new RuntimeErrorBuffer(root)) },
        (error: unknown) => {
          console.warn(`[guren] GUREN_MCP=1 but the runtime error collector could not load: ${error instanceof Error ? error.message : String(error)}`)
        },
      )
    }

    if (options.inertia?.document) {
      this.container.instance('inertia.document', options.inertia.document)
    }
    if (options.inertia?.ssrRenderer) {
      this.container.instance('inertia.ssrRenderer', options.inertia.ssrRenderer)
    }
    // A default: an `app` key the app shares, in any registry and order, wins.
    if (options.env) {
      shareInertiaDefaultProps(() => appNameSharedProps(this.container), this.container)
    }
    if (options.inertia?.share) {
      shareInertiaProps(options.inertia.share, this.container)
    }

    const framework = { source: 'framework' } as const

    // Must stay the first provider registered (RFC 0027 §3).
    if (options.env || this.configEntries.length > 0) {
      this.providerManager.register(ConfigServiceProvider, framework)
    }

    // Registered here, before any provider, so requireAuthenticated/requireGuest
    // work for apps that wire sessions manually and for middleware added through
    // app.use() ahead of boot() (#13). `useModel()` replaces it under the same name.
    this.authManager.registerGuard(DEFAULT_GUARD, ({ session }) => {
      const provider = this.authManager.hasProvider(DEFAULT_PROVIDER)
        ? this.authManager.getProvider<Authenticatable>(DEFAULT_PROVIDER)
        : unconfiguredUserProvider
      return new SessionGuard({ provider, session })
    })
    this.authManager.setDefaultGuard(DEFAULT_GUARD)

    // Without `auth`, mountFrameworkMiddleware() attached the fallback context.
    if (this.options.auth) {
      this.providerManager.register(AuthServiceProvider, framework)
    }

    this.providerManager.register(AuthorizationServiceProvider, framework)

    // A module-supplied Error/Inertia provider subclass overrides the default
    // like a top-level one, so both lists count as user providers here.
    const listedProviders = Array.isArray(this.options.providers) ? this.options.providers : []
    const userProviders = [
      ...listedProviders,
      ...(this.options.modules ?? []).flatMap((module) => module.providers),
    ]

    // A user-supplied subclass of a default provider takes ownership of that
    // subsystem's wiring, so the default registration below is skipped.
    const hasUserProviderOf = (base: ServiceProviderConstructor): boolean =>
      userProviders.some((provider) => provider === base || provider.prototype instanceof base)

    if (this.options.i18n && !hasUserProviderOf(I18nServiceProvider)) {
      this.providerManager.register(I18nServiceProvider, framework)
    }

    // Before user providers, so a custom ErrorServiceProvider subclass wins via
    // its later hono.onError() call.
    if (!hasUserProviderOf(ErrorServiceProvider)) {
      this.providerManager.register(ErrorServiceProvider, framework)
    }

    this.providerManager.registerMany(listedProviders, { source: 'options.providers' })
    for (const gurenModule of this.options.modules ?? []) {
      this.providerManager.registerMany(gurenModule.providers, { source: 'module', module: gurenModule.name })
    }

    // After user providers: the first matching exception renderer wins, so a
    // user-registered ValidationException renderer keeps precedence over this.
    if (!hasUserProviderOf(InertiaServiceProvider)) {
      this.providerManager.register(InertiaServiceProvider, framework)
    }

    // Publish as the default application: code outside a request (Job.make(),
    // the exported resolve()) reaches this app only through the ambient slot.
    // In the constructor, because `guren queue:work` and a job dispatched at
    // module scope never boot the app. Last statement, so a constructor that
    // throws leaves the previous app in place rather than a half-built one.
    adoptDefaultApplication(this)
  }

  get auth(): AuthManager {
    return this.authManager
  }

  get authOptions(): AuthPluginOptions | undefined {
    return this.options.auth
  }

  get i18nOptions(): I18nPluginOptions | undefined {
    return this.options.i18n
  }

  get envSchema(): EnvSchema | undefined {
    return this.options.env
  }

  /** `createApp({ config })`, then each module's `config` in `modules` order (RFC 0002, RFC 0027 §2). */
  get configDefinitions(): ReadonlyArray<ConfigDefinition> {
    return this.configEntries.map((entry) => entry.definition)
  }

  markAutoSessionAttached(): void {
    this.autoSessionAttached = true
  }

  /** Whether `key` is supplied by a deferred provider, which only activates on a `make()` after boot. */
  isDeferredService(key: string): boolean {
    return this.providerManager.isDeferredService(key)
  }

  hasAutoSessionAttached(): boolean {
    return this.autoSessionAttached
  }

  /**
   * Asserts that `path` resolves its principal without reading a session cookie,
   * so CSRF has no ambient authority to defend there; an app exempting a path it
   * chose wants `csrfOptions.exclude`. Call from `boot`, after `mountRoutes()`,
   * and mount the endpoint on `hono`: a request a router route answers first,
   * the endpoint's own included, is CSRF-verified.
   */
  declareCookielessAuthPath(path: string): void {
    // The app's route is registered first and answers there, so honouring a
    // colliding declaration disarms CSRF for a handler that may read cookies.
    const collision = this.routeAt(path)
    if (collision) {
      console.warn(
        `[guren] Refusing to exempt "${path}" from CSRF verification: the application already `
        + `routes ${collision}, which is registered first and answers there. Mount the declaring `
        + 'endpoint on a path of its own — as it stands it is unreachable, and exempting the path '
        + 'would disarm CSRF for the route that does answer.',
      )
      return
    }

    this.cookielessAuthPaths.add(path)
  }

  /** Matched by exact path — see {@link declareCookielessAuthPath}. */
  getCookielessAuthPaths(): ReadonlySet<string> {
    return this.cookielessAuthPaths
  }

  /**
   * Asserts that the endpoint at `path` judges `tool:` / `tools:` scopes itself,
   * so a tools-only token authenticates there (through app-wide auth middleware
   * in front of it) and nowhere else. Call from `boot`, after `mountRoutes()`,
   * and mount the endpoint on `hono`: a request a router route answers first,
   * a parameterised one included, does not accept the token.
   */
  declareAgentEndpoint(path: string): void {
    const collision = this.routeAt(path)
    if (collision) {
      console.warn(
        `[guren] Refusing to accept tools-only tokens at "${path}": the application already routes `
        + `${collision}, which is registered first and answers there and checks no tool scope.`,
      )
      return
    }

    this.agentEndpointPaths.add(path)
  }

  /** Matched by exact pathname — see {@link declareAgentEndpoint}. */
  getAgentEndpointPaths(): ReadonlySet<string> {
    return this.agentEndpointPaths
  }

  private routeAt(path: string): string | undefined {
    const route = this.router.definitions().find((definition) => definition.path === path)
    return route ? `${route.method} ${path}${route.name ? ` (${route.name})` : ''}` : undefined
  }

  async mountRoutes(): Promise<void> {
    await this.registerRoutes()
    await this.preparePrototypeRoutes()
    this.router.mount(this.hono, { container: this.container, darkPrototypes: this.darkRoutes.length > 0 })
  }

  /**
   * The routes still on their fixture that this process does not serve: a production boot under
   * `prototype: { inProduction: 'skip' }`. Empty before routes are mounted, and wherever fixtures are served.
   */
  darkPrototypeRoutes(): ReadonlyArray<{ method: string; path: string; name?: string }> {
    return this.darkRoutes
  }

  /**
   * Load the prototype fixture on the first request that reads it rather than at boot (RFC 0040 §5), so a boot
   * evaluates no fixture. `TestApp.fromApp(app, { prototypeFixtures: false })` calls it; after boot it changes nothing.
   * An entry the fixture lacks then fails that request instead of the boot.
   */
  deferPrototypeFixture(): void {
    this.prototypeFixtureDeferred = true
  }

  /** Runs the registrars once; `introspect()` stops here, since mounting refuses an unregistered alias it reports. */
  private async registerRoutes(): Promise<void> {
    // Not cleared: routes added directly to app.router before boot() stay.
    this.routeRegistration ??= new BootSequence([
      () => this.options.routes?.(this.router),
      ...(this.options.modules ?? []).map((gurenModule) => () => mountModuleRoutes(this.router, gurenModule)),
    ])
    await this.routeRegistration.run()
  }

  /**
   * Every failure here is one a request would otherwise surface as a 500:
   * an unnamed prototype route cannot be looked up, a named one the fixture
   * does not answer, no loader to answer from at all. Process-shared fixture
   * state is a developer's own `bun run dev`, not a deployment, hence the
   * production refusal; `GUREN_PROTOTYPE_ROUTES=1` overrides it deliberately.
   */
  private async preparePrototypeRoutes(): Promise<void> {
    const routes = this.router.definitions().filter((route) => route.prototype)
    if (routes.length === 0) return

    const describe = (route: RouteDefinition): string => `${route.method} ${route.path}${route.name ? ` (${route.name})` : ''}`
    const unnamed = routes.find((route) => !route.name)
    if (unnamed) {
      throw new Error(
        `Route ${describe(unnamed)} uses the prototype handler but has no name; the fixture is keyed by route name. `
          + 'Chain .name() on it or pass { name } in its options.',
      )
    }

    if (typeof process !== 'undefined' && process.env.NODE_ENV === 'production' && process.env.GUREN_PROTOTYPE_ROUTES !== '1') {
      if (this.options.prototype !== undefined && prototypeInProduction(this.options.prototype) === 'skip') {
        // The fixture is never evaluated: these routes answer as paths nothing registers.
        const warned = this.darkRoutes.length > 0
        this.darkRoutes = routes.map((route) => ({ method: route.method, path: route.path, ...(route.name ? { name: route.name } : {}) }))
        if (!warned) console.warn(`[guren] ${routes.length} route(s) on the prototype fixture are not served in production and answer 404: ${routes.map(describe).join(', ')}.`)
        return
      }
      throw new Error(
        `${routes.length} route(s) still answer from the prototype fixture (${routes.map(describe).join(', ')}), `
          + 'whose state is shared by every request of this process. Replace them with controllers before deploying, '
          + "pass `prototype: { load, inProduction: 'skip' }` to createApp() to answer them with 404 until they are, "
          + 'or set GUREN_PROTOTYPE_ROUTES=1 to run a deliberately fixture-backed server.',
      )
    }

    // A retry after a failed mount reuses the bound fixture, judged against the production rule above first.
    if (this.container.has(PROTOTYPE_FIXTURE_BINDING) || this.container.has(PROTOTYPE_FIXTURE_LOADER_BINDING)) return
    if (!this.options.prototype) {
      throw new Error(
        `Route ${describe(routes[0]!)} uses the prototype handler, but createApp() has no \`prototype\` option. `
          + "Pass `prototype: () => import('../resources/js/prototype/index.js')`.",
      )
    }

    const option = this.options.prototype
    const load = async () => {
      const fixture = await loadPrototypeFixture(prototypeLoader(option))
      // Read again: a deferred load runs after a retried mount may have registered other routes.
      const missing = this.router.definitions().filter((route) => route.prototype && typeof fixture.routes[route.name!] !== 'function')
      if (missing.length > 0) {
        throw new Error(
          `The prototype fixture has no entry for ${missing.map(describe).join(', ')}. `
            + 'Add the route name to `routes` in resources/js/prototype/index.ts, or replace the handler with a controller.',
        )
      }
      this.container.instance(PROTOTYPE_FIXTURE_BINDING, fixture)
      return fixture
    }

    if (this.prototypeFixtureDeferred) {
      // One load shared by concurrent first requests; a failed one is tried again by the next.
      let pending: Promise<unknown> | undefined
      this.container.instance(PROTOTYPE_FIXTURE_LOADER_BINDING, () => {
        pending ??= load().catch((error: unknown) => {
          pending = undefined
          throw error
        })
        return pending
      })
      return
    }
    await load()
  }

  use(path: string, ...middleware: MiddlewareHandler[]): void {
    this.hono.use(path, ...middleware)
  }

  /**
   * Registers providers, runs the boot callback, mounts routes, boots providers.
   *
   * Concurrent callers share a boot. On failure, a later call resumes at the
   * failed step; completed steps stay complete. A throwing hook must undo its
   * own partial effects or be safe to retry; otherwise construct a fresh app.
   */
  async boot(): Promise<void> {
    // Degrading here, not only in `introspect()`, covers an entry that boots
    // at module scope before the CLI ever holds the app (RFC 0026 §2).
    if (isIntrospecting()) {
      await this.introspect()
      return
    }

    if (this.manifestPromise) {
      throw new Error(
        '[guren] This application was introspected: its providers may have run introspect() in place of register(), '
          + 'so it cannot boot. Construct a new application to serve it.',
      )
    }

    const attempt = this.bootPromise ??= this.bootOnce()

    try {
      await attempt
    } catch (error) {
      if (this.bootPromise === attempt) this.bootPromise = undefined
      throw error
    }
  }

  /**
   * Resolves when the boot that is running — or has already run — completes,
   * and immediately when none was ever started. For a surface holding this
   * application from *inside* `boot`, whose hook runs while later providers are
   * unbooted. Never await it from a provider's own `boot`: it waits on itself.
   */
  async booted(): Promise<void> {
    await this.bootPromise
  }

  /**
   * Registers providers and routes, then describes the result (RFC 0026 §1).
   * Never mounts on Hono or runs `createApp({ boot })`, a provider's `boot()`
   * or `listen()`. Memoised; the application cannot boot afterwards.
   */
  async introspect(): Promise<AppManifest> {
    // A failed boot clears `bootPromise` but may have booted providers and run `createApp({ boot })`.
    if (this.bootAttempted) {
      throw new Error('[guren] Cannot introspect an application that has booted: introspection describes the registered, unbooted app.')
    }

    this.manifestPromise ??= runIntrospecting(() => this.introspectOnce())
    return this.manifestPromise
  }

  private async introspectOnce(): Promise<AppManifest> {
    const providers = await this.providerManager.registerAllForIntrospection()
    await this.registerRoutes()
    return buildAppManifest({
      router: this.router,
      container: this.container,
      providers,
      providerWarnings: this.providerManager.manifestWarnings(),
      modules: this.options.modules ?? [],
      authOptions: this.options.auth,
      hasBootCallback: this.options.boot !== undefined,
      ...(this.options.prototype !== undefined ? { prototypeInProduction: prototypeInProduction(this.options.prototype) } : {}),
    })
  }

  private async bootOnce(): Promise<void> {
    this.bootAttempted = true
    if (this.runtimeErrorsLoaded) await this.runtimeErrorsLoaded
    if (this.options.hostAuthorization !== undefined && this.hasHttpConfig()) {
      throw new Error(
        '[guren] Host authorization is configured twice: createApp({ hostAuthorization }) and config/http.ts. Keep one.',
      )
    }

    await this.providerManager.registerAll()
    this.bootSequence ??= new BootSequence([
      () => this.options.boot?.(this.hono),
      () => this.mountRoutes(),
      // MCP endpoint (/_guren/mcp): project introspection for AI agents.
      () => this.mountDevEndpoint(
        isMcpEndpointEnabled(),
        async () => (await import('../mcp/McpServiceProvider')).McpServiceProvider,
        'GUREN_MCP=1 but the MCP endpoint could not load — is @guren/cli installed?',
      ),
      // Docs viewer (/_guren/docs): read-only UI over the OKF docs bundle (RFC 0005).
      () => this.mountDevEndpoint(
        isDocsViewerEnabled(),
        async () => (await import('../docs-viewer/DocsViewerServiceProvider')).DocsViewerServiceProvider,
        'GUREN_DOCS=1 but the docs viewer could not load — is @guren/cli resolvable from this app?',
      ),
      () => this.providerManager.bootAll(),
      () => this.warnOnUnconfiguredAuth(),
    ])
    await this.bootSequence.run()
  }

  /**
   * After every provider has booted: `auth` was asked for, yet the default
   * guard still runs against the placeholder provider, so a session login
   * attempt would throw. Silent for an app that authenticates through tokens,
   * or that mounts its own sessions, since neither reaches that guard.
   */
  private warnOnUnconfiguredAuth(): void {
    if (!this.options.auth) return
    if (this.options.auth.autoSession === false) return
    if (this.authManager.getTokenGuard()) return
    if (this.authManager.getDefaultGuard() !== DEFAULT_GUARD) return
    if (this.authManager.hasProvider(DEFAULT_PROVIDER)) return
    console.warn(
      `[guren] createApp() received \`auth\`, but no "${DEFAULT_PROVIDER}" user provider was registered by the time the app booted. ` +
        `Sessions and CSRF are mounted, and any login attempt will throw. ${REGISTER_USER_PROVIDER_HINT}`,
    )
  }

  /** Called once, from the constructor — see the note there for why. */
  private mountFrameworkMiddleware(): void {
    const { container, authManager } = this
    const { auth, securityHeaders } = this.options
    const headers = securityHeaders === false ? undefined : securityHeaderList(securityHeaders ?? {})

    // One handler for every step that needs no place of its own in the chain: each
    // middleware layer adds to the time of every request, whatever it does.
    this.hono.use('*', async (ctx, next) => {
      // First of all, so no middleware an app registers runs without it (RFC 0023 §2).
      ctx.set(CONTAINER_CONTEXT_KEY, container)

      // Ahead of any route an app adds straight to Hono, which `Router.mount()` cannot guard.
      const refusal = misroutedToolCallRefusal(ctx)
      if (refusal) return refusal

      // The fallback for an app without `auth`, here so middleware registered via app.use()
      // before boot() finds it. The context resolves its session lazily, so running ahead of
      // the session middleware is fine. With `auth`, AuthServiceProvider attaches it.
      if (!auth) setAuthContext(ctx, authManager.createAuthContext(ctx))

      // `finally` for the reason createSecurityHeaders() gives.
      try {
        await next()
        expireConsumedValidationErrorsCookie(ctx)
      } finally {
        if (headers) applyResponseHeaders(ctx, headers)
      }
    })

    this.mountHostAuthorization()
  }

  private mountHostAuthorization(): void {
    if (this.hasHttpConfig()) {
      this.mountConfiguredHostAuthorization()
      return
    }

    const { hostAuthorization } = this.options

    if (hostAuthorization === false || !hostAuthorization) return

    this.hono.use('*', createHostAuthorizationMiddleware(hostAuthorization))
  }

  /**
   * Holds host authorization's place ahead of every app middleware while its
   * options wait for `defineHttpConfig()` to resolve at boot (RFC 0027 §5), the
   * placeholder shape AuthServiceProvider uses for sessions. Unbound means not
   * booted, and an unchecked request is refused rather than passed.
   */
  private mountConfiguredHostAuthorization(): void {
    const container = this.container
    // `null` once the config turned it off.
    let middleware: MiddlewareHandler | null | undefined

    this.hono.use('*', (ctx, next) => {
      if (middleware === undefined) {
        if (!container.has('http.hostAuthorization')) {
          return Promise.resolve(ctx.text('Service Unavailable: the application has not booted', 503))
        }
        const options = container.make('http.hostAuthorization')
        middleware = options ? createHostAuthorizationMiddleware(options) : null
      }
      return middleware ? middleware(ctx, next) : next()
    })
  }

  private hasHttpConfig(): boolean {
    return this.configDefinitions.some((definition) => definition.key === 'http')
  }

  /**
   * Mounts an opt-in, dev-only framework endpoint. Only the dynamic import may
   * fail silently — these providers reach optional dependencies an app need not
   * have installed. A failure inside the provider's own boot is rethrown.
   */
  private async mountDevEndpoint(
    enabled: boolean,
    load: () => Promise<new (container: Container) => ServiceProvider>,
    missing: string,
  ): Promise<void> {
    if (!enabled) return

    let provider: ServiceProvider
    try {
      const Provider = await load()
      provider = new Provider(this.container)
    } catch {
      console.warn(`[guren] ${missing}`)
      return
    }

    await provider.register?.()
    await provider.boot?.()
  }

  async fetch(request: Request, env?: unknown, executionCtx?: ExecutionContext): Promise<Response> {
    // A scope only on Workers, where a singleton's unfinished write (an async
    // log channel) is abandoned with the request unless it reaches `waitUntil`.
    return runInRequestScope(executionCtx, () => this.hono.fetch(request, env, executionCtx))
  }

  async listen(options: ApplicationListenOptions = {}): Promise<ListenAddress> {
    if (isIntrospecting()) {
      throw new IntrospectionListenError()
    }

    if (!Bun) {
      throw new Error('Bun runtime is required to call Application.listen')
    }

    // Force-close: a `bun --hot` reload replacing a previous `listen()` must not
    // wait on the old server's in-flight requests, and takes the short bound;
    // a second `listen()` in any other process (tests) keeps the default one.
    // The retired server is remembered so the check below can tell "already
    // stopped here" from "bound by a concurrent call".
    const supersededServer = getGlobalState().__gurenActiveServer
    await stopActiveBunServer(true, isHotReloadRuntime() ? hotReloadStopBound() : undefined)

    const { port = 3000, hostname = '0.0.0.0', assetsUrl, vite, portFallback } = options
    const externalAssetsUrl =
      typeof process !== 'undefined' && process.env?.[MANAGED_VITE_ENV_FLAG] !== '1'
        ? process.env?.VITE_DEV_SERVER_URL
        : undefined
    let resolvedAssetsUrl = assetsUrl ?? externalAssetsUrl

    const shouldLogBanner =
      typeof process === 'undefined' ||
      (process.env.NODE_ENV !== 'production' && process.env?.GUREN_DEV_BANNER !== '0')

    // Before Vite starts, so a failed import leaves no asset server behind, and
    // before the bind: from publishing the server to returning its address,
    // `listen()` must not yield, or a concurrent `stop()` lands in between.
    if (shouldLogBanner) {
      await loadDevBanner()
    }

    // Before Vite and the bind, like the banner. It is the handler that hono's
    // `upgradeWebSocket` hands an upgraded socket to; without it `server.upgrade()`
    // throws. `@hono/bun` reads the `Bun` global at load, so only this path imports it.
    const { websocket } = await import('@hono/bun')

    const shouldStartVite =
      vite !== false &&
      typeof process !== 'undefined' &&
      process.env.NODE_ENV !== 'production' &&
      !resolvedAssetsUrl &&
      process.env?.GUREN_DEV_VITE !== '0'

    // Adopting keeps the browser's HMR socket and skips the `close()` wait.
    const reusableVite = shouldStartVite ? reusableActiveViteDevServer(vite) : undefined

    // Only this call's Vite server is ours to close if the bind fails below.
    let startedViteHere = false

    if (reusableVite) {
      adoptViteDevServer(this, reusableVite.server, reusableVite.localUrl)
      resolvedAssetsUrl = reusableVite.localUrl
    } else {
      await stopActiveViteDevServer()
    }

    if (shouldStartVite && !reusableVite) {
      const viteOptions: StartViteDevServerOptions | undefined =
        typeof vite === 'object' ? vite : undefined

      try {
        const { server, localUrl } = await startViteDevServer({
          root: viteOptions?.root ?? process.cwd(),
          config: viteOptions?.config,
          host: viteOptions?.host,
          port: viteOptions?.port ?? readViteDevServerPort(),
        })
        adoptViteDevServer(this, server, localUrl)
        resolvedAssetsUrl = localUrl
        startedViteHere = true
      } catch (error) {
        throw new Error(`Failed to start Vite dev server: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
      }
    }

    const attempts = resolvePortAttempts(portFallback, port)
    let server: BunServer | undefined
    let attemptPort = port

    for (let offset = 0; offset < attempts; offset += 1) {
      attemptPort = port + offset

      try {
        server = Bun.serve({
          port: attemptPort,
          hostname,
          // Bun's convention for reaching the live server from a handler:
          // middleware reads `ctx.env.server.requestIP()` for the socket peer,
          // and `upgradeWebSocket` calls `ctx.env.server.upgrade()`.
          fetch: (request: Request, server: BunServer) => this.fetch(request, { server }),
          websocket,
        })
        break
      } catch (error) {
        if (offset === attempts - 1 || !isAddressInUse(error)) {
          // Vite started before anything tried to bind; letting the throw
          // escape past it would strand an asset server, and its published env
          // vars, in a process with no application server.
          if (startedViteHere) {
            await closeOwnedViteDevServer(this)
          }

          throw error
        }

        console.warn(`[guren] Port ${attemptPort} is in use, trying ${attemptPort + 1}...`)
      }
    }

    if (!server) {
      throw new Error('Bun.serve did not return a server instance')
    }

    // Prefer what the runtime reports; `attemptPort` is the honest fallback,
    // since `Bun.serve` returned for exactly that port — unlike the *requested*
    // one, which a walk has already made wrong. `port: 0` has no fallback: the
    // OS chose, so a runtime that reports nothing makes the answer unknowable.
    let boundPort = server.port
    if (typeof boundPort !== 'number') {
      if (port === 0) {
        // No teardown is registered for this socket yet, so close it here.
        await server.stop?.(true)
        throw new Error(
          'Bun.serve did not report a bound port for `port: 0`. Application.listen cannot report the address it is serving on.',
        )
      }

      boundPort = attemptPort
    }

    const boundHostname = server.hostname ?? hostname
    const address: ListenAddress = {
      port: boundPort,
      hostname: boundHostname,
      url: toConnectableUrl(boundHostname, boundPort),
    }

    // A concurrent listen() may have bound its own server while this call
    // awaited. Nothing has closed it, so overwriting the handle below would
    // leave that socket live with no way to reach it.
    const displaced = this.bunServer
    if (displaced && displaced !== server && displaced !== supersededServer) {
      await stopBunServerBounded(displaced, true)
    }

    this.bunServer = server
    this.boundAddress = address
    setActiveBunServer(server)
    this.registerBunTeardown()

    if (shouldLogBanner) {
      this.logDevServerBanner({
        hostname: boundHostname,
        port: boundPort,
        assetsUrl: resolvedAssetsUrl ?? DEFAULT_DEV_SERVER_URL,
        assetServer: startedViteHere || reusableVite ? 'managed' : 'external',
      })
    } else if (typeof process !== 'undefined' && process.env.NODE_ENV === 'production') {
      // The bound address rather than `address.url`: a container operator needs
      // to see the wildcard bind, not the loopback URL it maps to.
      console.info(`[guren] Listening on http://${formatHostPort(boundHostname, boundPort)}`)
    }

    return address
  }

  /**
   * The address {@link Application.listen} bound — the same object it returned,
   * preferred over re-reading the live server, whose port `listen()` may have
   * resolved through a fallback the socket itself does not carry. Only stops
   * that go through the framework clear it, so treat it as "where `listen()`
   * put this app", not as a health check.
   */
  get address(): ListenAddress | undefined {
    // Both halves earn their place: without `bunServer` two `undefined`s would
    // compare equal, and `stop()` reaches only the instance while a supersede or
    // exit teardown reaches only the slot.
    if (!this.bunServer || getGlobalState().__gurenActiveServer !== this.bunServer) {
      return undefined
    }

    return this.boundAddress
  }

  /**
   * Stops the server {@link listen} started; a no-op when nothing is listening
   * or when called twice. `closeActiveConnections` forces in-flight requests
   * closed, matching Bun's own `stop()`. The managed Vite dev server goes too,
   * unless a later `listen()` adopted it. Both closes are bounded
   * (GUREN_BUN_STOP_TIMEOUT_MS and GUREN_VITE_CLOSE_TIMEOUT_MS) and then abandoned.
   */
  async stop(closeActiveConnections = false): Promise<void> {
    const server = this.bunServer

    if (server) {
      try {
        await stopBunServerBounded(server, closeActiveConnections)
      } finally {
        // `closeOwnedViteDevServer()` guards the Vite slot the same way.
        releaseActiveBunServer(server)
      }
    }

    // A `listen()` that ran inside the await above already took these fields
    // over; everything below would undo that call rather than this one.
    if (this.bunServer !== server) {
      return
    }

    this.bunServer = undefined
    this.boundAddress = undefined

    // Detached rather than forgotten: a later `listen()` re-attaches, which is
    // what keeps a restarted app reachable by SIGINT/SIGTERM.
    this.disposeBunTeardown?.()
    this.disposeBunTeardown = undefined

    await closeOwnedViteDevServer(this)
    if (!this.bunServer) this.container.makeOptional<RuntimeErrorBuffer>(RUNTIME_ERRORS_BINDING)?.reset()
  }

  register(provider: ServiceProviderConstructor): this {
    this.providerManager.register(provider)
    return this
  }

  registerMany(providers: Array<ServiceProviderConstructor>): this {
    this.providerManager.registerMany(providers)
    return this
  }

  /**
   * Prints the dev server banner. `listen()` loads the banner module first, so it
   * prints there at once; a call before anything has loaded it prints once the
   * import settles. The module is never loaded under `NODE_ENV=production`, which
   * keeps it out of deploy bundles, so a call there prints nothing.
   */
  logDevServerBanner(options: DevBannerOptions): void {
    if (devBanner) {
      devBanner.logDevServerBanner(options)
      return
    }

    void loadDevBanner().then(
      (loaded) => loaded?.logDevServerBanner(options),
      (error: unknown) => console.error('Failed to load the dev server banner:', error),
    )
  }

  private registerBunTeardown(): void {
    if (this.disposeBunTeardown || typeof process === 'undefined') {
      return
    }

    this.disposeBunTeardown = registerBunTeardown()
  }
}

export function createApp(options: ApplicationOptions = {}): Application {
  return new Application(options)
}

export type { Context } from 'hono'
