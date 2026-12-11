import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { TaggedCache } from '../../src/cache/TaggedCache'
import { FileStore } from '../../src/cache/stores/FileStore'
import { MemoryStore } from '../../src/cache/stores/MemoryStore'
import { RedisStore } from '../../src/cache/stores/RedisStore'
import type { CacheStore } from '../../src/cache/types'

/** One Redis keyspace with the commands a RedisStore with sets sends. */
class FakeRedis {
  readonly data = new Map<string, string | Set<string>>()
  readonly sremCalls: Array<[string, string[]]> = []

  private setAt(key: string): Set<string> | undefined {
    const value = this.data.get(key)
    if (typeof value === 'string') throw new Error('WRONGTYPE Operation against a key holding the wrong kind of value')
    return value
  }

  get = async (key: string) => {
    const value = this.data.get(key)
    if (value instanceof Set) throw new Error('WRONGTYPE Operation against a key holding the wrong kind of value')
    return value ?? null
  }

  set = async (key: string, value: string, mode?: string) => {
    if (mode === 'NX' && this.data.has(key)) return null
    this.data.set(key, value)
    return 'OK'
  }

  setex = async (key: string, _seconds: number, value: string) => {
    this.data.set(key, value)
    return 'OK'
  }

  exists = async (...keys: string[]) => keys.filter((key) => this.data.has(key)).length
  del = async (...keys: string[]) => keys.filter((key) => this.data.delete(key)).length

  sadd = async (key: string, member: string) => {
    const members = this.setAt(key) ?? new Set<string>()
    const added = members.has(member) ? 0 : 1
    members.add(member)
    this.data.set(key, members)
    return added
  }

  srem = async (key: string, ...removed: string[]) => {
    if (removed.length === 0) throw new Error("ERR wrong number of arguments for 'srem' command")
    this.sremCalls.push([key, removed])
    const members = this.setAt(key)
    const count = removed.filter((member) => members?.delete(member)).length
    if (members?.size === 0) this.data.delete(key)
    return count
  }

  multi = () => {
    const queued: Array<[string, string]> = []
    const transaction = {
      smembers: (key: string) => { queued.push(['smembers', key]); return transaction },
      del: (key: string) => { queued.push(['del', key]); return transaction },
      exec: async () => queued.map(([command, key]): [Error | null, unknown] => {
        if (command === 'smembers') return [null, [...(this.setAt(key) ?? [])]]
        return [null, this.data.delete(key) ? 1 : 0]
      }),
    }
    return transaction
  }
}

