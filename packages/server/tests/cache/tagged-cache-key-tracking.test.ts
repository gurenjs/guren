import { afterEach, describe, expect, it } from 'bun:test'

import { TaggedCache } from '../../src/cache/TaggedCache'
import { MemoryStore } from '../../src/cache/stores/MemoryStore'
import { pendingListWrites } from '../../src/cache/tag-key-lists'
import type { CacheStore } from '../../src/cache/types'

const yieldTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/**
 * A MemoryStore whose every call takes a timer turn, counting the calls. Values are copied
 * in and out, as a store that serializes them does: MemoryStore alone hands back the stored array.
 */
class SlowCountingStore implements CacheStore {
  readonly inner = new MemoryStore({ checkPeriod: 0 })
  calls = 0

  private async hop<T>(run: () => Promise<T>): Promise<T> {
    this.calls++
    await yieldTurn()
    return run()
  }

  get<T>(key: string) { return this.hop(async () => structuredClone(await this.inner.get<T>(key))) }
  set<T>(key: string, value: T, ttl?: number) { return this.hop(() => this.inner.set(key, structuredClone(value), ttl)) }
  add<T>(key: string, value: T) { return this.hop(() => this.inner.add(key, value)) }
  has(key: string) { return this.hop(() => this.inner.has(key)) }
  delete(key: string) { return this.hop(() => this.inner.delete(key)) }
  clear() { return this.hop(() => this.inner.clear()) }
  increment(key: string, value?: number) { return this.hop(() => this.inner.increment(key, value)) }
  decrement(key: string, value?: number) { return this.hop(() => this.inner.decrement(key, value)) }
  remember<T>(key: string, ttl: number, callback: () => Promise<T>) { return this.hop(() => this.inner.remember(key, ttl, callback)) }
  rememberForever<T>(key: string, callback: () => Promise<T>) { return this.hop(() => this.inner.rememberForever(key, callback)) }
  getMany<T>(keys: string[]) { return this.hop(() => this.inner.getMany<T>(keys)) }
  setMany<T>(items: Map<string, T>, ttl?: number) { return this.hop(() => this.inner.setMany(items, ttl)) }
  deleteMany(keys: string[]) { return this.hop(() => this.inner.deleteMany(keys)) }
  ttl(key: string) { return this.hop(() => this.inner.ttl(key)) }
}

/** Keys of the underlying MemoryStore that hold a tagged entry. */
async function taggedEntries(store: MemoryStore, keys: string[]): Promise<string[]> {
  const present: string[] = []
  for (const key of keys) if (await store.has(key)) present.push(key)
  return present
}

describe('TaggedCache key tracking', () => {
  const stores: SlowCountingStore[] = []
  const slowStore = () => {
    const store = new SlowCountingStore()
    stores.push(store)
    return store
  }

  afterEach(() => {
    for (const store of stores.splice(0)) store.inner.destroy()
  })

  it('lists every key of concurrent writes without a TTL, so flush deletes them all', async () => {
    const store = slowStore()
    const keys = Array.from({ length: 8 }, (_, index) => `item:${index}`)

    await Promise.all(keys.map((key) => new TaggedCache(store, ['posts']).set(key, key)))
    const listed = (await store.inner.get<string[]>('tag:posts:keys')) ?? []
    expect(listed).toHaveLength(keys.length)

    await new TaggedCache(store, ['posts']).flush()

    expect(await taggedEntries(store.inner, listed)).toEqual([])
    expect(pendingListWrites(store)).toBe(0)
  })

  it('does not list keys stored with a TTL, so a write costs the same however many came before', async () => {
    const store = slowStore()
    const tagged = new TaggedCache(store, ['feed'])
    const callsPerSet: number[] = []

    for (let index = 0; index < 50; index++) {
      const before = store.calls
      await tagged.set(`entry:${index}`, index, 60)
      callsPerSet.push(store.calls - before)
    }

    expect(await store.inner.get('tag:feed:keys')).toBeNull()
    // One read of the tag namespace and one write of the entry, the first write excepted (it creates the namespace).
    expect(new Set(callsPerSet.slice(1))).toEqual(new Set([2]))
  })

  it('leaves a TTL entry unreachable and deletes an entry without a TTL on flush', async () => {
    const store = slowStore()
    const tagged = new TaggedCache(store, ['users'])
    await tagged.set('expiring', 'a', 60)
    await tagged.set('forever', 'b')
    const listed = (await store.inner.get<string[]>('tag:users:keys')) ?? []
    expect(listed).toHaveLength(1)

    await tagged.flush()

    expect(await tagged.get('expiring')).toBeNull()
    expect(await tagged.get('forever')).toBeNull()
    expect(await taggedEntries(store.inner, listed)).toEqual([])
  })

  it('treats a TTL of 0 as no expiry and lists the key', async () => {
    const store = slowStore()
    await new TaggedCache(store, ['zero']).set('key', 'value', 0)

    expect((await store.inner.get<string[]>('tag:zero:keys')) ?? []).toHaveLength(1)
  })

  it('still flushes a TTL key a list written by an older version holds', async () => {
    const store = new MemoryStore({ checkPeriod: 0 })
    try {
      const namespace = 'old-namespace'
      const legacyKey = `tagged:${namespace}:legacy`
      await store.set('tag:legacy', namespace)
      await store.set(legacyKey, 'value', 60)
      await store.set('tag:legacy:keys', [legacyKey])

      await new TaggedCache(store, ['legacy']).flush()

      expect(await store.has(legacyKey)).toBe(false)
      expect(await store.has('tag:legacy:keys')).toBe(false)
    } finally {
      store.destroy()
    }
  })

  it('lists and flushes rememberForever, increment and decrement keys', async () => {
    const store = slowStore()
    const tagged = new TaggedCache(store, ['counters'])
    await tagged.rememberForever('settings', async () => ({ theme: 'dark' }))
    await tagged.increment('views')
    await tagged.decrement('stock')
    await tagged.remember('report', 60, async () => 'expiring')

    const listed = (await store.inner.get<string[]>('tag:counters:keys')) ?? []
    expect(listed).toHaveLength(3)
    expect(listed.some((key) => key.endsWith(':report'))).toBe(false)

    await tagged.flush()

    expect(await taggedEntries(store.inner, listed)).toEqual([])
  })

  it('lets later writes list their keys after one list write fails', async () => {
    const store = slowStore()
    const realSet = store.inner.set.bind(store.inner)
    store.inner.set = async <T>(key: string, value: T, ttl?: number): Promise<void> => {
      if (key === 'tag:broken:keys' && Array.isArray(value) && value.some((listed) => String(listed).endsWith(':first'))) {
        throw new Error('list write failed')
      }
      return realSet(key, value, ttl)
    }

    const results = await Promise.allSettled([
      new TaggedCache(store, ['broken']).set('first', 1),
      new TaggedCache(store, ['broken']).set('second', 2),
    ])

    expect(results.map((result) => result.status)).toEqual(['rejected', 'fulfilled'])
    const listed = (await store.inner.get<string[]>('tag:broken:keys')) ?? []
    expect(listed.map((key) => key.split(':').at(-1))).toEqual(['second'])
    expect(pendingListWrites(store)).toBe(0)
  })
})
