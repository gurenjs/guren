/**
 * `guren change:evidence` (RFC 0040 §4): the gate, run as `guren gate --deps` runs it, with the
 * lane of the change beside it. The exit code is the gate's alone; everything else the evidence
 * could not establish is a hold, and the three files are written on every path.
 */
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { mkdir, realpath, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'

import { runGit } from '../changed-files'
import { ownCliVersion } from '../cli-entry'
import type { GateReport } from '../gate'
import { writeFileAtomic } from '../plan/beside'
import { declarationNote, judgeChangeLane, readChangePlans, rendersPages, type ChangeLaneReport, type Lane } from './lane'
import { buildReadingList, renderReadingList, type ReadingList } from './reading-list'
import { REVIEW_DOC_FILE, syncReviewDoc, type ReviewDocResult } from './review-doc'
import { policyNote, REVIEW_POLICY_FILE } from './review-policy'
import { openChange, resolveChange } from './resolve'
import { changeAdvisories } from './revision-advisories'
import { loadBaseRecord } from './base-record'
import { auditChangeRevisions, readHeadRecords, type HeadRecords } from './revision-audit'
import type { SecurityRecords } from './security-records'
import type { MergeApprovalReader, MergeApprovalReading } from './merge-approvals'
import type { PlanMergeReading } from '../plan/approvals'
import type { RedRunObservation } from './red-runs'
import type { BehaviourFailure, BrowserEvidenceRun, BrowserEvidenceUnavailable, BrowserRunOptions } from './browser-evidence'
import { BROWSER_MAP_DIR, BROWSER_MAP_INDEX } from '../browser-map'
import type { PlanStepRecord } from '../plan/state'
import { SCREENS_TASK_ID, type PlanTaskDerivation } from '../plan/tasks'
import { TEST_FILE_PATTERN } from '../discovery'
import { bracketedTokens } from '../plan/acceptance-status'

export const EVIDENCE_DIR = '.guren/evidence'
export const RECORD_VERSION = 1

export interface ChangeHold {
  code: string
  lane: Lane
  message: string
}

export interface BrowserEvidence {
  configured: boolean
  /** `unavailable` when the runner did not finish or left no report the CLI can read. */
  report: 'read' | 'unavailable'
  cases: { passed: number; failed: number; skipped: number; fixme: number }
  /** Features the change touches (by the browser map) with no passing case. */
  uncovered: string[]
  /** What `uncovered` is: features judged by the map, the changed paths of an app with no browser config, or nothing judged. */
  coverage: 'measured' | 'no-configuration' | 'not-measured'
  /** Why the specs were not run or their report not read, when `report` is `unavailable`. */
  reason?: string
  /** The behaviour specs (RFC 0033 §13), where the app has their config: counted in `cases` above when read. */
  behaviours?: { report: 'read' | 'unavailable'; failures: BehaviourFailure[]; reason?: string }
}

export interface ChangeEvidence {
  schemaVersion: 1
  /** Absent when the change could not be read; the `lane-unavailable` hold says why. */
  lane?: ChangeLaneReport
  gate: GateReport
  /**
   * Plan evidence is not complete in this version: the plans at the head as the lane read them, and for each plan the
   * change is under, the tasks its commits name and the red run of each of their behaviours. No step is verified yet.
   */
  /** The plans at the head as the lane read them, and the evidence of each the change is under (RFC 0040 §4). */
  plans: { atHead: ChangeLaneReport['plans']; evidence: PlanEvidence[]; status: 'gathered' | 'not-gathered' }
  browser: BrowserEvidence
  migrationImpact: 'none' | 'additive' | 'destructive'
  /** Why this change cannot be low, however low its facts are. */
  holds: ChangeHold[]
  /** Low floor and no hold. */
  eligible: boolean
  /** The head's per-route security records, which a later change's base record is read from; why there are none otherwise. */
  securityRecords: SecurityRecords | { unavailable: string; code: SecurityRecordsUnavailable }
  /** What a person reads of the change (RFC 0040 §12): absent when the change could not be read, `unavailable` when the list could not be built. */
  readingList?: ReadingList | { unavailable: string }
  /** The prototype build a verified screens pages step left, which the Change workflow uploads under `artifact` (RFC 0040 §5). */
  prototype?: PrototypeArtifact
}

export interface PrototypeArtifact {
  /** The artifact name `guren add review`'s workflow uploads the build under. */
  artifact: string
  /** The build's directory, relative to the application. */
  dir: string
  /** The plans whose screens pages step verified. */
  plans: string[]
}

/** Where `build:prototype` writes when `gurenPlugin({ prototype })` names no `outDir`; the workflow template uploads the same path. */
export const PROTOTYPE_BUILD_DIR = 'dist/prototype'

/** Whether `file` was written at or after `since` (ms), compared in whole seconds since some filesystems keep no finer mtime. */
function builtSince(file: string, since: number): boolean {
  try {
    return Math.floor(statSync(file).mtimeMs / 1000) >= Math.floor(since / 1000)
  } catch {
    return false
  }
}

/** The build of a verified screens pages step, named after the head it was built from; none when no such step verified or no build is there. */
export function prototypeArtifact(plans: readonly PlanEvidence[], head: string, built: boolean): PrototypeArtifact | undefined {
  const pages = `${SCREENS_TASK_ID}/pages`
  const verified = plans.filter((plan) => plan.steps.some((step) => step.id === pages && step.outcome === 'verified')).map((plan) => plan.file)
  if (verified.length === 0 || !built) return undefined
  return { artifact: `guren-prototype-${head}`, dir: PROTOTYPE_BUILD_DIR, plans: verified }
}

/**
 * A plan the change is under (RFC 0040 §4): the tasks a commit of the change names a step of, their steps verified on
 * this checkout as a fresh clone (`plan:verify` with no state file), the red runs of their behaviours, and the
 * elements of those steps the overlay did not lift.
 */
export interface PlanEvidence {
  file: string
  hash: string
  standing: ChangeLaneReport['plans'][number]['standing']
  tasks: string[]
  /**
   * What ties the change to a task of the plan its commits do not name, so its steps were not verified: an element
   * a fact of the change is declared by, or a behaviour a test the change touches carries.
   */
  unnamed: string[]
  steps: Array<{ id: string; outcome: PlanStepRecord['outcome']; staleContext: boolean }>
  redRuns: RedRunObservation[]
  open: Array<{ id: string; state: string }>
  /** Why the steps were not verified, or the decision log did not read. */
  unavailable?: string
  /** The pull request whose merge approved the plan, read from GitHub for this run (RFC 0040 §5). */
  mergeApproval?: { pull: number; approver: string }
  /** Why a proposed plan stays proposed, when GitHub was asked. */
  mergeRefusal?: string
}

/** Why a record holds no security records: a code, since the reason may carry an application's error text. */
export type SecurityRecordsUnavailable = 'no-audit' | 'not-exported' | 'head'

/** What outlives the run: the base record of later changes (RFC 0040 §4). Never finding text. */
export interface ChangeRecord {
  recordVersion: typeof RECORD_VERSION
  cli: string | null
  server: string | null
  /** The introspection target and `NODE_ENV` the run judged the application under. */
  target: 'default'
  environment: string | null
  base: string
  mergeBase: string | null
  head: string
  floor: Lane | null
  /** `policyFrom`: the lane before `guren.review.ts` set it, which the shadow comparison reads beside the label. */
  facts: Array<{ code: string; lane: Lane; policyFrom?: Lane; declaredBy?: string; planAddition?: true; target?: string; files: string[] }>
  /** The readers that did not read, which is what a floor above its facts rests on. */
  unjudged: Array<{ reader: string; lane: Lane }>
  audit: ChangeLaneReport['audit'] | null
  /** Codes and lanes: a hold's message may carry an error's text, which this record outlives. */
  holds: Array<Omit<ChangeHold, 'message'>>
  eligible: boolean
  gate: { ok: boolean; deps: boolean; stages: Array<{ name: string; status: string }> }
  /** The head's per-route security records, or why there are none as a code: never an empty list, never an error's text. */
  securityRecords: SecurityRecords | { unavailable: SecurityRecordsUnavailable }
  /** Each plan's evidence (RFC 0040 §4) by ids, states and counts: what `unjudged`, `unobserved` and declarations are measured from. */
  plans: RecordedPlans
  /** The browser aggregate by counts and codes: no title, no reason. */
  browser: RecordedBrowserEvidence
}

/**
 * `gathered` lists each plan the change touches (`untouched` counts the others); `not-gathered` (an unreadable change,
 * `--no-audit`, a collection that threw) lists every plan at the head that is not closed, each `unavailable`.
 */
export interface RecordedPlans {
  status: 'gathered' | 'not-gathered'
  evidence: RecordedPlanEvidence[]
  untouched: number
}

export interface RecordedPlanEvidence {
  file: string
  hash: string
  standing: PlanEvidence['standing']
  tasks: string[]
  steps: PlanEvidence['steps']
  redRuns: Array<{ id: string; state: RedRunObservation['state']; commit?: string }>
  open: PlanEvidence['open']
  /** How many touches (a declared fact, a test file) of tasks no commit names, which hold the change. */
  unnamed: number
  /** The evidence could not be gathered; why is the hold's message, which the record does not keep. */
  unavailable: boolean
  /** The pull request whose merge approved the plan for this run. */
  approvedByMerge?: number
}

export interface RecordedBrowserEvidence {
  configured: boolean
  /** The Playwright specs' report; `cases` adds the behaviour specs' when theirs was read. */
  report: BrowserEvidence['report']
  cases: BrowserEvidence['cases']
  /**
   * `measured`: features the browser map holds with no passing case, and changed pages no feature holds. `no-configuration`:
   * the changed paths a page renders from, in an app with no browser config. `not-measured`: nothing was judged.
   */
  coverage: { status: 'measured' | 'no-configuration' | 'not-measured'; uncovered: number }
  /** Behaviour failures counted by code, each code one of the runner's (`UPPER_SNAKE`) or `UNKNOWN`. */
  behaviours?: { report: 'read' | 'unavailable'; failures: Record<string, number> }
}

// The runner's codes are UPPER_SNAKE; anything else a report puts there may be prose, which the record does not keep.
const RECORDED_CODE = /^[A-Z][A-Z0-9_]{1,63}$/u
const recordedCode = (code: string): string => (RECORDED_CODE.test(code) ? code : 'UNKNOWN')

export interface ChangeEvidenceOptions {
  cwd: string
  base: string
  head: string
  /** Scan dependencies in the gate's audit stage, as `guren gate --deps` does. */
  deps: boolean
  /** Audit both sides of the change (`change:lane`'s default). */
  audit: boolean
  /** The routes entry, as `guren gate --routes` takes it. */
  routesFile?: string
  /** Defaults to `runGate()`. */
  gate?: (cwd: string, options: { deps: boolean; routesFile?: string }) => Promise<GateReport>
  /** Defaults to `change:policy --check`; asked only where `REVIEW.md` exists. */
  reviewDoc?: (cwd: string) => Promise<ReviewDocResult>
  /** The merge base's stored record, read where the base does not rebuild from this install (`--base-record`). */
  baseRecord?: string
  /** Defaults to `change:lane`'s own judgement; `records` takes the head's security records, or why there are none. */
  lane?: (cwd: string, base: string, head: string, audit: boolean, deps: boolean, records?: HeadRecordsSink, baseRecord?: string, mergeApprovals?: MergeApprovalReader) => Promise<ChangeLaneReport>
  /** Ask GitHub whether a merge approved each proposed plan (RFC 0040 §5); on unless `false`. */
  mergeApprovals?: boolean
  /** Defaults to {@link mergeApprovalReader} over `gh`. */
  mergeApprovalReader?: MergeApprovalReader
  /** Builds the reading list from the judged change; defaults to `buildReadingList()`. */
  readingList?: (cwd: string, lane: ChangeLaneReport) => Promise<ReadingList>
  /** Defaults to `runBrowserEvidence()`: asked only for a change a page renders from, in an app with the Playwright config. */
  browserRun?: (cwd: string, paths: readonly string[], routesOrCatalogs: boolean, options?: BrowserRunOptions) => Promise<BrowserEvidenceRun | BrowserEvidenceUnavailable>
  /** Defaults to {@link gatherPlanEvidence}: asked only while a plan at the head is not closed. */
  planEvidence?: (cwd: string, lane: ChangeLaneReport) => Promise<PlanEvidence[]>
}

/**
 * For each plan at the head that is not closed, the tasks the change's commits name; for an approved, open one with
 * tasks in the change, their behaviours' red runs (`observeRedRuns()`) and their steps run by `plan:verify` as on a
 * fresh clone, those red runs carried, nothing read from or written to `.guren/plans/`.
 */
export async function gatherPlanEvidence(cwd: string, lane: ChangeLaneReport): Promise<PlanEvidence[]> {
  const [{ parsePlanDocument }, { derivePlanTasks }, { changeBehaviours, changeCommits, changeTasks, observeRedRuns }, { planVerifyFile }, { loadPlanAppState }, { isConfirmedApiOnlyApp }] = await Promise.all([
    import('../plan-render'), import('../plan/tasks'), import('./red-runs'), import('../plan-verify'), import('../plan/app-state'), import('../app-surface'),
  ])
  const change = await resolveChange(cwd, lane.base, lane.head)
  const commits = await changeCommits(cwd, change.base, change.head)
  // Both plans from git: the checkout may hold edits the change does not.
  const planAt = async (sha: string, file: string) => {
    const text = await runGitText(cwd, ['show', `${sha}:${change.appPrefix}${file}`])
    if (text === undefined) return undefined
    try {
      return parsePlanDocument(JSON.parse(text))
    } catch {
      return undefined
    }
  }
  const apiOnly = await isConfirmedApiOnlyApp(cwd).catch(() => false)
  const gathered: PlanEvidence[] = []
  for (const listed of lane.plans) {
    if (listed.standing === 'closed') continue
    const evidence: PlanEvidence = {
      file: listed.file, hash: listed.hash, standing: listed.standing, tasks: [], unnamed: [], steps: [], redRuns: [], open: [],
      ...(listed.mergeApproval ? { mergeApproval: { pull: listed.mergeApproval.pull, approver: listed.mergeApproval.approver } } : {}),
      ...(listed.mergeRefusal ? { mergeRefusal: listed.mergeRefusal } : {}),
    }
    gathered.push(evidence)
    const plan = await planAt(change.head, listed.file)
    if (plan === undefined) {
      evidence.unavailable = 'the plan does not read at the head'
      continue
    }
    const derivation = derivePlanTasks(plan, { apiOnly })
    evidence.tasks = changeTasks(derivation, commits)
    evidence.unnamed = await unnamedTasks(derivation, evidence.tasks, listed.file, lane, (path) => runGitText(cwd, ['show', `${change.head}:${change.appPrefix}${path}`]))
    if (evidence.tasks.length === 0 || listed.standing !== 'open') continue
    const basePlan = await planAt(change.mergeBase, listed.file)
    evidence.redRuns = await observeRedRuns(cwd, change, plan, changeBehaviours(derivation, evidence.tasks), commits, basePlan ? { basePlan } : {})
    const stepIds = derivation.tasks.filter((task) => evidence.tasks.includes(task.id)).flatMap((task) => task.steps.map((step) => step.id))
    try {
      const report = await planVerifyFile(listed.file, {
        cwd,
        appRoot: cwd,
        app: () => loadPlanAppState(cwd, { detail: true }),
        fresh: { steps: stepIds, redRuns: evidence.redRuns.filter((run) => run.state === 'reproduced' || run.state === 'landed').map((run) => run.id) },
      })
      // The checkout's plan is what plan:verify read; one that is not the head's judged another plan.
      if (report.plan.hash !== listed.hash) {
        evidence.unavailable = `the checkout's plan (${report.plan.hash ?? 'unapproved'}) is not the one at the head (${listed.hash})`
        continue
      }
      const stale = new Set((report.staleContext ?? []).map((context) => context.stepId))
      evidence.steps = report.steps.map((step) => ({ id: step.stepId, outcome: step.record.outcome, staleContext: stale.has(step.stepId) }))
      const owned = new Set(derivation.tasks.filter((task) => evidence.tasks.includes(task.id)).flatMap((task) => task.steps.flatMap((step) => step.elementIds)))
      // A waived element is a person's to read, whatever the overlay lifted it to: the records name each one.
      const waived = new Set(report.steps.flatMap((step) => step.record.waived))
      evidence.open = report.elements.filter((element) => owned.has(element.id) && element.change !== 'existing' && (waived.has(element.id) || (element.state !== 'verified' && element.state !== 'accepted')))
        .map((element) => ({ id: element.id, state: waived.has(element.id) ? 'waived' : element.state }))
      if (report.verification.decisionsUnreadable) evidence.unavailable = `its decision log did not read: ${report.verification.decisionsUnreadable}`
    } catch (error) {
      evidence.unavailable = `its steps could not be verified: ${firstLine(error)}`
    }
  }
  return gathered
}

/**
 * What ties the change to tasks of the plan outside `tasks`: elements a fact of the change is declared by, owned by
 * another task or by none, and behaviours of another task carried by a test file the change adds, edits or removes.
 */
export async function unnamedTasks(derivation: PlanTaskDerivation, tasks: readonly string[], file: string, lane: ChangeLaneReport, readHead: (path: string) => Promise<string | undefined>): Promise<string[]> {
  const named = new Set(tasks)
  const owner = new Map<string, string>()
  for (const task of derivation.tasks) for (const step of task.steps) for (const id of [...step.elementIds, ...step.generates, ...step.acceptanceIds]) owner.set(id, task.id)
  const unnamed = new Set<string>()
  for (const fact of lane.facts) {
    // One migration may create several models' tables, and names each.
    const ids = fact.declaredBy?.startsWith(`${file}#`) ? fact.declaredBy.slice(file.length + 1).split(',') : []
    for (const id of ids) if (!named.has(owner.get(id) ?? '')) unnamed.add(`${id} declares ${fact.code}`)
  }
  const tests = [...new Set(lane.facts.flatMap((fact) => fact.files))].filter((path) => TEST_FILE_PATTERN.test(path))
  for (const path of tests) {
    const text = await readHead(path)
    for (const token of new Set(bracketedTokens(text ?? ''))) {
      const task = owner.get(token)
      if (task !== undefined && !named.has(task) && derivation.tasks.some((entry) => entry.id === task && entry.steps.some((step) => step.acceptanceIds.includes(token)))) unnamed.add(`${path} carries [${token}]`)
    }
  }
  return [...unnamed].sort()
}

/** The holds one plan's evidence gives, by the table of RFC 0040 §4; none for a plan the change has no part of. */
export function planEvidenceHolds(evidence: PlanEvidence): ChangeHold[] {
  const holds: ChangeHold[] = []
  const hold = (code: string, message: string): void => { holds.push({ code, lane: 'medium', message: `${evidence.file}: ${message}` }) }
  if (evidence.unnamed.length > 0) hold('plan-tasks-unnamed', `the change touches tasks of it no commit names a step of, so their steps were not verified: ${evidence.unnamed.join(', ')}`)
  if (evidence.tasks.length === 0) {
    if (evidence.unavailable) hold('plan-evidence-unavailable', evidence.unavailable)
    return holds
  }
  if (evidence.standing !== 'open') {
    hold('plan-unapproved', `its standing is ${evidence.standing}, not approved at its current hash${evidence.mergeRefusal ? `: ${evidence.mergeRefusal}` : ''}`)
    return holds
  }
  if (evidence.unavailable) hold('plan-evidence-unavailable', evidence.unavailable)
  const unverified = evidence.steps.filter((step) => step.outcome !== 'verified')
  if (unverified.length > 0) hold('plan-step-unverified', `${unverified.map((step) => `${step.id} (${step.outcome})`).join(', ')} not verified`)
  const stale = evidence.steps.filter((step) => step.staleContext)
  if (stale.length > 0) hold('plan-stale-context', `${stale.map((step) => step.id).join(', ')} rest on what changed since the plan was approved`)
  if (evidence.open.length > 0) hold('plan-element-open', `${evidence.open.map((element) => `${element.id} (${element.state})`).join(', ')} not verified or accepted`)
  const unobserved = evidence.redRuns.filter((run) => run.state === 'unobserved' || run.state === 'passed-before')
  if (unobserved.length > 0) hold('plan-red-run-unobserved', `no red run of ${unobserved.map((run) => `${run.id} (${run.state})`).join(', ')}`)
  return holds
}

const runGitText = (cwd: string, args: string[]): Promise<string | undefined> =>
  new Promise((resolvePromise) => {
    execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => resolvePromise(error ? undefined : stdout))
  })

