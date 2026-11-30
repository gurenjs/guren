/**
 * One change for the Dev Center's change page (RFC 0040 §12): the reading list first, then the floor, the holds, the
 * facts, the gate, the plans and the browser cases, with the full diff one link away. `local` reads this checkout's last
 * `change:evidence`; a pull request's number reads what its Change run uploaded for its head through the person's
 * `gh`: `evidence.json` where the workflow uploads it, else `record.json`, which carries no reading list and no text.
 * Everything read is checked field by field, so a file a change wrote cannot put markup or a link on the page.
 */
import { open } from 'node:fs/promises'
import { join } from 'node:path'

import { EVIDENCE_DIR } from './change/evidence'
import type { ReadingList } from './change/reading-list'
import { createSharedRead, INBOX_VERSION, inboxResponse } from './dev-center-inbox'
import { baseOnBranch, readArtifactJson } from './dev-center-remote'
import { defaultGh, ghRepository, type GhRepository, type GhRunner } from './github-cli'

export const CHANGE_EVIDENCE_LIMIT = 8_000_000
const RUNS_PER_HEAD = 10
const SHA = /^[0-9a-f]{40}$/u
const LANES = new Set(['low', 'medium', 'high'])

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

export interface ChangeView {
  schemaVersion: typeof INBOX_VERSION
  id: string
  /** What was read: this checkout's evidence, a pull request's uploaded evidence, or its record alone. */
  source: 'local' | 'evidence' | 'record'
  title?: string
  head?: string
  mergeBase?: string
  floor?: string
  eligible?: boolean
  holds: Array<{ code: string; lane: string; message?: string }>
  facts: ChangeViewFact[]
  gate?: { ok: boolean; stages: Array<{ name: string; status: string }> }
  /** Absent where the source holds none (a record), `unavailable` where the run could not build it. */
  readingList?: ReadingList | { unavailable: string }
  plans: ChangeViewPlan[]
  browser?: { configured: boolean; report: string; cases: Record<string, number> }
  /** The page's links: GitHub's for a pull request, built from the repository `gh` names and checked SHAs only. */
  links: { pull?: string; files?: string; blob?: string; baseBlob?: string }
  /** Said at the top of the page: what this source does not carry. */
  notes: string[]
}

export type ChangeRead = ChangeView | { schemaVersion: typeof INBOX_VERSION; status: 'unavailable'; reason: string } | { schemaVersion: typeof INBOX_VERSION; status: 'reading' }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown, limit = 2000): string | undefined => (typeof value === 'string' ? value.slice(0, limit) : undefined)
const texts = (value: unknown, limit = 500): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string').slice(0, limit) : [])
const sha = (value: unknown): string | undefined => (typeof value === 'string' && SHA.test(value) ? value : undefined)
const lane = (value: unknown): string | undefined => (typeof value === 'string' && LANES.has(value) ? value : undefined)

function facts(value: unknown): ChangeViewFact[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).slice(0, 1000).flatMap((fact) => {
    const code = text(fact.code, 100)
    const factLane = lane(fact.lane)
    if (!code || !factLane) return []
    const message = text(fact.message)
    const declaredBy = text(fact.declaredBy, 300)
    return [{ code, lane: factLane, files: texts(fact.files), ...(message ? { message } : {}), ...(declaredBy ? { declaredBy } : {}) }]
  })
}

function holds(value: unknown): ChangeView['holds'] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).slice(0, 200).flatMap((hold) => {
    const code = text(hold.code, 100)
    if (!code) return []
    const message = text(hold.message)
    return [{ code, lane: lane(hold.lane) ?? 'medium', ...(message ? { message } : {}) }]
  })
}

function gate(value: unknown): ChangeView['gate'] {
  if (!isRecord(value) || typeof value.ok !== 'boolean') return undefined
  const stages = Array.isArray(value.stages) ? value.stages.filter(isRecord).flatMap((stage) => {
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
    const pairs = (entries: unknown, key: string) => (Array.isArray(entries) ? entries.filter(isRecord).flatMap((entry) => {
      const id = text(entry.id, 300)
      const value2 = text(entry[key], 50)
      return id && value2 ? [{ id, value: value2 }] : []
    }) : [])
    return [{
      file,
      standing: text(plan.standing, 50) ?? 'unknown',
      tasks: texts(plan.tasks, 100),
      steps: pairs(plan.steps, 'outcome').map(({ id, value: outcome }) => ({ id, outcome })),
      redRuns: pairs(plan.redRuns, 'state').map(({ id, value: state }) => ({ id, state })),
      open: Array.isArray(plan.open) ? plan.open.flatMap((entry) => (typeof entry === 'string' ? [entry] : isRecord(entry) && typeof entry.id === 'string' ? [entry.id] : [])).slice(0, 200) : [],
    }]
  })
}

