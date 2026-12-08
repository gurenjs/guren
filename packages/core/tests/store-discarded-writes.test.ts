import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { DrizzleAdapter, Model, type ORMAdapterAdvanced } from '../src/index'
import { DatabaseOAuthStateStore } from '../src/oauth-state-store'
import { DatabaseSessionStore } from '../src/session-store'

// The stores discard the result of these writes, so they ask for no RETURNING.

const discardSessions = sqliteTable('discard_sessions', {
  id: text('id').primaryKey(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
})

const discardOAuthStates = sqliteTable('discard_oauth_states', {
  stateHash: text('state_hash').primaryKey(),
  provider: text('provider').notNull(),
  redirectTo: text('redirect_to'),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  binding: text('binding'),
})

describe('database stores writing without RETURNING', () => {
  let sqlite: Database
  let statements: string[]

  beforeEach(() => {
    sqlite = new Database(':memory:')
    sqlite.exec(`
      CREATE TABLE discard_sessions (id text primary key, data text not null, expires_at integer not null);
      CREATE TABLE discard_oauth_states (
        state_hash text primary key, provider text not null, redirect_to text, expires_at integer not null, binding text
      );
    `)
    statements = []
    DrizzleAdapter.configure(drizzle({ client: sqlite, logger: { logQuery: (query) => void statements.push(query) } }) as never)
  })

  afterEach(() => {
    sqlite.close()
  })

  function writes(): string[] {
    return statements.filter((query) => /^(update|delete)/.test(query))
  }

  test('should touch, destroy and prune sessions without RETURNING', async () => {
    const store = new DatabaseSessionStore(discardSessions)
    await store.write('kept', { userId: 1 }, 60)
    await store.write('gone', { userId: 2 }, 60)
    await store.write('stale', { userId: 3 }, -60)
    statements.length = 0

    await store.touch('kept', 120)
    await store.destroy('gone')
    await store.deleteExpired()

    expect(writes()).toHaveLength(3)
    expect(writes().some((query) => query.includes('returning'))).toBe(false)
    expect(sqlite.query('SELECT id FROM discard_sessions').all()).toEqual([{ id: 'kept' }])
  })

  test('should delete an expired session it reads without RETURNING', async () => {
    const store = new DatabaseSessionStore(discardSessions)
    await store.write('stale', {}, -60)
    statements.length = 0

    expect(await store.read('stale')).toBeUndefined()

    expect(writes()).toEqual(['delete from "discard_sessions" where (("discard_sessions"."id" = ?) and ("discard_sessions"."expires_at" = ?))'])
  })

  test('should prune OAuth states without RETURNING and keep RETURNING where consume() reads the result', async () => {
    const store = new DatabaseOAuthStateStore(discardOAuthStates)
    await store.store('live', { provider: 'github', expiresAt: new Date(Date.now() + 60_000) })
    await store.store('stale', { provider: 'github', expiresAt: new Date(Date.now() - 60_000) })
    statements.length = 0

    await store.deleteExpired()
    expect(writes()).toHaveLength(1)
    expect(writes()[0]).not.toContain('returning')

    statements.length = 0
    expect(await store.consume('live')).toMatchObject({ provider: 'github' })
    expect(writes()).toHaveLength(1)
    expect(writes()[0]).toContain('returning')
  })

  test('should fall back to a plain delete on an adapter that cannot count rows', async () => {
    const store = new DatabaseSessionStore(discardSessions)
    await store.write('stale', {}, -60)

    const base = DrizzleAdapter as ORMAdapterAdvanced
    const rowAdapter: ORMAdapterAdvanced = {
      findMany: base.findMany,
      findUnique: base.findUnique,
      create: base.create,
      update: base.update,
      delete: base.delete,
      updateAdvanced: base.updateAdvanced,
      deleteAdvanced: base.deleteAdvanced,
    }
    const previous = Model.getAdapter()
    Model.useAdapter(rowAdapter)
    try {
      await store.deleteExpired()
    } finally {
      Model.useAdapter(previous)
    }

    expect(sqlite.query('SELECT COUNT(*) AS n FROM discard_sessions').get()).toEqual({ n: 0 })
  })
})