/** Takes the head's security records, or why there are none: what the record of this run carries for later changes. */
export type HeadRecordsSink = (head: SecurityRecords | { unavailable: string; code: SecurityRecordsUnavailable }) => void

async function judgeLane(cwd: string, base: string, head: string, audit: boolean, deps: boolean, records?: HeadRecordsSink, baseRecord?: string, mergeApprovals?: MergeApprovalReader): Promise<ChangeLaneReport> {
  const change = await resolveChange(cwd, base, head)
  const { reader, dispose } = openChange(cwd, change)
  let kept = false
  const keep = (value: Parameters<HeadRecordsSink>[0]): void => { kept = true; records?.(value) }
  const headAlone = async (): Promise<HeadRecords> => {
    const read = await readHeadRecords(cwd, change)
    keep('unavailable' in read ? { unavailable: read.unavailable, code: read.exported ? 'head' : 'not-exported' } : read)
    return read
  }
  try {
    const report = await judgeChangeLane(change, reader, {
      ...(audit ? {
        audit: () => auditChangeRevisions(cwd, change).then((result) => {
          const pair = result.records
          if (pair && !('unavailable' in pair)) keep(pair.head)
          else if (pair?.head) keep(pair.head)
          else if (pair?.side === 'head') keep({ unavailable: pair.unavailable, code: 'head' })
          return result
        }),
        headRecords: headAlone,
      } : {}),
      ...(deps ? { advisories: (files) => changeAdvisories(cwd, change, files) } : {}),
      ...(mergeApprovals ? { mergeApprovals } : {}),
      ...(baseRecord ? { baseRecord: await loadBaseRecord(baseRecord, { mergeBase: change.mergeBase, recordVersion: RECORD_VERSION, target: 'default', environment: process.env.NODE_ENV ?? null }) } : {}),
    })
    // Every run's record carries the head's records, whatever the change touched: a later change's base is read from it.
    if (audit && !kept) await headAlone()
    return report
  } finally {
    await dispose()
  }
}