function browser(value: unknown): ChangeView['browser'] {
  if (!isRecord(value) || typeof value.configured !== 'boolean') return undefined
  const cases: Record<string, number> = {}
  if (isRecord(value.cases)) for (const [name, count] of Object.entries(value.cases)) if (typeof count === 'number' && /^[a-z]{1,20}$/u.test(name)) cases[name] = count
  return { configured: value.configured, report: text(value.report, 50) ?? 'unknown', cases }
}

/** The reading list as written, kept only when every item has the fields the page reads; anything else is unavailable. */
function readingList(value: unknown): ChangeView['readingList'] {
  if (value === undefined) return undefined
  if (isRecord(value) && typeof value.unavailable === 'string') return { unavailable: value.unavailable.slice(0, 2000) }
  if (!isRecord(value) || !Array.isArray(value.items) || !sha(value.head) || typeof value.appPrefix !== 'string' || !isRecord(value.leftOut)) return { unavailable: 'the reading list in this evidence did not read' }
  const items = value.items.filter(isRecord).filter((item) => typeof item.file === 'string' && typeof item.question === 'string' && lane(item.lane) !== undefined && Array.isArray(item.codes) && Array.isArray(item.notes))
  if (items.length !== value.items.length) return { unavailable: 'the reading list in this evidence did not read' }
  return value as unknown as ReadingList
}

/** The view of an `evidence.json`, this checkout's or one a run uploaded. */
export function viewOfEvidence(id: string, source: 'local' | 'evidence', evidence: unknown): ChangeView | undefined {
  if (!isRecord(evidence) || evidence.schemaVersion !== 1) return undefined
  const laneReport = isRecord(evidence.lane) ? evidence.lane : undefined
  const plansRead = isRecord(evidence.plans) ? evidence.plans.evidence : undefined
  return {
    schemaVersion: INBOX_VERSION,
    id,
    source,
    ...(sha(laneReport?.head) ? { head: sha(laneReport?.head) } : {}),
    ...(sha(laneReport?.mergeBase) ? { mergeBase: sha(laneReport?.mergeBase) } : {}),
    ...(lane(laneReport?.floor) ? { floor: lane(laneReport?.floor) } : {}),
    ...(typeof evidence.eligible === 'boolean' ? { eligible: evidence.eligible } : {}),
    holds: holds(evidence.holds),
    facts: facts(laneReport?.facts),
    gate: gate(evidence.gate),
    readingList: readingList(evidence.readingList),
    plans: plans(plansRead),
    browser: browser(evidence.browser),
    links: {},
    notes: laneReport ? [] : ['The change could not be read when the evidence was written, so it carries no facts.'],
  }
}

/** The view of a `record.json`: codes, lanes and counts only, never a message, and no reading list. */
export function viewOfRecord(id: string, record: unknown): ChangeView | undefined {
  if (!isRecord(record) || typeof record.recordVersion !== 'number') return undefined
  return {
    schemaVersion: INBOX_VERSION,
    id,
    source: 'record',
    ...(sha(record.head) ? { head: sha(record.head) } : {}),
    ...(sha(record.mergeBase) ? { mergeBase: sha(record.mergeBase) } : {}),
    ...(lane(record.floor) ? { floor: lane(record.floor) } : {}),
    ...(typeof record.eligible === 'boolean' ? { eligible: record.eligible } : {}),
    holds: holds(record.holds),
    facts: facts(record.facts),
    gate: gate(record.gate),
    plans: plans(isRecord(record.plans) ? record.plans.evidence : undefined),
    browser: browser(record.browser),
    links: {},
    notes: ['Only the record was uploaded for this head, so there is no reading list and no message: write the Change workflow again with `guren add review --force` to upload the evidence too.'],
  }
}

async function readLocalEvidence(cwd: string): Promise<unknown | undefined> {
  const handle = await open(join(cwd, EVIDENCE_DIR, 'evidence.json'), 'r').catch(() => undefined)
  if (!handle) return undefined
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > CHANGE_EVIDENCE_LIMIT) return undefined
    const buffer = Buffer.alloc(info.size)
    await handle.read(buffer, 0, info.size, 0)
    return JSON.parse(buffer.toString('utf8'))
  } catch {
    return undefined
  } finally {
    await handle.close()
  }
}

function pullLinks(repository: GhRepository, number: string, view: ChangeView): ChangeView['links'] {
  const root = `https://${repository.host}/${repository.name}`
  return {
    pull: `${root}/pull/${number}`,
    files: `${root}/pull/${number}/files`,
    ...(view.head ? { blob: `${root}/blob/${view.head}/` } : {}),
    ...(view.mergeBase ? { baseBlob: `${root}/blob/${view.mergeBase}/` } : {}),
  }
}

