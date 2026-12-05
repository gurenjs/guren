import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { lockFs, withFileLock } from '../src/file-lock'
import { createTempRoot } from './helpers'

const real = { ...lockFs }

class Locked extends Error {}
const locked = (who: string) => new Locked(who)

const DRAFT = /\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

let root: string
let count = 0

async function lockDir(): Promise<string> {
  count += 1
  const dir = join(root, `locks-${count}`)
  await mkdir(dir, { recursive: true })
  return dir
}

/** The id of a process that has exited. */
async function deadPid(): Promise<number> {
  const child = Bun.spawn([process.execPath, '--version'], { stdout: 'ignore', stderr: 'ignore' })
  await child.exited
  return child.pid
}

/** A process that is alive until `stop()` resolves. */
function liveProcess(): { pid: number; stop: () => Promise<void> } {
  const child = Bun.spawn([process.execPath, '-e', 'setTimeout(() => {}, 30000)'], { stdout: 'ignore', stderr: 'ignore' })
  return {
    pid: child.pid,
    stop: async () => {
      child.kill()
      await child.exited
    },
  }
}

/** The clear marker of one generation for the lock file now at `path`, named as file-lock.ts names it. */
async function markerFor(path: string, generation: number): Promise<string> {
  const stats = await stat(path, { bigint: true })
  const key = createHash('sha256').update(`${stats.dev}:${stats.ino}:${stats.ctimeNs}`).digest('hex').slice(0, 16)
  return `${path}.clear.${key}.${generation}`
}

/** Every file beside the lock but the lock and the git-ignore. */
async function leftovers(dir: string): Promise<string[]> {
  return (await readdir(dir)).filter((name) => name !== 'x.lock' && name !== '.gitignore').sort()
}

/** Runs `run` once each call to `name` has completed, before the lock sees its result. */
function after(name: keyof typeof lockFs, run: (args: unknown[], result: unknown) => Promise<void>): void {
  const original = real[name] as unknown as (...args: unknown[]) => Promise<unknown>
  ;(lockFs as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
    const result = await original(...args)
    await run(args, result)
    return result
  }
}

/** Makes `name` fail with `code` for the paths `matches` accepts (a link's target path). */
function failing(name: keyof typeof lockFs, code: string, matches: (path: string) => boolean): void {
  const original = real[name] as unknown as (...args: unknown[]) => Promise<unknown>
  ;(lockFs as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
    const path = String(args[name === 'link' ? 1 : 0])
    if (matches(path)) throw Object.assign(new Error(`${code}: ${path}`), { code })
    return original(...args)
  }
}

/** Resolves once `parties` callers have arrived; later arrivals pass straight through. */
function barrier(parties: number): () => Promise<void> {
  let arrived = 0
  let open!: () => void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return async () => {
    arrived += 1
    if (arrived === parties) open()
    if (arrived <= parties) await opened
  }
}

beforeAll(async () => {
  root = await createTempRoot('guren-file-lock-')
})