/** One answer per question for the run: the gate's readings and the lane's are the same GitHub calls. */
function askOnce(reader: MergeApprovalReader): MergeApprovalReader {
  const answers = new Map<string, Promise<MergeApprovalReading>>()
  return (query) => {
    const key = JSON.stringify([query.plan, query.files.plan, query.files.proposal, query.hash, query.digest])
    let answer = answers.get(key)
    if (!answer) answers.set(key, (answer = reader(query)))
    return answer
  }
}

/** The merge approvals of the head's proposed plans, read from git objects before the gate; a change that does not resolve has none, and the lane says why. */
async function headMergeReadings(cwd: string, base: string, head: string, mergeApprovals: MergeApprovalReader): Promise<PlanMergeReading[]> {
  try {
    const change = await resolveChange(cwd, base, head)
    const { reader, dispose } = openChange(cwd, change)
    try {
      const { listed } = await readChangePlans(reader, await reader.paths('head'), change.appPrefix, mergeApprovals)
      return listed.flatMap((plan) => (plan.mergeApproval ? [plan.mergeApproval] : []))
    } finally {
      await dispose()
    }
  } catch {
    return []
  }
}

async function runGateDefault(cwd: string, options: { deps: boolean; routesFile?: string }): Promise<GateReport> {
  const { runGate } = await import('../gate')
  return runGate({ cwd, ...options })
}