export interface ChangeReadOptions {
  gh?: GhRunner
  /** Reads a run's artifact file; defaults to `gh run download`. */
  readArtifact?: (gh: GhRunner, repo: string, runId: number, artifact: string, file: string, cwd: string) => Promise<unknown | undefined>
}

const unavailable = (reason: string): ChangeRead => ({ schemaVersion: INBOX_VERSION, status: 'unavailable', reason })

/** The view of one change, or why there is none. */
export async function readChange(cwd: string, id: string, options: ChangeReadOptions = {}): Promise<ChangeRead> {
  if (id === 'local') {
    const evidence = await readLocalEvidence(cwd)
    if (evidence === undefined) return unavailable(`No readable ${EVIDENCE_DIR}/evidence.json: run \`guren change:evidence --base <sha> --head <sha>\` here first.`)
    return viewOfEvidence('local', 'local', evidence) ?? unavailable(`${EVIDENCE_DIR}/evidence.json is not change evidence this version reads.`)
  }
  const gh = options.gh ?? defaultGh
  const read = options.readArtifact ?? ((runner, repo, runId, artifact, file, root) => readArtifactJson(runner, repo, runId, artifact, file, root, CHANGE_EVIDENCE_LIMIT))
  const repository = await ghRepository(gh, cwd)
  if (!repository) return unavailable('gh could not name the repository (no gh, no login, or no GitHub remote).')
  const repo = `${repository.host}/${repository.name}`
  const pull = await gh(['pr', 'view', id, '--repo', repo, '--json', 'number,title,headRefOid,baseRefName'], cwd)
  const row = pull.ok ? (() => { try { return JSON.parse(pull.stdout) as unknown } catch { return undefined } })() : undefined
  if (!isRecord(row) || !sha(row.headRefOid) || typeof row.baseRefName !== 'string') return unavailable(`gh could not read pull request #${id} of ${repository.name}.`)
  const head = row.headRefOid as string
  const listed = await gh(['run', 'list', '--repo', repo, '--workflow', 'change.yml', '--event', 'pull_request', '--commit', head, '--limit', String(RUNS_PER_HEAD), '--json', 'databaseId,status,conclusion'], cwd)
  const runs = listed.ok ? (() => { try { return JSON.parse(listed.stdout) as Array<{ databaseId: number; status: string; conclusion: string }> } catch { return undefined } })() : undefined
  if (!runs) return unavailable(`No change.yml run could be listed for the head of #${id}.`)
  for (const run of runs) {
    if (run.conclusion === 'skipped' || run.conclusion === 'cancelled') continue
    if (run.status !== 'completed') return unavailable(`The change.yml run on the head of #${id} is ${run.status}.`)
    const evidence = await read(gh, repo, run.databaseId, `guren-evidence-${head}`, 'evidence.json', cwd)
    const record = evidence === undefined ? await read(gh, repo, run.databaseId, `guren-record-${head}`, 'record.json', cwd) : undefined
    const view = evidence !== undefined ? viewOfEvidence(id, 'evidence', evidence) : record !== undefined ? viewOfRecord(id, record) : undefined
    if (!view || view.head !== head) continue
    const base = evidence !== undefined ? (isRecord(evidence) && isRecord(evidence.lane) ? sha(evidence.lane.base) : undefined) : isRecord(record) ? sha(record.base) : undefined
    if (base && !(await baseOnBranch(gh, repository, base, row.baseRefName, cwd))) continue
    const title = text(row.title, 300)
    return { ...view, ...(title ? { title } : {}), links: pullLinks(repository, id, view) }
  }
  return unavailable(runs.length ? `No change.yml run on the head of #${id} left readable evidence or a record for its base.` : `No change.yml run on the head of #${id} yet.`)
}

/** How long one read of a pull request's change answers every tab. */
export const CHANGE_REUSE_MS = 60_000
/** Under the mounted server's 10 s idle timeout, as for the remote inbox. */
export const CHANGE_WAIT_MS = 7_000

/** The change route: one shared read per change, `reading` while it outlasts a request; `local` is read each time. */
export function createChangeHandler(cwd: string, options: ChangeReadOptions = {}, now: () => number = Date.now, waitMs = CHANGE_WAIT_MS): (id: string, request: Request) => Promise<Response> {
  const reads = new Map<string, (fresh: boolean) => Promise<ChangeRead>>()
  return (id, request) => inboxResponse(async () => {
    if (id === 'local') return readChange(cwd, id, options)
    let read = reads.get(id)
    if (!read) {
      read = createSharedRead(() => readChange(cwd, id, options), CHANGE_REUSE_MS, now, (result) => !('status' in result))
      reads.set(id, read)
    }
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
