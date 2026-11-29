/**
 * The audit of each side of a change (RFC 0040 §3): a revision is exported from git objects into
 * a temp directory, given the install that is on disk when its lockfile is that install's, and
 * audited by this CLI in a child. It runs the application's code under the caller's environment,
 * as `guren audit` does.
 */
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { promisify } from 'node:util'

import type { AuditReport } from '../audit'
import { cliEntry } from '../cli-entry'
import { bunExecutable } from '../subprocess'
import type { ChangeSide, ResolvedChange } from './resolve'
import type { SecurityRecordPair, SecurityRecords } from './security-records'

const execute = promisify(execFile)

const LOCKFILES = ['bun.lock', 'bun.lockb']
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
const CODEGEN_TIMEOUT_MS = 60_000
const INSTALL_TIMEOUT_MS = 300_000
const AUDIT_TIMEOUT_MS = 120_000
const OUTPUT_LIMIT = 64 * 1024 * 1024

type RevisionAudit = { report: AuditReport } | { unavailable: string }

/**
 * The audit of both sides, or why the two could not be compared; never one side alone.
 * `loadedCode` is set once a child ran in an export, whether or not it reported.
 */
export type ChangeAudits = ({ base: AuditReport; head: AuditReport } | { unavailable: string; loadedCode?: true }) & {
  /** Each side's per-route security records, read in the same exports (RFC 0040 §3). */
  records?: SecurityRecordPair
}

/** The repository root, then each directory down to the application root, each with its trailing slash. */
function installDirectories(appPrefix: string): string[] {
  const segments = appPrefix.split('/').filter((segment) => segment.length > 0)
  return ['', ...segments.map((_, index) => `${segments.slice(0, index + 1).join('/')}/`)]
}

const git = (cwd: string, args: string[]): Promise<string | undefined> =>
  execute('git', args, { cwd, maxBuffer: OUTPUT_LIMIT }).then((result) => result.stdout.replace(/\n$/, ''), () => undefined)

/**
 * Why the install on disk does not serve an export: a package that resolves into this repository
 * (a workspace member, a `link:` or `file:` dependency) runs the working tree's copy at both
 * commits. Read from the manifest's own words and from the top-level links; a link nested inside
 * an installed package is not walked.
 */
async function repositoryPackage(root: string, directory: string): Promise<string | undefined> {
  const manifest: unknown = await readFile(join(root, directory, 'package.json'), 'utf8').then(JSON.parse, () => undefined)
  if (typeof manifest === 'object' && manifest !== null) {
    const fields = manifest as Record<string, unknown>
    if (fields.workspaces !== undefined) return `${directory}package.json declares workspaces`
    for (const field of DEPENDENCY_FIELDS) {
      const local = Object.entries((fields[field] as Record<string, unknown> | undefined) ?? {}).find(([, spec]) => typeof spec === 'string' && /^(?:workspace|link|file):/.test(spec))
      if (local) return `${local[0]} is installed from ${String(local[1])}`
    }
  }
  const modules = join(root, directory, 'node_modules')
  const [repository, entries] = [await realpath(root), await readdir(modules).catch(() => [] as string[])]
  const names = (await Promise.all(entries.map(async (entry) => (entry.startsWith('@') ? (await readdir(join(modules, entry)).catch(() => [] as string[])).map((name) => `${entry}/${name}`) : [entry])))).flat()
  for (const name of names) {
    if (!(await lstat(join(modules, name)).catch(() => undefined))?.isSymbolicLink()) continue
    const target = await realpath(join(modules, name)).catch(() => undefined)
    if (target?.startsWith(`${repository}${sep}`) && !target.includes(`${sep}node_modules${sep}`)) return `${name} is installed as a link into this repository`
  }
  return undefined
}

/**
 * Writes the regular files of `rev` under `tree`, each as its blob and nothing else: a checkout
 * would run the smudge and end-of-line filters, and what was audited would not be what was
 * committed. Returns why the commit cannot be exported, when it cannot.
 */
