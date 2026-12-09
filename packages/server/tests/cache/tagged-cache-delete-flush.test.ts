import { afterEach, describe, expect, it } from 'bun:test'

import { TaggedCache } from '../../src/cache/TaggedCache'
import { MemoryStore } from '../../src/cache/stores/MemoryStore'
import { pendingListWrites } from '../../src/cache/tag-key-lists'
import type { CacheStore } from '../../src/cache/types'

const yieldTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/**
 * A MemoryStore whose every call takes a timer turn, recording the calls. Values are copied in
 * and out, as a store that serializes them does. `holdDelete` makes the next delete of one key
 * wait until `release()` and then a few more turns.
 */
class SteppedStore implements CacheStore {
  readonly inner = new MemoryStore({ checkPeriod: 0 })
  readonly calls: Array<[string, string]> = []
  readonly written = new Set<string>()
  private held: { key: string, reached: () => void, gate: Promise<void> } | undefined
  private open: (() => void) | undefined

  holdDelete(key: string): Promise<void> {
    return new Promise((reached) => {
      const gate = new Promise<void>((resolve) => { this.open = resolve })
      this.held = { key, reached, gate }
    })
  }

  release(): void {
    this.open?.()
  }

  private async hop<T>(name: string, key: string, run: () => Promise<T>): Promise<T> {
    this.calls.push([name, key])
    await yieldTurn()
    return run()
  }

  get<T>(key: string) { return this.hop('get', key, async () => structuredClone(await this.inner.get<T>(key))) }
  set<T>(key: string, value: T, ttl?: number) {
    if (key.startsWith('tagged:')) this.written.add(key)
    return this.hop('set', key, () => this.inner.set(key, structuredClone(value), ttl))
  }
  add<T>(key: string, value: T) { return this.hop('add', key, () => this.inner.add(key, value)) }
  has(key: string) { return this.hop('has', key, () => this.inner.has(key)) }
  async delete(key: string) {
    const held = this.held
    if (held?.key === key) {
      this.held = undefined
      held.reached()
      await held.gate
      for (let turn = 0; turn < 10; turn++) await yieldTurn()
    }
    return this.hop('delete', key, () => this.inner.delete(key))
  }
  clear() { return this.hop('clear', '', () => this.inner.clear()) }
  increment(key: string, value?: number) { return this.hop('increment', key, () => this.inner.increment(key, value)) }
  decrement(key: string, value?: number) { return this.hop('decrement', key, () => this.inner.decrement(key, value)) }
  remember<T>(key: string, ttl: number, callback: () => Promise<T>) { return this.hop('remember', key, () => this.inner.remember(key, ttl, callback)) }
  rememberForever<T>(key: string, callback: () => Promise<T>) { return this.hop('rememberForever', key, () => this.inner.rememberForever(key, callback)) }
  getMany<T>(keys: string[]) { return this.hop('getMany', '', () => this.inner.getMany<T>(keys)) }
  setMany<T>(items: Map<string, T>, ttl?: number) { return this.hop('setMany', '', () => this.inner.setMany(items, ttl)) }
  deleteMany(keys: string[]) { return this.hop('deleteMany', '', () => this.inner.deleteMany(keys)) }
  ttl(key: string) { return this.hop('ttl', key, () => this.inner.ttl(key)) }
}

/** Tagged entries still in the store that the tag's list does not hold: nothing would ever delete them. */
async function unlistedEntries(store: SteppedStore, listKey: string): Promise<string[]> {
  const listed = (await store.inner.get<string[]>(listKey)) ?? []
  const unlisted: string[] = []
  for (const key of store.written) if (await store.inner.has(key) && !listed.includes(key)) unlisted.push(key)
  return unlisted
}

describe('TaggedCache delete and flush', () => {
  const stores: SteppedStore[] = []
  const steppedStore = () => {
    const store = new SteppedStore()
    stores.push(store)
    return store
  }

  afterEach(() => {
    for (const store of stores.splice(0)) store.inner.destroy()
  })

  it('removes a deleted key from the list, so set and delete of distinct keys leave no list behind', async () => {
    const store = steppedStore()
    const tagged = new TaggedCache(store, ['sessions'])

    for (let index = 0; index < 20; index++) {
      await tagged.set(`session:${index}`, index)
      expect(await tagged.delete(`session:${index}`)).toBe(true)
    }

    expect(await store.inner.get('tag:sessions:keys')).toBeNull()
  })

  it('keeps the other names when one listed key is deleted', async () => {
    const store = steppedStore()
    const tagged = new TaggedCache(store, ['a', 'b'])
    await tagged.set('kept', 1)
    await tagged.set('dropped', 2)

    await tagged.delete('dropped')

    for (const listKey of ['tag:a:keys', 'tag:b:keys']) {
      const listed = (await store.inner.get<string[]>(listKey)) ?? []
      expect(listed.map((key) => key.split(':').at(-1))).toEqual(['kept'])
    }
  })

  it('reads the list once and writes nothing when the deleted key was stored with a TTL', async () => {
    const store = steppedStore()
    const tagged = new TaggedCache(store, ['feed'])
    await tagged.set('forever', 0)
    await tagged.set('expiring', 1, 60)
    const before = store.calls.length

    await tagged.delete('expiring')

    expect(store.calls.slice(before)).toEqual([
      ['get', 'tag:feed'],
      ['get', 'tag:feed:keys'],
      ['delete', expect.stringMatching(/:expiring$/)],
    ])
    expect(pendingListWrites(store)).toBe(0)
  })

  it('lists a key written while a flush drains the list, so a later flush deletes it', async () => {
    const store = steppedStore()
    const tagged = new TaggedCache(store, ['race'])
    await tagged.set('before', 1)

    const reached = store.holdDelete('tag:race:keys')
    const flushing = tagged.flush()
    await reached
    // Released when the write's entry is stored, before it lists the key, with or without a queue in between.
    const realSet = store.set.bind(store)
    store.set = <T>(key: string, value: T, ttl?: number) => {
      if (key.startsWith('tagged:')) store.release()
      return realSet(key, value, ttl)
    }
    const writing = new TaggedCache(store, ['race']).set('during', 2)
    await Promise.all([flushing, writing])

    expect(await unlistedEntries(store, 'tag:race:keys')).toEqual([])

    await tagged.flush()
    for (const key of store.written) expect(await store.inner.has(key)).toBe(false)
    expect(pendingListWrites(store)).toBe(0)
  })
})
