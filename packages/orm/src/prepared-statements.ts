import type postgres from 'postgres'

type Client = ReturnType<typeof postgres>
type UnsafeOptions = NonNullable<Parameters<Client['unsafe']>[2]>

/**
 * Bounds on what a server connection holds: postgres keeps every named statement
 * until the connection closes, and an IN list or a bulk insert is a new text per
 * length. A query past either bound goes unnamed, as every query does without this.
 */
const MAX_STATEMENTS = 500
const MAX_PARAMETERS = 32

/**
 * The client with drizzle's queries sent as named prepared statements. Drizzle
 * runs a query builder's statement with `prepare: false`, and postgres-js then
 * waits for the server to describe the parameters before it sends them: two round
 * trips for each query with a parameter. A named statement pays the second one
 * once per connection.
 */
export function withPreparedStatements<TClient extends object>(client: TClient, seen = new Set<string>()): TClient {
  const prepares = (query: string, parameters: readonly unknown[]): boolean => {
    if (parameters.length === 0 || parameters.length > MAX_PARAMETERS) return false
    if (seen.has(query)) return true
    if (seen.size >= MAX_STATEMENTS) return false
    seen.add(query)
    return true
  }

  const unsafe = (query: string, parameters: unknown[] = [], options: UnsafeOptions = {}): unknown =>
    (client as unknown as Client).unsafe(
      query,
      parameters as Parameters<Client['unsafe']>[1],
      prepares(query, parameters) ? { ...options, prepare: true } : options,
    )

  return new Proxy(client, {
    get(target, key) {
      if (key === 'unsafe') return unsafe
      const value: unknown = Reflect.get(target, key)
      if (typeof value !== 'function') return value
      if (key !== 'begin' && key !== 'savepoint') return value.bind(target)
      // The scope's own client carries the statements a transaction runs.
      return (...args: unknown[]) => {
        const callback = args.pop() as (scope: object) => unknown
        return value.call(target, ...args, (scope: object) => callback(withPreparedStatements(scope, seen)))
      }
    },
  })
}
