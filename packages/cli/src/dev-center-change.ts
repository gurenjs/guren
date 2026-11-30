/**
 * One change for the Dev Center's change page (RFC 0040 §12): the reading list first, then the floor, the holds, the
 * facts, the gate, the plans and the browser counts, with the full diff one link away. `local` reads this checkout's
 * last `change:evidence`; a pull request's number reads what the newest Change run of that pull request uploaded for
 * its head through the person's `gh`: `change.json` where the workflow uploads it, else `record.json`, which carries
 * no reading list and no message. What a run uploaded is rebuilt field by field, never passed through, so a file a
 * change wrote cannot put markup, a link elsewhere or an oversized value on the page.
 */
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'

import { runGitRaw } from './changed-files'
import type { ReadingCategory, ReadingHunk, ReadingItem, ReadingList } from './change/reading-list'
import { createSharedRead, INBOX_VERSION, inboxResponse, UNREAD_REUSE_MS } from './dev-center-inbox'
import { baseOnBranch } from './dev-center-remote'
import { readArtifactJson } from './github-artifact'
import { defaultGh, ghRepository, type GhRepository, type GhRunner } from './github-cli'

/** `change:evidence`'s output directory, restated so the Dev Center does not load the evidence writer. */
export const LOCAL_EVIDENCE_FILE = '.guren/evidence/evidence.json'
export const CHANGE_EVIDENCE_LIMIT = 8_000_000
const SHA = /^[0-9a-f]{40}$/u
const LANES = new Set(['low', 'medium', 'high'])
const CATEGORIES = new Set<ReadingCategory>(['source', 'schema', 'added', 'removed', 'policy', 'dependency', 'high', 'other'])

export interface ChangeViewFact {
  code: string
  lane: string
  files: string[]
  message?: string
  declaredBy?: string
}

export interface ChangeViewPlan {
  file: string
  standing: string
  tasks: string[]
  steps: Array<{ id: string; outcome: string }>
  redRuns: Array<{ id: string; state: string }>
  open: string[]
}

export interface ChangeLinks {
  pull?: string
  files?: string
  blob?: string
  baseBlob?: string
}

export interface ChangeView {
  schemaVersion: typeof INBOX_VERSION
  id: string
  /** What was read: this checkout's evidence, a pull request's uploaded change, or its record alone. */
  source: 'local' | 'change' | 'record'
  title?: string
  head?: string
  mergeBase?: string
  floor?: string
  eligible?: boolean
  /** The local evidence names another commit than the checkout's: it describes a change the checkout has moved off. */
  stale?: true
  holds: Array<{ code: string; lane: string; message?: string }>
  facts: ChangeViewFact[]
  gate?: { ok: boolean; stages: Array<{ name: string; status: string }> }
  /** Absent where the source holds none (a record), `unavailable` where the run could not build it. */
  readingList?: ReadingList | { unavailable: string }
  plans: ChangeViewPlan[]
  browser?: { configured: boolean; report: string; cases: Record<string, number> }
  /** GitHub's, built from the repository `gh` names and checked SHAs only. */
  links: ChangeLinks
  /** Said at the top of the page: what this source does not carry. */
  notes: string[]
}

export type ChangeRead =
  | ChangeView
  | { schemaVersion: typeof INBOX_VERSION; status: 'unavailable'; reason: string; links?: ChangeLinks }
  | { schemaVersion: typeof INBOX_VERSION; status: 'reading' }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown, limit = 2000): string | undefined => (typeof value === 'string' ? value.slice(0, limit) : undefined)
const texts = (value: unknown, count = 500, limit = 500): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string').slice(0, count).map((entry) => entry.slice(0, limit)) : [])
const sha = (value: unknown): string | undefined => (typeof value === 'string' && SHA.test(value) ? value : undefined)
const lane = (value: unknown): string | undefined => (typeof value === 'string' && LANES.has(value) ? value : undefined)
const count = (value: unknown): number | undefined => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1e9 ? value : undefined)
/** A repository path a link may name: relative, no `..` segment, no backslash or control character. */
const repositoryPath = (value: unknown): string | undefined => {
  const path = text(value, 1000)
  if (path === undefined) return undefined
  return path === '' || (!path.startsWith('/') && !path.split('/').some((segment) => segment === '..' || segment === '.') && !/[\\\0-\x1f]/u.test(path)) ? path : undefined
}

function facts(value: unknown, withMessages: boolean): ChangeViewFact[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).slice(0, 1000).flatMap((fact) => {
    const code = text(fact.code, 100)
    const factLane = lane(fact.lane)
    if (!code || !factLane) return []
    const message = withMessages ? text(fact.message) : undefined
    const declaredBy = text(fact.declaredBy, 300)
    return [{ code, lane: factLane, files: texts(fact.files), ...(message ? { message } : {}), ...(declaredBy ? { declaredBy } : {}) }]
  })
}

