import type { CacheStore, TaggedCacheStore } from './types'
import { pendingComputationsFor, type PendingComputations } from './pending-computations'
import { queueListWrite } from './tag-key-lists'

// Every built-in store keeps a falsy TTL forever, and MemoryStore and FileStore keep Infinity forever too.
function expiresNever(ttl: number | undefined): boolean {
  return !ttl || ttl === Number.POSITIVE_INFINITY
}

type SetStore = CacheStore & Required<Pick<CacheStore, 'addToSet' | 'removeFromSet' | 'drainSet'>>

function setStoreOf(store: CacheStore): SetStore | undefined {
  return store.addToSet && store.removeFromSet && store.drainSet ? store as SetStore : undefined
}

// A tagged key is `tagged:<namespace>:…:<key>`; a namespace holds no colon, a key may.
function carriesNamespace(key: string, namespace: string): boolean {
  if (!key.startsWith('tagged:') || !key.includes(namespace)) return false
  return key.slice('tagged:'.length).split(':').slice(0, -1).includes(namespace)
}

// A set member is the tagged key, or `[key, ...tags]` for an entry with several tags so a flush can
// unlist it from the others. A tagged key starts with `tagged:`, so anything else reads as a plain key.
function decodeMember(member: string): { key: string, tags: string[] } {
  const parsed = member.startsWith('[') ? parseJson(member) : undefined
  if (!Array.isArray(parsed) || parsed.length === 0 || !parsed.every((part) => typeof part === 'string')) {
    return { key: member, tags: [] }
  }
  const [key, ...tags] = parsed as string[]
  return { key, tags }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Groups cache items by tags for bulk invalidation. */
export class TaggedCache implements TaggedCacheStore {
  private readonly store: CacheStore
  private readonly tags: string[]
  private readonly tagSetPrefix: string
  private readonly pending: PendingComputations
  private readonly sets: SetStore | undefined

  constructor(store: CacheStore, tags: string[], tagSetPrefix = 'tag:') {
    this.store = store
    this.tags = tags
    this.tagSetPrefix = tagSetPrefix
    this.pending = pendingComputationsFor(store)
    this.sets = setStoreOf(store)
  }

  // The JSON list every store can hold; on a store with sets only older versions write it.
  private listKey(tag: string): string {
    return `${this.tagSetPrefix}${tag}:keys`
  }

  // A key of its own: a set command on the JSON list's key fails on Redis.
  private membersKey(tag: string): string {
    return `${this.tagSetPrefix}${tag}:members`
  }

  private memberFor(taggedKey: string): string {
    return this.tags.length > 1 ? JSON.stringify([taggedKey, ...this.tags]) : taggedKey
  }

  private async getTagNamespace(): Promise<string> {
    const namespaces: string[] = []

    for (const tag of this.tags) {
      const tagKey = `${this.tagSetPrefix}${tag}`
      let namespace = await this.store.get<string>(tagKey)
      if (!namespace) {
        const proposed = this.generateNamespace()
        if (this.store.add) {
          namespace = (await this.store.add(tagKey, proposed)) ? proposed : await this.store.get<string>(tagKey)
          if (!namespace) throw new Error('Tag namespace was evicted during initialization; retry the cache operation.')
        } else {
          // Without add(), two first writers can each create a namespace and one of them loses its entries.
          await this.store.set(tagKey, proposed)
          namespace = proposed
        }
      }
      namespaces.push(namespace)
    }

    return namespaces.join(':')
  }

  private generateNamespace(): string {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`
  }

  private async taggedKey(key: string): Promise<string> {
    const namespace = await this.getTagNamespace()
    return `tagged:${namespace}:${key}`
  }

  // Only entries that never expire are listed: after a flush an expiring entry is unreachable
  // through the new namespace and its store drops it once its TTL runs out. A store with sets
  // takes each name in one step, so writers in two processes cannot drop each other's.
  private async trackKey(taggedKey: string, ttl: number | undefined): Promise<void> {
    if (!expiresNever(ttl)) return

    for (const tag of this.tags) {
      if (this.sets) {
        await this.sets.addToSet(this.membersKey(tag), this.memberFor(taggedKey))
        continue
      }
      const setKey = this.listKey(tag)
      await queueListWrite(this.store, setKey, async () => {
        const keys = (await this.store.get<string[]>(setKey)) ?? []
        if (!keys.includes(taggedKey)) {
          keys.push(taggedKey)
          await this.store.set(setKey, keys)
        }
      })
    }
  }

  async get<T>(key: string): Promise<T | null> {
    const taggedKey = await this.taggedKey(key)
    return this.store.get<T>(taggedKey)
  }

  async set<T>(key: string, value: T, ttl?: number): Promise<void> {
    const taggedKey = await this.taggedKey(key)
    this.pending.forget(taggedKey)
    await this.store.set(taggedKey, value, ttl)
    await this.trackKey(taggedKey, ttl)
  }

  async has(key: string): Promise<boolean> {
    const taggedKey = await this.taggedKey(key)
    return this.store.has(taggedKey)
  }

  // The names leave the lists before the entry goes: a concurrent set() whose entry outlives this
  // delete wrote it afterwards, so its listing is queued behind the removal and stays.
  async delete(key: string): Promise<boolean> {
    const taggedKey = await this.taggedKey(key)
    this.pending.forget(taggedKey)
    for (const tag of this.tags) {
      // A legacy list an older version wrote is left alone: flush still drains it.
      if (this.sets) await this.sets.removeFromSet(this.membersKey(tag), [this.memberFor(taggedKey)])
      else await this.unlistKey(this.listKey(tag), taggedKey)
    }
    return this.store.delete(taggedKey)
  }

  private unlistKey(listKey: string, taggedKey: string): Promise<void> {
    return queueListWrite(this.store, listKey, async () => {
      const keys = await this.store.get<string[]>(listKey)
      if (!keys?.includes(taggedKey)) return
      const rest = keys.filter((listed) => listed !== taggedKey)
      if (rest.length > 0) await this.store.set(listKey, rest)
      else await this.store.delete(listKey)
    })
  }

  async clear(): Promise<void> {
    // Only the tagged items, not the entire store.
    await this.flush()
  }

  async increment(key: string, value = 1): Promise<number> {
    const taggedKey = await this.taggedKey(key)
    const result = await this.store.increment(taggedKey, value)
    await this.trackKey(taggedKey, undefined)
    return result
  }

  async decrement(key: string, value = 1): Promise<number> {
    const taggedKey = await this.taggedKey(key)
    const result = await this.store.decrement(taggedKey, value)
    await this.trackKey(taggedKey, undefined)
    return result
  }

  async remember<T>(key: string, ttl: number, callback: () => Promise<T>): Promise<T> {
    return this.rememberAt(await this.taggedKey(key), ttl, callback)
  }

  async rememberForever<T>(key: string, callback: () => Promise<T>): Promise<T> {
    return this.rememberAt(await this.taggedKey(key), undefined, callback)
  }

  // Writes under the namespace it read, not a fresh one: after a flush the
  // callers sharing this computation were keyed on the old namespace.
  private async rememberAt<T>(taggedKey: string, ttl: number | undefined, callback: () => Promise<T>): Promise<T> {
    const cached = await this.store.get<T>(taggedKey)
    if (cached !== null) return cached

    return this.pending.run(taggedKey, ttl, async () => {
      // A computation that settled after this caller's read may have stored the value.
      const stored = await this.store.get<T>(taggedKey)
      if (stored !== null) return stored

      const value = await callback()
      await this.store.set(taggedKey, value, ttl)
      await this.trackKey(taggedKey, ttl)
      return value
    })
  }

  async getMany<T>(keys: string[]): Promise<Map<string, T | null>> {
    const result = new Map<string, T | null>()

    for (const key of keys) {
      result.set(key, await this.get<T>(key))
    }

    return result
  }

  async setMany<T>(items: Map<string, T>, ttl?: number): Promise<void> {
    for (const [key, value] of items) {
      await this.set(key, value, ttl)
    }
  }

  async deleteMany(keys: string[]): Promise<number> {
    let deleted = 0

    for (const key of keys) {
      if (await this.delete(key)) {
        deleted++
      }
    }

    return deleted
  }

  async ttl(key: string): Promise<number> {
    const taggedKey = await this.taggedKey(key)
    return this.store.ttl(taggedKey)
  }

  /**
   * Deletes each tag's namespace, so every item carrying the tags becomes unreachable, and the
   * listed items with it; an item stored with a TTL is not listed and expires in its store,
   * unless the store offers `deleteMatching()`, which deletes it at once.
   */
  async flush(): Promise<void> {
    const sets = this.sets
    const unlist = new Map<string, string[]>()
    for (const tag of this.tags) {
      const tagKey = `${this.tagSetPrefix}${tag}`
      const listKey = this.listKey(tag)

      // One queued step, namespace last: a name listed meanwhile waits and outlives the list, and
      // rotating first could list a write under the new namespace before the drain deleted it.
      await queueListWrite(this.store, listKey, async () => {
        const namespace = this.store.deleteMatching ? await this.store.get<string>(tagKey) : null
        if (sets) {
          for (const member of await sets.drainSet(this.membersKey(tag))) {
            const { key, tags } = decodeMember(member)
            await this.store.delete(key)
            for (const other of new Set(tags)) {
              if (other === tag) continue
              const listed = unlist.get(other)
              if (listed) listed.push(member)
              else unlist.set(other, [member])
            }
          }
        }
        for (const key of (await this.store.get<string[]>(listKey)) ?? []) {
          await this.store.delete(key)
        }

        await this.store.delete(listKey)
        await this.store.delete(tagKey)
        // Frees the entries stored with a TTL too, which no list holds.
        if (namespace) await this.store.deleteMatching?.((key) => carriesNamespace(key, namespace))
      })
    }

    // Other tags' sets come last, so a failure there leaves every requested tag invalidated. One call
    // per tag: on FileStore each call rewrites that tag's whole set file. The members name the old
    // namespaces, so a write under a rotated namespace is never removed here.
    if (sets) for (const [other, members] of unlist) await sets.removeFromSet(this.membersKey(other), members)
  }

  getTags(): string[] {
    return [...this.tags]
  }

  getStore(): CacheStore {
    return this.store
  }
}
