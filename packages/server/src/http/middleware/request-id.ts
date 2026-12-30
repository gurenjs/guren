import type { MiddlewareHandler } from 'hono'

/** Exposes the incoming or generated request ID as `c.get('requestId')`. */
export function requestIdMiddleware(): MiddlewareHandler<{ Variables: { requestId: string } }> {
  return async (c, next) => {
    const requestId = c.req.header('x-request-id') ?? crypto.randomUUID()
    c.set('requestId', requestId)
    await next()
    c.header('X-Request-ID', requestId)
  }
}
