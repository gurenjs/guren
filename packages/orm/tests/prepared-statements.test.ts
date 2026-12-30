import { describe, expect, it } from 'bun:test'
import { withPreparedStatements } from '../src/prepared-statements'

type Sent = { query: string; prepare: boolean | undefined }

function fakeClient() {
  const sent: Sent[] = []
  const scope = {
    unsafe(query: string, _parameters?: unknown[], options?: { prepare?: boolean }) {
      sent.push({ query, prepare: options?.prepare })
      return Promise.resolve([])
    },
    savepoint: (callback: (scope: object) => unknown) => callback(scope),
  }
  const client = Object.assign((query: string) => `tagged ${query}`, scope, {
    options: { parsers: {} },
    begin: (...args: unknown[]) => (args.at(-1) as (scope: object) => unknown)(scope),
  })
  return { client, sent }
}

const DRIZZLE = { prepare: false }

describe('withPreparedStatements', () => {
  it('names a query that has parameters and leaves one without as it was sent', async () => {
    const { client, sent } = fakeClient()
    const prepared = withPreparedStatements(client)

    await prepared.unsafe('select $1', [1], DRIZZLE)
    await prepared.unsafe('select 1', [], DRIZZLE)

    expect(sent).toEqual([
      { query: 'select $1', prepare: true },
      { query: 'select 1', prepare: false },
    ])
  })

  it('leaves a query with many parameters unnamed', async () => {
    const { client, sent } = fakeClient()
    const parameters = Array.from({ length: 33 }, (_, index) => index)
    const prepared = withPreparedStatements(client)

    await prepared.unsafe('in 32', parameters.slice(1), DRIZZLE)
    await prepared.unsafe('in 33', parameters, DRIZZLE)

    expect(sent.map((query) => query.prepare)).toEqual([true, false])
  })

  it('stops naming new queries at the bound and keeps the named ones', async () => {
    const { client, sent } = fakeClient()
    const prepared = withPreparedStatements(client)

    for (let index = 0; index < 501; index++) await prepared.unsafe(`select $1 -- ${index}`, [1], DRIZZLE)
    await prepared.unsafe('select $1 -- 0', [1], DRIZZLE)

    expect(sent.slice(-3).map((query) => query.prepare)).toEqual([true, false, true])
  })

  it('names the queries of a transaction and of a savepoint inside it', async () => {
    const { client, sent } = fakeClient()
    type Scope = { unsafe: typeof client.unsafe; savepoint(callback: (scope: Scope) => unknown): unknown }

    await withPreparedStatements(client).begin('isolation level serializable', async (outer: Scope) => {
      await outer.unsafe('outer $1', [1], DRIZZLE)
      await outer.savepoint((inner) => inner.unsafe('inner $1', [1], DRIZZLE))
    })

    expect(sent).toEqual([
      { query: 'outer $1', prepare: true },
      { query: 'inner $1', prepare: true },
    ])
  })

  it('is still the client otherwise', () => {
    const { client } = fakeClient()
    const prepared = withPreparedStatements(client)

    expect(prepared('query')).toBe('tagged query')
    expect(prepared.options).toBe(client.options)
  })
})
