/**
 * A lock file holding the writer's process id, around one read, edit and atomic rename. A lock
 * whose process is alive is waited on and then reported, never broken: breaking a live holder's
 * lock loses one of two writes after both reported success. A stale lock is removed only by the
 * holder of a clear marker for that file (see clearStaleLock). The board store and the navigation
 * writer hold theirs here.
 */

import { createHash, randomUUID } from 'node:crypto'
import { link, mkdir, open, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Test seam: every filesystem call the lock makes, so a test can act between two of them. */
export const lockFs = { link, mkdir, open, rm, stat, writeFile }

const LOCK_RETRY_MS = 50
/** An empty lock this old was left by an earlier version's writer that died before writing its id. */
const ABANDONED_MS = 5000
/** Clear markers past this many dead holders are taken as a lock still held. */
const MARKER_GENERATIONS = 16

interface LockFile {
  /** Short hash of the file's device, inode and change time. */
  key: string
  holder: number | undefined
  /** Judged after the read, so a holder that has exited since reads as stale. */
  stale: boolean
}

function fileKey(stats: { dev: bigint; ino: bigint; ctimeNs: bigint }): string {
  return createHash('sha256').update(`${stats.dev}:${stats.ino}:${stats.ctimeNs}`).digest('hex').slice(0, 16)
}

/**
 * Creates `path` holding this process's id, linked into place so it is never seen empty; false if it
 * exists. Without hard links, a lock (`fallback`) is written after its create and seen empty meanwhile.
 */
async function createHeld(path: string, fallback: boolean): Promise<boolean> {
  const draft = `${path}.${randomUUID()}`
  await lockFs.writeFile(draft, `${process.pid}\n`, { flag: 'wx' })
  let linked: unknown
  try {
    await lockFs.link(draft, path)
  } catch (error) {
    linked = error
  }
  await lockFs.rm(draft, { force: true }).catch(() => undefined)
  if (linked === undefined) return true
  if ((linked as NodeJS.ErrnoException).code === 'EEXIST' || !fallback) return false
  return lockFs.writeFile(path, `${process.pid}\n`, { flag: 'wx' }).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST') return false
      throw error
    },
  )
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

/** The file at `path`, read through one handle; undefined when it cannot be opened or read. */
async function inspect(path: string): Promise<LockFile | undefined> {
  const handle = await lockFs.open(path, 'r').catch(() => undefined)
  if (handle === undefined) return undefined
  try {
    const stats = await handle.stat({ bigint: true })
    const pid = Number.parseInt(await handle.readFile('utf8'), 10)
    const holder = Number.isInteger(pid) && pid > 0 ? pid : undefined
    const stale = holder === undefined ? Date.now() - Number(stats.mtimeMs) > ABANDONED_MS : !isAlive(holder)
    return { key: fileKey(stats), holder, stale }
  } catch {
    return undefined
  } finally {
    await handle.close()
  }
}

/**
 * Removes the stale lock `file` if it is still at `path`, holding the first free `<path>.clear.<key>.<n>`.
 * A marker is removed only by its holder, and only once the file has left the path; a marker whose
 * holder exited is passed over, never removed. So one live process at most holds a marker for the
 * file, and only it can remove the file between its match and `rm`. True once the lock is removed.
 */
async function clearStaleLock(path: string, file: LockFile): Promise<boolean> {
  for (let generation = 0; generation < MARKER_GENERATIONS; generation += 1) {
    const marker = `${path}.clear.${file.key}.${generation}`
    if (!(await createHeld(marker, false))) {
      if ((await inspect(marker))?.stale === true) continue
      return false
    }
    let now
    try {
      now = await lockFs.stat(path, { bigint: true })
    } catch (error) {
      // Kept on anything but ENOENT: a free marker has to mean the file has left the path.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    const removing = now !== undefined && fileKey(now) === file.key
    if (removing) await lockFs.rm(path, { force: true })
    await lockFs.rm(marker, { force: true })
    return removing
  }
  return false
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
    if (await createHeld(path, true)) break
    const file = await inspect(path)
    if (file?.stale === true && (await clearStaleLock(path, file))) continue
    if (Date.now() >= deadline) {
      throw locked(file?.holder === undefined ? 'another process' : `process ${file.holder}${file.stale ? ', which has exited' : ''}`)
    }
    await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS))
  }

  try {
    return await run()
  } finally {
    await lockFs.rm(path, { force: true })
  }
}
