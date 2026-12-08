import { Model, type ORMAdapterAdvanced, type PlainObject } from '@guren/orm'
import type { SessionData, StoredSession, SessionStore } from '@guren/server'
import {
  decodeJsonColumn,
  deleteDiscardingResult,
  forceUpdateDiscardingResult,
  isExpired,
  toColumnValue,
  toDate,
} from './store-utils.js'

/** The slice of a drizzle database `upsert()` builds on; MySQL's insert has no `onConflictDoUpdate`. */
interface UpsertDatabase {
  insert(table: unknown): {
    values(row: PlainObject): {
      onConflictDoUpdate?(config: { target: unknown; set: PlainObject }): PromiseLike<unknown>
    }
  }
}

export interface DatabaseSessionStoreOptions {
  /**
   * How the `data` column stores the serialized session: `'json'` (default)
   * passes the object through for a JSON-capable column (pg `jsonb`/`json`,
   * sqlite `text(..., { mode: 'json' })`); `'text'` serializes to a JSON string.
   * Reads accept both.
   * @default 'json'
   */
  dataMode?: 'json' | 'text'
}

/**
 * Database-backed session store built on the Guren ORM, the serverless default
 * (no Redis on Lambda, Vercel, or Workers; reads are strongly consistent). Column
 * property names of the `sessions` table must be `id` (text primary key), `data`,
 * and `expiresAt`, written as its column declares (timestamp mode, text or integer).
 * Values must be JSON-serializable, unlike `MemorySessionStore`: Dates return as ISO strings, `undefined` drops, `bigint` throws.
 */
export class DatabaseSessionStore implements SessionStore {
  private readonly model: typeof Model
  private readonly table: unknown
  private readonly dataMode: 'json' | 'text'

  constructor(table: unknown, options: DatabaseSessionStoreOptions = {}) {
    this.table = table
    this.dataMode = options.dataMode ?? 'json'
    this.model = class SessionModel extends Model {
      static override table = table
    }
  }

  async read(id: string): Promise<SessionData | undefined> {
    return (await this.readEntry(id))?.data
  }

  /** The session and its row's expiry from one SELECT, which lets the middleware skip `touch` early in the lifetime. */
  async readEntry(id: string): Promise<StoredSession | undefined> {
    const record = await this.model.where({ id }).first()
    if (!record) {
      return undefined
    }

    const expiresAt = toDate(record.expiresAt)
    if (expiresAt === null || isExpired(expiresAt)) {
      // Only the observed row version, so a concurrent request that just
      // refreshed this id does not lose its fresh session.
      await deleteDiscardingResult(this.model, this.model.where({ id, expiresAt: record.expiresAt }))
      return undefined
    }

    return { data: this.deserialize(record), expiresAt }
  }

  async write(id: string, data: SessionData, ttlSeconds: number): Promise<void> {
    const payload = {
      data: this.dataMode === 'text' ? JSON.stringify(data) : data,
      expiresAt: this.expiryDate(ttlSeconds),
    }

    if (await this.upsert(id, payload)) {
      return
    }

    const existing = await this.model.where({ id }).first()
    if (existing) {
      await this.model.forceUpdate({ id }, payload)
      return
    }

    try {
      await this.model.forceCreate({ id, ...payload })
    } catch (error) {
      // Only a lost concurrent-create race leaves the row present; any other
      // insert failure must propagate rather than "succeed" via a zero-row
      // update. Dialect error shapes are not normalized, so existence is the
      // portable discriminator.
      const nowExists = await this.model.where({ id }).first()
      if (!nowExists) {
        throw error
      }
      await this.model.forceUpdate({ id }, payload)
    }
  }

  async destroy(id: string): Promise<void> {
    await deleteDiscardingResult(this.model, this.model.where({ id }))
  }

  /**
   * Refresh an existing session's TTL with one conditional UPDATE. Missing and
   * already-expired rows are left untouched, never resurrected, per the
   * `SessionStore.touch` contract.
   */
  async touch(id: string, ttlSeconds: number): Promise<void> {
    const live = this.model.where({ id }).where('expiresAt', '>', this.expiresAt(new Date()))
    await forceUpdateDiscardingResult(this.model, live, { expiresAt: this.expiryDate(ttlSeconds) })
  }

  /**
   * Delete sessions whose expiration has passed. `read` already treats them as
   * missing; this only keeps the table small.
   */
  async deleteExpired(now: Date = new Date()): Promise<void> {
    await deleteDiscardingResult(this.model, this.model.where('expiresAt', '<=', this.expiresAt(now)))
  }

  /**
   * One `INSERT … ON CONFLICT (id) DO UPDATE`, on Postgres and SQLite/D1 when
   * `id` is the column's own primary key; false sends `write()` to its read-then-write
   * path. MySQL stays there: `ON DUPLICATE KEY UPDATE` also fires on any other
   * unique key the app's table has, and would overwrite that row instead of failing.
   */
  private async upsert(id: string, payload: PlainObject): Promise<boolean> {
    const idColumn = (this.table as Record<string, { primary?: unknown } | undefined>).id
    if (idColumn?.primary !== true) return false

    const adapter = this.model.getAdapter() as ORMAdapterAdvanced
    const db = adapter.executor?.() as UpsertDatabase | undefined
    if (typeof db?.insert !== 'function' || typeof adapter.queueExecution !== 'function') return false

    const insert = db.insert(this.table).values({ id, ...payload })
    if (typeof insert.onConflictDoUpdate !== 'function') return false

    await adapter.queueExecution(insert.onConflictDoUpdate({ target: idColumn, set: payload }))
    return true
  }

  private deserialize(record: PlainObject): SessionData {
    return decodeJsonColumn<SessionData>(record.data, {})
  }

  private expiryDate(ttlSeconds: number) {
    return this.expiresAt(new Date(Date.now() + ttlSeconds * 1000))
  }

  private expiresAt(value: Date) {
    return toColumnValue(this.table, 'expiresAt', value)
  }
}
