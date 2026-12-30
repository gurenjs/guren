import type { MiddlewareHandler, Hono } from 'hono'
import type { Router } from 'hono/router'
import { RegExpRouter } from 'hono/router/reg-exp-router'
import { SmartRouter } from 'hono/router/smart-router'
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

type RoutePath = { method: string; path: string }

/** What Hono throws at the first request to an app with these routes, or `undefined` when it serves them. */
function routingError(routes: ReadonlyArray<RoutePath>, routers: Router<undefined>[]): unknown {
  try {
    const router = new SmartRouter<undefined>({ routers })
    for (const { method, path } of routes) router.add(method, path, undefined)
    router.match('GET', '/')
    return undefined
  } catch (error) {
    return error
  }
}

/**
 * Refuse a path Hono cannot route. Hono takes any string and compiles it at the first request,
 * where one bad path (`/files/*\/:name?` since Hono 5) fails every route of the app.
 *
 * The routes go through the same routers as `new Hono()`, in the same order. `TrieRouter` alone
 * is stricter: it refuses `/items/:id{[0-9]+}/c++`, which `RegExpRouter` serves.
 */
export function assertRoutablePaths(routes: ReadonlyArray<RoutePath>): void {
  const honoRouters = () => [new RegExpRouter<undefined>(), new TrieRouter<undefined>()]
  if (routingError(routes, honoRouters()) === undefined) return

  // A path that fails alone is the culprit. When none does, the routes together
  // send Hono to TrieRouter, and the culprit is the path that one refuses.
  for (const routers of [honoRouters, () => [new TrieRouter<undefined>()]]) {
    for (const route of routes) {
      const cause = routingError([route], routers())
      if (cause === undefined) continue
      const reason = /\*\/:[^/]*\?/u.test(route.path)
        ? 'an optional parameter cannot follow a wildcard. Register the two paths apart, '
          + 'or take the rest of the path with a constrained parameter such as /files/:path{.+}'
        : cause instanceof Error ? cause.message : String(cause)
      throw new Error(`Hono cannot route ${route.method} ${route.path}: ${reason}.`, { cause })
    }
  }
}