function holds(value: unknown, withMessages: boolean): ChangeView['holds'] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).slice(0, 200).flatMap((hold) => {
    const code = text(hold.code, 100)
    if (!code) return []
    const message = withMessages ? text(hold.message) : undefined
    return [{ code, lane: lane(hold.lane) ?? 'medium', ...(message ? { message } : {}) }]
  })
}

function gate(value: unknown): ChangeView['gate'] {
  if (!isRecord(value) || typeof value.ok !== 'boolean') return undefined
  const stages = Array.isArray(value.stages) ? value.stages.filter(isRecord).slice(0, 50).flatMap((stage) => {
    const name = text(stage.name, 100)
    const status = text(stage.status, 50)
    return name && status ? [{ name, status }] : []
  }) : []
  return { ok: value.ok, stages }
}

function plans(value: unknown): ChangeViewPlan[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).slice(0, 50).flatMap((plan) => {
    const file = text(plan.file, 500)
    if (!file) return []
    const pairs = (entries: unknown, key: string) => (Array.isArray(entries) ? entries.filter(isRecord).slice(0, 500).flatMap((entry) => {
      const id = text(entry.id, 300)
      const value2 = text(entry[key], 50)
      return id && value2 ? [{ id, value: value2 }] : []
    }) : [])
    return [{
      file,
      standing: text(plan.standing, 50) ?? 'unknown',
      tasks: texts(plan.tasks, 100, 300),
      steps: pairs(plan.steps, 'outcome').map(({ id, value: outcome }) => ({ id, outcome })),
      redRuns: pairs(plan.redRuns, 'state').map(({ id, value: state }) => ({ id, state })),
      open: Array.isArray(plan.open) ? plan.open.slice(0, 200).flatMap((entry) => (typeof entry === 'string' ? [entry.slice(0, 300)] : isRecord(entry) && typeof entry.id === 'string' ? [entry.id.slice(0, 300)] : [])) : [],
    }]
  })
}

function browser(value: unknown): ChangeView['browser'] {
  if (!isRecord(value) || typeof value.configured !== 'boolean') return undefined
  const cases: Record<string, number> = {}
  if (isRecord(value.cases)) for (const name of ['passed', 'failed', 'skipped', 'fixme']) { const n = count(value.cases[name]); if (n !== undefined) cases[name] = n }
  return { configured: value.configured, report: text(value.report, 50) ?? 'unknown', cases }
}

function hunk(value: unknown): ReadingHunk | undefined {
  if (!isRecord(value)) return undefined
  const start = count(value.start)
  const end = count(value.end)
  if (start === undefined || end === undefined) return undefined
  const span = text(value.span, 200)
  return { start, end, ...(span ? { span } : {}) }
}

/** One reading item, rebuilt from the fields the page reads; `undefined` when one it needs is missing or malformed. */
function readingItem(value: unknown): ReadingItem | undefined {
  if (!isRecord(value)) return undefined
  const file = repositoryPath(value.file)
  const question = text(value.question, 200)
  const itemLane = lane(value.lane) as ReadingItem['lane'] | undefined
  const category = typeof value.category === 'string' && CATEGORIES.has(value.category as ReadingCategory) ? value.category as ReadingCategory : undefined
  if (file === undefined || !question || !itemLane || !category || !Array.isArray(value.codes) || !Array.isArray(value.notes)) return undefined
  if (value.hunks !== undefined && !Array.isArray(value.hunks)) return undefined
  const hunks = Array.isArray(value.hunks) ? value.hunks.slice(0, 50).map(hunk) : undefined
  if (hunks?.some((entry) => entry === undefined)) return undefined
  const abilities = isRecord(value.abilities) ? { added: texts(value.abilities.added, 100, 100), removed: texts(value.abilities.removed, 100, 100), rewritten: texts(value.abilities.rewritten, 100, 100) } : undefined
  const packages = Array.isArray(value.packages) ? value.packages.filter(isRecord).slice(0, 200).flatMap((entry) => {
    const name = text(entry.name, 200)
    if (!name) return []
    const base = text(entry.base, 200)
    const head = text(entry.head, 200)
    return [{ name, ...(base !== undefined ? { base } : {}), ...(head !== undefined ? { head } : {}) }]
  }) : undefined
  const optional = {
    declaredBy: text(value.declaredBy, 300),
    omittedHunks: count(value.omittedHunks),
    hunksUnavailable: text(value.hunksUnavailable, 200),
    size: count(value.size),
    exports: Array.isArray(value.exports) ? texts(value.exports, 200, 200) : undefined,
    importers: Array.isArray(value.importers) ? texts(value.importers, 200, 500) : undefined,
    ids: Array.isArray(value.ids) ? texts(value.ids, 100, 100) : undefined,
  }
  return {
    lane: itemLane, category, file, question, side: value.side === 'base' ? 'base' : 'head',
    codes: texts(value.codes, 50, 100), notes: texts(value.notes, 50, 2000),
    ...(hunks ? { hunks: hunks as ReadingHunk[] } : {}),
    ...(abilities ? { abilities } : {}),
    ...(packages ? { packages } : {}),
    ...(value.outsideApp === true ? { outsideApp: true as const } : {}),
    ...Object.fromEntries(Object.entries(optional).filter(([, entry]) => entry !== undefined)),
  }
}

