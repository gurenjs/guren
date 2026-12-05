/**
 * `guren release:record` (RFC 0040 §9): the one small record a deploy workflow writes, naming the commit released, the
 * pull requests and change records since the previous release, the environment, the migrations added since then
 * with their RFC 0034 judgement, how the deploy ended and what the post-deploy landmark check found. The previous
 * release is the workflow's to name (`--since`); the database is never read, so "applied" means added since then.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, posix, resolve } from 'node:path'

import { formatDestructiveFinding, judgeMigrations, readMigrationSources } from '@guren/orm/internal/migration-guard'

import { firstLine, redactSecrets } from './change/evidence'
import { printable, pullsOfCommit } from './change-stats-remote'
import { runGitRaw } from './changed-files'
import { inBatches, readPullRecord, recordContext, type RemoteOptions } from './dev-center-remote'
import { defaultGh, ghRepository, type GhRunner } from './github-cli'
import { writeFileAtomic } from './plan/beside'
import { escapeIssueText } from './sweep-issues'

export const RELEASE_RECORD_VERSION = 1
export const RELEASE_DIR = '.guren/releases'
/** Commits since the previous release that are listed and looked up; a longer range is counted, not listed. */
export const RELEASE_COMMIT_LIMIT = 100
export const DEPLOY_OUTCOMES = ['success', 'failure', 'cancelled', 'skipped', 'unknown'] as const
export type DeployOutcome = (typeof DEPLOY_OUTCOMES)[number]
// GitHub's environment names and artifact names both take these; the workflow builds the artifact name from it.
const ENVIRONMENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u
const SHA = /^[0-9a-f]{40}$/u

export interface ReleasePull {
  number: number
  title: string
  floor: 'low' | 'medium' | 'high' | 'unread'
  /** Why the floor is `unread`. */
  unread?: string
  holds: string[]
}

export interface ReleaseChanges {
  /** `first`: no previous release was named, so nothing is listed. */
  status: 'read' | 'first' | 'unavailable'
  reason?: string
  /** The first-parent commits since the previous release that touch the application, newest first. */
  commits: Array<{ sha: string; subject: string; pulls?: number[] }>
  /** Commits past {@link RELEASE_COMMIT_LIMIT}, counted and not listed. */
  omitted?: number
  pulls: ReleasePull[]
  /** Why the pull requests were not read, or what of them was not. */
  unread: string[]
}

export interface ReleaseMigration {
  /** The migration folder, from the application root. */
  dir: string
  state: 'added' | 'edited' | 'removed'
  /** The RFC 0034 findings, formatted; empty for one that destroys nothing. */
  destructive: string[]
  /** Its `-- guren:allow-destructive` marker covers the findings. */
  acknowledged?: true
}

export interface ReleaseMigrations {
  status: 'read' | 'unread'
  reason?: string
  /** `range`: added since the previous release; `all`: every migration of the commit, for a first release. */
  basis: 'range' | 'all'
  impact: 'none' | 'additive' | 'destructive' | 'unknown'
  migrations: ReleaseMigration[]
}

export interface ReleasePostDeploy {
  status: 'pass' | 'fail' | 'inconclusive' | 'not-run' | 'unread'
  reason?: string
  origin?: string
  landmarksOnly?: boolean
  features?: { pass: number; fail: number; authRequired: number; skipped: number }
}

export interface ReleaseRecord {
  recordVersion: typeof RELEASE_RECORD_VERSION
  commit: string
  since: string | null
  environment: string
  recordedAt: string
  deploy: DeployOutcome
  changes: ReleaseChanges
  migrations: ReleaseMigrations
  postDeploy: ReleasePostDeploy
}

export interface ReleaseRecordOptions extends Pick<RemoteOptions, 'downloadRecord'> {
  environment: string
  /** The previous release's commit; `undefined` or empty for a first release. */
  since?: string
  deploy?: DeployOutcome
  /** `browser:doctor --json` output; `undefined` when the check did not run. */
  doctorFile?: string
  /** Look the pull requests and their change records up through gh. Defaults to true. */
  remote?: boolean
  gh?: GhRunner
  now?: Date
}

export function validEnvironment(name: string): boolean {
  return ENVIRONMENT_NAME.test(name)
}

async function git(cwd: string, args: string[]): Promise<string | null> {
  return runGitRaw(cwd, args)
}

