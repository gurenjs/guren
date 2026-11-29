/**
 * The inbox's remote half (RFC 0040 §12, "Where it reads from"): the open pull requests and issues, read through the
 * person's own `gh`, which is how a cloud agent's work reaches them without access to its sandbox. A pull request is
 * sorted by the `record.json` the Change workflow uploaded for its head (`guren-record-<sha>`). Remote text is data:
 * the page writes it as text, and a link is kept only when it is an https URL on the repository's host.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, posix, relative, sep } from 'node:path'

import type { ChangeRecord } from './change/evidence'
import { createSharedRead, INBOX_VERSION, inboxResponse, type InboxItem } from './dev-center-inbox'
import { parseDocFrontmatter } from './docs-frontmatter'
import { repositoryRoot } from './factory-status'
import { defaultGh, ghRepository, type GhRepository, type GhRunner } from './github-cli'
import { isPlanFileName } from './plan-check'
import { planSiblingPath } from './plan/beside'

export const PULL_LIMIT = 30
export const ISSUE_LIMIT = 50
const CHANGE_WORKFLOW = 'change.yml'
const LESSON_PATH = /(?:^|\/)docs\/lessons\/[^/]+\.md$/u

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
  /** A change with no record yet: its run is going, absent, or its artifact expired. */
  pending: InboxItem[]
  /** What was left out: a limit reached, or a pull request whose record would not read. */
  unread: string[]
}

interface PullRequest {
  number: number
  title: string
  url: string
  headRefOid: string
  isDraft: boolean
  files?: Array<{ path: string }>
}