afterEach(() => {
  Object.assign(lockFs, real)
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('withFileLock', () => {
  test('should leave a lock alone that a live process took after the holder was read as dead', async () => {
    const dir = await lockDir()
    const path = join(dir, 'x.lock')
    await writeFile(path, `${await deadPid()}\n`)

    let takenIno: number | undefined
    let thirdTook = false
    for (const name of Object.keys(real) as (keyof typeof lockFs)[]) {
      after(name, async (args) => {
        if (takenIno === undefined) {
          if (name !== 'open' || args[0] !== path) return
          // A second waiter clears the dead lock and takes it, after this one opened the dead one.
          await real.rm(path)
          await real.writeFile(path, `${process.pid}\n`, { flag: 'wx' })
          takenIno = (await real.stat(path)).ino
          return
        }
        // A third waiter tries for the lock between every two calls this one makes.
        await real.writeFile(path, `${process.pid}\n`, { flag: 'wx' }).then(() => {
          thirdTook = true
        }, () => undefined)
      })
    }

    let ran = false
    await expect(withFileLock(dir, 'x.lock', 100, async () => {
      ran = true
    }, locked)).rejects.toBeInstanceOf(Locked)

    expect(ran).toBe(false)
    expect(takenIno).toBeDefined()
    expect(thirdTook).toBe(false)
    expect((await stat(path)).ino).toBe(takenIno as number)
  })

  test('should keep a lock taken after the holder it read released it and exited', async () => {
    const dir = await lockDir()
    const path = join(dir, 'x.lock')
    const holder = liveProcess()
    await writeFile(path, `${holder.pid}\n`)

    let takenIno: number | undefined
    after('open', async (args) => {
      if (takenIno !== undefined || args[0] !== path) return
      // The holder releases the lock and exits, and another writer takes it, before this waiter judges what it read.
      await holder.stop()
      await real.rm(path)
      await real.writeFile(path, `${process.pid}\n`, { flag: 'wx' })
      takenIno = (await real.stat(path)).ino
    })

    await expect(withFileLock(dir, 'x.lock', 100, async () => undefined, locked)).rejects.toBeInstanceOf(Locked)

    expect(takenIno).toBeDefined()
    expect((await stat(path)).ino).toBe(takenIno as number)
  })

  test('should let one of two waiters past a clear marker whose holder exited', async () => {
    const dir = await lockDir()
    const path = join(dir, 'x.lock')
    await writeFile(path, `${await deadPid()}\n`)
    const deadMarker = await markerFor(path, 0)
    await writeFile(deadMarker, `${await deadPid()}\n`)
    // The clear token an earlier version of this lock used, left by the same killed waiter.
    await writeFile(`${path}.clear`, `${await deadPid()}\n`)

    const isMarker = (file: unknown) => String(file).startsWith(`${path}.clear`) && !DRAFT.test(String(file))
    const bothOpened = barrier(2)
    const bothMatched = barrier(2)
    for (const name of ['open', 'stat'] as const) {
      after(name, async (args) => {
        if (!isMarker(args[0])) return
        await (name === 'open' ? bothOpened : bothMatched)()
      })
    }
    let thirdPath: string | undefined
    let thirdIno: number | undefined
    let thirdTook!: () => void
    const taken = new Promise<void>((resolve) => {
      thirdTook = resolve
    })
    ;(lockFs as unknown as Record<string, unknown>).rm = async (...args: Parameters<typeof rm>) => {
      if (!isMarker(args[0])) return real.rm(...args)
      if (thirdPath !== undefined) {
        // Any later removal of a marker runs once the third waiter holds the one removed first.
        await taken
        return real.rm(...args)
      }
      thirdPath = String(args[0])
      await real.rm(...args)
      await real.writeFile(thirdPath, `${process.pid}\n`, { flag: 'wx' })
      thirdIno = (await real.stat(thirdPath)).ino
      thirdTook()
    }

    let running = 0
    let overlapped = false
    const body = async () => {
      running += 1
      if (running > 1) overlapped = true
      await new Promise((resolve) => setTimeout(resolve, 20))
      running -= 1
    }
    await Promise.all([withFileLock(dir, 'x.lock', 2000, body, locked), withFileLock(dir, 'x.lock', 2000, body, locked)])

    expect(overlapped).toBe(false)
    expect(thirdIno).toBeDefined()
    expect((await stat(thirdPath as string)).ino).toBe(thirdIno as number)
    expect(existsSync(deadMarker)).toBe(true)
  })

  test('should clear a dead lock past a dead marker for it, leaving that marker in place', async () => {
    const dir = await lockDir()
    const path = join(dir, 'x.lock')
    await writeFile(path, `${await deadPid()}\n`)
    const deadMarker = await markerFor(path, 0)
    await writeFile(deadMarker, `${await deadPid()}\n`)

    await withFileLock(dir, 'x.lock', 500, async () => undefined, locked)

    expect(existsSync(path)).toBe(false)
    expect(await leftovers(dir)).toEqual([deadMarker.slice(dir.length + 1)])
  })

  test('should wait on a dead lock while a live waiter holds its clear marker', async () => {
    const dir = await lockDir()
    const path = join(dir, 'x.lock')
    const dead = await deadPid()
    await writeFile(path, `${dead}\n`)
    await writeFile(await markerFor(path, 0), `${process.pid}\n`)

    await expect(withFileLock(dir, 'x.lock', 100, async () => undefined, locked)).rejects.toThrow(`process ${dead}, which has exited`)
    expect(await readFile(path, 'utf8')).toBe(`${dead}\n`)
  })

  test('should clear a lock whose process has exited, leaving nothing behind', async () => {
    const dir = await lockDir()
    await writeFile(join(dir, 'x.lock'), `${await deadPid()}\n`)

    const held = await withFileLock(dir, 'x.lock', 100, async () => readFile(join(dir, 'x.lock'), 'utf8'), locked)

    expect(held).toBe(`${process.pid}\n`)
    expect(existsSync(join(dir, 'x.lock'))).toBe(false)
    expect(await leftovers(dir)).toEqual([])
  })

  test('should give up at the deadline on an old lock it cannot read', async () => {
    const dir = await lockDir()
    const path = join(dir, 'x.lock')
    await writeFile(path, '')
    const minuteAgo = new Date(Date.now() - 60_000)
    await utimes(path, minuteAgo, minuteAgo)
    failing('open', 'EACCES', (file) => file === path)

    await expect(withFileLock(dir, 'x.lock', 100, async () => undefined, locked)).rejects.toBeInstanceOf(Locked)
    expect(existsSync(path)).toBe(true)
  })

  test('should hold the lock it published when its draft cannot be removed', async () => {
    const dir = await lockDir()
    failing('rm', 'EBUSY', (file) => DRAFT.test(file))

    const held = await withFileLock(dir, 'x.lock', 100, async () => readFile(join(dir, 'x.lock'), 'utf8'), locked)

    expect(held).toBe(`${process.pid}\n`)
    expect(existsSync(join(dir, 'x.lock'))).toBe(false)
  })

  test('should take a free lock without hard links, and wait on a dead one rather than clear it', async () => {
    const dir = await lockDir()
    const path = join(dir, 'x.lock')
    failing('link', 'EPERM', () => true)

    expect(await withFileLock(dir, 'x.lock', 100, async () => readFile(path, 'utf8'), locked)).toBe(`${process.pid}\n`)

    await writeFile(path, `${await deadPid()}\n`)
    await expect(withFileLock(dir, 'x.lock', 100, async () => undefined, locked)).rejects.toBeInstanceOf(Locked)
    expect(existsSync(path)).toBe(true)
  })
})
