import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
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
})
