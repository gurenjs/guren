import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { link, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

const LOCK_FILE = 'publish.lock'
const LOCK_RETRY_MS = 50
const LOCK_WAIT_MS = 30_000
/** A lock with no id in it for this long was left by a build that died before writing one. */
const ABANDONED_MS = 5000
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
// package cannot import: a live holder is waited on and never broken.
async function withLock(buildDir: string, label: string, run: () => Promise<void>): Promise<void> {
  const path = join(buildDir, LOCK_FILE)
  const deadline = Date.now() + LOCK_WAIT_MS

  for (;;) {
    try {
      await writeFile(path, `${process.pid}\n`, { flag: 'wx' })
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    const holder = await lockHolder(path)
    if (holder === undefined ? await isAbandoned(path) : !isAlive(holder)) {
      await clearDeadLock(path, holder)
      continue
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `${label}: ${holder === undefined ? 'another build' : `process ${holder}`} holds ${path}. Wait for it to finish, then build again.`,
      )
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, LOCK_RETRY_MS))
  }

  try {
    await run()
  } finally {
    await rm(path, { force: true })
  }
}

async function lockHolder(path: string): Promise<number | undefined> {
  const text = await readFile(path, 'utf8').catch(() => '')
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
  const written = await stat(path).then(
    (stats) => stats.mtimeMs,
    () => undefined,
  )
  return written !== undefined && Date.now() - written > ABANDONED_MS
}

// Moved aside first, so only one of several waiters clears it; a lock another
// waiter took in between is linked back.
async function clearDeadLock(path: string, dead: number | undefined): Promise<void> {
  const aside = `${path}.${process.pid}`
  try {
    await rename(path, aside)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  if ((await lockHolder(aside)) !== dead) await link(aside, path).catch(() => undefined)
  await rm(aside, { force: true })
}
