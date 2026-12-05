import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { getRequestListener } from '@hono/node-server'

export interface AmplifyAppLike {
  boot(): Promise<void>
  fetch(request: Request): Response | Promise<Response>
  stop?(): Promise<void>
}

export interface ServeAmplifyOptions {
  /** Defaults to `process.env.HOST`, which the Amplify launcher sets. */
  hostname?: string
  /** Defaults to `process.env.PORT`, which the Amplify launcher sets. */
  port?: number
}

/** What a compute response without its own `Cache-Control` is sent with (RFC 0045 §6). */
export const DEFAULT_CACHE_CONTROL = 'private, no-store'

// A host name, IPv4 address or bracketed IPv6 address, with an optional port.
// Anything else (user info, a path, a space) would change the URL it is put into.
const HOST_HEADER = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/

/**
 * Boot the app once and serve it on the port the Amplify launcher assigns.
 * Resolves once listening; rejects on a boot or bind failure.
 */
export async function serveAmplify(app: AmplifyAppLike, options: ServeAmplifyOptions = {}): Promise<void> {
  const port = resolvePort(options.port)
  const hostname = options.hostname ?? (process.env.HOST || undefined)

  await app.boot()

  const server = createAmplifyServer(app)
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(port, hostname, () => {
      server.off('error', rejectListen)
      resolveListen()
    })
  })

  stopOnSigterm(server, app)
}

/** The Node server `serveAmplify()` listens with, exported for tests. */
export function createAmplifyServer(app: AmplifyAppLike): Server {
  return createServer(createAmplifyRequestHandler(app))
}

/**
 * The request handler behind `createAmplifyServer()`. Hono is handed the request
 * alone: passing `app.fetch` itself would lose its receiver, and Node's bindings
 * as a second argument would reach Hono as the env, with no `requestIP()` for
 * the loopback guard to fail closed on (RFC 0045 §6).
 */
export function createAmplifyRequestHandler(
  app: AmplifyAppLike,
): (incoming: IncomingMessage, outgoing: ServerResponse) => void {
  // Hono's own 500 would carry no Cache-Control, so a failure is answered here.
  const listener = getRequestListener(async (request) => {
    try {
      return withDefaultCacheControl(await app.fetch(request))
    } catch (error) {
      console.error('serveAmplify: the app threw while handling a request.', error)
      return plainResponse(500, 'Internal Server Error')
    }
  })

  return (incoming, outgoing) => {
    const host = incoming.headers.host
    const target = incoming.url ?? ''
    // The regex keeps the authority to a host and port; URL.canParse() also refuses a port past 65535.
    if (!host || !HOST_HEADER.test(host) || !URL.canParse(`https://${host}/`) || !target.startsWith('/')) {
      outgoing.writeHead(400, { 'Content-Type': 'text/plain; charset=UTF-8', 'Cache-Control': DEFAULT_CACHE_CONTROL })
      outgoing.end('Bad Request')
      return
    }

    // The launcher speaks plain HTTP to this server while the CDN only lets HTTPS
    // in, and @hono/node-server takes an absolute `incoming.url` as the request URL.
    incoming.url = `https://${host}${target}`
    void listener(incoming, outgoing)
  }
}

/** Add `DEFAULT_CACHE_CONTROL` unless the app chose a policy itself. */
export function withDefaultCacheControl(response: Response): Response {
  // `Response.error()` is a network error, status 0: copied, it would read as an empty 200.
  if (response.type === 'error') {
    return plainResponse(502, 'Bad Gateway')
  }
  if (response.headers.has('cache-control')) {
    return response
  }

  try {
    response.headers.set('Cache-Control', DEFAULT_CACHE_CONTROL)
    return response
  } catch {
    // `Response.redirect()` carries immutable headers.
    const copy = new Response(response.body, response)
    copy.headers.set('Cache-Control', DEFAULT_CACHE_CONTROL)
    return copy
  }
}

function plainResponse(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=UTF-8', 'Cache-Control': DEFAULT_CACHE_CONTROL },
  })
}

function resolvePort(explicit: number | undefined): number {
  const raw = explicit ?? process.env.PORT
  const port = typeof raw === 'number' ? raw : Number.parseInt(raw ?? '', 10)
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(
      'serveAmplify: no port to listen on. The Amplify launcher sets PORT; pass `port` to run the server elsewhere.',
    )
  }

  return port
}

// AWS owns process exit and its grace deadline, so this is best effort: stop
// accepting, let open requests finish, then stop the app, once per process.
function stopOnSigterm(server: Server, app: AmplifyAppLike): void {
  let stopping = false
  process.on('SIGTERM', () => {
    if (stopping) {
      return
    }
    stopping = true

    server.close(() => {
      void app.stop?.().catch((error: unknown) => {
        console.error('serveAmplify: app.stop() failed during shutdown.', error)
      })
    })
    server.closeIdleConnections()
  })
}
