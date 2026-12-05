/**
 * A lock file holding the writer's process id, around one read, edit and atomic rename. A lock
 * whose process is alive is waited on and then reported, never broken: breaking a live holder's
 * lock loses one of two writes after both reported success. A stale lock is removed only by the
 * waiter holding `<name>.clear`, and only while it is still the file judged stale. The board store
 * and the navigation writer hold theirs here.
 */

import type { BigIntStats } from 'node:fs'
import { mkdir, open, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Test seam: every filesystem call the lock makes, so a test can act between two of them. */
export const lockFs = { mkdir, open, readFile, rm, stat, writeFile }

const LOCK_RETRY_MS = 50
/** A lock with no id in it for this long was left by a writer that died before writing one. */
const ABANDONED_MS = 5000

function holderOf(text: string): number | undefined {
  const pid = Number.parseInt(text, 10)
  return Number.isInteger(pid) && pid > 0 ? pid : undefined
}

async function lockHolder(path: string): Promise<number | undefined> {
  return holderOf(await lockFs.readFile(path, 'utf8').catch(() => ''))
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

/**
 * Removes the file at `path` if its holder has exited, or it is empty and old (a writer between
 * creating it and writing its id). Judged after the read, so a holder that released it and exited
 * since leaves another file there: only the file read, by inode and change time, is removed.
 */
async function removeIfStale(path: string): Promise<void> {
  const handle = await lockFs.open(path, 'r').catch(() => undefined)
  if (handle === undefined) return
  let read: BigIntStats
  let text: string
  try {
    read = await handle.stat({ bigint: true })
    text = await handle.readFile('utf8')
  } finally {
    await handle.close()
  }
  const holder = holderOf(text)
  if (holder === undefined ? Date.now() - Number(read.mtimeMs) <= ABANDONED_MS : isAlive(holder)) return
  const now = await lockFs.stat(path, { bigint: true }).catch(() => undefined)
  if (now?.dev === read.dev && now.ino === read.ino && now.ctimeNs === read.ctimeNs) await lockFs.rm(path, { force: true })
}

/**
 * Removes the lock if it is still stale, holding `<path>.clear` so no other waiter removes one meanwhile.
 * A stale lock outlives its holder, so the file matched is still there for `rm`. Left open: a writer
 * stalled past ABANDONED_MS before writing its id is cleared as before, and a waiter killed holding
 * the token stops stale locks clearing until one is deleted by hand. False while the token is held.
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
    await removeIfStale(path)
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
    if (Date.now() >= deadline) throw locked(holder === undefined ? 'another process' : `process ${holder}${stale ? ', which has exited' : ''}`)
    await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS))
  }

  try {
    // Only the lock's one holder removes a token a killed waiter left, so the token matched is still there.
    await removeIfStale(`${path}.clear`)
    return await run()
  } finally {
    await lockFs.rm(path, { force: true })
  }
}