interface IssueRow {
  number: number
  title: string
  url: string
  assignees?: unknown[]
  labels?: unknown[]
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

const downloadRecordDefault: NonNullable<RemoteOptions['downloadRecord']> = async (gh, repo, runId, sha, cwd) => {
  const dir = await mkdtemp(join(tmpdir(), 'guren-record-'))
  try {
    const result = await gh(['run', 'download', String(runId), '--repo', repo, '--name', `guren-record-${sha}`, '--dir', dir], cwd)
    if (!result.ok) return undefined
    return parseJson(await readFile(join(dir, 'record.json'), 'utf8').catch(() => ''))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

type Sorted = { bucket: 'items' | 'withAgent' | 'flowing' | 'pending'; item: InboxItem }

/** Where one pull request goes, from its draft flag, the Change run on its head and the record that run uploaded. */
async function sortPull(pull: PullRequest, repository: GhRepository, repo: string, gh: GhRunner, cwd: string, download: NonNullable<RemoteOptions['downloadRecord']>): Promise<Sorted> {
  const link = safeLink(pull.url, repository)
  const base = { title: `#${pull.number} ${pull.title}`, ...(link ? { link } : {}) }
  if (pull.isDraft) return { bucket: 'withAgent', item: { kind: 'change-draft', ...base, detail: 'A draft pull request: the agent has not handed it over.' } }
  const runs = await gh(['run', 'list', '--repo', repo, '--workflow', CHANGE_WORKFLOW, '--event', 'pull_request', '--commit', pull.headRefOid, '--limit', '1', '--json', 'databaseId,status,conclusion'], cwd)
  const run = runs.ok ? parseJson<Array<{ databaseId: number; status: string; conclusion: string }>>(runs.stdout)?.[0] : undefined
  if (!run) return { bucket: 'pending', item: { kind: 'change-pending', ...base, detail: runs.ok ? `No ${CHANGE_WORKFLOW} run on its head yet.` : `No ${CHANGE_WORKFLOW} run could be listed for its head.` } }
  if (run.status !== 'completed') return { bucket: 'pending', item: { kind: 'change-pending', ...base, detail: `Its ${CHANGE_WORKFLOW} run is ${run.status}.` } }
  if (run.conclusion !== 'success') return { bucket: 'withAgent', item: { kind: 'change-failed', ...base, detail: `Its ${CHANGE_WORKFLOW} run ended ${run.conclusion}: the gate failed, so it is the agent's to fix.` } }
  const record = (await download(gh, repo, run.databaseId, pull.headRefOid, cwd)) as Partial<ChangeRecord> | undefined
  if (!record || record.head !== pull.headRefOid || !Array.isArray(record.holds)) {
    return { bucket: 'pending', item: { kind: 'change-pending', ...base, detail: `Its run holds no readable guren-record-${pull.headRefOid.slice(0, 12)} (expired, or the upload failed).` } }
  }
  const holds = record.holds.map((hold) => hold.code)
  if (record.floor === 'medium' || record.floor === 'high' || holds.length > 0) {
    const why = [`floor ${record.floor ?? 'unknown'}`, ...(holds.length ? [`held by ${holds.join(', ')}`] : [])].join(', ')
    return { bucket: 'items', item: { kind: 'held-change', ...base, detail: `Approve it or request changes: ${why}.` } }
  }
  return { bucket: 'flowing', item: { kind: 'change-flowing', ...base, detail: 'Low, with no hold.' } }
}

/** The app-relative paths a pull request touches inside the application, `prefix` being the app's place in the repository. */
function appFiles(pull: PullRequest, prefix: string): string[] {
  return (pull.files ?? []).map((file) => file.path).filter((path) => prefix === '' || path.startsWith(`${prefix}/`)).map((path) => (prefix === '' ? path : path.slice(prefix.length + 1)))
}

/** A plan the pull request changes with no approvals file beside it in the same change: approving it is still to do. */
function plansToReview(files: readonly string[]): string[] {
  const set = new Set(files)
  return files.filter((file) => isPlanFileName(posix.basename(file)) && !set.has(planSiblingPath(file, 'approvals').split(sep).join('/')))
}

async function draftLesson(gh: GhRunner, repository: GhRepository, path: string, sha: string, cwd: string): Promise<string | undefined> {
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  const result = await gh(['api', '--hostname', repository.host, `${repository.apiPath}/contents/${encoded}?ref=${encodeURIComponent(sha)}`, '--jq', '.content'], cwd)
  if (!result.ok) return undefined
  const text = Buffer.from(result.stdout.trim(), 'base64').toString('utf8')
  const frontmatter = parseDocFrontmatter(text)?.data
  if (frontmatter?.type !== 'lesson' || frontmatter.status !== 'draft') return undefined
  return typeof frontmatter.rule === 'string' && frontmatter.rule.trim() ? frontmatter.rule.trim() : path
}

async function inBatches<T, R>(values: readonly T[], size: number, run: (value: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  for (let index = 0; index < values.length; index += size) results.push(...(await Promise.all(values.slice(index, index + size).map(run))))
  return results
}

const unavailable = (reason: string): InboxRemoteReport => ({ schemaVersion: INBOX_VERSION, status: 'unavailable', reason, items: [], withAgent: [], flowing: [], pending: [], unread: [] })

export async function readInboxRemote(cwd: string, options: RemoteOptions = {}): Promise<InboxRemoteReport> {
  const gh = options.gh ?? defaultGh
  const repository = await ghRepository(gh, cwd)
  if (!repository) return unavailable('gh could not name the repository (no gh, no login, or no GitHub remote), so pull requests and issues are not read.')
  const repo = `${repository.host}/${repository.name}`
  const root = options.repositoryRoot ?? (await repositoryRoot(cwd))
  const prefix = relative(root, cwd).split(sep).join('/')
  const download = options.downloadRecord ?? downloadRecordDefault
  const report: InboxRemoteReport = { schemaVersion: INBOX_VERSION, status: 'read', items: [], withAgent: [], flowing: [], pending: [], unread: [] }

  const pulls = await gh(['pr', 'list', '--repo', repo, '--state', 'open', '--limit', String(PULL_LIMIT + 1), '--json', 'number,title,url,headRefOid,isDraft,files'], cwd)
  const pullRows = pulls.ok ? parseJson<PullRequest[]>(pulls.stdout) : undefined
  if (!pullRows) return unavailable(`gh could not list the open pull requests of ${repository.name}: ${pulls.ok ? 'its answer did not parse' : pulls.stderr.trim().split('\n')[0]}`)
  if (pullRows.length > PULL_LIMIT) report.unread.push(`Only the first ${PULL_LIMIT} open pull requests were read.`)
  const read = pullRows.slice(0, PULL_LIMIT)
  for (const sorted of await inBatches(read, 4, (pull) => sortPull(pull, repository, repo, gh, cwd, download))) report[sorted.bucket].push(sorted.item)
  for (const pull of read) {
    const files = appFiles(pull, prefix)
    const link = safeLink(pull.url, repository)
    for (const plan of plansToReview(files)) {
      report.items.push({ kind: 'plan-pr', title: `Plan to review in #${pull.number}: ${plan}`, detail: 'The pull request changes this plan and not its approvals. Review it, approve it, or send the review back.', file: plan, ...(link ? { link } : {}) })
    }
    for (const path of files.filter((file) => LESSON_PATH.test(file))) {
      const rule = await draftLesson(gh, repository, prefix === '' ? path : `${prefix}/${path}`, pull.headRefOid, cwd)
      if (rule) report.items.push({ kind: 'lesson-pr', title: `Lesson proposed in #${pull.number}: ${rule}`, detail: 'A draft lesson in an open pull request. Accept it by merging it as status: stable, or decline it.', file: path, ...(link ? { link } : {}) })
    }
  }

  const issues = await gh(['issue', 'list', '--repo', repo, '--state', 'open', '--limit', String(ISSUE_LIMIT + 1), '--json', 'number,title,url,assignees,labels'], cwd)
  const issueRows = issues.ok ? parseJson<IssueRow[]>(issues.stdout) : undefined
  if (!issueRows) report.unread.push(`The open issues could not be listed: ${issues.ok ? 'the answer did not parse' : issues.stderr.trim().split('\n')[0]}`)
  else {
    if (issueRows.length > ISSUE_LIMIT) report.unread.push(`Only the first ${ISSUE_LIMIT} open issues were read.`)
    for (const issue of issueRows.slice(0, ISSUE_LIMIT).filter((row) => !row.assignees?.length && !row.labels?.length)) {
      const link = safeLink(issue.url, repository)
      report.items.push({ kind: 'intake', title: `Intake #${issue.number}: ${issue.title}`, detail: 'An open issue with no assignee and no label. Plan it, assign it, or close it.', ...(link ? { link } : {}) })
    }
  }
  return report
}

/** How long one remote read answers every tab: a read lists the pull requests and downloads a record for each. */
export const REMOTE_REUSE_MS = 60_000

export function createRemoteHandler(cwd: string, options: RemoteOptions = {}, now: () => number = Date.now): (request: Request) => Promise<Response> {
  const read = createSharedRead(() => readInboxRemote(cwd, options), REMOTE_REUSE_MS, now)
  return (request) => inboxResponse(() => read(new URL(request.url).searchParams.get('fresh') === '1'))
}
