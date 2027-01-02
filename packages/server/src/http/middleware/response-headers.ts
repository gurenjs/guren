import type { Context } from 'hono'

export type ResponseHeader = readonly [string, string]

/**
 * Sets each header unless the response already carries it. Use this rather than
 * `ctx.header()` for headers that must reach *every* response: prepared headers
 * are dropped by a handler returning a raw `new Response(...)`, which is every
 * asset response the framework serves. First writer wins, so anything registered
 * closer to the handler still overrides these.
 */
export function applyResponseHeaders(ctx: Context, headers: readonly ResponseHeader[]): void {
  const response = ctx.res

  try {
    const current = response.headers
    const occupied = mayCarryMoreThanContentType(current)
    for (const [name, value] of headers) {
      if (!occupied || !current.has(name)) current.set(name, value)
    }
    return
  } catch (error) {
    // A Response from fetch() or Response.redirect() carries immutable headers
    // on Node and Workers (Bun allows the write).
    if (!isImmutableHeadersError(error)) throw error
  }

  // Passing `response.body` through hands the same ReadableStream to the
  // replacement, leaving streamed and file-backed bodies untouched. Re-checking
  // `has` keeps this correct whether or not writes landed before the throw.
  const merged = new Headers(response.headers)
  for (const [name, value] of headers) {
    if (!merged.has(name)) merged.set(name, value)
  }
  ctx.res = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: merged,
  })
}

/**
 * False for the usual response, whose headers need no lookup each before they are written: no caller of
 * {@link applyResponseHeaders} passes `Content-Type` or one name twice. Always true off Bun, which alone has `count`.
 */
function mayCarryMoreThanContentType(headers: Headers): boolean {
  return headers.count !== 0 && !(headers.count === 1 && headers.has('Content-Type'))
}

/**
 * `response` with the headers staged through `ctx.header()`, which Hono drops from a raw one. Its own win.
 * A 2xx response stays the same object: rebuilding turns a text body into a stream, at several times the cost.
 * The rest are rebuilt, and so is a bodyless one the app may return for every request (see `ownResponse`).
 */
export function withStagedHeaders(ctx: Context, response: Response): Response {
  // By status, not `response.body === null`: reading `body` alone makes the stream.
  const target = mayCarryBody(response.status) && hasWritableHeaders(response)
    ? ownResponse(response)
    : new Response(response.body, response)

  // The status argument keeps a staged `ctx.status()` out of a response nobody reads.
  const stagedHeaders = ctx.newResponse(null, 200).headers
  if (stagedHeaders.count === 0) return target
  const staged: ResponseHeader[] = []
  stagedHeaders.forEach((value, name) => { staged.push([name, value]) })
  if (staged.length === 0) return target

  // Staged cookies go first, so the response's own win a shared name. `ctx.text()` and the
  // like have already copied the staged ones, and a second copy would send each twice.
  const cookies = target.headers.getSetCookie()
  const stagedCookies = staged.filter(([name, value]) => name === 'set-cookie' && !cookies.includes(value))
  if (stagedCookies.length > 0) {
    target.headers.delete('Set-Cookie')
    for (const value of [...stagedCookies.map(([, value]) => value), ...cookies]) target.headers.append('Set-Cookie', value)
  }
  for (const [name, value] of staged) {
    if (name !== 'set-cookie' && !target.headers.has(name)) target.headers.set(name, value)
  }
  return target
}

/** The headers each response had when a route first returned it. Bun only. */
const headersWhenReturned = new WeakMap<Response, Headers>()
/** Stands for "it had none", without a copy per response. Never written to. */
const NO_HEADERS = new Headers()

/**
 * A response only this request writes to. A bodyless one can be a constant the app returns every time,
 * and one user's cookie written to it would reach the next. One with a body can be sent only once.
 */
function ownResponse(response: Response): Response {
  if (typeof Bun === 'undefined') return response.body === null ? new Response(null, response) : response

  // On Bun, reading `body` of a fresh text response is the cost this file avoids, so it is
  // read only for a response seen before, which is then copied as it was the first time.
  // A content type stands for a body, which spares JSON and HTML the bookkeeping.
  const isBare = response.headers.count === 0
  if (!isBare && response.headers.has('Content-Type')) return response
  const headers = headersWhenReturned.get(response)
  if (headers === undefined) {
    headersWhenReturned.set(response, isBare ? NO_HEADERS : new Headers(response.headers))
    return response
  }
  if (response.body !== null) return response
  return new Response(null, { status: response.status, statusText: response.statusText, headers })
}

function mayCarryBody(status: number): boolean {
  return status >= 200 && status < 300 && status !== 204 && status !== 205
}

/** False for a `fetch()` response off Bun: deleting even an absent header throws on immutable ones. */
function hasWritableHeaders(response: Response): boolean {
  try {
    response.headers.delete('X-Guren-Writable')
    return true
  } catch {
    return false
  }
}

function isImmutableHeadersError(error: unknown): boolean {
  return error instanceof TypeError && /immutable/i.test(error.message)
}
