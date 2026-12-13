import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { TaggedCache } from '../../src/cache/TaggedCache'
import { FileStore } from '../../src/cache/stores/FileStore'
import { MemoryStore } from '../../src/cache/stores/MemoryStore'
import { RedisStore } from '../../src/cache/stores/RedisStore'
import type { CacheStore } from '../../src/cache/types'

const yieldTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

type Stored = string | Set<string>

/**
 * One Redis server's keyspace shared by several clients, as two processes share it. Every command
 * takes a timer turn and is recorded; a set command on a string key fails with WRONGTYPE as Redis does.
 */
class SharedRedis {
  readonly data = new Map<string, Stored>()
  client(commands: Array<[string, ...unknown[]]>, sets = true) {
    const data = this.data
    const record = async <T>(command: [string, ...unknown[]], run: () => T): Promise<T> => {
      commands.push(command)
      await yieldTurn()
      return run()
    }
    const asSet = (key: string): Set<string> | undefined => {
      const value = data.get(key)
      if (typeof value === 'string') throw new Error('WRONGTYPE Operation against a key holding the wrong kind of value')
      return value
    }
    const base = {
      get: (key: string) => record(['get', key], () => {
        const value = data.get(key)
        if (value instanceof Set) throw new Error('WRONGTYPE Operation against a key holding the wrong kind of value')
        return value ?? null
      }),
      set: (key: string, value: string, mode?: string) => record(mode ? ['set', key, value, mode] : ['set', key, value], () => {
        if (mode === 'NX' && data.has(key)) return null
        data.set(key, value)
        return 'OK'
      }),
      setex: (key: string, _seconds: number, value: string) => record(['setex', key, value], () => { data.set(key, value); return 'OK' }),
      exists: (...keys: string[]) => record(['exists', ...keys], () => keys.filter((key) => data.has(key)).length),
      del: (...keys: string[]) => record(['del', ...keys], () => keys.filter((key) => data.delete(key)).length),
    }
    if (!sets) return base
    return {
      ...base,
      sadd: (key: string, member: string) => record(['sadd', key, member], () => {
        const members = asSet(key) ?? new Set<string>()
        const added = members.has(member) ? 0 : 1
        members.add(member)
        data.set(key, members)
        return added
      }),
      srem: (key: string, ...removed: string[]) => record(['srem', key, ...removed], () => {
        const members = asSet(key)
        const count = removed.filter((member) => members?.delete(member)).length
        if (members?.size === 0) data.delete(key)
        return count
      }),
      multi: () => {
        const queued: Array<[string, string]> = []
        const transaction = {
          smembers(key: string) { queued.push(['smembers', key]); return transaction },
          del(key: string) { queued.push(['del', key]); return transaction },
          exec: () => record(['multi', ...queued.flat()], () => queued.map(([command, key]): [Error | null, unknown] => {
            if (command === 'smembers') return [null, [...(asSet(key) ?? [])]]
            return [null, data.delete(key) ? 1 : 0]
          })),
        }
        return transaction
      },
    }
  }
}

async function present(store: CacheStore, keys: string[]): Promise<string[]> {
  const found: string[] = []
  for (const key of keys) if (await store.has(key)) found.push(key)
  return found
}

