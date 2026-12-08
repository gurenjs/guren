import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { DrizzleAdapter } from '../src/index'
import { DatabaseSessionStore } from '../src/session-store'

const baseColumns = {
  id: text('id').primaryKey(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
}

const sessions = sqliteTable('sessions', {
  ...baseColumns,
  data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
})

// Same shape but with a plain text data column (no drizzle json mode).
const sessionsText = sqliteTable('sessions_text', {
  ...baseColumns,
  data: text('data').notNull(),
})

// The SQLite scaffold's timestamp shape: `text('expires_at')` holding an ISO string.
const sessionsIso = sqliteTable('sessions_iso', {
  id: text('id').primaryKey(),
  expiresAt: text('expires_at').notNull(),
  data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
})

describe('DatabaseSessionStore', () => {
  let sqlite: Database
  let store: DatabaseSessionStore

  beforeEach(() => {
    sqlite = new Database(':memory:')
    for (const [tableName, expiryType] of [
      ['sessions', 'integer'],
      ['sessions_text', 'integer'],
      ['sessions_iso', 'text'],
    ]) {
      sqlite.exec(`
        CREATE TABLE ${tableName} (
          id text primary key,
          data text not null,
          expires_at ${expiryType} not null
        );
      `)
    }
    DrizzleAdapter.configure(drizzle({ client: sqlite }) as never)
    store = new DatabaseSessionStore(sessions)
  })

  afterEach(() => {
    sqlite.close()
  })

  test('should return undefined for a session that does not exist', async () => {
    expect(await store.read('missing')).toBeUndefined()
  })

  test('should round-trip session data through write and read', async () => {
    await store.write('abc', { userId: 7, flash: { new: {}, old: {} } }, 60)

    const data = await store.read('abc')

    expect(data).toEqual({ userId: 7, flash: { new: {}, old: {} } })
  })

  test('should overwrite existing session data on subsequent writes', async () => {
    await store.write('abc', { count: 1 }, 60)
    await store.write('abc', { count: 2 }, 60)

    expect(await store.read('abc')).toEqual({ count: 2 })

    const rows = sqlite.query("SELECT COUNT(*) as count FROM sessions").get() as { count: number }
    expect(rows.count).toBe(1)
  })

  test('should treat expired sessions as missing and delete the row', async () => {
    await store.write('abc', { userId: 7 }, -10)

    expect(await store.read('abc')).toBeUndefined()

    const rows = sqlite.query("SELECT COUNT(*) as count FROM sessions").get() as { count: number }
    expect(rows.count).toBe(0)
  })

  test('should destroy a session', async () => {
    await store.write('abc', { userId: 7 }, 60)
    await store.destroy('abc')

    expect(await store.read('abc')).toBeUndefined()
  })

  test('should treat repeated destroy calls as safe', async () => {
    await store.destroy('abc')
    await store.destroy('abc')
  })

  test('should refresh the TTL via touch without rewriting data', async () => {
    await store.write('abc', { userId: 7 }, 1)

    await store.touch('abc', 3600)

    const row = sqlite.query("SELECT expires_at FROM sessions WHERE id = 'abc'").get() as {
      expires_at: number
    }
    expect(row.expires_at).toBeGreaterThan(Date.now() + 3000_000)
    expect(await store.read('abc')).toEqual({ userId: 7 })
  })

  test('should never resurrect a missing session via touch', async () => {
    await store.touch('ghost', 3600)

    expect(await store.read('ghost')).toBeUndefined()
    const rows = sqlite.query('SELECT COUNT(*) as count FROM sessions').get() as { count: number }
    expect(rows.count).toBe(0)
  })

  test('should never refresh an expired-but-unswept row via touch', async () => {
    const expired = Date.now() - 60_000
    sqlite.exec(`INSERT INTO sessions (id, data, expires_at) VALUES ('stale', '{}', ${expired})`)

    await store.touch('stale', 3600)

    const row = sqlite.query("SELECT expires_at FROM sessions WHERE id = 'stale'").get() as {
      expires_at: number
    }
    expect(row.expires_at).toBe(expired)
    expect(await store.read('stale')).toBeUndefined()
  })

  test('should delete only expired rows in deleteExpired', async () => {
    await store.write('live', { userId: 1 }, 3600)
    await store.write('dead', { userId: 2 }, -10)

    await store.deleteExpired()

    expect(await store.read('live')).toEqual({ userId: 1 })
    const rows = sqlite.query("SELECT COUNT(*) as count FROM sessions").get() as { count: number }
    expect(rows.count).toBe(1)
  })

  test('should support plain text data columns via dataMode text', async () => {
    const textStore = new DatabaseSessionStore(sessionsText, { dataMode: 'text' })

    await textStore.write('abc', { nested: { value: true } }, 60)

    expect(await textStore.read('abc')).toEqual({ nested: { value: true } })

    const row = sqlite.query("SELECT data FROM sessions_text WHERE id = 'abc'").get() as { data: string }
    expect(typeof row.data).toBe('string')
  })

  test('should treat a numeric-string expiry (pg bigint shape) correctly', async () => {
    sqlite.exec('CREATE TABLE sessions_str (id text primary key, data text not null, expires_at text not null)')
    const sessionsStr = sqliteTable('sessions_str', {
      id: text('id').primaryKey(),
      data: text('data').notNull(),
      expiresAt: text('expires_at').notNull(),
    })
    const strStore = new DatabaseSessionStore(sessionsStr, { dataMode: 'text' })

    sqlite.exec(
      `INSERT INTO sessions_str (id, data, expires_at) VALUES ('live', '{"a":1}', '${Date.now() + 60_000}'), ('dead', '{}', '${Date.now() - 60_000}')`,
    )

    expect(await strStore.read('live')).toEqual({ a: 1 })
    expect(await strStore.read('dead')).toBeUndefined()
  })

  test('should treat an unparseable expiry as expired (fail closed)', async () => {
    sqlite.exec(
      "INSERT INTO sessions (id, data, expires_at) VALUES ('garbled', '{}', 'not-a-date')",
    )

    expect(await store.read('garbled')).toBeUndefined()
  })

  test('should delete rows expiring exactly at the cleanup boundary', async () => {
    // Inserted directly: `write()` reads its own clock, so its expiry drifts past the boundary.
    const boundary = new Date()
    sqlite.exec(
      `INSERT INTO sessions (id, data, expires_at) VALUES ('edge', '{}', ${boundary.getTime()}), ('later', '{}', ${boundary.getTime() + 1})`,
    )

    await store.deleteExpired(boundary)

    expect(sqlite.query('SELECT id FROM sessions').all()).toEqual([{ id: 'later' }])
  })

  test('should rethrow create failures that are not concurrent-create races', async () => {
    sqlite.exec(
      "CREATE TABLE sessions_checked (id text primary key CHECK (id != 'forbidden'), data text not null, expires_at integer not null)",
    )
    const sessionsChecked = sqliteTable('sessions_checked', {
      ...baseColumns,
      data: text('data').notNull(),
    })
    const checkedStore = new DatabaseSessionStore(sessionsChecked, { dataMode: 'text' })

    await expect(checkedStore.write('forbidden', {}, 60)).rejects.toThrow()

    const rows = sqlite.query('SELECT COUNT(*) as count FROM sessions_checked').get() as { count: number }
    expect(rows.count).toBe(0)
  })

  test('should return empty session data for a corrupt text payload', async () => {
    const textStore = new DatabaseSessionStore(sessionsText, { dataMode: 'text' })
    sqlite.exec(
      "INSERT INTO sessions_text (id, data, expires_at) VALUES ('bad', 'not-json', " +
        `${Date.now() + 60_000})`,
    )

    expect(await textStore.read('bad')).toEqual({})
  })

  test('should write an ISO string to a text expiry column and compare against it', async () => {
    const isoStore = new DatabaseSessionStore(sessionsIso)
    const before = Date.now()

    await isoStore.write('iso-1', { userId: 7 }, 60)

    const raw = sqlite.query('SELECT expires_at FROM sessions_iso WHERE id = ?').get('iso-1') as {
      expires_at: unknown
    }
    expect(typeof raw.expires_at).toBe('string')
    expect(Date.parse(raw.expires_at as string)).toBeGreaterThanOrEqual(before + 60_000)
    expect(await isoStore.read('iso-1')).toEqual({ userId: 7 })

    await isoStore.touch('iso-1', 3600)
    const touched = sqlite.query('SELECT expires_at FROM sessions_iso WHERE id = ?').get('iso-1') as {
      expires_at: string
    }
    expect(Date.parse(touched.expires_at)).toBeGreaterThanOrEqual(before + 3_600_000)

    await isoStore.write('iso-expired', { userId: 8 }, -60)
    await isoStore.deleteExpired()
    expect(sqlite.query('SELECT id FROM sessions_iso').all()).toEqual([{ id: 'iso-1' }])
  })
})

describe('DatabaseSessionStore write statements', () => {
  const upsertSessions = sqliteTable('upsert_sessions', {
    ...baseColumns,
    data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  })
  const upsertSessionsText = sqliteTable('upsert_sessions_text', {
    ...baseColumns,
    data: text('data').notNull(),
  })
  const upsertSessionsExtra = sqliteTable('upsert_sessions_extra', {
    ...baseColumns,
    data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    userId: integer('user_id'),
    createdAt: text('created_at').$defaultFn(() => 'created'),
    updatedAt: text('updated_at').$onUpdate(() => 'updated'),
  })
  const tableKeySessions = sqliteTable('table_key_sessions', {
    id: text('id').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  }, (t) => [primaryKey({ columns: [t.id] })])

  let sqlite: Database
  let statements: string[]

  beforeEach(() => {
    sqlite = new Database(':memory:')
    sqlite.exec(`
      CREATE TABLE upsert_sessions (id text primary key, data text not null, expires_at integer not null);
      CREATE TABLE upsert_sessions_text (id text primary key, data text not null, expires_at integer not null);
      CREATE TABLE upsert_sessions_extra (
        id text primary key, data text not null, expires_at integer not null,
        user_id integer, created_at text, updated_at text
      );
      CREATE TABLE table_key_sessions (id text not null, data text not null, expires_at integer not null, primary key (id));
    `)
    statements = []
    DrizzleAdapter.configure(drizzle({ client: sqlite, logger: { logQuery: (query) => statements.push(query) } }) as never)
  })

  afterEach(() => {
    sqlite.close()
  })

  async function statementsOf(write: () => Promise<void>): Promise<string[]> {
    statements.length = 0
    await write()
    return [...statements]
  }

  test('should insert a new session with one upsert statement', async () => {
    const store = new DatabaseSessionStore(upsertSessions)
    await store.write('warmup', {}, 60)

    const issued = await statementsOf(() => store.write('fresh', { userId: 1 }, 60))

    expect(issued).toHaveLength(1)
    expect(issued[0]).toContain('on conflict')
    expect(await store.read('fresh')).toEqual({ userId: 1 })
  })

  test('should overwrite an existing session with one statement', async () => {
    const store = new DatabaseSessionStore(upsertSessions)
    await store.write('abc', { count: 1 }, 60)

    const issued = await statementsOf(() => store.write('abc', { count: 2 }, 3600))

    expect(issued).toHaveLength(1)
    expect(await store.read('abc')).toEqual({ count: 2 })
    const row = sqlite.query("SELECT expires_at FROM upsert_sessions WHERE id = 'abc'").get() as { expires_at: number }
    expect(row.expires_at).toBeGreaterThan(Date.now() + 3000_000)
    const rows = sqlite.query('SELECT COUNT(*) as count FROM upsert_sessions').get() as { count: number }
    expect(rows.count).toBe(1)
  })

  test('should replace an expired-but-unswept row in place', async () => {
    const store = new DatabaseSessionStore(upsertSessions)
    await store.write('warmup', {}, 60)
    sqlite.exec(`INSERT INTO upsert_sessions (id, data, expires_at) VALUES ('stale', '{"old":true}', ${Date.now() - 60_000})`)

    const issued = await statementsOf(() => store.write('stale', { fresh: true }, 60))

    expect(issued).toHaveLength(1)
    expect(await store.read('stale')).toEqual({ fresh: true })
  })

  test('should leave one row holding one of two concurrent writes of a new id', async () => {
    const store = new DatabaseSessionStore(upsertSessions)

    await Promise.all([store.write('race', { r: 1 }, 60), store.write('race', { r: 2 }, 60)])

    const rows = sqlite.query("SELECT data FROM upsert_sessions WHERE id = 'race'").all() as Array<{ data: string }>
    expect(rows).toHaveLength(1)
    expect([{ r: 1 }, { r: 2 }]).toContainEqual(JSON.parse(rows[0].data))
  })

  test('should write a text data column in one statement', async () => {
    const store = new DatabaseSessionStore(upsertSessionsText, { dataMode: 'text' })
    await store.write('t', { a: 1 }, 60)

    const issued = await statementsOf(() => store.write('t', { a: [2, 'x'] }, 60))

    expect(issued).toHaveLength(1)
    const row = sqlite.query("SELECT data FROM upsert_sessions_text WHERE id = 't'").get() as { data: string }
    expect(row.data).toBe('{"a":[2,"x"]}')
  })

  test('should keep columns the store does not write and apply $onUpdate on overwrite', async () => {
    const store = new DatabaseSessionStore(upsertSessionsExtra)
    await store.write('e', { u: 1 }, 60)
    sqlite.exec("UPDATE upsert_sessions_extra SET user_id = 42, updated_at = 'before' WHERE id = 'e'")

    await store.write('e', { u: 2 }, 60)

    const row = sqlite.query("SELECT user_id, created_at, updated_at, data FROM upsert_sessions_extra WHERE id = 'e'").get()
    expect(row).toEqual({ user_id: 42, created_at: 'created', updated_at: 'updated', data: '{"u":2}' })
  })

  test('should fall back to read-then-write when id is not the column primary key', async () => {
    const store = new DatabaseSessionStore(tableKeySessions)
    await store.write('k', { a: 1 }, 60)

    const issued = await statementsOf(() => store.write('k', { a: 2 }, 60))

    expect(issued).toHaveLength(2)
    expect(issued.some((query) => query.includes('on conflict'))).toBe(false)
    expect(await store.read('k')).toEqual({ a: 2 })
  })
})

describe('DatabaseSessionStore readEntry', () => {
  const entryMs = sqliteTable('entry_sessions_ms', {
    id: text('id').primaryKey(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  })
  const entryIso = sqliteTable('entry_sessions_iso', {
    id: text('id').primaryKey(),
    expiresAt: text('expires_at').notNull(),
    data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  })
  const entryDigits = sqliteTable('entry_sessions_digits', {
    id: text('id').primaryKey(),
    expiresAt: text('expires_at').notNull(),
    data: text('data').notNull(),
  })

  let sqlite: Database
  let statements: string[]

  beforeEach(() => {
    sqlite = new Database(':memory:')
    sqlite.exec(`
      CREATE TABLE entry_sessions_ms (id text primary key, data text not null, expires_at integer not null);
      CREATE TABLE entry_sessions_iso (id text primary key, data text not null, expires_at text not null);
      CREATE TABLE entry_sessions_digits (id text primary key, data text not null, expires_at text not null);
    `)
    statements = []
    DrizzleAdapter.configure(drizzle({ client: sqlite, logger: { logQuery: (query) => statements.push(query) } }) as never)
  })

  afterEach(() => {
    sqlite.close()
  })

  test('should return the data and the row expiry from one statement', async () => {
    const store = new DatabaseSessionStore(entryMs)
    const expiresAt = Date.now() + 60_000
    sqlite.exec(`INSERT INTO entry_sessions_ms (id, data, expires_at) VALUES ('m', '{"userId":7}', ${expiresAt})`)
    statements.length = 0

    const entry = await store.readEntry('m')

    expect(statements).toHaveLength(1)
    expect(entry).toEqual({ data: { userId: 7 }, expiresAt: new Date(expiresAt) })
  })

  test('should read an ISO text expiry as a Date', async () => {
    const store = new DatabaseSessionStore(entryIso)
    const expiresAt = new Date(Date.now() + 60_000)
    sqlite.exec(`INSERT INTO entry_sessions_iso (id, data, expires_at) VALUES ('i', '{}', '${expiresAt.toISOString()}')`)

    expect((await store.readEntry('i'))?.expiresAt).toEqual(expiresAt)
  })

  test('should read a digit-string expiry as epoch milliseconds', async () => {
    const store = new DatabaseSessionStore(entryDigits, { dataMode: 'text' })
    const expiresAt = Date.now() + 60_000
    sqlite.exec(`INSERT INTO entry_sessions_digits (id, data, expires_at) VALUES ('d', '{"a":1}', '${expiresAt}')`)

    expect(await store.readEntry('d')).toEqual({ data: { a: 1 }, expiresAt: new Date(expiresAt) })
  })

  test('should treat an expired row as missing and delete it', async () => {
    const store = new DatabaseSessionStore(entryMs)
    sqlite.exec(`INSERT INTO entry_sessions_ms (id, data, expires_at) VALUES ('old', '{}', ${Date.now() - 1000})`)

    expect(await store.readEntry('old')).toBeUndefined()
    const rows = sqlite.query('SELECT COUNT(*) as count FROM entry_sessions_ms').get() as { count: number }
    expect(rows.count).toBe(0)
  })

  test('should set a full TTL on write whatever the previous expiry', async () => {
    const store = new DatabaseSessionStore(entryMs)
    await store.write('w', { n: 1 }, 7200)
    const before = Date.now()

    await store.write('w', { n: 2 }, 3600)

    const entry = await store.readEntry('w')
    expect(entry?.data).toEqual({ n: 2 })
    expect(entry!.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 3_600_000)
    expect(entry!.expiresAt.getTime()).toBeLessThan(before + 3_700_000)
  })
})