export async function exportBlobs(root: string, rev: string, tree: string, appPrefix: string, select?: (path: string) => boolean): Promise<string | undefined> {
  const listing = await git(root, ['ls-tree', '-r', '-z', '--full-tree', rev])
  if (listing === undefined) return 'git could not list its files'
  const entries = listing.split('\0').filter((entry) => entry.length > 0).map((entry) => {
    const [mode, , sha] = entry.slice(0, entry.indexOf('\t')).split(' ')
    return { mode: mode!, sha: sha!, path: entry.slice(entry.indexOf('\t') + 1) }
  }).filter((entry) => !select || select(entry.path))
  // A tracked link inside the application (`.guren` pointing into the install) would carry a child's writes out of the export.
  const link = entries.find((entry) => entry.mode === '120000' && entry.path.startsWith(appPrefix))
  if (link) return `it tracks the symlink ${link.path}, which an export would follow out of itself`
  const files = entries.filter((entry) => entry.mode.startsWith('100'))

  const batch = spawn('git', ['cat-file', '--batch'], { cwd: root, stdio: ['pipe', 'pipe', 'ignore'] })
  batch.stdin.end(`${files.map((file) => file.sha).join('\n')}\n`)
  let buffer = Buffer.alloc(0)
  let written = 0
  let size: number | undefined
  for await (const chunk of batch.stdout as AsyncIterable<Buffer>) {
    buffer = Buffer.concat([buffer, chunk])
    while (written < files.length) {
      if (size === undefined) {
        const end = buffer.indexOf(0x0a)
        if (end === -1) break
        // `<sha> blob <size>`, or `<sha> missing` for a blob a partial clone does not hold.
        size = Number(buffer.subarray(0, end).toString().split(' ')[2])
        if (!Number.isInteger(size)) return `git could not read ${files[written]!.path}`
        buffer = buffer.subarray(end + 1)
      }
      if (buffer.length < size + 1) break
      const target = join(tree, files[written]!.path)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, buffer.subarray(0, size))
      buffer = buffer.subarray(size + 1)
      size = undefined
      written++
    }
  }
  return written === files.length ? undefined : 'git did not return every file'
}

function parseReport(stdout: string): AuditReport | undefined {
  // A module the application imports may print ahead of the report.
  const start = stdout.lastIndexOf('{\n  "cwd":')
  try {
    const value: unknown = JSON.parse(start === -1 ? stdout : stdout.slice(start))
    return typeof value === 'object' && value !== null && Array.isArray((value as { findings?: unknown }).findings) ? (value as AuditReport) : undefined
  } catch {
    return undefined
  }
}

async function recordsExport(appDir: string): Promise<SecurityRecords | { unavailable: string }> {
  try {
    const { stdout } = await execute(process.execPath, [cliEntry(), 'change:records', '--json', '--app', appDir], { cwd: appDir, timeout: AUDIT_TIMEOUT_MS, maxBuffer: OUTPUT_LIMIT })
    // A module the application imports may print ahead of the records.
    const line = stdout.trimEnd().split('\n').at(-1) ?? ''
    const value: unknown = JSON.parse(line)
    if (typeof value === 'object' && value !== null && Array.isArray((value as { routes?: unknown }).routes)) return value as SecurityRecords
    return { unavailable: 'change:records printed no records there' }
  } catch (error) {
    const failure = error as { stderr?: unknown; killed?: boolean }
    if (failure.killed) return { unavailable: 'change:records did not finish there' }
    const reason = typeof failure.stderr === 'string' ? failure.stderr.trim().split('\n').at(-1) : undefined
    return { unavailable: reason ? reason.replace(/^No security records: /u, '') : 'change:records printed no records there' }
  }
}

