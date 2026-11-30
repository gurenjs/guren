/**
 * The inbox's remote half (RFC 0040 §12, "Where it reads from"): the open pull requests and issues, read through the
 * person's own `gh`, which is how a cloud agent's work reaches them without access to its sandbox. A pull request is
 * sorted by the `record.json` the Change workflow uploaded for its head (`guren-record-<sha>`), from the newest run
 * whose record names that head and a base on the pull request's base branch. Remote text is data: the page writes it
 * as text, and a link is kept only when it is an https URL on the repository's host.
 */
import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, posix, relative, sep } from 'node:path'

import { createSharedRead, INBOX_VERSION, inboxResponse, type InboxItem } from './dev-center-inbox'
import { changePagePath } from './dev-center-links'
import { parseDocFrontmatter } from './docs-frontmatter'
import { repositoryRoot } from './factory-status'
import { defaultGh, ghRepository, type GhRepository, type GhRunner } from './github-cli'
import { isPlanFileName } from './plan-check'
import { planSiblingPath } from './plan/beside'

export const PULL_LIMIT = 30
export const ISSUE_LIMIT = 50
/** `gh pr list --json files` reads this many files of a pull request and no more. */
export const PULL_FILES_LIMIT = 100
const RUNS_PER_HEAD = 10
const RECORD_BYTES_LIMIT = 1_000_000
const CHANGE_WORKFLOW = 'change.yml'
const LESSON_PATH = /(?:^|\/)docs\/lessons\/[^/]+\.md$/u
const LANES = new Set(['low', 'medium', 'high'])

export interface InboxRemoteReport {
  schemaVersion: typeof INBOX_VERSION
  status: 'read' | 'unavailable'
  /** Why nothing remote was read; the inbox shows it at its top. */
  reason?: string
  /** Waiting on a person: held changes, plans and lessons in pull requests, untriaged issues. */
  items: InboxItem[]
  /** A failed or draft change. */
  withAgent: InboxItem[]
  /** A low change with no hold. */
  flowing: InboxItem[]
  /** A change with no readable record for its head and base yet. */
  pending: InboxItem[]
  /** What was left out: a limit reached, or a read that failed. */
  unread: string[]
}

/** While a read runs longer than a request may wait, the route answers this and the page asks again. */
export interface InboxRemoteReading {
  schemaVersion: typeof INBOX_VERSION
  status: 'reading'
}

interface PullFile {
  path: string
  changeType?: string
}

interface PullRequest {
  number: number
  title: string
  url: string
  headRefOid: string
  baseRefName: string
  isDraft: boolean
  files?: PullFile[]
}

interface IssueRow {
  number: number
  title: string
  url: string
  assignees?: unknown[]
  labels?: unknown[]
}

interface RunRow {
  databaseId: number
  status: string
  conclusion: string
}

/** What the inbox reads of a record, each field checked: anything else makes the record unreadable, never low. */
export interface RecordVerdict {
  head: string
  base: string
  floor: 'low' | 'medium' | 'high'
  holds: string[]
  gateOk: boolean
}

export interface RemoteOptions {
  gh?: GhRunner
  /** The repository's top-level directory; defaults to `git rev-parse --show-toplevel`. */
  repositoryRoot?: string
  /** Reads the change record a run uploaded, or `undefined` when it holds none. */
  downloadRecord?: (gh: GhRunner, repo: string, runId: number, sha: string, cwd: string) => Promise<unknown | undefined>
}

/** A link only to the repository's own host over https: a `javascript:` or another site's URL is dropped. */
function safeLink(url: unknown, repository: GhRepository): string | undefined {
  if (typeof url !== 'string') return undefined
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.host === repository.host ? parsed.toString() : undefined
  } catch {
    return undefined
  }
}

function parseJson<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T
  } catch {
    return undefined
  }
}

const SHA = /^[0-9a-f]{40}$/u

export function recordVerdict(value: unknown): RecordVerdict | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as { head?: unknown; base?: unknown; floor?: unknown; holds?: unknown; gate?: { ok?: unknown } }
  if (typeof record.head !== 'string' || !SHA.test(record.head) || typeof record.base !== 'string' || !SHA.test(record.base)) return undefined
  if (typeof record.floor !== 'string' || !LANES.has(record.floor) || !Array.isArray(record.holds)) return undefined
  const holds = record.holds.map((hold) => (typeof hold === 'object' && hold !== null && typeof (hold as { code?: unknown }).code === 'string' ? (hold as { code: string }).code : undefined))
  if (holds.some((code) => code === undefined)) return undefined
  return { head: record.head, base: record.base, floor: record.floor as RecordVerdict['floor'], holds: holds as string[], gateOk: record.gate?.ok === true }
}

