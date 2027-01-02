/**
 * Loopback-only access guard shared by the dev-only framework endpoints (`/_guren/mcp`, the Dev Center,
 * `/_guren/docs`, `/_guren/runtime/errors`); see `.claude/rules/pitfalls/security-auth.md`. Three checks: a present
 * `Origin` must be loopback (browser pages), the socket peer must be (templates bind `0.0.0.0`, and a client
 * sending no `Origin` looks like a local process), and so must the `Host` name: a DNS-rebound page's same-origin
 * GET carries no `Origin` and a loopback peer, but a browser sends its own name as `Host`. A non-browser client
 * forges `Host` at will, so it never stands in for the peer. Fails closed: no reported peer is denied;
 * peer-less runtimes (Node, `app.fetch()`) need `GUREN_ALLOW_UNVERIFIED_PEER=1`.
 */
import type { Context, MiddlewareHandler } from 'hono'

const LOOPBACK_HOSTNAMES = new Set(['localhost', '[::1]'])
const LOOPBACK_IPV4 = /^127\.\d+\.\d+\.\d+$/

/**
 * Whether an `Origin` header value belongs to the developer's own machine.
 * Only a web page's request carries one; restricting it to loopback blocks
 * cross-site requests and DNS rebinding (an attacker's domain resolving to
 * 127.0.0.1 so the browser skips preflight). A *negative* filter only: any
 * non-browser client sets the header with one flag, so never use it to satisfy the peer check.
 */
export function isLoopbackOrigin(origin: string): boolean {
  try {
    return isLoopbackHostname(new URL(origin).hostname)
  } catch {
    // Opaque origins ('null', from sandboxed iframes or file://) land here.
    return false
  }
}

/** The rule `guren dev-center` holds `Host` and `Origin` to; `URL` has already lowercased the name. */
function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(hostname) || LOOPBACK_IPV4.test(hostname)
}

/**
 * Whether a `Host` header value (`localhost:3333`, `[::1]:3333`) names this machine. Anything `URL`
 * cannot read, or that carries user information (`evil@localhost`), is refused.
 */
export function isLoopbackHost(host: string): boolean {
  if (host.includes('@')) return false
  try {
    return isLoopbackHostname(new URL(`http://${host}`).hostname)
  } catch {
    return false
  }
}

/**
 * Whether a socket peer address belongs to this machine.
 *
 * Bun reports IPv4-mapped peers as `::ffff:127.0.0.1`, so unwrap that prefix
 * before matching.
 */
export function isLoopbackAddress(address: string): boolean {
  const normalized = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address
  return normalized === '::1' || LOOPBACK_IPV4.test(normalized)
}

/**
 * The peer address of the current request, when the runtime exposes one.
 * `Bun.serve` passes `{ server }` through Hono's env, wired by
 * `Application.listen()`; proxy headers are attacker-controlled and ignored.
 * `undefined` means "the runtime did not say", not "remote": no `server` in env
 * (Node, Vercel's `app.fetch(request)`, in-process tests), or `requestIP()` null (closed or non-TCP socket).
 */
function clientAddress(ctx: Context): string | undefined {
  const env = ctx.env as { server?: { requestIP?: (req: Request) => { address?: string } | null } } | undefined
  if (typeof env?.server?.requestIP !== 'function') {
    return undefined
  }

  return env.server.requestIP(ctx.req.raw)?.address
}

/**
 * Whether the operator accepted serving these endpoints on a runtime that
 * cannot report the socket peer.
 *
 * Read per request, and written in the plain `process.env.X` form for the
 * same bundler reason as the endpoint gates (see `mcp/endpoint.ts`).
 */
function allowsUnverifiedPeer(): boolean {
  return typeof process !== 'undefined' && process.env.GUREN_ALLOW_UNVERIFIED_PEER === '1'
}

/**
 * Restricts an endpoint to the developer's own machine. `resource` names the
 * endpoint in the 403 body (e.g. "the MCP endpoint"). The two denials say
 * different things on purpose: a present non-loopback peer is a remote caller,
 * a peer the runtime never reported is a deployment the guard cannot vouch for.
 */
export function createLoopbackGuard(resource: string): MiddlewareHandler {
  return async (ctx, next) => {
    const origin = ctx.req.header('origin')
    if (origin !== undefined && !isLoopbackOrigin(origin)) {
      return ctx.json({ message: `Forbidden: cross-origin request to ${resource}` }, 403)
    }

    // The peer check runs whatever the origin said: a loopback `Origin` is
    // forgeable by everything that is not a browser, so it can never stand in
    // for it.
    const address = clientAddress(ctx)

    if (address !== undefined && !isLoopbackAddress(address)) {
      return ctx.json({ message: `Forbidden: remote request to ${resource}` }, 403)
    }

    if (address === undefined && !allowsUnverifiedPeer()) {
      return ctx.json(
        {
          message:
            `Forbidden: this runtime does not report the peer address, so ${resource} ` +
            'cannot confirm the request came from this machine. Serve the app with ' +
            'Application.listen() on Bun, or set GUREN_ALLOW_UNVERIFIED_PEER=1 to accept ' +
            'requests from anywhere the process is reachable.',
        },
        403,
      )
    }

    // Last, so every earlier denial keeps its message. `req.url` is built from `Host` under `Bun.serve`,
    // and an in-process `Request` has no `Host` header at all.
    const host = ctx.req.header('host') ?? new URL(ctx.req.url).host
    if (!isLoopbackHost(host)) {
      return ctx.json(
        {
          message:
            `Forbidden: ${resource} answers a loopback host name only (localhost, 127.0.0.1 or [::1]), ` +
            'so a page on a rebound DNS name cannot read it.',
        },
        403,
      )
    }

    await next()
  }
}
