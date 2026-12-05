/**
 * A lock file holding the writer's process id, around one read, edit and atomic rename. A lock
 * whose process is alive is waited on and then reported, never broken: breaking a live holder's
 * lock loses one of two writes after both reported success. A stale lock is removed only by the
 * waiter holding `<name>.clear`, after reading it again. The board store and the navigation writer
 * hold theirs here.
 */

import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Test seam: every filesystem call the lock makes, so a test can act between two of them. */
export const lockFs = { mkdir, readFile, rm, stat, writeFile }

const LOCK_RETRY_MS = 50
/** A lock with no id in it for this long was left by a writer that died before writing one. */
const ABANDONED_MS = 5000

async function lockHolder(path: string): Promise<number | undefined> {
  const text = await lockFs.readFile(path, 'utf8').catch(() => '')
  const pid = Number.parseInt(text, 10)
  return Number.isInteger(pid) && pid > 0 ? pid : undefined
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM is a live process this one may not signal.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function isAbandoned(path: string): Promise<boolean> {
  const written = await lockFs.stat(path).then(
    (stats) => stats.mtimeMs,
    () => undefined,
  )
  return written !== undefined && Date.now() - written > ABANDONED_MS
}

/** Left by a process that has exited, or empty and old: an empty lock is a writer between creating it and writing its id. */
async function isStale(path: string): Promise<boolean> {
  const holder = await lockHolder(path)
  return holder === undefined ? isAbandoned(path) : !isAlive(holder)
}

/**
 * Removes the lock if it is still stale, holding `<path>.clear` so no other waiter removes one meanwhile.
 * Nothing can replace a stale lock while it exists, so the file read again is the one removed. Left
 * open: a writer stalled past ABANDONED_MS before writing its id is cleared as before, and a waiter
 * killed holding the token stops stale locks clearing until one is deleted by hand. False while held.
 */
async function clearStaleLock(path: string): Promise<boolean> {
  const token = `${path}.clear`
  try {
    await lockFs.writeFile(token, `${process.pid}\n`, { flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw error
  }
  try {
    if (await isStale(path)) await lockFs.rm(path, { force: true })
  } finally {
    await lockFs.rm(token, { force: true })
  }
  return true
}

/** Runs `run` holding `<dir>/<name>`; `dir` is created git-ignored. `locked` builds the error once `waitMs` passes. */
export async function withFileLock<T>(dir: string, name: string, waitMs: number, run: () => Promise<T>, locked: (who: string) => Error): Promise<T> {
  await lockFs.mkdir(dir, { recursive: true })
  await lockFs.writeFile(join(dir, '.gitignore'), '*\n', { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error
  })
  const path = join(dir, name)
  const deadline = Date.now() + waitMs

  for (;;) {
    try {
      await lockFs.writeFile(path, `${process.pid}\n`, { flag: 'wx' })
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    const holder = await lockHolder(path)
    const stale = holder === undefined ? await isAbandoned(path) : !isAlive(holder)
    if (stale && (await clearStaleLock(path))) continue
    if (Date.now() >= deadline) throw locked(holder === undefined ? 'another process' : `process ${holder}`)
    await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS))
  }

  try {
    // Only the lock's one holder removes a token a killed waiter left, so it is still that token here.
    if (await isStale(`${path}.clear`)) await lockFs.rm(`${path}.clear`, { force: true })
    return await run()
  } finally {
    await lockFs.rm(path, { force: true })
  }
}