/** The reading list rebuilt field by field; one item that does not read makes the list unavailable, never partly shown. */
function readingList(value: unknown): ChangeView['readingList'] {
  if (value === undefined) return undefined
  if (isRecord(value) && typeof value.unavailable === 'string') return { unavailable: value.unavailable.slice(0, 2000) }
  const unread = { unavailable: 'the reading list in this evidence did not read' }
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 500 || !sha(value.head) || typeof value.appPrefix !== 'string' || !isRecord(value.leftOut)) return unread
  const appPrefix = repositoryPath(value.appPrefix.replace(/\/$/u, ''))
  const items = value.items.map(readingItem)
  if (appPrefix === undefined || items.some((item) => item === undefined)) return unread
  return {
    schemaVersion: 1,
    head: value.head as string,
    mergeBase: sha(value.mergeBase) ?? (value.head as string),
    appPrefix: appPrefix === '' ? '' : `${appPrefix}/`,
    items: items as ReadingItem[],
    omittedItems: count(value.omittedItems) ?? 0,
    leftOut: { facts: count(value.leftOut.facts) ?? 0, files: count(value.leftOut.files) ?? 0 },
  }
}

/** The view of a change file: this checkout's `evidence.json`, or a `change.json` a run uploaded. */
export function viewOfEvidence(id: string, source: 'local' | 'change', evidence: unknown): ChangeView | undefined {
  if (!isRecord(evidence) || evidence.schemaVersion !== 1) return undefined
  const laneReport = isRecord(evidence.lane) ? evidence.lane : undefined
  const head = sha(laneReport?.head)
  if (!head) return undefined
  return {
    schemaVersion: INBOX_VERSION,
    id,
    source,
    head,
    ...(sha(laneReport?.mergeBase) ? { mergeBase: sha(laneReport?.mergeBase) } : {}),
    ...(lane(laneReport?.floor) ? { floor: lane(laneReport?.floor) } : {}),
    ...(typeof evidence.eligible === 'boolean' ? { eligible: evidence.eligible } : {}),
    holds: holds(evidence.holds, true),
    facts: facts(laneReport?.facts, true),
    gate: gate(evidence.gate),
    readingList: readingList(evidence.readingList),
    plans: plans(isRecord(evidence.plans) ? evidence.plans.evidence : undefined),
    browser: browser(evidence.browser),
    links: {},
    notes: Array.isArray(laneReport?.facts) ? [] : ['The change could not be read when the evidence was written, so it carries no facts.'],
  }
}

/** The view of a `record.json`: codes, lanes and counts only, whatever else the file holds, and no reading list. */
export function viewOfRecord(id: string, record: unknown): ChangeView | undefined {
  if (!isRecord(record) || typeof record.recordVersion !== 'number' || !sha(record.head)) return undefined
  return {
    schemaVersion: INBOX_VERSION,
    id,
    source: 'record',
    head: sha(record.head),
    ...(sha(record.mergeBase) ? { mergeBase: sha(record.mergeBase) } : {}),
    ...(lane(record.floor) ? { floor: lane(record.floor) } : {}),
    ...(typeof record.eligible === 'boolean' ? { eligible: record.eligible } : {}),
    holds: holds(record.holds, false),
    facts: facts(record.facts, false),
    gate: gate(record.gate),
    plans: plans(isRecord(record.plans) ? record.plans.evidence : undefined),
    browser: browser(record.browser),
    links: {},
    notes: ['Only the record was uploaded for this head, so there is no reading list and no message: add the Change step of the current Change workflow to upload the change too (see the Change Review guide).'],
  }
}