/** One JSON file of a run's artifact, read through one handle so the file measured is the file read; `undefined` when absent or past `limit` bytes. */
export async function readArtifactJson(gh: GhRunner, repo: string, runId: number, artifact: string, file: string, cwd: string, limit: number): Promise<unknown | undefined> {
  const dir = await mkdtemp(join(tmpdir(), 'guren-artifact-'))
  try {
    const result = await gh(['run', 'download', String(runId), '--repo', repo, '--name', artifact, '--dir', dir], cwd)
    if (!result.ok) return undefined
    const handle = await open(join(dir, file), 'r').catch(() => undefined)
    if (!handle) return undefined
    try {
      const info = await handle.stat()
      if (!info.isFile() || info.size > limit) return undefined
      const buffer = Buffer.alloc(limit + 1)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      return bytesRead > limit ? undefined : parseJson(buffer.subarray(0, bytesRead).toString('utf8'))
    } finally {
      await handle.close()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const downloadRecordDefault: NonNullable<RemoteOptions['downloadRecord']> = (gh, repo, runId, sha, cwd) => readArtifactJson(gh, repo, runId, `guren-record-${sha}`, 'record.json', cwd, RECORD_BYTES_LIMIT)

type Sorted = { bucket: 'items' | 'withAgent' | 'flowing' | 'pending'; item: InboxItem }

interface Context {
  repository: GhRepository
  repo: string
  gh: GhRunner
  cwd: string
  download: NonNullable<RemoteOptions['downloadRecord']>
}

/** Whether `base` is on the pull request's base branch: a record made against another base answers another change. */
export async function baseOnBranch(gh: GhRunner, repository: GhRepository, base: string, branch: string, cwd: string): Promise<boolean> {
  const compare = await gh(['api', '--hostname', repository.host, `${repository.apiPath}/compare/${base}...${encodeURIComponent(branch)}`, '--jq', '.status'], cwd)
  return compare.ok && ['ahead', 'identical'].includes(compare.stdout.trim())
}

/**
 * Where one pull request goes. The runs on its head are read newest first: a skipped run (an `edited` event that did
 * not change the base) and one whose record answers another base are passed over, so neither hides an earlier verdict.
 */
async function sortPull(pull: PullRequest, context: Context): Promise<Sorted> {
  // Each pull request opens on its change page, which links to GitHub from there.
  const base = { title: `#${pull.number} ${pull.title}`, link: changePagePath(pull.number) }
  const pending = (detail: string): Sorted => ({ bucket: 'pending', item: { kind: 'change-pending', ...base, detail } })
  if (pull.isDraft) return { bucket: 'withAgent', item: { kind: 'change-draft', ...base, detail: 'A draft pull request: the agent has not handed it over.' } }
  const listed = await context.gh(['run', 'list', '--repo', context.repo, '--workflow', CHANGE_WORKFLOW, '--event', 'pull_request', '--commit', pull.headRefOid, '--limit', String(RUNS_PER_HEAD), '--json', 'databaseId,status,conclusion'], context.cwd)
  const runs = listed.ok ? parseJson<RunRow[]>(listed.stdout) : undefined
  if (!runs) return pending(`No ${CHANGE_WORKFLOW} run could be listed for its head.`)
  for (const run of runs) {
    if (run.conclusion === 'skipped') continue
    if (run.status !== 'completed') return pending(`Its ${CHANGE_WORKFLOW} run is ${run.status}.`)
    if (run.conclusion === 'cancelled') continue
    const verdict = recordVerdict(await context.download(context.gh, context.repo, run.databaseId, pull.headRefOid, context.cwd))
    if (!verdict || verdict.head !== pull.headRefOid) {
      if (run.conclusion !== 'success') return { bucket: 'withAgent', item: { kind: 'change-failed', ...base, detail: `Its ${CHANGE_WORKFLOW} run ended ${run.conclusion} before it recorded the change: the agent's to fix.` } }
      continue
    }
    if (!(await baseOnBranch(context.gh, context.repository, verdict.base, pull.baseRefName, context.cwd))) continue
    if (!verdict.gateOk) return { bucket: 'withAgent', item: { kind: 'change-failed', ...base, detail: 'Its gate failed: the agent\'s to fix.' } }
    if (verdict.floor !== 'low' || verdict.holds.length > 0) {
      const why = [`floor ${verdict.floor}`, ...(verdict.holds.length ? [`held by ${verdict.holds.join(', ')}`] : [])].join(', ')
      return { bucket: 'items', item: { kind: 'held-change', ...base, detail: `Approve it or request changes: ${why}.` } }
    }
    return { bucket: 'flowing', item: { kind: 'change-flowing', ...base, detail: 'Low, with no hold.' } }
  }
  return pending(runs.length ? `No ${CHANGE_WORKFLOW} run on its head left a readable guren-record-${pull.headRefOid.slice(0, 12)} for its base (expired, or the upload failed).` : `No ${CHANGE_WORKFLOW} run on its head yet.`)
}

/** The files a pull request touches inside the application, app-relative, `prefix` being the app's place in the repository. */
function appFiles(pull: PullRequest, prefix: string): PullFile[] {
  return (pull.files ?? [])
    .filter((file) => prefix === '' || file.path.startsWith(`${prefix}/`))
    .map((file) => ({ ...file, path: prefix === '' ? file.path : file.path.slice(prefix.length + 1) }))
}

/** A plan the pull request adds or edits, with no approvals added or edited beside it: approving it is still to do. */
function plansToReview(files: readonly PullFile[]): string[] {
  const kept = files.filter((file) => file.changeType !== 'DELETED')
  const approved = new Set(kept.map((file) => file.path))
  return kept.filter((file) => isPlanFileName(posix.basename(file.path)) && !approved.has(planSiblingPath(file.path, 'approvals').split(sep).join('/'))).map((file) => file.path)
}

/** A lesson at the head: its rule when it is a draft, `null` when it is not, `undefined` when it could not be read. */
async function draftLesson(context: Context, path: string, sha: string): Promise<string | null | undefined> {
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  const result = await context.gh(['api', '--hostname', context.repository.host, `${context.repository.apiPath}/contents/${encoded}?ref=${encodeURIComponent(sha)}`, '--jq', '.content'], context.cwd)
  if (!result.ok) return undefined
  const frontmatter = parseDocFrontmatter(Buffer.from(result.stdout.trim(), 'base64').toString('utf8'))?.data
  if (frontmatter?.type !== 'lesson' || frontmatter.status !== 'draft') return null
  return typeof frontmatter.rule === 'string' && frontmatter.rule.trim() ? frontmatter.rule.trim() : path
}

async function inBatches<T, R>(values: readonly T[], size: number, run: (value: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  for (let index = 0; index < values.length; index += size) results.push(...(await Promise.all(values.slice(index, index + size).map(run))))
  return results
}

const unavailable = (reason: string): InboxRemoteReport => ({ schemaVersion: INBOX_VERSION, status: 'unavailable', reason, items: [], withAgent: [], flowing: [], pending: [], unread: [] })

async function readPulls(context: Context, prefix: string, report: InboxRemoteReport): Promise<string | undefined> {
  const listed = await context.gh(['pr', 'list', '--repo', context.repo, '--state', 'open', '--limit', String(PULL_LIMIT + 1), '--json', 'number,title,url,headRefOid,baseRefName,isDraft,files'], context.cwd)
  const rows = listed.ok ? parseJson<PullRequest[]>(listed.stdout) : undefined
  if (!rows) return `gh could not list the open pull requests of ${context.repository.name}: ${listed.ok ? 'its answer did not parse' : listed.stderr.trim().split('\n')[0]}`
  if (rows.length > PULL_LIMIT) report.unread.push(`Only the first ${PULL_LIMIT} open pull requests were read.`)
  const pulls = rows.slice(0, PULL_LIMIT)
  for (const sorted of await inBatches(pulls, 4, (pull) => sortPull(pull, context))) report[sorted.bucket].push(sorted.item)
  const lessons: Array<{ pull: PullRequest; path: string }> = []
  for (const pull of pulls) {
    if ((pull.files?.length ?? 0) >= PULL_FILES_LIMIT) report.unread.push(`#${pull.number} changes more files than gh lists (${PULL_FILES_LIMIT}): plans and lessons past them are not read.`)
    const files = appFiles(pull, prefix)
    const link = safeLink(pull.url, context.repository)
    for (const plan of plansToReview(files)) {
      report.items.push({ kind: 'plan-pr', title: `Plan to review in #${pull.number}: ${plan}`, detail: 'The pull request changes this plan and not its approvals. Review it, approve it, or send the review back.', file: plan, ...(link ? { link } : {}) })
    }
    for (const file of files) if (file.changeType !== 'DELETED' && LESSON_PATH.test(file.path)) lessons.push({ pull, path: file.path })
  }
  const read = await inBatches(lessons, 4, async ({ pull, path }) => ({ pull, path, rule: await draftLesson(context, prefix === '' ? path : `${prefix}/${path}`, pull.headRefOid) }))
  for (const { pull, path, rule } of read) {
    const link = safeLink(pull.url, context.repository)
    if (rule === undefined) report.unread.push(`${path} in #${pull.number} could not be read, so whether it is a draft lesson is not known.`)
    else if (rule !== null) report.items.push({ kind: 'lesson-pr', title: `Lesson proposed in #${pull.number}: ${rule}`, detail: 'A draft lesson in an open pull request. Accept it by merging it as status: stable, or decline it.', file: path, ...(link ? { link } : {}) })
  }
  return undefined
}

async function readIssues(context: Context, report: InboxRemoteReport): Promise<void> {
  const listed = await context.gh(['issue', 'list', '--repo', context.repo, '--state', 'open', '--limit', String(ISSUE_LIMIT + 1), '--json', 'number,title,url,assignees,labels'], context.cwd)
  const rows = listed.ok ? parseJson<IssueRow[]>(listed.stdout) : undefined
  if (!rows) {
    report.unread.push(`The open issues could not be listed: ${listed.ok ? 'the answer did not parse' : listed.stderr.trim().split('\n')[0]}`)
    return
  }
  if (rows.length > ISSUE_LIMIT) report.unread.push(`Only the first ${ISSUE_LIMIT} open issues were read.`)
  for (const issue of rows.slice(0, ISSUE_LIMIT).filter((row) => !row.assignees?.length && !row.labels?.length)) {
    const link = safeLink(issue.url, context.repository)
    report.items.push({ kind: 'intake', title: `Intake #${issue.number}: ${issue.title}`, detail: 'An open issue with no assignee and no label. Plan it, assign it, or close it.', ...(link ? { link } : {}) })
  }
}

export async function readInboxRemote(cwd: string, options: RemoteOptions = {}): Promise<InboxRemoteReport> {
  const gh = options.gh ?? defaultGh
  const repository = await ghRepository(gh, cwd)
  if (!repository) return unavailable('gh could not name the repository (no gh, no login, or no GitHub remote), so pull requests and issues are not read.')
  const context: Context = { repository, repo: `${repository.host}/${repository.name}`, gh, cwd, download: options.downloadRecord ?? downloadRecordDefault }
  const root = options.repositoryRoot ?? (await repositoryRoot(cwd))
  const prefix = relative(root, cwd).split(sep).join('/')
  const report: InboxRemoteReport = { schemaVersion: INBOX_VERSION, status: 'read', items: [], withAgent: [], flowing: [], pending: [], unread: [] }
  const [failure] = await Promise.all([readPulls(context, prefix, report), readIssues(context, report)])
  return failure === undefined ? report : unavailable(failure)
}

/** How long one remote read answers every tab: a read lists the pull requests and downloads a record for each. */
export const REMOTE_REUSE_MS = 60_000
/** Under the mounted server's 10 s idle timeout, so a slow read answers `reading` rather than a reset connection. */
export const REMOTE_WAIT_MS = 7_000

/**
 * The remote route. A read is shared by every tab and kept for `REMOTE_REUSE_MS`, except an `unavailable` one, which
 * the next request tries again. A request waits `REMOTE_WAIT_MS` at most, then answers `reading` while the read goes on.
 */
export function createRemoteHandler(cwd: string, options: RemoteOptions = {}, now: () => number = Date.now, waitMs = REMOTE_WAIT_MS): (request: Request) => Promise<Response> {
  const read = createSharedRead(() => readInboxRemote(cwd, options), REMOTE_REUSE_MS, now, (report) => report.status === 'read')
  return (request) => inboxResponse(async () => {
    const reading = read(new URL(request.url).searchParams.get('fresh') === '1')
    let timer: ReturnType<typeof setTimeout> | undefined
    const waited = new Promise<InboxRemoteReading>((done) => { timer = setTimeout(() => done({ schemaVersion: INBOX_VERSION, status: 'reading' }), waitMs) })
    try {
      return await Promise.race([reading, waited])
    } finally {
      clearTimeout(timer)
    }
  })
}