export async function readReleaseChanges(cwd: string, commit: string, since: string | null, options: Pick<ReleaseRecordOptions, 'remote' | 'gh' | 'downloadRecord'> = {}): Promise<ReleaseChanges> {
  const changes: ReleaseChanges = { status: 'read', commits: [], pulls: [], unread: [] }
  if (since === null) return { ...changes, status: 'first', reason: 'No previous release was named, so the changes it contains are not listed.' }
  if ((await git(cwd, ['merge-base', '--is-ancestor', since, commit])) === null) {
    return { ...changes, status: 'unavailable', reason: `The previous release ${since.slice(0, 12)} is not in this checkout's history of ${commit.slice(0, 12)} (a shallow clone, or a history rewritten since), so the changes are not listed.` }
  }
  const log = await git(cwd, ['log', '--first-parent', '--format=%H%x1f%s', `${since}..${commit}`, '--', '.'])
  if (log === null) return { ...changes, status: 'unavailable', reason: 'git could not list the commits since the previous release.' }
  const all = log.split('\n').filter((line) => line.length > 0).map((line) => {
    const [sha = '', subject = ''] = line.split('\x1f')
    return { sha, subject: printable(subject) }
  })
  changes.commits = all.slice(0, RELEASE_COMMIT_LIMIT)
  if (all.length > RELEASE_COMMIT_LIMIT) changes.omitted = all.length - RELEASE_COMMIT_LIMIT
  if (options.remote === false) {
    changes.unread.push('The pull requests were not looked up (--no-remote).')
    return changes
  }
  const gh = options.gh ?? defaultGh
  const repository = await ghRepository(gh, cwd)
  if (!repository) {
    changes.unread.push('gh could not name the repository (no gh, no login, or no GitHub remote), so the pull requests and their change records are not read.')
    return changes
  }
  const context = recordContext(gh, repository, cwd, options.downloadRecord)
  const numbers = new Set<number>()
  await inBatches(changes.commits, 4, async (entry) => {
    const pulls = await pullsOfCommit(context, entry.sha)
    if (pulls === undefined) changes.unread.push(`GitHub could not say which pull request ${entry.sha.slice(0, 12)} came from.`)
    else {
      entry.pulls = pulls
      for (const number of pulls) numbers.add(number)
    }
  })
  if (changes.omitted) changes.unread.push(`${changes.omitted} older commits were not looked up.`)
  const pulls = await inBatches([...numbers].sort((a, b) => b - a), 4, async (number): Promise<ReleasePull | undefined> => {
    const viewed = await gh(['pr', 'view', String(number), '--repo', context.repo, '--json', 'number,title,headRefOid,baseRefName'], cwd)
    let row: { number?: unknown; title?: unknown; headRefOid?: unknown; baseRefName?: unknown } | undefined
    try {
      row = viewed.ok ? JSON.parse(viewed.stdout) : undefined
    } catch {
      row = undefined
    }
    if (!row || row.number !== number || typeof row.headRefOid !== 'string' || !SHA.test(row.headRefOid) || typeof row.baseRefName !== 'string') {
      changes.unread.push(`#${number} could not be read from GitHub.`)
      return undefined
    }
    const read = await readPullRecord({ headRefOid: row.headRefOid, baseRefName: row.baseRefName }, context)
    const title = typeof row.title === 'string' ? printable(row.title) : ''
    if (read.state === 'recorded') return { number, title, floor: read.verdict.floor, holds: [...new Set(read.verdict.holds.map(printable))].sort() }
    const unread = read.state === 'unlisted' ? `its change.yml runs could not be listed${read.reason ? ` (${printable(read.reason)})` : ''}` : {
      running: 'its change.yml run is still going',
      failed: 'its change.yml run failed before it recorded the change',
      missing: 'no change.yml run on its head left a readable record (expired, never run, or the upload failed)',
    }[read.state]
    return { number, title, floor: 'unread', unread, holds: [] }
  })
  changes.pulls = pulls.filter((pull): pull is ReleasePull => pull !== undefined)
  return changes
}

/** The migration folders (each a directory holding `migration.sql`) a commit's tree has, from the application root. */
async function migrationDirs(cwd: string, rev: string): Promise<Set<string> | undefined> {
  // ls-tree names paths from the directory it runs in, which is the application root.
  const listed = await git(cwd, ['ls-tree', '-r', '--name-only', rev, '--', '.'])
  if (listed === null) return undefined
  return new Set(listed.split('\n').filter((path) => posix.basename(path) === 'migration.sql' && posix.dirname(path) !== '.').map((path) => posix.dirname(path)))
}