/**
 * This checkout's evidence: a regular file at the path, never a link (`O_NOFOLLOW`) or a pipe (`O_NONBLOCK`, then the
 * opened file's own type), read up to the limit through the one handle that was checked.
 */
async function readLocalEvidence(cwd: string): Promise<unknown | undefined> {
  const handle = await open(join(cwd, LOCAL_EVIDENCE_FILE), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => undefined)
  if (!handle) return undefined
  try {
    const opened = await handle.stat()
    if (!opened.isFile() || opened.size > CHANGE_EVIDENCE_LIMIT) return undefined
    const buffer = Buffer.alloc(opened.size)
    await handle.read(buffer, 0, opened.size, 0)
    return JSON.parse(buffer.toString('utf8'))
  } catch {
    return undefined
  } finally {
    await handle.close()
  }
}

function pullLinks(repository: GhRepository, number: string, view?: Pick<ChangeView, 'head' | 'mergeBase'>): ChangeLinks {
  const root = `https://${repository.host}/${repository.name.split('/').map(encodeURIComponent).join('/')}`
  return {
    pull: `${root}/pull/${number}`,
    files: `${root}/pull/${number}/files`,
    ...(view?.head ? { blob: `${root}/blob/${view.head}/` } : {}),
    ...(view?.mergeBase ? { baseBlob: `${root}/blob/${view.mergeBase}/` } : {}),
  }
}

interface RunRow {
  id: number
  status: string
  conclusion: string | null
  attempt: number
  pulls: number[]
}

export interface ChangeReadOptions {
  gh?: GhRunner
  /** Reads a file of a run's artifact; defaults to `readArtifactJson()`. */
  readArtifact?: (read: { gh: GhRunner; repository: GhRepository; runId: number; artifact: string; file: string; cwd: string }) => Promise<unknown | undefined>
}

const unavailable = (reason: string, links?: ChangeLinks): ChangeRead => ({ schemaVersion: INBOX_VERSION, status: 'unavailable', reason, ...(links ? { links } : {}) })

/** The `change.yml` runs on a head, newest first, each with the pull requests GitHub associates with it. */
async function runsOn(gh: GhRunner, repository: GhRepository, head: string, cwd: string): Promise<RunRow[] | undefined> {
  const listed = await gh(['api', '--hostname', repository.host, `${repository.apiPath}/actions/runs?head_sha=${head}&event=pull_request&per_page=30`, '--jq', '[.workflow_runs[] | select(.path | endswith("/change.yml")) | { id, status, conclusion, attempt: .run_attempt, pulls: [.pull_requests[].number] }]'], cwd)
  if (!listed.ok) return undefined
  try {
    const rows = JSON.parse(listed.stdout) as unknown
    return Array.isArray(rows) ? rows.filter(isRecord).flatMap((row) => (typeof row.id === 'number' && typeof row.status === 'string' ? [{ id: row.id, status: row.status, conclusion: typeof row.conclusion === 'string' ? row.conclusion : null, attempt: typeof row.attempt === 'number' ? row.attempt : 1, pulls: Array.isArray(row.pulls) ? row.pulls.filter((n): n is number => typeof n === 'number') : [] }] : [])) : undefined
  } catch {
    return undefined
  }
}

