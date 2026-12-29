import type { MiddlewareHandler, Hono } from 'hono'
import { TrieRouter } from 'hono/router/trie-router'

/**
 * Mounts a route with a dynamic HTTP method string. Hono's `app.on()` overloads
 * expect literal method types, so this helper holds the one narrowing cast.
 */
export function mountRoute(
  app: Hono,
  method: string,
  path: string,
  ...handlers: MiddlewareHandler[]
): void {
  type OnFn = (method: string, path: string, ...handlers: MiddlewareHandler[]) => unknown
  ;(app.on as OnFn)(method, path, ...handlers)
}

/**
 * Refuse a path Hono cannot route. Hono takes any string and compiles it at the first request,
 * where one bad path (`/files/*\/:name?` since Hono 5) fails every route of the app with "Fatal
 * error". `TrieRouter` is the router Hono falls back to last, so what its `add()` refuses, Hono does.
 */
export function assertRoutablePaths(routes: ReadonlyArray<{ method: string; path: string }>): void {
  const router = new TrieRouter<undefined>()
  for (const { method, path } of routes) {
    try {
      router.add(method, path, undefined)
    } catch (error) {
      const reason = /\*\/:[^/]*\?/u.test(path)
        ? 'an optional parameter cannot follow a wildcard. Register the two paths apart, '
          + 'or take the rest of the path with a constrained parameter such as /files/:path{.+}'
        : error instanceof Error ? error.message : String(error)
      throw new Error(`Hono cannot route ${method} ${path}: ${reason}.`, { cause: error })
    }
  }
}