// `runGit()` trims each line, so a porcelain line's status may have lost its leading space.
const statusPath = (line: string): string => line.replace(/^[A-Z?!]{1,2}\s+/, '')

export function firstLine(error: unknown): string {
  try {
    return (error instanceof Error ? error.message : String(error)).split('\n')[0]!
  } catch {
    // A rejection with no string form (`Object.create(null)`) must not throw out of the catch that reads it.
    return 'a value with no message'
  }
}

/**
 * Masks the credentials a failing command most often prints: a URL's user information and a
 * `NAME=value` whose name reads as a secret. The files are uploaded as CI artifacts.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@"']+@/gi, '$1[redacted]@')
    .replace(/\b([A-Z0-9_]*(?:SECRET|PASSWORD|PASSWD|TOKEN|API_?KEY|PRIVATE_?KEY|APP_KEY)[A-Z0-9_]*)=([^\s"']+)/g, '$1=[redacted]')
}

/** Tracked paths that differ from the commit, over the whole worktree: an app's tsconfig may extend a file above it. */
async function trackedChanges(cwd: string): Promise<string[] | null> {
  const root = (await runGit(cwd, ['rev-parse', '--show-toplevel']))?.[0]
  // `submodule.<name>.ignore` would hide edits inside a submodule the gate compiles.
  return root === undefined ? null : runGit(root, ['status', '--porcelain', '--untracked-files=no', '--ignore-submodules=none'])
}

/**
 * The `@guren/server` the application resolves: its own `node_modules`, else the one its `@guren/core`
 * resolves (an isolated or a hoisted install leaves none beside the application).
 */
async function serverVersion(cwd: string): Promise<string | null> {
  // The core the application resolves may be hoisted to a directory above it, and link into an isolated store.
  const cores: string[] = []
  for (let dir = cwd; dir !== dirname(dir); dir = dirname(dir)) {
    const core = await realpath(join(dir, 'node_modules/@guren/core')).catch(() => undefined)
    if (core !== undefined) {
      cores.push(core)
      break
    }
  }
  const starts = [cwd, ...cores]
  for (const start of starts) {
    for (let dir = start; dir !== dirname(dir); dir = dirname(dir)) {
      const path = join(dir, 'node_modules/@guren/server/package.json')
      if (!existsSync(path)) continue
      try {
        const version = (JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown }).version
        return typeof version === 'string' ? version : null
      } catch {
        return null
      }
    }
  }
  return null
}