export async function readReleaseMigrations(cwd: string, commit: string, since: string | null): Promise<ReleaseMigrations> {
  const basis = since === null ? 'all' : 'range'
  const unread = (reason: string): ReleaseMigrations => ({ status: 'unread', reason, basis, impact: 'unknown', migrations: [] })
  const head = await migrationDirs(cwd, commit)
  if (!head) return unread(`git could not list the tree of ${commit.slice(0, 12)}.`)
  const before = since === null ? new Set<string>() : await migrationDirs(cwd, since)
  if (!before) return unread(`git could not list the tree of the previous release ${since!.slice(0, 12)}.`)
  const migrations: ReleaseMigration[] = []
  if (since !== null) {
    const changed = await git(cwd, ['diff', '--name-only', '--no-renames', '--relative', since, commit, '--', '.'])
    if (changed === null) return unread('git could not compare the commit with the previous release.')
    const touched = new Set(changed.split('\n').filter((path) => path.length > 0).map((path) => posix.dirname(path)))
    for (const dir of [...before].sort()) {
      if (!head.has(dir)) migrations.push({ dir, state: 'removed', destructive: ['an applied migration was deleted'] })
      else if (touched.has(dir)) migrations.push({ dir, state: 'edited', destructive: ['an applied migration was edited'] })
    }
  }
  const added = [...head].filter((dir) => !before.has(dir)).sort()
  const byFolder = new Map<string, string[]>()
  for (const dir of added) byFolder.set(posix.dirname(dir), [...(byFolder.get(posix.dirname(dir)) ?? []), posix.basename(dir)])
  for (const [folder, names] of byFolder) {
    // Read from the checkout, which is the commit released; the earlier statements of these same migrations exempt
    // a table they create, sound because they are the ones the release applies.
    let judged: ReturnType<typeof judgeMigrations>
    try {
      judged = judgeMigrations(readMigrationSources(join(cwd, folder), names, folder), { exemptCreatedInRun: true })
    } catch (error) {
      return unread(`${folder}: the migrations could not be judged: ${firstLine(error)}`)
    }
    for (const name of names) {
      const acknowledged = judged.acknowledged.find((entry) => entry.migration === name)
      const findings = acknowledged ? acknowledged.findings : judged.unacknowledged.filter((finding) => finding.migration === name)
      migrations.push({ dir: `${folder}/${name}`, state: 'added', destructive: findings.map(formatDestructiveFinding), ...(acknowledged ? { acknowledged: true as const } : {}) })
    }
  }
  const impact = migrations.some((entry) => entry.destructive.length > 0) ? 'destructive' : migrations.length > 0 ? 'additive' : 'none'
  return { status: 'read', basis, impact, migrations }
}

/** The landmark check's result from `browser:doctor --json`, or why it did not read. */
export async function readReleaseDoctor(path: string | undefined): Promise<ReleasePostDeploy> {
  if (path === undefined) return { status: 'not-run', reason: 'No landmark check ran after the deploy.' }
  let report: { result?: unknown; origin?: unknown; landmarksOnly?: unknown; features?: unknown; reasons?: unknown }
  try {
    report = JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    return { status: 'unread', reason: `${path} did not read as browser:doctor --json output: ${firstLine(error)}` }
  }
  if (typeof report !== 'object' || report === null || !['pass', 'fail', 'inconclusive'].includes(report.result as string) || !Array.isArray(report.features)) {
    return { status: 'unread', reason: `${path} is not browser:doctor --json output.` }
  }
  const features = { pass: 0, fail: 0, authRequired: 0, skipped: 0 }
  for (const feature of report.features as Array<{ status?: unknown }>) {
    if (feature?.status === 'pass') features.pass += 1
    else if (feature?.status === 'fail') features.fail += 1
    else if (feature?.status === 'auth-required') features.authRequired += 1
    else features.skipped += 1
  }
  const reasons = Array.isArray(report.reasons) ? report.reasons.filter((reason): reason is string => typeof reason === 'string').map(printable) : []
  return {
    status: report.result as ReleasePostDeploy['status'],
    ...(reasons.length > 0 ? { reason: reasons.join(' ') } : {}),
    ...(typeof report.origin === 'string' ? { origin: printable(report.origin) } : {}),
    landmarksOnly: report.landmarksOnly === true,
    features,
  }
}

export async function recordRelease(cwd: string, options: ReleaseRecordOptions): Promise<ReleaseRecord> {
  if (!validEnvironment(options.environment)) throw new Error(`--environment must be 1 to 64 letters, digits, '.', '_' or '-', starting with a letter or digit: ${JSON.stringify(options.environment)}`)
  const since = options.since === undefined || options.since === '' ? null : options.since
  if (since !== null && !SHA.test(since)) throw new Error(`--since must be the previous release's full commit SHA: ${JSON.stringify(since)}`)
  const commit = (await git(cwd, ['rev-parse', '--verify', 'HEAD^{commit}']))?.trim()
  if (!commit || !SHA.test(commit)) throw new Error('git could not name the commit checked out here.')
  const [changes, migrations, postDeploy] = await Promise.all([
    readReleaseChanges(cwd, commit, since, options),
    readReleaseMigrations(cwd, commit, since),
    readReleaseDoctor(options.doctorFile),
  ])
  return {
    recordVersion: RELEASE_RECORD_VERSION,
    commit,
    since,
    environment: options.environment,
    recordedAt: (options.now ?? new Date()).toISOString(),
    deploy: options.deploy ?? 'unknown',
    changes,
    migrations,
    postDeploy,
  }
}

