import { Model, type PlainObject } from '@guren/orm'
import type { ApiToken, ApiTokenStore } from '@guren/server'
import { decodeJsonColumn, deleteDiscardingResult, toColumnValue, toDate, toOptionalExpiry } from './store-utils.js'

export interface DatabaseApiTokenStoreOptions {
  /**
   * How the `abilities` column stores the ability list: `'json'` (default)
   * passes the array through for a JSON-capable column (pg `jsonb`/`json`,
   * sqlite `text(..., { mode: 'json' })`); `'text'` serializes to a JSON string.
   * Reads accept both.
   * @default 'json'
   */
  abilitiesMode?: 'json' | 'text'
}

/**
 * Database-backed API token store built on the Guren ORM. Pass the Drizzle table
 * for your `api_tokens` schema; column property names must match the {@link ApiToken}
 * fields, and each timestamp is written as its column declares (timestamp mode,
 * text as ISO, integer as epoch ms). Configure the ORM before use.
 * @example `new DatabaseApiTokenStore(apiTokens)`
 */
export class DatabaseApiTokenStore implements ApiTokenStore {
  private readonly model: typeof Model
  private readonly table: unknown
  private readonly abilitiesMode: 'json' | 'text'

  constructor(table: unknown, options: DatabaseApiTokenStoreOptions = {}) {
    this.table = table
    this.abilitiesMode = options.abilitiesMode ?? 'json'
    this.model = class ApiTokenModel extends Model {
      static override table = table
    }
  }

  async store(token: ApiToken): Promise<void> {
    await this.model.forceCreate({
      ...token,
      abilities:
        this.abilitiesMode === 'text' ? JSON.stringify(token.abilities) : token.abilities,
      lastUsedAt: this.timestamp('lastUsedAt', token.lastUsedAt),
      expiresAt: this.timestamp('expiresAt', token.expiresAt),
      createdAt: this.timestamp('createdAt', token.createdAt),
    })
  }

  async findByHashedToken(hashedToken: string): Promise<ApiToken | null> {
    const record = await this.model.where({ hashedToken }).first()
    return record ? this.deserialize(record) : null
  }

  async findByUserId(userId: string | number): Promise<ApiToken[]> {
    const records = await this.model.where({ userId }).get()
    return records.map((record) => this.deserialize(record))
  }

  async delete(id: string): Promise<void> {
    await deleteDiscardingResult(this.model, this.model.where({ id }))
  }

  async deleteForUser(userId: string | number): Promise<void> {
    await deleteDiscardingResult(this.model, this.model.where({ userId }))
  }

  async updateLastUsed(id: string, timestamp: Date): Promise<void> {
    await this.model.forceUpdate({ id }, { lastUsedAt: this.timestamp('lastUsedAt', timestamp) })
  }

  /**
   * Delete tokens whose expiration has passed. `verifyApiToken` already rejects
   * them; this only keeps the table small.
   */
  async deleteExpired(now: Date = new Date()): Promise<void> {
    await deleteDiscardingResult(this.model, this.model.where('expiresAt', '<', this.timestamp('expiresAt', now)))
  }

  private timestamp(field: 'lastUsedAt' | 'expiresAt' | 'createdAt', value: Date | null) {
    return toColumnValue(this.table, field, value)
  }

  // Not replaceable with `static casts`: cast-based writes would fight drizzle
  // column modes (Date → ISO string breaks timestamp columns; json-stringify
  // double-encodes jsonb).
  private deserialize(record: PlainObject): ApiToken {
    const abilities = decodeJsonColumn<unknown>(record.abilities, [])
    return {
      id: String(record.id),
      name: String(record.name),
      hashedToken: String(record.hashedToken),
      userId:
        typeof record.userId === 'bigint' ? record.userId.toString() : (record.userId as string | number),
      // Deny-by-default on corrupt text, and on anything that is not a list of
      // strings: `tokenCan` would otherwise run `String.prototype.includes`, so
      // a stored `'"*"'` would grant every ability.
      abilities: Array.isArray(abilities)
        ? abilities.filter((ability): ability is string => typeof ability === 'string')
        : [],
      lastUsedAt: toDate(record.lastUsedAt),
      // Null means "never expires" (`verifyApiToken` skips its expiry check), so
      // an unparseable value must not degrade to it.
      expiresAt: toOptionalExpiry(record.expiresAt),
      createdAt: toDate(record.createdAt) ?? new Date(0),
    }
  }
}