async function readPull(cwd: string, id: string, options: ChangeReadOptions): Promise<ChangeRead> {
  const gh = options.gh ?? defaultGh
  const read = options.readArtifact ?? ((input) => readArtifactJson({ ...input, limit: CHANGE_EVIDENCE_LIMIT }))
  const repository = await ghRepository(gh, cwd)
  if (!repository) return unavailable('gh could not name the repository (no gh, no login, or no GitHub remote).')
  const links = pullLinks(repository, id)
  const pull = await gh(['pr', 'view', id, '--repo', `${repository.host}/${repository.name}`, '--json', 'number,title,headRefOid,baseRefName'], cwd)
  let row: unknown
  try { row = pull.ok ? JSON.parse(pull.stdout) : undefined } catch { row = undefined }
  if (!isRecord(row) || !sha(row.headRefOid) || typeof row.baseRefName !== 'string') return unavailable(`gh could not read pull request #${id} of ${repository.name}.`, links)
  const head = row.headRefOid as string
  const runs = await runsOn(gh, repository, head, cwd)
  if (!runs) return unavailable(`No change.yml run could be listed for the head of #${id}.`, links)
  // A run GitHub ties to another pull request is that one's; a fork's run is tied to none, and its base is checked below.
  const own = runs.filter((run) => run.conclusion !== 'skipped' && (run.pulls.length === 0 || run.pulls.includes(Number(id))))
  // The newest run decides: an older one may pass where the newest failed, so it is never read in its place.
  const run = own[0]
  if (!run) return unavailable(runs.length ? `No change.yml run of #${id} judged its head.` : `No change.yml run on the head of #${id} yet.`, links)
  if (run.status !== 'completed') return unavailable(`The change.yml run of #${id} on its head is ${run.status}.`, links)
  // The change the page reads, else the record; either is read only when it names this head, and its base must sit on the base branch.
  const change = await read({ gh, repository, runId: run.id, artifact: `guren-change-${head}`, file: 'change.json', cwd })
  let chosen = viewOfEvidence(id, 'change', change)
  let base = isRecord(change) && isRecord(change.lane) ? sha(change.lane.base) : undefined
  if (chosen?.head !== head) {
    const record = await read({ gh, repository, runId: run.id, artifact: `guren-record-${head}`, file: 'record.json', cwd })
    chosen = viewOfRecord(id, record)
    base = isRecord(record) ? sha(record.base) : undefined
  }
  if (!chosen || chosen.head !== head) return unavailable(`The newest change.yml run of #${id} (${run.conclusion ?? run.status}) left no readable change or record for its head.`, links)
  if (!base || !(await baseOnBranch(gh, repository, base, row.baseRefName, cwd))) return unavailable(`The newest change.yml run of #${id} judged a base that is not on ${row.baseRefName}.`, links)
  const title = text(row.title, 300)
  const notes = [...chosen.notes]
  // An attempt that failed before uploading leaves an earlier attempt's files under the same name.
  if (run.conclusion !== 'success') notes.unshift(`Its newest change.yml run ended ${run.conclusion ?? 'without a conclusion'}${run.attempt > 1 ? ` on attempt ${run.attempt}` : ''}: what it uploaded may come from an earlier attempt, so it is not read as eligible.`)
  return { ...chosen, ...(title ? { title } : {}), ...(run.conclusion !== 'success' ? { eligible: false } : {}), links: pullLinks(repository, id, chosen), notes }
}

/** The view of one change, or why there is none. */
export async function readChange(cwd: string, id: string, options: ChangeReadOptions = {}): Promise<ChangeRead> {
  if (id !== 'local') return readPull(cwd, id, options)
  const evidence = await readLocalEvidence(cwd)
  if (evidence === undefined) return unavailable(`No readable ${LOCAL_EVIDENCE_FILE}: run \`guren change:evidence --base <sha> --head <sha>\` here first.`)
  const view = viewOfEvidence('local', 'local', evidence)
  if (!view) return unavailable(`${LOCAL_EVIDENCE_FILE} is not change evidence this version reads.`)
  const checkout = (await runGitRaw(cwd, ['rev-parse', 'HEAD']))?.trim()
  if (checkout && checkout !== view.head) return { ...view, stale: true, notes: [`Written for ${view.head!.slice(0, 12)}; the checkout is at ${checkout.slice(0, 12)}, so it may describe a change no longer here.`, ...view.notes] }
  return view
}

/** How long one read of a pull request's change answers every tab. */
export const CHANGE_REUSE_MS = 60_000
/** Under the mounted server's 10 s idle timeout, as for the remote inbox. */
export const CHANGE_WAIT_MS = 7_000
/** Pull requests whose reads are kept; the one used longest ago is dropped past it. */
export const CHANGE_READS_KEPT = 50

/** The change route: one shared read per pull request, `reading` while it outlasts a request; `local` is read each time. */
export function createChangeHandler(cwd: string, options: ChangeReadOptions = {}, now: () => number = Date.now, waitMs = CHANGE_WAIT_MS): (id: string, request: Request) => Promise<Response> {
  const reads = new Map<string, (fresh: boolean) => Promise<ChangeRead>>()
  return (id, request) => inboxResponse(async () => {
    if (id === 'local') return readChange(cwd, id, options)
    let read = reads.get(id)
    if (read) reads.delete(id)
    else read = createSharedRead(() => readChange(cwd, id, options), (result) => ('status' in result ? UNREAD_REUSE_MS : CHANGE_REUSE_MS), now)
    // Re-inserted last, so the map's first key is the read used longest ago.
    reads.set(id, read)
    if (reads.size > CHANGE_READS_KEPT) reads.delete(reads.keys().next().value!)
    const reading = read(new URL(request.url).searchParams.get('fresh') === '1')
    let timer: ReturnType<typeof setTimeout> | undefined
    const waited = new Promise<ChangeRead>((done) => { timer = setTimeout(() => done({ schemaVersion: INBOX_VERSION, status: 'reading' }), waitMs) })
    try {
      return await Promise.race([reading, waited])
    } finally {
      clearTimeout(timer)
    }
  })
}