// `change/browser-evidence.ts` runs this config's specs; the behaviour specs' config counts as configured too.
const PLAYWRIGHT_CONFIG = 'playwright.browser.config.ts'
const BROWSER_CONFIGS = [PLAYWRIGHT_CONFIG, 'e2e.browser.config.ts']

async function changedPaths(cwd: string, lane: ChangeLaneReport): Promise<string[]> {
  const change = await resolveChange(cwd, lane.base, lane.head)
  return change.paths.filter((entry) => !entry.outsideApp).flatMap((entry) => (entry.oldPath ? [entry.path, entry.oldPath] : [entry.path]))
}

export async function collectChangeEvidence(options: ChangeEvidenceOptions): Promise<ChangeEvidence> {
  const cwd = resolve(options.cwd)
  const holds: ChangeHold[] = []
  const hold = (code: string, message: string): void => {
    holds.push({ code, lane: 'medium', message })
  }

  // Before the gate: its codegen rewrites `.guren/`, which an application may commit.
  const checkout = (await runGit(cwd, ['rev-parse', 'HEAD']))?.[0]
  const dirty = await trackedChanges(cwd)
  const headSha = (await runGit(cwd, ['rev-parse', '--verify', '--quiet', `${options.head}^{commit}`]))?.[0]
  if (checkout === undefined || headSha === undefined || checkout !== headSha) {
    hold('checkout-not-head', `the checkout is at ${checkout?.slice(0, 12) ?? 'no commit'}, not at --head ${options.head.slice(0, 12)}, so the gate judged other code than the change. On a pull request, check out the head SHA (actions/checkout's ref), not the merge commit`)
  }
  if (dirty === null) hold('checkout-unreadable', 'git status did not answer, so uncommitted changes could not be ruled out')
  else if (dirty.length > 0) hold('checkout-dirty', `the checkout has ${dirty.length} uncommitted ${dirty.length === 1 ? 'change' : 'changes'} to tracked files, which the gate judged and the change does not hold: ${dirty.slice(0, 5).map((line) => statusPath(line)).join(', ')}`)

  // GitHub's answers for this run, seen by every approval read (the gate's check, plan:verify, the browser map); nothing is cached.
  // Asked before the gate: its check holds back a scaffolded routes file only while that file's plan reads as open.
  const { withPlanMergeReadings } = await import('../plan/approvals')
  const mergeApprovals = options.mergeApprovals === false ? undefined : askOnce(options.mergeApprovalReader ?? (await import('./merge-approvals')).mergeApprovalReader(cwd))
  const gateReadings = mergeApprovals ? await headMergeReadings(cwd, options.base, options.head, mergeApprovals) : []

  let gate: GateReport
  try {
    gate = await withPlanMergeReadings(cwd, gateReadings, () => (options.gate ?? runGateDefault)(cwd, { deps: options.deps, ...(options.routesFile ? { routesFile: options.routesFile } : {}) }))
  } catch (error) {
    // A gate that could not run is a failed gate: the command still fails, and still writes its files.
    gate = { cwd, ok: false, changed: false, stages: [] }
    hold('gate-failed', `the gate could not run: ${firstLine(error)}`)
  }
  if (!gate.ok && !holds.some((entry) => entry.code === 'gate-failed')) {
    hold('gate-failed', `the gate failed: ${gate.stages.filter((stage) => stage.status === 'fail').map((stage) => stage.name).join(', ') || 'no stage reported'}`)
  }
  // The gate's codegen regenerates committed files, and the stages after it judge what it wrote, not the commit.
  const checkoutAfter = (await runGit(cwd, ['rev-parse', 'HEAD']))?.[0]
  if (checkout !== undefined && checkoutAfter !== checkout) {
    hold('checkout-moved', `the checkout moved from ${checkout.slice(0, 12)} to ${checkoutAfter?.slice(0, 12) ?? 'no commit'} while the gate ran, so the gate judged code the change may not hold`)
  }
  let afterGate: string[] | null = null
  if (dirty !== null && dirty.length === 0) {
    const after = await trackedChanges(cwd)
    afterGate = after
    if (after === null) hold('checkout-unreadable', 'git status did not answer after the gate, so what the gate rewrote could not be ruled out')
    else if (after.length > 0) hold('gate-rewrote-tree', `the gate rewrote ${after.length} committed ${after.length === 1 ? 'file' : 'files'}, so it judged its own output rather than the commit: ${after.slice(0, 5).map((line) => statusPath(line)).join(', ')}. Commit what codegen writes`)
  }

  let lane: ChangeLaneReport | undefined
  let securityRecords: ChangeEvidence['securityRecords'] = options.audit
    ? { unavailable: 'the head was not read', code: 'not-exported' }
    : { unavailable: 'change:evidence ran with --no-audit, which reads no application code', code: 'no-audit' }
  const keepRecords: HeadRecordsSink = (head) => { securityRecords = head }
  try {
    lane = await (options.lane ?? judgeLane)(cwd, options.base, options.head, options.audit, options.deps, keepRecords, options.baseRecord, mergeApprovals)
  } catch (error) {
    hold('lane-unavailable', `the change could not be read: ${firstLine(error)}`)
  }
  if (lane !== undefined && (lane.mergeBase === lane.head || lane.facts.length === 0)) {
    const behind = lane.mergeBase === lane.head && lane.base !== lane.head
    hold('change-empty', behind ? 'the head is an ancestor of the base, so no commit of the change was read: were --base and --head swapped, or did the base branch move past the head?' : 'no path changed between the base and the head, so there is no change to judge')
  }

  /** What runs after the gate (the plans' steps, the browser specs) may move or rewrite the checkout the gate judged. */
  const recheckCheckout = async (what: string, code: 'plan-rewrote-tree' | 'browser-rewrote-tree'): Promise<void> => {
    const moved = (await runGit(cwd, ['rev-parse', 'HEAD']))?.[0]
    const rewritten = await trackedChanges(cwd)
    if (moved !== checkout) hold('checkout-moved', `the checkout moved from ${checkout?.slice(0, 12) ?? 'no commit'} to ${moved?.slice(0, 12) ?? 'no commit'} while ${what} ran, so they may have judged code the change does not hold`)
    else if (rewritten === null) hold('checkout-unreadable', `git status did not answer after ${what} ran, so what they rewrote could not be ruled out`)
    else if (dirty !== null && dirty.length === 0) {
      // What the gate rewrote is the gate's hold already; only what changed since is this run's.
      const before = new Set(afterGate ?? [])
      const own = rewritten.filter((line) => !before.has(line))
      if (own.length > 0) hold(code, `${what} rewrote ${own.length} committed ${own.length === 1 ? 'file' : 'files'}, so they judged their own output rather than the commit: ${own.slice(0, 5).map((line) => statusPath(line)).join(', ')}`)
    }
  }

  const atHead = lane?.plans ?? []
  const readings = lane ? atHead.flatMap((plan) => (plan.mergeApproval ? [plan.mergeApproval] : [])) : gateReadings
  const openPlans = atHead.filter((plan) => plan.standing !== 'closed')
  let planEvidence: PlanEvidence[] = []
  const plansStartedAt = Date.now()
  let plansStatus: ChangeEvidence['plans']['status'] = openPlans.length > 0 || lane === undefined ? 'not-gathered' : 'gathered'
  if (lane === undefined) hold('plan-evidence-unavailable', 'the change could not be read, so the plans it is under could not be judged')
  else if (openPlans.length > 0 && !options.audit) {
    hold('plan-evidence-unavailable', `change:evidence ran with --no-audit, which runs no application code, so no step was verified: ${openPlans.map((plan) => `${plan.file} (${plan.standing})`).join(', ')}`)
  } else if (openPlans.length > 0) {
    try {
      const judged = lane
      planEvidence = await withPlanMergeReadings(cwd, readings, () => (options.planEvidence ?? gatherPlanEvidence)(cwd, judged))
      plansStatus = 'gathered'
      for (const evidence of planEvidence) for (const entry of planEvidenceHolds(evidence)) holds.push(entry)
    } catch (error) {
      hold('plan-evidence-unavailable', `the plans the change is under could not be judged: ${firstLine(error)}`)
    }
    // plan:verify runs codegen and the app's scripts in the checkout again, after the gate's checks of it.
    if (planEvidence.some((evidence) => evidence.steps.length > 0)) await recheckCheckout('the plans\' steps', 'plan-rewrote-tree')
  }

  // Read before the browser specs run, and only a build written since the steps began, so no older or later build is named.
  const prototype = headSha === undefined ? undefined : prototypeArtifact(planEvidence, headSha, builtSince(join(cwd, PROTOTYPE_BUILD_DIR, 'index.html'), plansStartedAt))

  const browser: BrowserEvidence = {
    configured: BROWSER_CONFIGS.some((file) => existsSync(join(cwd, file))),
    report: 'unavailable',
    cases: { passed: 0, failed: 0, skipped: 0, fixme: 0 },
    uncovered: [],
    coverage: 'not-measured',
  }
  // A catalog is what a page renders as its labels, which the browser specs locate controls by.
  const routesEntry = options.routesFile === undefined ? undefined : relative(cwd, resolve(cwd, options.routesFile)).split(sep).join('/')
  const rendered = (path: string): boolean => rendersPages(path) || /^(?:modules\/[^/]+\/)?lang\//.test(path) || path === routesEntry
  // Both sides of each path, since a page moved out of `resources/js/pages/` is a page the change removed.
  const touched = lane === undefined ? [] : await changedPaths(cwd, lane).catch(() => lane.facts.flatMap((fact) => fact.files))
  const pages = [...new Set(touched.filter(rendered))]
  const listed = `${pages.slice(0, 5).join(', ')}${pages.length > 5 ? ', …' : ''}`
  if (lane === undefined) hold('browser-evidence-unavailable', 'the change could not be read, so what it does to a page could not be judged')
  else if (pages.length > 0 && !options.audit) {
    browser.reason = 'change:evidence ran with --no-audit, which runs no application code'
    hold('browser-evidence-unavailable', `with --no-audit no browser spec runs, and the change edits what a page renders: ${listed}`)
  } else if (pages.length > 0 && !existsSync(join(cwd, PLAYWRIGHT_CONFIG))) {
    browser.uncovered = pages
    browser.coverage = 'no-configuration'
    hold('browser-uncovered', `the application has no browser configuration (${PLAYWRIGHT_CONFIG}), and the change edits what a page renders: ${listed}`)
  } else if (pages.length > 0) {
    const everything = pages.some((path) => !/(?:^|\/)resources\/js\/pages\//u.test(path))
    let ran: BrowserEvidenceRun | BrowserEvidenceUnavailable
    try {
      // The feature documents browser:map committed at the merge base: a feature the change's routes removed is in them.
      const listing = await runGitText(cwd, ['ls-tree', '--name-only', `${lane.mergeBase}:./${BROWSER_MAP_DIR}`])
      const baseFeatureFiles = (listing ?? '').split('\n').filter((name) => name.endsWith('.md')).map((name) => `${BROWSER_MAP_DIR}/${name}`).filter((file) => file !== BROWSER_MAP_INDEX)
      const run = options.browserRun ?? (await import('./browser-evidence')).runBrowserEvidence
      ran = await withPlanMergeReadings(cwd, readings, () => run(cwd, pages, everything, { baseFeatureFiles }))
    } catch (error) {
      ran = { unavailable: `the browser specs could not run: ${firstLine(error)}` }
    }
    if ('unavailable' in ran) {
      browser.reason = ran.unavailable
      hold('browser-report-unavailable', `${ran.unavailable}, and the change edits what a page renders: ${listed}`)
    } else {
      browser.report = 'read'
      browser.cases = { ...ran.cases }
      browser.uncovered = ran.uncovered
      browser.coverage = 'measured'
      if (ran.cases.failed > 0) hold('browser-failed', `${ran.cases.failed} browser ${ran.cases.failed === 1 ? 'case' : 'cases'} did not pass`)
      if (ran.uncovered.length > 0) hold('browser-uncovered', `no passing browser case covers ${ran.uncovered.slice(0, 5).join(', ')}${ran.uncovered.length > 5 ? ', …' : ''}`)
    }
    // The behaviour specs run whatever the Playwright specs did, and are judged on their own.
    const behaviours = ran.behaviours
    if (behaviours && 'unavailable' in behaviours) {
      browser.behaviours = { report: 'unavailable', failures: [], reason: behaviours.unavailable }
      hold('browser-report-unavailable', `${behaviours.unavailable}, and the change edits what a page renders: ${listed}`)
    } else if (behaviours) {
      browser.behaviours = { report: 'read', failures: behaviours.failures }
      for (const key of ['passed', 'failed', 'skipped', 'fixme'] as const) browser.cases[key] += behaviours.cases[key]
      if (behaviours.failures.length > 0) {
        const named = behaviours.failures.slice(0, 5).map((failure) => `${failure.title} (${failure.codes.join(', ')})`).join('; ')
        hold('browser-failed', `${behaviours.failures.length} behaviour ${behaviours.failures.length === 1 ? 'spec or setup' : 'specs or setups'} did not pass: ${named}${behaviours.failures.length > 5 ? '; …' : ''}`)
      }
    }
    await recheckCheckout('the browser specs', 'browser-rewrote-tree')
  }

  // `change:policy --check`, run here so the workflow fails on the gate alone: a stale block misleads the reviewer, not the gate.
  if (existsSync(join(cwd, REVIEW_DOC_FILE))) {
    try {
      const review = await (options.reviewDoc ?? ((root: string) => syncReviewDoc(root, { check: true })))(cwd)
      if (review.state === 'unreadable') hold('review-doc-unchecked', `${REVIEW_DOC_FILE} was not checked against the application, which did not read: ${review.reasons.join('; ')}`)
      else {
        const stale = review.files.filter((file) => file.state === 'stale' || file.state === 'missing')
        const refused = review.files.filter((file) => file.state === 'refused')
        if (stale.length > 0) hold('review-doc-stale', `${stale.map((file) => `${file.file} is ${file.state}`).join(', ')}: what the reviewer or an agent reads no longer describes this application; run \`guren change:policy\` and commit it`)
        if (refused.length > 0) hold('review-doc-unchecked', `${refused.map((file) => `${file.file}: ${(file.problems ?? []).join('; ')}`).join(', ')}`)
      }
    } catch (error) {
      hold('review-doc-unchecked', `${REVIEW_DOC_FILE} could not be checked: ${firstLine(error)}`)
    }
  }

  const codes = new Set(lane?.facts.map((fact) => fact.code) ?? [])
  const migrationImpact = codes.has('migration-destructive') ? 'destructive' : codes.has('migration') ? 'additive' : 'none'
  const readingList = lane === undefined ? undefined
    : await (options.readingList ?? ((root, judged) => buildReadingList({ cwd: root, lane: judged })))(cwd, lane).catch((error: unknown): { unavailable: string } => ({ unavailable: firstLine(error) }))

  return {
    schemaVersion: 1,
    ...(lane ? { lane } : {}),
    gate,
    plans: { atHead, evidence: planEvidence, status: plansStatus },
    browser,
    migrationImpact,
    holds,
    eligible: lane !== undefined && lane.floor === 'low' && holds.length === 0 && gate.ok,
    securityRecords,
    ...(readingList ? { readingList } : {}),
    ...(prototype ? { prototype } : {}),
  }
}

export async function changeRecord(cwd: string, base: string, head: string, evidence: ChangeEvidence, deps: boolean): Promise<ChangeRecord> {
  return {
    recordVersion: RECORD_VERSION,
    cli: ownCliVersion(),
    server: await serverVersion(resolve(cwd)),
    target: 'default',
    environment: process.env.NODE_ENV ?? null,
    base: evidence.lane?.base ?? base,
    mergeBase: evidence.lane?.mergeBase ?? null,
    head: evidence.lane?.head ?? head,
    floor: evidence.lane?.floor ?? null,
    facts: (evidence.lane?.facts ?? []).map(({ code, lane, policyFrom, declaredBy, planAddition, target, files }) => ({ code, lane, ...(policyFrom ? { policyFrom } : {}), ...(declaredBy ? { declaredBy } : {}), ...(planAddition ? { planAddition } : {}), ...(target ? { target } : {}), files })),
    unjudged: (evidence.lane?.unjudged ?? []).map(({ reader, lane }) => ({ reader, lane })),
    audit: evidence.lane?.audit ?? null,
    holds: evidence.holds.map(({ code, lane }) => ({ code, lane })),
    eligible: evidence.eligible,
    gate: { ok: evidence.gate.ok, deps, stages: evidence.gate.stages.map(({ name, status }) => ({ name, status })) },
    securityRecords: 'routes' in evidence.securityRecords ? evidence.securityRecords : { unavailable: evidence.securityRecords.code },
    plans: recordedPlans(evidence),
    browser: recordedBrowser(evidence.browser),
  }
}

function recordedPlans(evidence: ChangeEvidence): RecordedPlans {
  const { atHead, evidence: gathered, status } = evidence.plans
  if (status === 'not-gathered') {
    return {
      status,
      evidence: atHead.filter((plan) => plan.standing !== 'closed').map((plan) => ({ file: plan.file, hash: plan.hash, standing: plan.standing, tasks: [], steps: [], redRuns: [], open: [], unnamed: 0, unavailable: true })),
      untouched: 0,
    }
  }
  const touched = gathered.filter((plan) => plan.tasks.length > 0 || plan.unnamed.length > 0 || plan.unavailable !== undefined)
  return {
    status,
    evidence: touched.map((plan) => ({
      file: plan.file,
      hash: plan.hash,
      standing: plan.standing,
      tasks: plan.tasks,
      steps: plan.steps,
      redRuns: plan.redRuns.map(({ id, state, commit }) => ({ id, state, ...(commit ? { commit } : {}) })),
      open: plan.open,
      unnamed: plan.unnamed.length,
      unavailable: plan.unavailable !== undefined,
      ...(plan.mergeApproval ? { approvedByMerge: plan.mergeApproval.pull } : {}),
    })),
    untouched: gathered.length - touched.length,
  }
}

function recordedBrowser(browser: BrowserEvidence): RecordedBrowserEvidence {
  const failures: Record<string, number> = {}
  for (const failure of browser.behaviours?.failures ?? []) {
    for (const code of failure.codes.length > 0 ? failure.codes : ['UNKNOWN']) failures[recordedCode(code)] = (failures[recordedCode(code)] ?? 0) + 1
  }
  return {
    configured: browser.configured,
    report: browser.report,
    cases: browser.cases,
    coverage: { status: browser.coverage, uncovered: browser.coverage === 'not-measured' ? 0 : browser.uncovered.length },
    ...(browser.behaviours ? { behaviours: { report: browser.behaviours.report, failures } } : {}),
  }
}

const escapeCell = (text: string): string => text.replaceAll('|', '\\|').replaceAll('\n', ' ')

/** The job summary: the conclusion first, then why. */
export function renderEvidenceMarkdown(evidence: ChangeEvidence): string {
  const lane = evidence.lane
  const lines = [
    `## Change evidence: ${lane ? `floor \`${lane.floor}\`` : 'the change could not be read'}${evidence.eligible ? ', eligible for low' : ''}`,
    '',
    `Gate: **${evidence.gate.ok ? 'passed' : 'failed'}**. Migration impact: ${evidence.migrationImpact}.`,
  ]
  if (lane) lines.push('', `Read from ${lane.mergeBase.slice(0, 12)}..${lane.head.slice(0, 12)}.`)
  const stored = lane?.records.stored
  if (stored) lines.push('', `Security records were compared with the base record stored for ${stored.head.slice(0, 12)} (@guren/cli ${stored.cli ?? 'unknown'}, @guren/server ${stored.server ?? 'unknown'}).`)
  if (lane?.policy.state === 'read') {
    const approvals = lane.policy.policy.approvals?.[lane.floor]
    lines.push('', `${REVIEW_POLICY_FILE} at the merge base applies${approvals === undefined ? '' : `: a ${lane.floor} change needs ${approvals} ${approvals === 1 ? 'approval' : 'approvals'} where someone other than the author can approve`}. Nothing enforces it yet.`)
  }
  if (evidence.holds.length > 0) {
    lines.push('', '### Holds', '', ...evidence.holds.map((hold) => `- \`${hold.code}\`: ${hold.message}`))
  }
  if (evidence.readingList) {
    lines.push('', ...('unavailable' in evidence.readingList ? ['### Reading list', '', `The reading list could not be built: ${evidence.readingList.unavailable}`] : renderReadingList(evidence.readingList)))
  }
  lines.push('', '### Gate', '', '| Stage | Status |', '| --- | --- |', ...evidence.gate.stages.map((stage) => `| ${stage.name} | ${stage.status} |`))
  if (lane) {
    for (const level of ['high', 'medium', 'low'] satisfies Lane[]) {
      const facts = lane.facts.filter((fact) => fact.lane === level)
      if (facts.length === 0) continue
      lines.push('', `### ${level}`, '', '| Fact | What | Files |', '| --- | --- | --- |')
      for (const fact of facts) lines.push(`| \`${fact.code}\` | ${escapeCell(`${fact.message}${declarationNote(fact)}${policyNote(fact)}`)} | ${escapeCell(fact.files.slice(0, 3).join(', '))}${fact.files.length > 3 ? ` and ${fact.files.length - 3} more` : ''} |`)
    }
    if (lane.unjudged.length > 0) lines.push('', '### Not judged', '', ...lane.unjudged.map((entry) => `- \`${entry.reader}\` (${entry.lane}): ${entry.reason}`))
  }
  const planned = evidence.plans.evidence.filter((plan) => plan.tasks.length > 0 || plan.unnamed.length > 0 || plan.unavailable !== undefined)
  if (planned.length > 0) {
    lines.push('', '### Plans', '')
    for (const plan of planned) {
      const merged = plan.mergeApproval ? `, approved by merging #${plan.mergeApproval.pull} with a review by ${escapeCell(plan.mergeApproval.approver)}` : ''
      lines.push(`- \`${plan.file}\` (${plan.standing}${merged}): ${plan.tasks.length > 0 ? plan.tasks.map((task) => `\`${task}\``).join(', ') : 'no task named'}${plan.unavailable ? `; ${escapeCell(plan.unavailable)}` : ''}`)
      for (const entry of plan.unnamed) lines.push(`  - not named: ${escapeCell(entry)}`)
      for (const step of plan.steps) lines.push(`  - \`${step.id}\`: ${step.outcome}${step.staleContext ? ', on stale context' : ''}`)
      for (const run of plan.redRuns) lines.push(`  - red run of \`${run.id}\`: ${run.state}${run.commit ? ` at ${run.commit.slice(0, 12)}` : ''}${run.reason ? `: ${escapeCell(run.reason)}` : ''}`)
      for (const element of plan.open) lines.push(`  - \`${element.id}\`: ${element.state}`)
    }
  }
  if (evidence.prototype) {
    lines.push('', '### Prototype', '', `The screens pages step verified, and its build (\`${evidence.prototype.dir}/\`) is what the Change workflow uploads as the \`${evidence.prototype.artifact}\` artifact, kept 30 days. Download it and serve the directory statically to walk the screens.`)
  }
  // The person's judgement beside the floor is what the shadow comparison of RFC 0040 §8 reads.
  lines.push('', 'Reviewer: before merging, label the pull request `lane:low`, `lane:medium` or `lane:high` for the review it needed in your judgement, whatever the floor above says.')
  return `${lines.join('\n')}\n`
}

