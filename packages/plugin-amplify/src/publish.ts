import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { link, mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

const LOCK_FILE = 'publish.lock'
const LOCK_RETRY_MS = 50
const LOCK_WAIT_MS = 30_000
/** An empty lock this old was left by a writer without hard links that died before writing its id. */
const ABANDONED_MS = 5000
/** Clear markers past this many dead holders are taken as a lock still held. */
const MARKER_GENERATIONS = 16
// `<kind>-<pid>-<id>`: two builds in one process each get their own directories.
const PID_ENTRY = /^(work|prev)-(\d+)-[0-9a-f]+$/

/**
 * The self-ignoring directory beside the output that holds every transient file
 * of a build: the lock, each build's work directory, the artifact it replaces.
 */
export function buildDirFor(out: string): string {
  return join(dirname(out), `${basename(out)}.build`)
}

/** This process's work directory; the artifact is assembled under it before it is published. */
export async function prepareWorkDir(out: string): Promise<string> {
  const buildDir = buildDirFor(out)
  await mkdir(buildDir, { recursive: true })
  await writeFile(join(buildDir, '.gitignore'), '*\n', { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error
  })
  await removeDeadEntries(buildDir, 'work')

  const work = join(buildDir, `work-${process.pid}-${randomBytes(4).toString('hex')}`)
  await mkdir(work)
  return work
}

/**
 * Replace `out` with `artifact` under the build lock: the current output is
 * renamed aside, the new one renamed in, the old one removed. A failed second
 * rename puts the old output back, so `out` is never left missing.
 */
export async function publishArtifact(out: string, artifact: string, label: string): Promise<void> {
  const buildDir = buildDirFor(out)
  await withLock(buildDir, label, async () => {
    await restoreInterruptedOutput(buildDir, out)
    await removeDeadEntries(buildDir, 'prev')
    await removeDeadEntries(buildDir, 'work')

    const previous = join(buildDir, `prev-${process.pid}-${randomBytes(4).toString('hex')}`)
    const hadOutput = existsSync(out)
    if (hadOutput) {
      await rename(out, previous)
    }
    try {
      await rename(artifact, out)
    } catch (error) {
      if (hadOutput) {
        await rename(previous, out)
      }
      throw error
    }
    await rm(previous, { recursive: true, force: true })
  })
}

function deadEntries(buildDir: string, kind: 'work' | 'prev'): string[] {
  return readdirSync(buildDir)
    .filter((name) => {
      const match = PID_ENTRY.exec(name)
      const pid = Number(match?.[2])
      return match?.[1] === kind && Number.isInteger(pid) && pid !== process.pid && !isAlive(pid)
    })
    .sort()
}

// A concurrent build owns its work directory until it exits, lock or not; only
// a dead process's entries are leftovers. A `prev-*` entry is read under the lock alone.
async function removeDeadEntries(buildDir: string, kind: 'work' | 'prev'): Promise<void> {
  for (const name of deadEntries(buildDir, kind)) {
    await rm(join(buildDir, name), { recursive: true, force: true })
  }
}

// A build killed between its two renames left the last good output aside: put it
// back before anything else, so a failing build after it still leaves one.
async function restoreInterruptedOutput(buildDir: string, out: string): Promise<void> {
  if (existsSync(out)) {
    return
  }
  const [interrupted] = deadEntries(buildDir, 'prev')
  if (interrupted) {
    await rename(join(buildDir, interrupted), out)
  }
}

// Keep in step with withFileLock() in packages/cli/src/file-lock.ts, which this
// package cannot import: a live holder is waited on and never broken, and a stale
// lock is removed only by the holder of a clear marker for that file.
async function withLock(buildDir: string, label: string, run: () => Promise<void>): Promise<void> {
  const path = join(buildDir, LOCK_FILE)
  const deadline = Date.now() + LOCK_WAIT_MS

  for (;;) {
    if (await createHeld(path, true)) break
    const file = await inspect(path)
    if (file?.stale === true && (await clearStaleLock(path, file))) continue
    if (Date.now() >= deadline) {
      const who = file?.holder === undefined ? 'another build' : `process ${file.holder}${file.stale ? ', which has exited' : ''}`
      throw new Error(`${label}: ${who} holds ${path}. Wait for it to finish, then build again.`)
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, LOCK_RETRY_MS))
  }

  try {
    await run()
  } finally {
    await rm(path, { force: true })
  }
}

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
  await writeFile(draft, `${process.pid}\n`, { flag: 'wx' })
  let linked: unknown
  try {
    await link(draft, path)
  } catch (error) {
    linked = error
  }
  await rm(draft, { force: true }).catch(() => undefined)
  if (linked === undefined) return true
  if ((linked as NodeJS.ErrnoException).code === 'EEXIST' || !fallback) return false
  return writeFile(path, `${process.pid}\n`, { flag: 'wx' }).then(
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
  const handle = await open(path, 'r').catch(() => undefined)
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
      now = await stat(path, { bigint: true })
    } catch (error) {
      // Kept on anything but ENOENT: a free marker has to mean the file has left the path.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    const removing = now !== undefined && fileKey(now) === file.key
    if (removing) await rm(path, { force: true })
    await rm(marker, { force: true })
    return removing
  }
  return false
}