/** Whether the record names a failure a person must look at: the command exits non-zero on it. */
export function releaseFailed(record: ReleaseRecord): string | undefined {
  if (record.postDeploy.status === 'fail' || record.postDeploy.status === 'inconclusive') return `The landmark check after the deploy is ${record.postDeploy.status}.`
  if (record.postDeploy.status === 'unread') return 'The landmark check ran, and its report did not read.'
  return undefined
}

export function renderReleaseMarkdown(record: ReleaseRecord): string {
  const short = (sha: string) => `\`${sha.slice(0, 12)}\``
  const { changes, migrations, postDeploy } = record
  const lines = [
    `## Release ${short(record.commit)} to ${record.environment}`,
    '',
    `Deploy: **${record.deploy}**. Post-deploy check: **${postDeploy.status}**. Migration impact: **${migrations.impact}**.`,
    record.since ? `Since the previous release ${short(record.since)}.` : 'No previous release was named.',
    '',
    '### Changes',
    '',
  ]
  if (changes.status !== 'read') lines.push(escapeIssueText(changes.reason ?? ''))
  else if (changes.commits.length === 0) lines.push('No commit since the previous release touches the application.')
  else {
    if (changes.pulls.length > 0) {
      lines.push('| Pull request | Floor | Holds |', '| --- | --- | --- |')
      for (const pull of changes.pulls) lines.push(`| #${pull.number} ${escapeIssueText(pull.title).replace(/\|/gu, '\\|')} | ${pull.floor} | ${pull.holds.join(', ') || (pull.unread ? escapeIssueText(pull.unread) : '')} |`)
      lines.push('')
    }
    const loose = changes.commits.filter((entry) => entry.pulls !== undefined && entry.pulls.length === 0)
    if (loose.length > 0) lines.push(`Commits no merged pull request is tied to: ${loose.map((entry) => `${short(entry.sha)} ${escapeIssueText(entry.subject)}`).join('; ')}.`, '')
    lines.push(`${changes.commits.length}${changes.omitted ? ` of ${changes.commits.length + changes.omitted}` : ''} commits listed in release.json.`)
  }
  for (const reason of changes.unread) lines.push('', `Not read: ${escapeIssueText(reason)}`)
  lines.push('', '### Migrations', '')
  if (migrations.status === 'unread') lines.push(`Not read: ${escapeIssueText(migrations.reason ?? '')}`)
  else if (migrations.migrations.length === 0) lines.push(migrations.basis === 'all' ? 'The commit has no migration.' : 'No migration was added or changed since the previous release.')
  else {
    if (migrations.basis === 'all') lines.push('Every migration of the commit, since no previous release was named:', '')
    for (const entry of migrations.migrations) {
      const destructive = entry.destructive.length > 0 ? `: ${entry.destructive.map(escapeIssueText).join('; ')}${entry.acknowledged ? ' (acknowledged by its marker)' : ''}` : ''
      lines.push(`- \`${entry.dir}\` ${entry.state}${destructive}`)
    }
  }
  lines.push('', '### After the deploy', '')
  if (postDeploy.features) {
    const { pass, fail, authRequired, skipped } = postDeploy.features
    lines.push(`${postDeploy.origin ? `${escapeIssueText(postDeploy.origin)}: ` : ''}${pass} passed, ${fail} failed, ${authRequired} behind sign-in, ${skipped} skipped${postDeploy.landmarksOnly ? ' (landmarks only)' : ''}.`)
  }
  if (postDeploy.reason) lines.push(escapeIssueText(postDeploy.reason))
  return `${lines.join('\n')}\n`
}

/** Writes `release.json` and `release.md`; the default directory ignores itself. */
export async function writeReleaseRecord(cwd: string, dir: string, record: ReleaseRecord): Promise<string> {
  const target = resolve(cwd, dir)
  await mkdir(target, { recursive: true })
  if (resolve(cwd, RELEASE_DIR) === target) {
    await writeFile(join(target, '.gitignore'), '*\n', { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
    })
  }
  const json = `${JSON.stringify(record, (_key, inner: unknown) => (typeof inner === 'string' ? redactSecrets(inner) : inner), 2)}\n`
  await writeFileAtomic(join(target, 'release.json'), json)
  await writeFileAtomic(join(target, 'release.md'), redactSecrets(renderReleaseMarkdown(record)))
  return target
}
