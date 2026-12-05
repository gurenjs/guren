import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { lockFs, withFileLock } from '../src/file-lock'
import { createTempRoot } from './helpers'

const real = { ...lockFs }

class Locked extends Error {}
const locked = (who: string) => new Locked(who)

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

/** Runs `run` once each call to `name` has completed, before the lock sees its result. */
function after(name: keyof typeof lockFs, run: (args: unknown[], result: unknown) => Promise<void>): void {
  const original = real[name] as unknown as (...args: unknown[]) => Promise<unknown>
  ;(lockFs as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
    const result = await original(...args)
    await run(args, result)
    return result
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
    const dead = await deadPid()
    await writeFile(path, `${dead}\n`)

    let takenIno: number | undefined
    let thirdTook = false
    for (const name of Object.keys(real) as (keyof typeof lockFs)[]) {
      after(name, async (args, result) => {
        if (takenIno === undefined) {
          if (name !== 'readFile' || args[0] !== path || String(result).trim() !== String(dead)) return
          // A second waiter clears the dead lock and takes it, after this one read the dead id.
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

  test('should clear a lock whose process has exited, leaving no clear token behind', async () => {
    const dir = await lockDir()
    await writeFile(join(dir, 'x.lock'), `${await deadPid()}\n`)

    const held = await withFileLock(dir, 'x.lock', 100, async () => readFile(join(dir, 'x.lock'), 'utf8'), locked)

    expect(held).toBe(`${process.pid}\n`)
    expect(existsSync(join(dir, 'x.lock'))).toBe(false)
    expect(existsSync(join(dir, 'x.lock.clear'))).toBe(false)
  })

  test('should wait on a dead lock while a live waiter holds the clear token', async () => {
    const dir = await lockDir()
    const dead = await deadPid()
    await writeFile(join(dir, 'x.lock'), `${dead}\n`)
    await writeFile(join(dir, 'x.lock.clear'), `${process.pid}\n`)

    await expect(withFileLock(dir, 'x.lock', 100, async () => undefined, locked)).rejects.toThrow(`process ${dead}`)
    expect(await readFile(join(dir, 'x.lock'), 'utf8')).toBe(`${dead}\n`)
  })

  test('should recover a clear token a dead waiter left, then clear the dead lock', async () => {
    const dir = await lockDir()
    await writeFile(join(dir, 'x.lock'), `${await deadPid()}\n`)
    await writeFile(join(dir, 'x.lock.clear'), `${await deadPid()}\n`)

    await withFileLock(dir, 'x.lock', 500, async () => undefined, locked)

    expect(existsSync(join(dir, 'x.lock'))).toBe(false)
    expect(existsSync(join(dir, 'x.lock.clear'))).toBe(false)
  })

  test('should give up at the deadline on an old lock it cannot read', async () => {
    const dir = await lockDir()
    const path = join(dir, 'x.lock')
    await writeFile(path, '')
    const minuteAgo = new Date(Date.now() - 60_000)
    await utimes(path, minuteAgo, minuteAgo)
    for (const name of ['open', 'readFile'] as const) {
      const original = real[name] as unknown as (...args: unknown[]) => Promise<unknown>
      ;(lockFs as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
        if (args[0] === path) throw Object.assign(new Error(`EACCES: ${path}`), { code: 'EACCES' })
        return original(...args)
      }
    }

    await expect(withFileLock(dir, 'x.lock', 100, async () => undefined, locked)).rejects.toBeInstanceOf(Locked)
    expect(existsSync(path)).toBe(true)
  })

  test('should keep a lock taken after the holder it read again released it and exited', async () => {
    const dir = await lockDir()
    const path = join(dir, 'x.lock')
    await writeFile(path, `${await deadPid()}\n`)
    const holder = liveProcess()

    let phase = 0
    let takenIno: number | undefined
    for (const name of Object.keys(real) as (keyof typeof lockFs)[]) {
      after(name, async (args) => {
        if (phase === 0 && ((name === 'writeFile' && args[0] === `${path}.clear`) || (name === 'link' && args[1] === `${path}.clear`))) {
          phase = 1
          // Between this waiter's two reads, a live writer clears the dead lock and takes it.
          await real.rm(path)
          await real.writeFile(path, `${holder.pid}\n`, { flag: 'wx' })
        } else if (phase === 1 && (name === 'readFile' || name === 'open') && args[0] === path) {
          phase = 2
          // That writer releases it and exits, and another takes it, before this waiter judges what it read.
          await holder.stop()
          await real.rm(path)
          await real.writeFile(path, `${process.pid}\n`, { flag: 'wx' })
          takenIno = (await real.stat(path)).ino
        }
      })
    }

    await expect(withFileLock(dir, 'x.lock', 100, async () => undefined, locked)).rejects.toBeInstanceOf(Locked)

    expect(phase).toBe(2)
    expect((await stat(path)).ino).toBe(takenIno as number)
  })

  test('should keep a clear token taken after the one it read was released by a waiter that exited', async () => {
    const dir = await lockDir()
    const token = join(dir, 'x.lock.clear')
    await writeFile(join(dir, 'x.lock'), `${await deadPid()}\n`)
    const clearer = liveProcess()
    await writeFile(token, `${clearer.pid}\n`)

    let takenIno: number | undefined
    for (const name of Object.keys(real) as (keyof typeof lockFs)[]) {
      after(name, async (args) => {
        if (takenIno !== undefined || (name !== 'readFile' && name !== 'open') || args[0] !== token) return
        // The waiter holding the token releases it and exits, and another takes it, before this one judges what it read.
        await clearer.stop()
        await real.rm(token)
        await real.writeFile(token, `${process.pid}\n`, { flag: 'wx' })
        takenIno = (await real.stat(token)).ino
      })
    }

    await expect(withFileLock(dir, 'x.lock', 100, async () => undefined, locked)).rejects.toBeInstanceOf(Locked)

    expect(takenIno).toBeDefined()
    expect((await stat(token)).ino).toBe(takenIno as number)
  })
})
