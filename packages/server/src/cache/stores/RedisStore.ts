import { resolveLazyRedisClient } from '../../redis/lazy-client'
import type { CacheStore, RedisStoreOptions } from '../types'

/** ioredis-compatible client surface. */
interface RedisClient {
  get(key: string): Promise<string | null>
  set(key: string, value: string, mode?: string, duration?: number): Promise<unknown>
  setex(key: string, seconds: number, value: string): Promise<unknown>
  exists(...keys: string[]): Promise<number>
  del(...keys: string[]): Promise<number>
  incrby(key: string, increment: number): Promise<number>
  decrby(key: string, decrement: number): Promise<number>
  ttl(key: string): Promise<number>
  mget(...keys: string[]): Promise<(string | null)[]>
  keys(pattern: string): Promise<string[]>
  flushdb(): Promise<unknown>
  pipeline(): RedisPipeline
  sadd?(key: string, member: string): Promise<number>
  srem?(key: string, ...members: string[]): Promise<number>
  multi?(): RedisTransaction
}

interface RedisTransaction {
  smembers(key: string): this
  del(key: string): this
  /** One `[error, result]` pair per queued command; null when the transaction was aborted. */
  exec(): Promise<Array<[Error | null, unknown]> | null>
}

interface RedisPipeline {
  setex(key: string, seconds: number, value: string): this
  set(key: string, value: string): this
  exec(): Promise<unknown>
}

const SREM_CHUNK = 1000

/** Redis-backed cache store. */
export class RedisStore implements CacheStore {
  private readonly client: RedisClient
  private readonly prefix: string

  // Set only when the client has SADD, SREM and MULTI, so a tagged cache over a client
  // without them keeps its JSON lists rather than calling a command that is not there.
  readonly addToSet?: (key: string, member: string) => Promise<void>
  readonly removeFromSet?: (key: string, members: readonly string[]) => Promise<void>
  readonly drainSet?: (key: string) => Promise<string[]>

  constructor(options: RedisStoreOptions) {
    this.client = resolveLazyRedisClient(options.client, 'Redis cache store') as RedisClient
    this.prefix = options.prefix ?? 'cache:'

    const sadd = this.client?.sadd
    const srem = this.client?.srem
    const multi = this.client?.multi
    if (typeof sadd === 'function' && typeof srem === 'function' && typeof multi === 'function') {
      this.addToSet = async (key, member) => { await sadd.call(this.client, this.prefixKey(key), member) }
      this.removeFromSet = async (key, members) => {
        // SREM with no member is an error; chunks bound the argument list and each removal stands alone.
        for (let start = 0; start < members.length; start += SREM_CHUNK) {
          await srem.call(this.client, this.prefixKey(key), ...members.slice(start, start + SREM_CHUNK))
        }
      }
      this.drainSet = (key) => this.drain(multi.call(this.client), this.prefixKey(key))
    }
  }

  private async drain(transaction: RedisTransaction, key: string): Promise<string[]> {
    const replies = await transaction.smembers(key).del(key).exec()
    if (!replies) throw new Error(`Redis cache store: the transaction draining ${key} was aborted.`)
    const [error, members] = replies[0] ?? [new Error(`Redis cache store: no reply draining ${key}.`), null]
    if (error) throw error
    const deleteError = replies[1]?.[0]
    if (deleteError) throw deleteError
    return Array.isArray(members) ? members.filter((member): member is string => typeof member === 'string') : []
  }

  private prefixKey(key: string): string {
    return `${this.prefix}${key}`
  }

  private serialize<T>(value: T): string {
    return JSON.stringify(value)
  }

  private deserialize<T>(value: string | null): T | null {
    if (value === null) {
      return null
    }

    try {
      return JSON.parse(value) as T
    } catch {
      return null
    }
  }

  async get<T>(key: string): Promise<T | null> {
    const value = await this.client.get(this.prefixKey(key))
    return this.deserialize<T>(value)
  }

  async set<T>(key: string, value: T, ttl?: number): Promise<void> {
    const serialized = this.serialize(value)
    const prefixedKey = this.prefixKey(key)

    if (ttl) {
      await this.client.setex(prefixedKey, ttl, serialized)
    } else {
      await this.client.set(prefixedKey, serialized)
    }
  }

  async add<T>(key: string, value: T): Promise<boolean> {
    return await this.client.set(this.prefixKey(key), this.serialize(value), 'NX') === 'OK'
  }

  async has(key: string): Promise<boolean> {
    const exists = await this.client.exists(this.prefixKey(key))
    return exists > 0
  }

  async delete(key: string): Promise<boolean> {
    const deleted = await this.client.del(this.prefixKey(key))
    return deleted > 0
  }

  async clear(): Promise<void> {
    const keys = await this.client.keys(`${this.prefix}*`)

    if (keys.length > 0) {
      await this.client.del(...keys)
    }
  }

  async increment(key: string, value = 1): Promise<number> {
    // INCRBY treats a missing key as 0 and leaves an existing key's TTL alone,
    // so the one command is the whole operation. An exists-then-SET preamble
    // is not: two callers can both see "missing", both write 0, and one
    // increment is lost.
    return this.client.incrby(this.prefixKey(key), value)
  }

  async decrement(key: string, value = 1): Promise<number> {
    return this.client.decrby(this.prefixKey(key), value)
  }

  async remember<T>(key: string, ttl: number, callback: () => Promise<T>): Promise<T> {
    const cached = await this.get<T>(key)

    if (cached !== null) {
      return cached
    }

    const value = await callback()
    await this.set(key, value, ttl)
    return value
  }

  async rememberForever<T>(key: string, callback: () => Promise<T>): Promise<T> {
    const cached = await this.get<T>(key)

    if (cached !== null) {
      return cached
    }

    const value = await callback()
    await this.set(key, value)
    return value
  }

  async getMany<T>(keys: string[]): Promise<Map<string, T | null>> {
    const prefixedKeys = keys.map((key) => this.prefixKey(key))
    const values = await this.client.mget(...prefixedKeys)

    const result = new Map<string, T | null>()

    for (let i = 0; i < keys.length; i++) {
      result.set(keys[i], this.deserialize<T>(values[i]))
    }

    return result
  }

  async setMany<T>(items: Map<string, T>, ttl?: number): Promise<void> {
    const pipeline = this.client.pipeline()

    for (const [key, value] of items) {
      const serialized = this.serialize(value)
      const prefixedKey = this.prefixKey(key)

      if (ttl) {
        pipeline.setex(prefixedKey, ttl, serialized)
      } else {
        pipeline.set(prefixedKey, serialized)
      }
    }

    await pipeline.exec()
  }

  async deleteMany(keys: string[]): Promise<number> {
    if (keys.length === 0) {
      return 0
    }

    const prefixedKeys = keys.map((key) => this.prefixKey(key))
    return this.client.del(...prefixedKeys)
  }

  async ttl(key: string): Promise<number> {
    return this.client.ttl(this.prefixKey(key))
  }

  getClient(): unknown {
    return this.client
  }

  getPrefix(): string {
    return this.prefix
  }
}