describe('TaggedCache over a store with sets', () => {
  const directories: string[] = []
  const memoryStores: MemoryStore[] = []
  const directory = () => {
    const path = mkdtempSync(join(tmpdir(), 'guren-tag-sets-'))
    directories.push(path)
    return path
  }
  const memory = (maxSize?: number) => {
    const store = new MemoryStore({ checkPeriod: 0, maxSize })
    memoryStores.push(store)
    return store
  }

  afterEach(() => {
    for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true })
    for (const store of memoryStores.splice(0)) store.destroy()
  })

  it('keeps the names two FileStores on one directory write at once, so flush deletes every entry', async () => {
    const path = directory()
    const first = new FileStore({ path })
    const second = new FileStore({ path })
    await new TaggedCache(first, ['shared']).set('seed', 0)
    const namespace = await first.get<string>('tag:shared')

    await Promise.all(Array.from({ length: 10 }, (_, index) => [
      new TaggedCache(first, ['shared']).set(`first:${index}`, index),
      new TaggedCache(second, ['shared']).set(`second:${index}`, index),
    ]).flat())
    const written = ['seed', ...Array.from({ length: 10 }, (_, index) => [`first:${index}`, `second:${index}`]).flat()]
      .map((key) => `tagged:${namespace}:${key}`)
    expect(((await first.get<string[]>('tag:shared:members')) ?? []).sort()).toEqual([...written].sort())

    await new TaggedCache(second, ['shared']).flush()

    expect(await present(first, written)).toEqual([])
    expect(await first.get('tag:shared:members')).toBeNull()
  })

  it('keeps the names two Redis clients write at once, with SADD and an atomic drain', async () => {
    const redis = new SharedRedis()
    const firstCommands: Array<[string, ...unknown[]]> = []
    const secondCommands: Array<[string, ...unknown[]]> = []
    const first = new RedisStore({ client: redis.client(firstCommands) })
    const second = new RedisStore({ client: redis.client(secondCommands) })
    await new TaggedCache(first, ['shared']).set('seed', 0)
    const namespace = await first.get<string>('tag:shared')

    await Promise.all(Array.from({ length: 10 }, (_, index) => [
      new TaggedCache(first, ['shared']).set(`first:${index}`, index),
      new TaggedCache(second, ['shared']).set(`second:${index}`, index),
    ]).flat())
    const written = ['seed', ...Array.from({ length: 10 }, (_, index) => [`first:${index}`, `second:${index}`]).flat()]
      .map((key) => `tagged:${namespace}:${key}`)
    expect([...(redis.data.get('cache:tag:shared:members') as Set<string>)].sort()).toEqual([...written].sort())
    expect(secondCommands).toContainEqual(['sadd', 'cache:tag:shared:members', `tagged:${namespace}:second:0`])
    expect([...firstCommands, ...secondCommands].some(([command, key]) => command === 'set' && key === 'cache:tag:shared:keys')).toBe(false)

    secondCommands.length = 0
    await new TaggedCache(second, ['shared']).flush()

    expect(secondCommands).toContainEqual(['multi', 'smembers', 'cache:tag:shared:members', 'del', 'cache:tag:shared:members'])
    expect(await present(first, written)).toEqual([])
  })

  it('drains a JSON list an older version wrote beside the set', async () => {
    const redis = new SharedRedis()
    const store = new RedisStore({ client: redis.client([]) })
    const tagged = new TaggedCache(store, ['mixed'])
    await tagged.set('new', 1)
    const namespace = await store.get<string>('tag:mixed')
    const legacyKey = `tagged:${namespace}:legacy`
    await store.set(legacyKey, 'value')
    await store.set('tag:mixed:keys', [legacyKey])

    await tagged.flush()

    expect(await present(store, [legacyKey, `tagged:${namespace}:new`])).toEqual([])
    expect(redis.data.has('cache:tag:mixed:keys')).toBe(false)
    expect(redis.data.has('cache:tag:mixed:members')).toBe(false)
  })

  it('removes a deleted key from the set and leaves a legacy list for flush to drain', async () => {
    const store = memory()
    const tagged = new TaggedCache(store, ['users'])
    await tagged.set('a', 1)
    await tagged.set('b', 2)
    const namespace = await store.get<string>('tag:users')
    const legacy = [`tagged:${namespace}:a`, `tagged:${namespace}:old`]
    await store.set(legacy[1], 'value')
    await store.set('tag:users:keys', legacy)

    await tagged.delete('a')

    expect([...((await store.get<Set<string>>('tag:users:members')) ?? [])]).toEqual([`tagged:${namespace}:b`])
    expect(await store.get<string[]>('tag:users:keys')).toEqual(legacy)

    await tagged.flush()

    expect(await present(store, [...legacy, `tagged:${namespace}:b`])).toEqual([])
    expect(await store.has('tag:users:keys')).toBe(false)
    expect(await store.has('tag:users:members')).toBe(false)
  })

  it('deletes a tagged key on Redis with SREM and DEL, reading no legacy list', async () => {
    const redis = new SharedRedis()
    const commands: Array<[string, ...unknown[]]> = []
    const tagged = new TaggedCache(new RedisStore({ client: redis.client(commands) }), ['posts'])
    await tagged.set('post:1', 1)
    commands.length = 0

    await tagged.delete('post:1')

    expect(commands.map(([command, key]) => [command, key])).toEqual([
      ['get', 'cache:tag:posts'],
      ['srem', 'cache:tag:posts:members'],
      ['del', expect.stringMatching(/:post:1$/)],
    ])
  })

  it('holds a Set on a MemoryStore and treats a missing or non-Set value as empty', async () => {
    const store = memory()
    await store.addToSet('names', 'a')
    await store.addToSet('names', 'b')
    await store.addToSet('names', 'a')
    expect(await store.get<Set<string>>('names')).toEqual(new Set(['a', 'b']))

    await store.removeFromSet('names', ['a'])
    expect(await store.drainSet('names')).toEqual(['b'])
    expect(await store.has('names')).toBe(false)

    expect(await store.drainSet('missing')).toEqual([])
    await store.set('plain', ['not', 'a', 'set'])
    expect(await store.drainSet('plain')).toEqual([])
    await store.removeFromSet('plain', ['not'])
    expect(await store.get<string[]>('plain')).toEqual(['not', 'a', 'set'])
  })

  it('keeps JSON lists on a Redis client without SADD, SREM and MULTI', async () => {
    const redis = new SharedRedis()
    const commands: Array<[string, ...unknown[]]> = []
    const store = new RedisStore({ client: redis.client(commands, false) })
    expect(store.addToSet).toBeUndefined()

    const tagged = new TaggedCache(store, ['plain'])
    await tagged.set('key', 1)
    const namespace = await store.get<string>('tag:plain')
    expect(await store.get<string[]>('tag:plain:keys')).toEqual([`tagged:${namespace}:key`])

    await tagged.flush()
    expect(await store.has(`tagged:${namespace}:key`)).toBe(false)
  })

  it('keeps JSON lists on a store that offers only some of the set methods', async () => {
    const inner = memory()
    let added = 0
    const partial: CacheStore = Object.assign(Object.create(inner) as MemoryStore, {
      drainSet: undefined,
      addToSet: async (key: string, member: string) => { added++; await inner.addToSet(key, member) },
    })

    await new TaggedCache(partial, ['partial']).set('key', 1)

    expect(added).toBe(0)
    expect(((await inner.get<string[]>('tag:partial:keys')) ?? [])).toHaveLength(1)
  })

  it('frees the slots of flushed entries stored with a TTL on a MemoryStore with maxSize', async () => {
    const store = memory(10)
    for (let index = 0; index < 4; index++) await store.set(`live:${index}`, index)
    const tagged = new TaggedCache(store, ['page'])
    for (let index = 0; index < 5; index++) await tagged.set(`page:${index}`, index, 3600)

    await tagged.flush()
    expect(store.size()).toBe(4)

    for (let index = 4; index < 10; index++) await store.set(`live:${index}`, index)
    const live = Array.from({ length: 10 }, (_, index) => `live:${index}`)
    expect(await present(store, live)).toEqual(live)
  })

  it('leaves the entries of other tags alone when it frees a flushed namespace', async () => {
    const store = memory()
    await new TaggedCache(store, ['a']).set('only-a', 1, 60)
    await new TaggedCache(store, ['b']).set('only-b', 2, 60)
    await new TaggedCache(store, ['b', 'a']).set('both', 3, 60)

    await new TaggedCache(store, ['a']).flush()

    expect(await new TaggedCache(store, ['b']).get<number>('only-b')).toBe(2)
    expect(store.size()).toBe(2)
  })
})
