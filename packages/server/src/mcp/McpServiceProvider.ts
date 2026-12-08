import type { RuntimeErrorBuffer, RuntimeErrorQuery } from './runtime-errors'
import { RUNTIME_ERRORS_BINDING, RUNTIME_ERRORS_PATH } from './runtime-error-capture'
import { ServiceProvider } from '../container/ServiceProvider'
import { createMcpAccessGuard, DEV_CENTER_WRITE_ROUTES, isMcpEndpointEnabled, MCP_ENDPOINT_PATH } from './endpoint'

/**
 * What this provider calls on `@guren/cli`, spelled here: the package cannot be
 * declared as a dependency (it depends on this one), so an imported type would
 * build as `any`. Same seam as `DocsViewerServiceProvider`'s.
 */
export interface DevMcpCliApi {
  createDevCenterHandler?(options: { cwd: string; active?: () => boolean }): { fetch(request: Request): Promise<Response> }
  createDevMcpHandler?(options: { cwd: string; runtimeErrors?: (query: RuntimeErrorQuery) => unknown }): {
    fetch(request: Request): Promise<Response>
  }
}

/** Every path the Dev Center reads; a CLI that does not know one answers it with 404. The status path is RFC 0041 M3's, the walk's RFC 0040 §5's. */
const DEV_CENTER_READ_PATHS = [
  '/_guren', '/_guren/', '/_guren/graph.json',
  '/_guren/plans.json', '/_guren/plans/:slug', '/_guren/plans/:slug/review', '/_guren/plans/:slug/evidence', '/_guren/plans/:slug/readiness/:decision',
  '/_guren/browser/:run/screenshots/:sha256',
  '/_guren/ui', '/_guren/ui.json', '/_guren/mcp-apps', '/_guren/mcp-apps/sandbox',
  '/_guren/boards', '/_guren/boards.json', '/_guren/boards/:slug', '/_guren/boards/:slug/board.json', '/_guren/boards/:slug/status',
  '/_guren/inbox.json', '/_guren/inbox/line.json', '/_guren/inbox/remote.json',
  '/_guren/changes/:id', '/_guren/changes/:id/change.json', '/_guren/line', '/_guren/line.json', '/_guren/decisions.json',
  '/_guren/walk/:slug', '/_guren/walk/:slug/walk.json', '/_guren/walk/:slug/site', '/_guren/walk/:slug/site/*',
]

export const DEV_MCP_CLI_TOO_OLD =
  'GUREN_MCP=1 but the installed @guren/cli predates the 2026-07-28 MCP endpoint, so /_guren/mcp is not mounted. '
  + 'Upgrade it to 2.24.0 or later (bunx guren upgrade).'

/** Whether this CLI ships the Dev MCP factory; `DEV_MCP_CLI_TOO_OLD` says what to do when it does not. */
export function canServeDevMcp(
  cli: DevMcpCliApi,
): cli is DevMcpCliApi & { createDevMcpHandler: NonNullable<DevMcpCliApi['createDevMcpHandler']> } {
  return typeof cli.createDevMcpHandler === 'function'
}

/**
 * Mounts the Dev MCP endpoint at /_guren/mcp while `isMcpEndpointEnabled()` holds.
 * The server lives in @guren/cli (RFC 0028 §1), which every deploy target stubs, so
 * this package imports no MCP SDK code.
 * @experimental
 */
export class McpServiceProvider extends ServiceProvider {
  register(): void {}

  async boot(): Promise<void> {
    if (!isMcpEndpointEnabled()) {
      return
    }

    const app = this.container.make<{ hono: import('hono').Hono; readonly address: unknown }>('app')
    const { hono } = app

    // Dynamic: @guren/cli depends on this package, and is resolved from the app.
    // Outside `mountDevEndpoint`'s load step, so a failure here is caught here:
    // a dev server must still start when its coding-agent endpoint cannot.
    let cli: DevMcpCliApi
    try {
      // @ts-ignore — @guren/cli is available at runtime via the app's dependencies
      cli = (await import('@guren/cli')) as DevMcpCliApi
    } catch (error) {
      console.warn(
        `[guren] GUREN_MCP=1 but @guren/cli could not be loaded, so /_guren/mcp is not mounted: ${error instanceof Error ? error.message : String(error)}`,
      )
      return
    }
    if (!canServeDevMcp(cli)) {
      console.warn(`[guren] ${DEV_MCP_CLI_TOO_OLD}`)
      return
    }

    // Optional capability: older CLIs keep serving their existing MCP tools.
    if (cli.createDevCenterHandler) {
      // `address` is undefined once this app stopped or a reload's server superseded it: its decisions listener closes then.
      const center = cli.createDevCenterHandler({ cwd: process.cwd(), active: () => isMcpEndpointEnabled() && app.address !== undefined })
      for (const path of [...DEV_CENTER_READ_PATHS, ...DEV_CENTER_WRITE_ROUTES.map(({ route }) => route)]) {
        hono.use(path, createMcpAccessGuard())
        hono.get(path, (ctx) => isMcpEndpointEnabled() ? center.fetch(ctx.req.raw) : ctx.notFound())
      }
      // The Dev Center's writes (RFC 0030 §8, RFC 0041 §2), exempt from the CSRF token: the request's own origin
      // is required here, whatever CLI answers it, and the CLI checks it again with the schema of what it writes.
      for (const { route, refusal } of DEV_CENTER_WRITE_ROUTES) {
        hono.post(route, (ctx) => {
          if (!isMcpEndpointEnabled()) return ctx.notFound()
          // Its own code: the CLI repeats the check with `origin`, and a test has to tell which one refused.
          if (ctx.req.header('origin') !== new URL(ctx.req.url).origin) return ctx.json({ schemaVersion: 1, error: { code: 'cross-origin', message: refusal } }, 403)
          return center.fetch(ctx.req.raw)
        })
      }
    }

    const buffer = this.container.makeOptional<RuntimeErrorBuffer>(RUNTIME_ERRORS_BINDING)
    const runtimeErrors = buffer ? (query: RuntimeErrorQuery) => isMcpEndpointEnabled() ? buffer.read(query)
      : { schemaVersion: 1, status: 'unavailable', reason: 'Runtime collection is disabled.' } : undefined
    const handler = cli.createDevMcpHandler({ cwd: process.cwd(), runtimeErrors })
    hono.use(RUNTIME_ERRORS_PATH, createMcpAccessGuard())
    hono.get(RUNTIME_ERRORS_PATH, (ctx) => {
      ctx.header('Cache-Control', 'no-store')
      if (!isMcpEndpointEnabled()) return ctx.notFound()
      if (!runtimeErrors) return ctx.json({ schemaVersion: 1, status: 'unavailable', reason: 'Runtime collector is not available.' })
      try {
        return ctx.json(runtimeErrors({
          sessionId: ctx.req.query('sessionId'),
          ...(ctx.req.query('after') !== undefined ? { after: Number(ctx.req.query('after')) } : {}),
          ...(ctx.req.query('limit') !== undefined ? { limit: Number(ctx.req.query('limit')) } : {}),
        }))
      } catch { return ctx.json({ schemaVersion: 1, status: 'unavailable', reason: 'Invalid runtime cursor or limit.' }, 400) }
    })

    // The handler performs no Origin or peer validation of its own.
    hono.use(MCP_ENDPOINT_PATH, createMcpAccessGuard())
    hono.all(MCP_ENDPOINT_PATH, (c) => handler.fetch(c.req.raw))
  }
}