/** Writes the three files into `target`, which ignores itself when it is the application's `.guren/evidence/`. */
/**
 * What the Dev Center's change page reads for a pull request (RFC 0040 §12), which the Change workflow uploads: the
 * facts, the reading list, the gate's stage names and statuses, the holds by code and lane, the plan and browser
 * aggregates. No command output and no hold message, which carry a failing check's own text.
 */
export function changePageEvidence(evidence: ChangeEvidence, record: ChangeRecord): Record<string, unknown> {
  const lane = evidence.lane
  return {
    schemaVersion: 1,
    lane: {
      base: lane?.base ?? record.base,
      mergeBase: lane?.mergeBase ?? record.mergeBase,
      head: lane?.head ?? record.head,
      ...(lane ? { floor: lane.floor, facts: lane.facts.map(({ code, lane: factLane, files, declaredBy, message }) => ({ code, lane: factLane, files, message, ...(declaredBy ? { declaredBy } : {}) })) } : {}),
    },
    gate: { ok: evidence.gate.ok, stages: evidence.gate.stages.map((stage) => ({ name: stage.name, status: stage.status })) },
    holds: evidence.holds.map(({ code, lane: holdLane }) => ({ code, lane: holdLane })),
    eligible: evidence.eligible,
    plans: { evidence: record.plans.evidence },
    browser: { configured: record.browser.configured, report: record.browser.report, cases: record.browser.cases },
    ...(evidence.readingList ? { readingList: evidence.readingList } : {}),
  }
}

export async function writeChangeEvidence(cwd: string, dir: string, evidence: ChangeEvidence, record: ChangeRecord): Promise<string> {
  const target = resolve(cwd, dir)
  await mkdir(target, { recursive: true })
  if (resolve(cwd, EVIDENCE_DIR) === target) {
    await writeFile(join(target, '.gitignore'), '*\n', { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
    })
  }
  // JSON is redacted value by value, so a secret-looking string a path or an id holds cannot break the document.
  const json = (value: unknown): string => `${JSON.stringify(value, (_key, inner: unknown) => (typeof inner === 'string' ? redactSecrets(inner) : inner), 2)}\n`
  const files: Array<[string, string]> = [
    ['evidence.json', json(evidence)],
    ['record.json', json(record)],
    ['change.json', json(changePageEvidence(evidence, record))],
    ['evidence.md', redactSecrets(renderEvidenceMarkdown(evidence))],
  ]
  // Each file on its own: one that cannot be written leaves the others to be.
  const failed: string[] = []
  for (const [name, content] of files) {
    await writeFileAtomic(join(target, name), content).catch((error: unknown) => failed.push(`${name}: ${firstLine(error)}`))
  }
  if (failed.length > 0) throw new Error(failed.join('; '))
  return target
}

