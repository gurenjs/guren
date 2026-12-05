/**
 * `guren release:record` (RFC 0040 §9): the one small record a deploy workflow writes, naming the commit released, the
 * pull requests and change records since the previous release, the environment, the migrations added since then
 * with their RFC 0034 judgement, the routes `release:check` found on the prototype fixture, how the deploy ended and
 * what the post-deploy landmark check found. The previous
 * release is `--since`, or the newest record of `--previous-from`'s runs whose deploy succeeded; the database is
 * never read, so "applied" means added since then.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, posix, resolve } from 'node:path'

import { formatDestructiveFinding, judgeMigrations, readMigrationSources } from '@guren/orm/internal/migration-guard'

import { firstLine, redactSecrets } from './change/evidence'
import { printable, pullsOfCommit } from './change-stats-remote'
import { runGitRaw } from './changed-files'
import { inBatches, readPullRecord, recordContext, type RemoteOptions } from './dev-center-remote'
import { readArtifactJson } from './github-artifact'
import { defaultGh, ghRepository, type GhRepository, type GhRunner } from './github-cli'
import { writeFileAtomic } from './plan/beside'
import { describePrototypeRoute, RELEASE_CHECK_VERSION, type PrototypeRoute } from './release-check'
import { escapeIssueText } from './sweep-issues'

export const RELEASE_RECORD_VERSION = 1
export const RELEASE_DIR = '.guren/releases'
/** Commits since the previous release that are listed and looked up; a longer range is counted, not listed. */
export const RELEASE_COMMIT_LIMIT = 100
/** Runs of the deploy workflow read when looking for the previous release; past it the previous release is not read. */
export const RELEASE_RUN_LIMIT = 500
export const DEPLOY_OUTCOMES = ['success', 'failure', 'cancelled', 'skipped', 'unknown'] as const
export type DeployOutcome = (typeof DEPLOY_OUTCOMES)[number]
// GitHub's environment names and artifact names both take these; the workflow builds the artifact name from it.
const ENVIRONMENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u
const WORKFLOW_FILE = /^[A-Za-z0-9._-]+\.ya?ml$/u
const SHA = /^[0-9a-f]{40}$/u
const RECORD_BYTES_LIMIT = 1024 * 1024

export interface ReleasePull {
  number: number
  title: string
  floor: 'low' | 'medium' | 'high' | 'unread'
  /** Why the floor is `unread`. */
  unread?: string
  holds: string[]
}