async function auditExport(appDir: string): Promise<RevisionAudit> {
  const run = (args: string[], timeout: number) => execute(process.execPath, [cliEntry(), ...args, '--app', appDir], { cwd: appDir, timeout, maxBuffer: OUTPUT_LIMIT })
  // Where `.guren/` is not committed, the routes file does not load without it; a codegen that fails shows in the audit.
  await run(['codegen'], CODEGEN_TIMEOUT_MS).catch(() => undefined)
  let stdout: string
  try {
    stdout = (await run(['audit', '--json', '--no-deps'], AUDIT_TIMEOUT_MS)).stdout
  } catch (error) {
    // Exit 1 is an audit with failures, which still prints its report.
    const failure = error as { code?: unknown; killed?: boolean; stdout?: unknown }
    if (failure.code !== 1 || failure.killed || typeof failure.stdout !== 'string') return { unavailable: 'the audit did not finish there' }
    stdout = failure.stdout
  }
  const report = parseReport(stdout)
  return report ? { report } : { unavailable: 'the audit printed no report there' }
}

/** Each revision exported with the install on disk linked in, or why they could not be; never some alone. */
export type RevisionExports<Side extends string> =
  | { trees: Record<Side, string>; dispose: () => Promise<void> }
  | { unavailable: string }

export interface ExportRevisionsOptions {
  /**
   * `refuse` (the default) refuses a revision whose lockfile is not the one installed: its dependencies are not here,
   * and another install's would answer for the wrong code. `frozen` installs that revision from its own lockfile.
   */
  otherLockfile?: 'refuse' | 'frozen'
}

/**
 * Exports every revision of `revisions` under one temp directory, each with the install on disk
 * linked in, and returns the application directory in each. `verb` completes "the <side> was not …"
 * in a refusal.
 */
export async function exportRevisions<Side extends string>(cwd: string, appPrefix: string, revisions: Record<Side, string>, verb: string, options: ExportRevisionsOptions = {}): Promise<RevisionExports<Side>> {
  const unavailable = (reason: string): RevisionExports<Side> => ({ unavailable: reason })
  const root = await git(cwd, ['rev-parse', '--show-toplevel'])
  if (root === undefined) return unavailable('git could not name the repository root')
  const directories = installDirectories(appPrefix)
  const installs = directories.filter((directory) => existsSync(join(root, directory, 'node_modules')))
  if (installs.length === 0) return unavailable('no node_modules is installed here; run bun install')
  for (const directory of directories) {
    const local = await repositoryPackage(root, directory)
    if (local) return unavailable(`${local}, so each commit's own copy of that code would not be the one that runs`)
  }

  // Blob ids, since a binary `bun.lockb` does not survive being read as text.
  const lockfiles = directories.flatMap((directory) => LOCKFILES.map((lockfile) => `${directory}${lockfile}`))
  const installed = new Map(await Promise.all(lockfiles.map(async (path) => [path, existsSync(join(root, path)) ? await git(root, ['hash-object', '--no-filters', '--', path]) : undefined] as const)))
  if ([...installed.values()].every((id) => id === undefined)) return unavailable('no lockfile here says which install this is')
  const sides = Object.keys(revisions) as Side[]
  const installing = new Set<Side>()
  for (const side of sides) {
    for (const path of lockfiles) {
      if ((await git(root, ['rev-parse', '--verify', '--quiet', `${revisions[side]}:${path}`])) === installed.get(path)) continue
      if (options.otherLockfile !== 'frozen') return unavailable(`the ${side} was not ${verb}: ${path} at ${revisions[side].slice(0, 12)} is not the lockfile installed here`)
      installing.add(side)
    }
  }

  const scratch = await mkdtemp(join(tmpdir(), 'guren-change-audit-'))
  const dispose = (): Promise<void> => rm(scratch, { recursive: true, force: true })
  const exportSide = async (side: Side): Promise<string | undefined> => {
    const tree = join(scratch, side)
    try {
      const refused = await exportBlobs(root, revisions[side], tree, appPrefix)
      if (refused) return refused
      if (installing.has(side)) return await installFrozen(tree, directories)
      for (const directory of installs) {
        await mkdir(join(tree, directory), { recursive: true })
        if (!existsSync(join(tree, directory, 'node_modules'))) await symlink(join(root, directory, 'node_modules'), join(tree, directory, 'node_modules'), 'junction')
      }
      return undefined
    } catch (error) {
      return (error as Error).message.split('\n')[0]
    }
  }
  // Every export stands before any runs: a commit that cannot be exported leaves no code loaded.
  for (const side of sides) {
    const refused = await exportSide(side)
    if (refused !== undefined) {
      await dispose()
      return unavailable(`the ${side} was not ${verb}: ${revisions[side].slice(0, 12)} could not be exported: ${refused}`)
    }
  }
  return { trees: Object.fromEntries(sides.map((side) => [side, join(scratch, side, appPrefix)])) as Record<Side, string>, dispose }
}