describe('TaggedCache flush and the sets of an entry\'s other tags', () => {
  const directories: string[] = []
  const memoryStores: MemoryStore[] = []

  afterEach(() => {
    for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true })
    for (const store of memoryStores.splice(0)) store.destroy()
  })

  const memory = (): CacheStore => {
    const store = new MemoryStore({ checkPeriod: 0 })
    memoryStores.push(store)
    return store
  }
  const file = (): CacheStore => {
    const path = mkdtempSync(join(tmpdir(), 'guren-sibling-tags-'))
    directories.push(path)
    return new FileStore({ path })
  }
  const redis = (): CacheStore => new RedisStore({ client: new FakeRedis() as never })

  // Read through drainSet and put the members back, so the check works on every store.
  async function members(store: CacheStore, tag: string): Promise<string[]> {
    const found = (await store.drainSet?.(`tag:${tag}:members`)) ?? []
    for (const member of found) await store.addToSet?.(`tag:${tag}:members`, member)
    return found.sort()
  }

  const stores: Array<[string, () => CacheStore]> = [['MemoryStore', memory], ['FileStore', file], ['RedisStore', redis]]

  for (const [name, make] of stores) {
    describe(name, () => {
      it('should leave nothing in the other tag\'s set after flushing one tag', async () => {
        const store = make()
        await new TaggedCache(store, ['a', 'b']).rememberForever('k', async () => 1)
        expect(await members(store, 'b')).toHaveLength(1)

        await new TaggedCache(store, ['a']).flush()

        expect(await members(store, 'b')).toEqual([])
        expect(await new TaggedCache(store, ['a', 'b']).get('k')).toBeNull()
      })

      it('should keep the other tag\'s set empty over many rounds of write and flush', async () => {
        const store = make()
        for (let round = 0; round < 25; round++) {
          await new TaggedCache(store, ['a', 'b']).rememberForever('k', async () => round)
          await new TaggedCache(store, ['a']).flush()
        }

        expect(await members(store, 'b')).toEqual([])
        expect(await members(store, 'a')).toEqual([])
      })

      it('should remove a deleted two-tag key from both sets', async () => {
        const store = make()
        const tagged = new TaggedCache(store, ['a', 'b'])
        await tagged.set('k', 1)

        expect(await tagged.delete('k')).toBe(true)

        expect(await members(store, 'a')).toEqual([])
        expect(await members(store, 'b')).toEqual([])
      })

      it('should keep entries the flush did not reach readable and listed', async () => {
        const store = make()
        await new TaggedCache(store, ['b']).set('only-b', 'b')
        await new TaggedCache(store, ['b', 'c']).set('b-and-c', 'bc')
        await new TaggedCache(store, ['a', 'b']).set('a-and-b', 'ab')
        const bOnlyMember = (await members(store, 'b')).find((member) => member.startsWith('tagged:'))

        await new TaggedCache(store, ['a']).flush()

        expect(await new TaggedCache(store, ['b']).get<string>('only-b')).toBe('b')
        expect(await new TaggedCache(store, ['b', 'c']).get<string>('b-and-c')).toBe('bc')
        const bMembers = await members(store, 'b')
        expect(bMembers).toHaveLength(2)
        expect(bOnlyMember).toBeDefined()
        expect(bMembers).toContain(bOnlyMember ?? '')
        expect(await members(store, 'c')).toHaveLength(1)
      })

      it('should still delete a plain member already present in a set', async () => {
        const store = make()
        const tagged = new TaggedCache(store, ['a', 'b'])
        await tagged.set('seed', 0)
        const namespaces = `${await store.get<string>('tag:a')}:${await store.get<string>('tag:b')}`
        const plainKey = `tagged:${namespaces}:plain`
        await store.set(plainKey, 'value')
        await store.addToSet?.('tag:a:members', plainKey)

        await new TaggedCache(store, ['a']).flush()

        expect(await store.has(plainKey)).toBe(false)
        expect(await store.has(`tagged:${namespaces}:seed`)).toBe(false)
        expect(await members(store, 'a')).toEqual([])
      })

      it('should flush the other tag afterwards and flush both tags together', async () => {
        const store = make()
        await new TaggedCache(store, ['a', 'b']).set('first', 1)
        await new TaggedCache(store, ['b']).set('second', 2)
        await new TaggedCache(store, ['a']).flush()

        await new TaggedCache(store, ['b']).flush()

        expect(await new TaggedCache(store, ['b']).get('second')).toBeNull()
        expect(await members(store, 'b')).toEqual([])

        await new TaggedCache(store, ['a', 'b']).set('x', 1)
        await new TaggedCache(store, ['a', 'b']).set('y', 2)
        const namespaces = `${await store.get<string>('tag:a')}:${await store.get<string>('tag:b')}`

        await new TaggedCache(store, ['a', 'b']).flush()

        expect(await store.has(`tagged:${namespaces}:x`)).toBe(false)
        expect(await store.has(`tagged:${namespaces}:y`)).toBe(false)
        expect(await members(store, 'a')).toEqual([])
        expect(await members(store, 'b')).toEqual([])
      })

      it('should leave the other tag\'s set holding exactly the entries a batch flush did not delete', async () => {
        const store = make()
        await new TaggedCache(store, ['b']).set('b-only', 0)
        for (let index = 0; index < 5; index++) await new TaggedCache(store, ['b', 'c']).set(`bc:${index}`, index)
        const kept = await members(store, 'b')
        for (let index = 0; index < 50; index++) await new TaggedCache(store, ['a', 'b']).set(`ab:${index}`, index)
        expect(await members(store, 'b')).toHaveLength(56)

        await new TaggedCache(store, ['a']).flush()

        expect(await members(store, 'b')).toEqual(kept)
        expect(await members(store, 'c')).toHaveLength(5)
        expect(await new TaggedCache(store, ['b']).get<number>('b-only')).toBe(0)
      })

      it('should remove several members, ignore absent ones and do nothing for an empty list', async () => {
        const store = make()
        for (const member of ['x', 'y', 'z']) await store.addToSet?.('names', member)

        await store.removeFromSet?.('names', ['x', 'z', 'missing'])
        expect((await store.drainSet?.('names')) ?? []).toEqual(['y'])

        await store.addToSet?.('names', 'y')
        await store.removeFromSet?.('names', [])
        await store.removeFromSet?.('absent-set', ['y'])
        expect((await store.drainSet?.('names')) ?? []).toEqual(['y'])

        await store.addToSet?.('names', 'y')
        await store.removeFromSet?.('names', ['y'])
        expect(await store.has('names')).toBe(false)
        expect((await store.drainSet?.('names')) ?? []).toEqual([])
      })

      it('should write a plain member for a single-tag entry', async () => {
        const store = make()
        await new TaggedCache(store, ['solo']).set('k', 1)
        const namespace = await store.get<string>('tag:solo')

        expect(await members(store, 'solo')).toEqual([`tagged:${namespace}:k`])
      })
    })
  }

  it('should send one SREM to the other tag\'s set for a flush over many entries', async () => {
    const client = new FakeRedis()
    const store = new RedisStore({ client: client as never })
    for (let index = 0; index < 100; index++) await new TaggedCache(store, ['a', 'b']).set(`k${index}`, index)

    await new TaggedCache(store, ['a']).flush()

    const toB = client.sremCalls.filter(([key]) => key === 'cache:tag:b:members')
    expect(toB).toHaveLength(1)
    expect(toB[0]?.[1]).toHaveLength(100)
    expect(client.data.has('cache:tag:b:members')).toBe(false)
  })

  it('should send a long removal list to Redis in chunks and an empty one not at all', async () => {
    const client = new FakeRedis()
    const store = new RedisStore({ client: client as never })
    const names = Array.from({ length: 2500 }, (_, index) => `n${index}`)
    for (const name of names) await store.addToSet?.('names', name)

    await store.removeFromSet?.('names', [])
    expect(client.sremCalls).toEqual([])

    await store.removeFromSet?.('names', names)

    expect(client.sremCalls.map(([, removed]) => removed.length)).toEqual([1000, 1000, 500])
    expect(client.data.has('cache:names')).toBe(false)
  })

  it('should invalidate every requested tag before a failure in another tag\'s set', async () => {
    const inner = new MemoryStore({ checkPeriod: 0 })
    memoryStores.push(inner)
    const store: CacheStore = Object.assign(Object.create(inner) as MemoryStore, {
      removeFromSet: async (key: string, removed: readonly string[]) => {
        if (key === 'tag:b:members') throw new Error('removeFromSet refused')
        await inner.removeFromSet(key, removed)
      },
    })
    await new TaggedCache(store, ['a', 'b']).set('forever', 1)
    await new TaggedCache(store, ['a']).set('ttl-a', 'a', 3600)
    await new TaggedCache(store, ['c']).set('ttl-c', 'c', 3600)

    await expect(new TaggedCache(store, ['a', 'c']).flush()).rejects.toThrow('removeFromSet refused')

    expect(await new TaggedCache(store, ['a']).get('ttl-a')).toBeNull()
    expect(await new TaggedCache(store, ['c']).get('ttl-c')).toBeNull()
  })

  for (const method of ['increment', 'decrement'] as const) {
    it(`should list a counter that a flush overtakes during ${method} so the next flush frees it`, async () => {
      const path = mkdtempSync(join(tmpdir(), 'guren-sibling-tags-'))
      directories.push(path)
      const inner = new FileStore({ path })
      let reached!: () => void
      const atGate = new Promise<void>((resolve) => { reached = resolve })
      let release!: () => void
      const gate = new Promise<void>((resolve) => { release = resolve })
      const store: CacheStore = Object.assign(Object.create(inner) as FileStore, {
        [method]: async (key: string, value?: number) => {
          reached()
          await gate
          return inner[method](key, value)
        },
      })
      expect(store.deleteMatching).toBeUndefined()

      const counting = new TaggedCache(store, ['a', 'b'])[method]('k')
      await atGate
      const physicalKey = `tagged:${await store.get<string>('tag:a')}:${await store.get<string>('tag:b')}:k`
      await new TaggedCache(store, ['a']).flush()
      release()
      await counting

      expect(await store.has(physicalKey)).toBe(true)
      expect(await members(store, 'a')).toEqual([JSON.stringify([physicalKey, 'a', 'b'])])

      await new TaggedCache(store, ['a']).flush()

      expect(await store.has(physicalKey)).toBe(false)
    })
  }

  it('should treat a member that is not a JSON array of strings as a plain key', async () => {
    const store = memory()
    await new TaggedCache(store, ['a']).set('seed', 0)
    await store.set('[not json', 'value')
    await store.addToSet?.('tag:a:members', '[not json')
    await store.addToSet?.('tag:b:members', '[not json')

    await new TaggedCache(store, ['a']).flush()

    expect(await store.has('[not json')).toBe(false)
    expect(await members(store, 'b')).toEqual(['[not json'])
  })
})
