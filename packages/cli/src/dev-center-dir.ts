/** `.guren/dev-center/`, where both Dev Centers keep what they write: `guren dev-center`'s record and every decision. */
import { constants } from 'node:fs'
import { lstat, mkdir, open, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { DecisionLogEntry } from './dev-center-decision-page'

export const DEV_CENTER_DIR = '.guren/dev-center'
/** Every decision a listener took or refused, one JSON line each (RFC 0040 §12 names `.guren/decisions.log`; this directory ignores itself). */
export const DECISIONS_LOG_FILE = `${DEV_CENTER_DIR}/decisions.log`

/** `.guren/dev-center/`, refused where it or `.guren/` is a link: a checkout can track one pointing anywhere. */
export async function stateDir(cwd: string): Promise<string> {
  for (const path of [join(cwd, '.guren'), join(cwd, DEV_CENTER_DIR)]) {
    const info = await lstat(path).catch(() => undefined)
    if (info?.isSymbolicLink()) throw new Error(`${path} is a symbolic link; the Dev Center records its address only in a directory of the checkout`)
  }
  const dir = join(cwd, DEV_CENTER_DIR)
  await mkdir(dir, { recursive: true })
  // A decision's log holds the person's review text and waiver reasons, which no `git add -A` should take.
  await writeFile(join(dir, '.gitignore'), '*\n', { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error
  })
  return dir
}

/** Appended with O_NOFOLLOW inside the checked state directory, so a tracked link at that path is refused. */
export async function appendDecision(cwd: string, entry: DecisionLogEntry): Promise<void> {
  await stateDir(cwd)
  const handle = await open(join(cwd, DECISIONS_LOG_FILE), constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o600)
  try {
    await handle.write(`${JSON.stringify(entry)}\n`)
  } finally {
    await handle.close()
  }
}