export interface ReleaseChanges {
  /** `first`: no earlier release, so nothing is listed; `unavailable`: the previous release or the range was not read. */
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

/** What `release:check` found on the prototype fixture before the deploy; `not-run` with no check file. */
export interface ReleasePrototype {
  status: 'none' | 'dark' | 'refused' | 'unread' | 'not-run'
  reason?: string
  /** The routes left dark (`dark`) or that held the release (`refused`). */
  routes: PrototypeRoute[]
}

/** How the previous release was found: named by `--since`, read from a run's record, or neither. */
export type ReleasePrevious =
  | { state: 'named'; sha: string }
  | { state: 'found'; sha: string; run: number }
  | { state: 'first'; reason: string }
  | { state: 'unavailable'; reason: string }

export interface ReleaseRecord {
  recordVersion: typeof RELEASE_RECORD_VERSION
  commit: string
  since: string | null
  previous: ReleasePrevious
  environment: string
  recordedAt: string
  deploy: DeployOutcome
  changes: ReleaseChanges
  migrations: ReleaseMigrations
  prototype: ReleasePrototype
  postDeploy: ReleasePostDeploy
}

export interface ReleaseRecordOptions extends Pick<RemoteOptions, 'downloadRecord'> {
  environment: string
  /** The previous release's commit; empty for a first release. */
  since?: string
  /** The deploy workflow's file whose runs' records name the previous release; refused beside `since`. */
  previousFrom?: string
  deploy?: DeployOutcome
  /** `browser:doctor --json` output; `undefined` when the check did not run. */
  doctorFile?: string
  /** `release:check --json` output; `undefined` when the check did not run. */
  checkFile?: string
  /** Look the pull requests and their change records up through gh. Defaults to true. */
  remote?: boolean
  gh?: GhRunner
  /** Reads `release.json` from a run's artifact; defaults to downloading it through gh. */
  readRelease?: (repository: GhRepository, runId: number, artifact: string, cwd: string) => Promise<unknown>
  /** The run writing this record, which is never its own previous release; defaults to `GITHUB_RUN_ID`. */
  currentRun?: number
  now?: Date
}

export function validEnvironment(name: string): boolean {
  return ENVIRONMENT_NAME.test(name)
}

async function git(cwd: string, args: string[]): Promise<string | null> {
  return runGitRaw(cwd, args)
}

/** NUL-separated paths: git quotes a path with a non-ASCII byte in newline output, which no name would match. */
async function gitPaths(cwd: string, args: string[]): Promise<string[] | null> {
  const out = await git(cwd, args)
  return out === null ? null : out.split('\0').filter((path) => path.length > 0)
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The attempt a release artifact's name carries (0 for one named without it), or `undefined` for another artifact. */
function releaseAttempt(name: string, environment: string, sha: string): number | undefined {
  const prefix = `guren-release-${environment}-${sha}`
  const lower = name.toLowerCase()
  if (lower === prefix) return 0
  const rest = lower.startsWith(`${prefix}-`) ? lower.slice(prefix.length + 1) : ''
  return /^\d{1,6}$/u.test(rest) ? Number(rest) : undefined
}

/**
 * The newest run of `workflow` for this environment whose record says its deploy succeeded, read from the records the
 * runs uploaded. A run whose record cannot be read leaves the previous release unread, never a first release.
 */
export async function findPreviousRelease(cwd: string, workflow: string, environment: string, options: Pick<ReleaseRecordOptions, 'gh' | 'readRelease' | 'currentRun'> = {}): Promise<ReleasePrevious> {
  const gh = options.gh ?? defaultGh
  const repository = await ghRepository(gh, cwd)
  if (!repository) return { state: 'unavailable', reason: 'gh could not name the repository (no gh, no login, or no GitHub remote), so the previous release was not looked up.' }
  const repo = `${repository.host}/${repository.name}`
  const listed = await gh(['run', 'list', '--repo', repo, '--workflow', workflow, '--limit', String(RELEASE_RUN_LIMIT), '--json', 'databaseId,headSha,displayTitle,status'], cwd)
  const runs = listed.ok ? parseJson(listed.stdout) : undefined
  if (!Array.isArray(runs)) return { state: 'unavailable', reason: `gh could not list the runs of ${workflow}: ${listed.ok ? 'its answer did not parse' : printable(firstLine(listed.stderr))}` }
  const read = options.readRelease ?? ((repo, runId, artifact, root) => readArtifactJson({ gh, repository: repo, runId, artifact, file: 'release.json', cwd: root, limit: RECORD_BYTES_LIMIT }))
  const env = environment.toLowerCase()
  // GitHub compares environment names without case; the title is the workflow's `run-name`.
  const title = `deploy ${env}`
  const current = options.currentRun ?? Number(process.env.GITHUB_RUN_ID)
  let matched = 0
  for (const run of runs as Array<{ databaseId?: unknown; headSha?: unknown; displayTitle?: unknown; status?: unknown }>) {
    // A queued or running deploy has recorded nothing yet, and the concurrency group runs it after this one.
    if (typeof run.databaseId !== 'number' || run.databaseId === current || run.status !== 'completed') continue
    if (typeof run.displayTitle !== 'string' || run.displayTitle.trim().toLowerCase() !== title) continue
    matched += 1
    if (typeof run.headSha !== 'string' || !SHA.test(run.headSha)) return { state: 'unavailable', reason: `Run ${run.databaseId} of ${workflow} names no commit gh could read.` }
    const names = await gh(['api', '--hostname', repository.host, `${repository.apiPath}/actions/runs/${run.databaseId}/artifacts?per_page=100`, '--jq', '.artifacts[] | select(.expired == false) | .name'], cwd)
    if (!names.ok) return { state: 'unavailable', reason: `gh could not list the artifacts of run ${run.databaseId} of ${workflow}.` }
    // One per attempt of the run; the last attempt's is the run's outcome.
    const artifact = names.stdout.split('\n').map((name) => name.trim()).map((name) => ({ name, attempt: releaseAttempt(name, env, run.headSha as string) }))
      .filter((entry) => entry.attempt !== undefined).sort((a, b) => b.attempt! - a.attempt!)[0]?.name
    if (!artifact) return { state: 'unavailable', reason: `Run ${run.databaseId} of ${workflow} (${run.headSha.slice(0, 12)}) left no readable release record (expired after 90 days, or never uploaded), so whether it deployed is not known.` }
    const record = await read(repository, run.databaseId, artifact, cwd) as { commit?: unknown; deploy?: unknown; environment?: unknown } | undefined
    if (typeof record !== 'object' || record === null || record.commit !== run.headSha || typeof record.environment !== 'string' || record.environment.toLowerCase() !== env) {
      return { state: 'unavailable', reason: `The release record of run ${run.databaseId} of ${workflow} did not read.` }
    }
    if (record.deploy === 'success') return { state: 'found', sha: run.headSha, run: run.databaseId }
  }
  if (runs.length >= RELEASE_RUN_LIMIT) return { state: 'unavailable', reason: `None of the ${RELEASE_RUN_LIMIT} newest runs of ${workflow} recorded a successful deploy to ${environment}; older runs were not read.` }
  return { state: 'first', reason: matched === 0 ? `No earlier run of ${workflow} deployed to ${environment}.` : `No earlier run of ${workflow} recorded a successful deploy to ${environment}.` }
}

export async function readReleaseChanges(cwd: string, commit: string, previous: ReleasePrevious, options: Pick<ReleaseRecordOptions, 'remote' | 'gh' | 'downloadRecord'> = {}): Promise<ReleaseChanges> {
  const changes: ReleaseChanges = { status: 'read', commits: [], pulls: [], unread: [] }
  if (previous.state === 'first') return { ...changes, status: 'first', reason: `${previous.reason} The changes it contains are not listed.` }
  if (previous.state === 'unavailable') return { ...changes, status: 'unavailable', reason: `The previous release was not read: ${previous.reason}` }
  const since = previous.sha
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
    const row = (viewed.ok ? parseJson(viewed.stdout) : undefined) as { number?: unknown; title?: unknown; headRefOid?: unknown; baseRefName?: unknown } | undefined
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
  const listed = await gitPaths(cwd, ['ls-tree', '-r', '-z', '--name-only', rev, '--', '.'])
  if (listed === null) return undefined
  return new Set(listed.filter((path) => posix.basename(path) === 'migration.sql' && posix.dirname(path) !== '.').map((path) => posix.dirname(path)))
}

export async function readReleaseMigrations(cwd: string, commit: string, previous: ReleasePrevious): Promise<ReleaseMigrations> {
  const since = previous.state === 'named' || previous.state === 'found' ? previous.sha : null
  const basis = previous.state === 'first' ? 'all' : 'range'
  const unread = (reason: string): ReleaseMigrations => ({ status: 'unread', reason, basis, impact: 'unknown', migrations: [] })
  if (previous.state === 'unavailable') return unread(`The previous release was not read: ${previous.reason}`)
  const head = await migrationDirs(cwd, commit)
  if (!head) return unread(`git could not list the tree of ${commit.slice(0, 12)}.`)
  const before = since === null ? new Set<string>() : await migrationDirs(cwd, since)
  if (!before) return unread(`git could not list the tree of the previous release ${since!.slice(0, 12)}.`)
  const migrations: ReleaseMigration[] = []
  if (since !== null) {
    const changed = await gitPaths(cwd, ['diff', '-z', '--name-only', '--no-renames', '--relative', since, commit, '--', '.'])
    if (changed === null) return unread('git could not compare the commit with the previous release.')
    const touched = new Set(changed.map((path) => posix.dirname(path)))
    for (const dir of [...before].sort()) {
      if (!head.has(dir)) migrations.push({ dir, state: 'removed', destructive: ['an applied migration was deleted'] })
      else if (touched.has(dir)) migrations.push({ dir, state: 'edited', destructive: ['an applied migration was edited'] })
    }
  }
  const added = [...head].filter((dir) => !before.has(dir)).sort()
  const byFolder = new Map<string, string[]>()
  for (const dir of added) byFolder.set(posix.dirname(dir), [...(byFolder.get(posix.dirname(dir)) ?? []), posix.basename(dir)])
  if (byFolder.size > 0) {
    // The migrations are read from the checkout, which must be the commit the record names.
    const dirty = await gitPaths(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...byFolder.keys()])
    if (dirty === null) return unread('git could not say whether the checkout matches the commit.')
    if (dirty.length > 0) return unread(`The checkout's ${[...byFolder.keys()].join(', ')} differ from ${commit.slice(0, 12)}, so the migrations judged would not be the ones released.`)
  }
  for (const [folder, names] of byFolder) {
    // No exemption for a table an earlier migration here creates: a deploy recorded as failed may have migrated, and
    // a first record may meet a database with history, so these need not be exactly what the database applies.
    let judged: ReturnType<typeof judgeMigrations>
    try {
      judged = judgeMigrations(readMigrationSources(join(cwd, folder), names, folder), { exemptCreatedInRun: false })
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

const FEATURE_STATUSES = new Set(['pass', 'fail', 'auth-required', 'skipped'])

/** The landmark check's result from `browser:doctor --landmarks-only --json`, or why it did not read. */
export async function readReleaseDoctor(path: string | undefined): Promise<ReleasePostDeploy> {
  if (path === undefined) return { status: 'not-run', reason: 'No landmark check ran after the deploy.' }
  let report: { result?: unknown; origin?: unknown; landmarksOnly?: unknown; features?: unknown; reasons?: unknown }
  try {
    report = JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    return { status: 'unread', reason: `${path} did not read as browser:doctor --json output: ${firstLine(error)}` }
  }
  const foreign: ReleasePostDeploy = { status: 'unread', reason: `${path} is not browser:doctor --landmarks-only --json output.` }
  if (typeof report !== 'object' || report === null || !['pass', 'fail', 'inconclusive'].includes(report.result as string) || !Array.isArray(report.features) || report.landmarksOnly !== true) return foreign
  const features = { pass: 0, fail: 0, authRequired: 0, skipped: 0 }
  for (const feature of report.features as Array<{ status?: unknown }>) {
    const status = typeof feature === 'object' && feature !== null ? feature.status : undefined
    if (typeof status !== 'string' || !FEATURE_STATUSES.has(status)) return foreign
    if (status === 'pass') features.pass += 1
    else if (status === 'fail') features.fail += 1
    else if (status === 'auth-required') features.authRequired += 1
    else features.skipped += 1
  }
  // browser:doctor passes only with a landmark passing and none failing or behind sign-in.
  if (report.result === 'pass' && (features.pass === 0 || features.fail > 0 || features.authRequired > 0)) return { status: 'unread', reason: `${path} reads pass with landmarks that do not.` }
  const reasons = Array.isArray(report.reasons) ? report.reasons.filter((reason): reason is string => typeof reason === 'string').map(printable) : []
  return {
    status: report.result as ReleasePostDeploy['status'],
    ...(reasons.length > 0 ? { reason: reasons.join(' ') } : {}),
    ...(typeof report.origin === 'string' ? { origin: printable(report.origin) } : {}),
    landmarksOnly: true,
    features,
  }
}

const PROTOTYPE_STATUSES = new Set(['none', 'dark', 'refused', 'unread'])
const ROUTE_TEXT_LIMIT = 500
const ROUTES_LIMIT = 100_000

/** The prototype routes from `release:check --json`, or why they did not read. */
export async function readReleaseCheck(path: string | undefined): Promise<ReleasePrototype> {
  if (path === undefined) return { status: 'not-run', reason: 'No release check ran before the deploy.', routes: [] }
  let report: { checkVersion?: unknown; prototype?: { status?: unknown; reason?: unknown; routes?: unknown } }
  try {
    report = JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    return { status: 'unread', reason: `${path} did not read as release:check --json output: ${firstLine(error)}`, routes: [] }
  }
  const foreign: ReleasePrototype = { status: 'unread', reason: `${path} is not release:check --json output.`, routes: [] }
  if (typeof report !== 'object' || report === null || report.checkVersion !== RELEASE_CHECK_VERSION) return foreign
  const { prototype } = report
  if (typeof prototype !== 'object' || prototype === null || !PROTOTYPE_STATUSES.has(prototype.status as string) || !Array.isArray(prototype.routes) || prototype.routes.length > ROUTES_LIMIT) return foreign
  const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= ROUTE_TEXT_LIMIT
  const routes: PrototypeRoute[] = []
  for (const route of prototype.routes as Array<{ method?: unknown; path?: unknown; name?: unknown }>) {
    if (typeof route !== 'object' || route === null || !text(route.method) || !text(route.path) || (route.name !== undefined && !text(route.name))) return foreign
    routes.push({ method: printable(route.method), path: printable(route.path), ...(route.name !== undefined ? { name: printable(route.name as string) } : {}) })
  }
  const status = prototype.status as ReleasePrototype['status']
  // `none` lists nothing, the two that list routes list at least one, and a dark route has the name every boot needs.
  if ((status === 'none') !== (routes.length === 0) && status !== 'unread') return foreign
  if (status === 'dark' && routes.some((route) => route.name === undefined)) return foreign
  return { status, ...(typeof prototype.reason === 'string' ? { reason: printable(prototype.reason) } : {}), routes }
}

export async function recordRelease(cwd: string, options: ReleaseRecordOptions): Promise<ReleaseRecord> {
  if (!validEnvironment(options.environment)) throw new Error(`--environment must be 1 to 64 letters, digits, '.', '_' or '-', starting with a letter or digit: ${JSON.stringify(options.environment)}`)
  if (options.since !== undefined && options.previousFrom !== undefined) throw new Error('--since and --previous-from both name the previous release; pass one.')
  if (options.previousFrom !== undefined && !WORKFLOW_FILE.test(options.previousFrom)) throw new Error(`--previous-from names the deploy workflow's file, such as deploy.yml: ${JSON.stringify(options.previousFrom)}`)
  const since = options.since === undefined || options.since === '' ? null : options.since
  if (since !== null && !SHA.test(since)) throw new Error(`--since must be the previous release's full commit SHA: ${JSON.stringify(since)}`)
  const commit = (await git(cwd, ['rev-parse', '--verify', 'HEAD^{commit}']))?.trim()
  if (!commit || !SHA.test(commit)) throw new Error('git could not name the commit checked out here.')
  const previous: ReleasePrevious = options.previousFrom !== undefined
    ? await findPreviousRelease(cwd, options.previousFrom, options.environment, options)
    : since !== null ? { state: 'named', sha: since } : { state: 'first', reason: 'No previous release was named.' }
  const [changes, migrations, prototype, postDeploy] = await Promise.all([
    readReleaseChanges(cwd, commit, previous, options),
    readReleaseMigrations(cwd, commit, previous),
    readReleaseCheck(options.checkFile),
    readReleaseDoctor(options.doctorFile),
  ])
  return {
    recordVersion: RELEASE_RECORD_VERSION,
    commit,
    since: previous.state === 'named' || previous.state === 'found' ? previous.sha : null,
    previous,
    environment: options.environment,
    recordedAt: (options.now ?? new Date()).toISOString(),
    deploy: options.deploy ?? 'unknown',
    changes,
    migrations,
    prototype,
    postDeploy,
  }
}

/** Whether the record names a failure a person must look at: the command exits non-zero on it. */
export function releaseFailed(record: ReleaseRecord): string | undefined {
  if (record.postDeploy.status === 'fail' || record.postDeploy.status === 'inconclusive') return `The landmark check after the deploy is ${record.postDeploy.status}.`
  if (record.postDeploy.status === 'unread') return 'The landmark check ran, and its report did not read.'
  if (record.prototype.status === 'refused') return 'Routes on the prototype fixture held the release: a production boot refuses them.'
  if (record.prototype.status === 'unread') return 'The release check ran, and the prototype routes did not read.'
  return undefined
}

/** Text from GitHub or a downloaded record, inert in Markdown and in a table cell (a pipe as its entity ends no cell). */
const literal = (text: string): string => escapeIssueText(text).replace(/\|/gu, '&#124;')

export function renderReleaseMarkdown(record: ReleaseRecord): string {
  const short = (sha: string) => `\`${sha.slice(0, 12)}\``
  const { changes, migrations, prototype, postDeploy } = record
  const lines = [
    `## Release ${short(record.commit)} to ${record.environment}`,
    '',
    `Deploy: **${record.deploy}**. Post-deploy check: **${postDeploy.status}**. Migration impact: **${migrations.impact}**.`,
    record.since ? `Since the previous release ${short(record.since)}${record.previous.state === 'found' ? ` (run ${record.previous.run})` : ''}.` : 'No previous release.',
    '',
    '### Changes',
    '',
  ]
  if (changes.status !== 'read') lines.push(literal(changes.reason ?? ''))
  else if (changes.commits.length === 0) lines.push('No commit since the previous release touches the application.')
  else {
    if (changes.pulls.length > 0) {
      lines.push('| Pull request | Floor | Holds |', '| --- | --- | --- |')
      for (const pull of changes.pulls) lines.push(`| #${pull.number} ${literal(pull.title)} | ${pull.floor} | ${literal(pull.holds.join(', ') || pull.unread || '')} |`)
      lines.push('')
    }
    const loose = changes.commits.filter((entry) => entry.pulls !== undefined && entry.pulls.length === 0)
    if (loose.length > 0) lines.push(`Commits no merged pull request is tied to: ${loose.map((entry) => `${short(entry.sha)} ${literal(entry.subject)}`).join('; ')}.`, '')
    lines.push(`${changes.commits.length}${changes.omitted ? ` of ${changes.commits.length + changes.omitted}` : ''} commits listed in release.json.`)
  }
  for (const reason of changes.unread) lines.push('', `Not read: ${literal(reason)}`)
  lines.push('', '### Migrations', '')
  if (migrations.status === 'unread') lines.push(`Not read: ${literal(migrations.reason ?? '')}`)
  else if (migrations.migrations.length === 0) lines.push(migrations.basis === 'all' ? 'The commit has no migration.' : 'No migration was added or changed since the previous release.')
  else {
    if (migrations.basis === 'all') lines.push('Every migration of the commit, since there is no previous release:', '')
    for (const entry of migrations.migrations) {
      const destructive = entry.destructive.length > 0 ? `: ${entry.destructive.map(literal).join('; ')}${entry.acknowledged ? ' (acknowledged by its marker)' : ''}` : ''
      lines.push(`- \`${entry.dir}\` ${entry.state}${destructive}`)
    }
  }
  lines.push('', '### Prototype routes', '')
  if (prototype.status === 'none') lines.push('No route answers from the prototype fixture.')
  else if (prototype.status === 'dark' || prototype.status === 'refused') {
    lines.push(prototype.status === 'dark'
      ? 'Left dark by `prototype: { inProduction: \'skip\' }`: these answer 404 in production until each is promoted.'
      : 'Still on the prototype fixture, which a production boot refuses: the deploy was held.', '')
    // A code span keeps route text from rendering as Markdown or a link; a backtick would close it.
    for (const route of prototype.routes) lines.push(`- \`${describePrototypeRoute(route).replace(/`/gu, "'")}\``)
  } else lines.push(`Not read: ${literal(prototype.reason ?? '')}`)
  lines.push('', '### After the deploy', '')
  if (postDeploy.features) {
    const { pass, fail, authRequired, skipped } = postDeploy.features
    lines.push(`${postDeploy.origin ? `${literal(postDeploy.origin)}: ` : ''}${pass} passed, ${fail} failed, ${authRequired} behind sign-in, ${skipped} skipped${postDeploy.landmarksOnly ? ' (landmarks only)' : ''}.`)
  }
  if (postDeploy.reason) lines.push(literal(postDeploy.reason))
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
