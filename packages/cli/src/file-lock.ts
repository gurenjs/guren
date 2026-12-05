/**
 * A lock file holding the writer's process id, around one read, edit and atomic rename. A lock
 * whose process is alive is waited on and then reported, never broken: breaking a live holder's
 * lock loses one of two writes after both reported success. Both files are published with the id
 * already in them. A stale lock is removed only by the waiter holding `<name>.clear`, and only while
 * it is still the file judged stale. The board store and the navigation writer hold theirs here.
 */

import { randomUUID } from 'node:crypto'
import type { BigIntStats } from 'node:fs'
import { link, mkdir, open, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Test seam: every filesystem call the lock makes, so a test can act between two of them. */
export const lockFs = { link, mkdir, open, readFile, rm, stat, writeFile }

const LOCK_RETRY_MS = 50
/** An empty lock this old was left by an earlier version's writer that died before writing its id. */
const ABANDONED_MS = 5000

/** Creates `path` holding this process's id, linked into place so it is never seen empty; false if it exists. */
async function createHeld(path: string): Promise<boolean> {
  const draft = `${path}.${randomUUID()}`
  await lockFs.writeFile(draft, `${process.pid}\n`, { flag: 'wx' })
  try {
    await lockFs.link(draft, path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    // A filesystem without hard links gets the id written after the create, seen empty meanwhile.
    return await lockFs.writeFile(path, `${process.pid}\n`, { flag: 'wx' }).then(
      () => true,
      (failure: NodeJS.ErrnoException) => {
        if (failure.code === 'EEXIST') return false
        throw failure
      },
    )
  } finally {
    await lockFs.rm(draft, { force: true })
  }
}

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
 * Removes the file at `path` if its holder has exited, or it is empty and old. Judged after the read,
 * so a holder that released it and exited since leaves another file there: only the file read, by
 * inode and change time, is removed. True once it is removed.
 */
async function removeIfStale(path: string): Promise<boolean> {
  const handle = await lockFs.open(path, 'r').catch(() => undefined)
  if (handle === undefined) return false
  let read: BigIntStats
  let text: string
  try {
    read = await handle.stat({ bigint: true })
    text = await handle.readFile('utf8')
  } finally {
    await handle.close()
  }
  const holder = holderOf(text)
  if (holder === undefined ? Date.now() - Number(read.mtimeMs) <= ABANDONED_MS : isAlive(holder)) return false
  const now = await lockFs.stat(path, { bigint: true }).catch(() => undefined)
  if (now?.dev !== read.dev || now.ino !== read.ino || now.ctimeNs !== read.ctimeNs) return false
  await lockFs.rm(path, { force: true })
  return true
}

/**
 * Removes the lock if it is still stale, holding `<path>.clear` so no other waiter removes one meanwhile.
 * A stale lock outlives its holder, so the file matched is still there for `rm`. A token whose holder
 * exited is removed the same way; two waiters doing that at once can both match it, and the later
 * `rm` can then take a third waiter's new token. True once the lock is removed.
 */
async function clearStaleLock(path: string): Promise<boolean> {
  const token = `${path}.clear`
  if (!(await createHeld(token))) {
    await removeIfStale(token)
    return false
  }
  try {
    return await removeIfStale(path)
  } finally {
    await lockFs.rm(token, { force: true })
  }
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
    if (await createHeld(path)) break
    const holder = await lockHolder(path)
    const stale = holder === undefined ? await isAbandoned(path) : !isAlive(holder)
    if (stale && (await clearStaleLock(path))) continue
    if (Date.now() >= deadline) throw locked(holder === undefined ? 'another process' : `process ${holder}${stale ? ', which has exited' : ''}`)
    await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS))
  }

  try {
    return await run()
  } finally {
    await lockFs.rm(path, { force: true })
  }
}