/** Installs each directory of an export that carries a lockfile from that lockfile, or says why it did not install. */
async function installFrozen(tree: string, directories: readonly string[]): Promise<string | undefined> {
  const locked = directories.filter((directory) => LOCKFILES.some((lockfile) => existsSync(join(tree, directory, lockfile))))
  if (locked.length === 0) return 'it has no lockfile to install from'
  for (const directory of locked) {
    try {
      await execute(bunExecutable(), ['install', '--frozen-lockfile'], { cwd: join(tree, directory), timeout: INSTALL_TIMEOUT_MS, maxBuffer: OUTPUT_LIMIT })
    } catch (error) {
      const failure = error as { killed?: boolean; stderr?: unknown }
      return failure.killed ? `bun install --frozen-lockfile did not finish in ${directory || 'the repository root'}` : `bun install --frozen-lockfile failed in ${directory || 'the repository root'}${typeof failure.stderr === 'string' && failure.stderr.trim() ? `: ${failure.stderr.trim().split('\n').at(-1)}` : ''}`
    }
  }
  return undefined
}

/** Audits both sides of `change`, or neither, and reads both sides' security records in the same exports. */
export async function auditChangeRevisions(cwd: string, change: ResolvedChange): Promise<ChangeAudits> {
  const exported = await exportRevisions<ChangeSide>(cwd, change.appPrefix, { head: change.head, base: change.mergeBase }, 'audited')
  if ('unavailable' in exported) return { unavailable: exported.unavailable, records: { unavailable: exported.unavailable } }
  try {
    const [base, head] = [await auditExport(exported.trees.base), await auditExport(exported.trees.head)]
    const [baseRecords, headRecords] = [await recordsExport(exported.trees.base), await recordsExport(exported.trees.head)]
    // Only the head unreadable is the change's doing; a base that will not read says nothing against it.
    const records: SecurityRecordPair = 'unavailable' in baseRecords
      ? { unavailable: `the base's records were not read: ${baseRecords.unavailable}`, side: 'base', ...('unavailable' in headRecords ? {} : { head: headRecords }) }
      : 'unavailable' in headRecords ? { unavailable: `the head's records were not read: ${headRecords.unavailable}`, side: 'head' }
        : { base: baseRecords, head: headRecords }
    if ('unavailable' in head) return { unavailable: `the head was not audited: ${head.unavailable}`, loadedCode: true, records }
    if ('unavailable' in base) return { unavailable: `the base was not audited: ${base.unavailable}`, loadedCode: true, records }
    return { base: base.report, head: head.report, records }
  } finally {
    await exported.dispose()
  }
}

/** The head's records alone, or why not; `exported` says the head did export, so its own code would not read. */
export type HeadRecords = SecurityRecords | { unavailable: string; exported: boolean }

/**
 * Exports the head alone and reads its security records: what a stored base record is compared
 * with, and what every run writes into its record for later changes, whether or not the base exported.
 */
export async function readHeadRecords(cwd: string, change: ResolvedChange): Promise<HeadRecords> {
  const exported = await exportRevisions(cwd, change.appPrefix, { head: change.head }, 'read')
  if ('unavailable' in exported) return { unavailable: exported.unavailable, exported: false }
  try {
    // Where `.guren/` is not committed, the routes file does not load without it.
    await execute(process.execPath, [cliEntry(), 'codegen', '--app', exported.trees.head], { cwd: exported.trees.head, timeout: CODEGEN_TIMEOUT_MS, maxBuffer: OUTPUT_LIMIT }).catch(() => undefined)
    const records = await recordsExport(exported.trees.head)
    return 'unavailable' in records ? { unavailable: `the head's records were not read: ${records.unavailable}`, exported: true } : records
  } finally {
    await exported.dispose()
  }
}
