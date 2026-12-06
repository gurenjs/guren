/**
 * Recorded verification laid over a `plan:status` result (RFC 0030 §6): the fingerprint
 * arithmetic, and the one reading of `.guren/plans/` both `plan:status` and `plan:verify`
 * report through, so the two commands cannot disagree about what a record lifts. Nothing
 * here executes anything; `verify.ts` is what runs the commands.
 */

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { toPosixRelative } from '../discovery'
import { approvedAcceptance, readPlanApprovalStanding, type PlanApprovalStanding } from './approvals'
import { planDecisionsPath, planWaiverHash, readPlanDecisions, type PlanDecisions, type PlanWaiver } from './decisions'
import { EXPECTABLE_SIDE_EFFECTS } from './expected-side-effects'
import { canonicalJson } from './identity'
import { behaviourCanReach, behaviourCarriers, planElementsWithoutBehaviour } from './reach'
import type { Plan, PlanDraft } from './schema'
import { planDigest, planSlug, planStatePath, readPlanState, type PlanRedRun, type PlanStepRecord, type PlanStepWork } from './state'
import { awaitsVerification, summarize, type PlanElementState, type PlanElementStatus, type PlanStatus, type PlanVerificationHold } from './status'
import type { PlanTaskDerivation } from './tasks'

export function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** App-relative path → hash, or `null` for a file that cannot be read, which a record keeps as such. */
export async function hashFiles(root: string, files: Iterable<string>): Promise<Map<string, string | null>> {
  const hashes = new Map<string, string | null>()
  for (const file of new Set(files)) {
    try {
      hashes.set(file, sha256(await readFile(resolve(root, file))))
    } catch {
      hashes.set(file, null)
    }
  }
  return hashes
}

export interface PlanVerificationSummary {
  /** Relative to the application root, POSIX separators; it need not exist. */
  stateFile: string
  /** Steps whose record ran against another plan or revision, so it lifted nothing. */
  staleSteps: string[]
  /** Set when a state file exists and could not be read, which lifts nothing either. */
  unreadable?: string
  /** The decision log beside the plan, relative to the application root; it need not exist. */
  decisionsFile: string
  /** Waivers taken against another plan or revision, so they lift nothing. */
  staleWaivers: PlanWaiver[]
  /** Set when a decision log exists and could not be read. */
  decisionsUnreadable?: string
  /** Files touched and lines changed per step (RFC 0030 §7), by step id; absent when no record carries them. */
  work?: Record<string, PlanStepWork>
}

/**
 * Whether a verified step lifts the element only while a verified behaviour reaches it (RFC 0030
 * §6): no planned property of it matched beyond an existence (`existence`: a key a validator or
 * resource declares, an ability a policy names), which says nothing of the planned shape or rule.
 * The one rule the overlay and `plan:close`'s remedies ask. A `drop` is re-read on every status.
 */
export function restsOnReach(element: Pick<PlanElementStatus<PlanElementState>, 'change' | 'properties'>): boolean {
  return element.change !== 'drop' && !element.properties.some((property) => property.verdict === 'match' && !property.existence)
}

/**
 * Whether nothing of the element can be fingerprinted: no reader found a file of it, and it is
 * neither a `drop` (no file to have) nor `unjudged` (resting on the behaviours reaching
 * it, whose test files their record covers). No run or added behaviour lifts such an element.
 */
export function cannotFingerprint(element: Pick<PlanElementStatus<PlanElementState>, 'change' | 'state' | 'files'>): boolean {
  return element.files.length === 0 && element.change !== 'drop' && element.state !== 'unjudged'
}

/**
 * A verified step lifts its element to `verified` while every fingerprinted file hashes the same,
 * `drifted` once one does not or cannot be read: one at its completion state or `unjudged`, in
 * files the record covers. A `drop` has no file. One `restsOnReach()` holds for needs a behaviour
 * of a standing step reaching it, or to be of `planElementsWithoutBehaviour()` and in `accepted`
 * (the approval's, `undefined` where none stands), which lifts it to `accepted` instead.
 */
export function applyVerification(
  status: PlanStatus,
  derivation: PlanTaskDerivation,
  records: Readonly<Record<string, PlanStepRecord>>,
  digest: string,
  hashes: ReadonlyMap<string, string | null>,
  plan: PlanDraft | Plan,
  accepted?: ReadonlySet<string>,
): { status: PlanStatus<PlanElementState>; staleSteps: string[] } {
  const lifted = new Map<string, PlanElementStatus<PlanElementState>>(status.elements.map((element) => [element.id, { ...element, notes: [...element.notes] }]))
  const staleSteps: string[] = []

  // A carrier in any task counts: one task's behaviour may render a page or return a resource another task placed.
  const carriers = behaviourCarriers(plan, derivation)
  const standing = new Set(
    Object.entries(records)
      .filter(([, record]) => recordStands(record, digest, hashes))
      .map(([stepId]) => stepId),
  )
  const reachable = behaviourCanReach(plan)
  const withoutBehaviour = new Set(planElementsWithoutBehaviour(plan).map((entry) => entry.id))
  const expectable = new Set(plan.sideEffects.filter((effect) => EXPECTABLE_SIDE_EFFECTS.has(effect.kind)).map((effect) => effect.id))
  const effectIds = new Set(plan.sideEffects.map((effect) => effect.id))
  // A side effect is reached by a behaviour naming it, which a run carries only where its tests read the assertion.
  const carries = (stepId: string, id: string): boolean =>
    standing.has(stepId) && (!effectIds.has(id) || records[stepId]?.assertedSideEffects?.includes(id) === true)
  const unreached = (element: PlanElementStatus<PlanElementState>): string => {
    const reaching = carriers.get(element.id) ?? []
    if (reaching.length === 0 && !reachable.has(element.id)) {
      // Only an approval recorded before plan:approve accepted these leaves one out; approving again records it.
      const reapprove = accepted !== undefined && withoutBehaviour.has(element.id)
      // RFC 0044 §4: a behaviour reaches it by naming it, which `describeCloseBlockers()` offers first too.
      if (expectable.has(element.id)) {
        const name = "no behaviour names it in expect.sideEffects, so name it there and assert it in that behaviour's test"
        if (reapprove) return `no verified behaviour reaches it, so that result is not counted: ${name}; or, since the approval of this hash did not accept it as complete without one, approve the plan again (plan:approve records that), or waive it`
        return `no verified behaviour reaches it, so that result is not counted: ${name}, or waive it`
      }
      if (reapprove) {
        return 'no verified behaviour reaches it, so that result is not counted: no behaviour can reach it, and the approval of this hash did not accept it as complete without one, so approve the plan again (plan:approve records that), or waive it'
      }
      return 'no verified behaviour reaches it, so that result is not counted: no behaviour can reach it, so waive it'
    }
    const steps = `no verified run of a step whose behaviours reach it (${reaching.join(', ')}) holds now`
    // Neither a carrier's run nor a behaviour added to the plan would lift it, so neither is suggested.
    if (cannotFingerprint(element)) {
      return `${reaching.length > 0 ? steps : 'no verified behaviour reaches it'}, and plan:verify cannot fingerprint it, so that result is not counted: waive it`
    }
    if (reaching.length > 0) return `${steps}, so that result is not counted: run plan:verify on ${reaching.length === 1 ? 'that step' : 'one of those steps'}, or waive it`
    return 'no verified behaviour reaches it, so that result is not counted: add a behaviour that reaches it, or waive it'
  }

  for (const task of derivation.tasks) {
    for (const step of task.steps) {
      const record = records[step.id]
      if (!record || record.outcome !== 'verified') continue
      if (record.planDigest !== digest) {
        staleSteps.push(step.id)
        continue
      }
      const recorded = record.fingerprint.files
      const changed = changedFiles(record, hashes)
      const verifiedBy = `Verified ${record.ranAt} by ${step.id}`
      for (const id of step.elementIds) {
        const element = lifted.get(id)
        if (!element) continue
        const uncovered = element.files.filter((file) => !(file in recorded))
        const unmatched = restsOnReach(element)
        const hold = (kind: PlanVerificationHold, note: string): void => {
          element.notes.push(note)
          element.hold = { kind, note }
        }
        // `reason` is why the readers left it `unjudged`; the lifted state and its hold carry their own account.
        const settle = (state: 'verified' | 'accepted' | 'drifted'): void => {
          element.state = state
          delete element.reason
        }
        const reachHeld = unmatched && !(carriers.get(id) ?? []).some((stepId) => carries(stepId, id))
        const byAcceptance = reachHeld && withoutBehaviour.has(id) && accepted?.has(id) === true
        // A hold added to this chain goes before the `byAcceptance` settle, or an accepted element skips it.
        if (!awaitsVerification(element)) {
          hold('incomplete', `${verifiedBy}, and no longer at the state that completes it.`)
        } else if (reachHeld && !byAcceptance) {
          hold('unreached', `${verifiedBy}, but no planned property of it matched beyond its existence and ${unreached(element)}.`)
        } else if (cannotFingerprint(element)) {
          hold('unfingerprinted', `${verifiedBy}, and nothing of it was fingerprinted, so that result could not expire and is not counted.`)
        } else if (uncovered.length > 0) {
          settle('drifted')
          hold('expired', `${verifiedBy}; now in a file that run did not fingerprint: ${uncovered.join(', ')}.`)
        } else if (changed.length > 0) {
          settle('drifted')
          hold('expired', `${verifiedBy}; changed since: ${changed.join(', ')}.`)
        } else if (byAcceptance) {
          settle('accepted')
          element.notes.push(`${verifiedBy}. No behaviour can reach it, and the approval accepted it as complete on that run.`)
        } else {
          settle('verified')
        }
      }
    }
  }

  const elements = [...lifted.values()]
  return { status: { elements, summary: summarize(elements) }, staleSteps }
}

/**
 * A waiver lifts an element to `waived` whatever the readers found, since a person accepted
 * it incomplete (RFC 0030 §6). Two elements keep their state, with a note saying the waiver
 * is not needed: one its step verified (`verified` or `accepted`), a stronger answer than a
 * waiver, and an `existing` one, which the plan changes nothing about and which `plan:waive`
 * refuses. The second is reached only through a hand-edited log.
 */
export function applyWaivers(status: PlanStatus<PlanElementState>, waivers: ReadonlyMap<string, PlanWaiver>): PlanStatus<PlanElementState> {
  if (waivers.size === 0) return status
  const elements = status.elements.map((element): PlanElementStatus<PlanElementState> => {
    const waiver = waivers.get(element.id)
    if (!waiver) return element
    const taken = `Waived ${waiver.at}${waiver.by ? ` by ${waiver.by}` : ''}: ${waiver.reason}`
    if (element.state === 'verified' || element.state === 'accepted') return { ...element, notes: [...element.notes, `${taken}. It is ${element.state}, so the waiver is not needed.`] }
    if (element.change === 'existing') return { ...element, notes: [...element.notes, `${taken}. It is an existing element, no part of completion, so the waiver is not needed.`] }
    const { hold: _hold, reason: _reason, ...rest } = element
    return { ...rest, state: 'waived', notes: [...element.notes, taken] }
  })
  return { elements, summary: summarize(elements) }
}

/** The waivers of `decisions` that name this plan, by element id, and the ones that do not. */
export function planWaivers(plan: PlanDraft | Plan, decisions: PlanDecisions | undefined): { waivers: Map<string, PlanWaiver>; stale: PlanWaiver[] } {
  const hash = planWaiverHash(plan)
  const waivers = new Map<string, PlanWaiver>()
  const stale: PlanWaiver[] = []
  for (const waiver of decisions?.waivers ?? []) {
    if (hash === undefined || waiver.planHash !== hash) stale.push(waiver)
    else if (!waivers.has(waiver.elementId)) waivers.set(waiver.elementId, waiver)
  }
  return { waivers, stale }
}

export interface PlanWaiversRead {
  waivers: Map<string, PlanWaiver>
  /** The ids of `waivers`, for the callers that ask nothing else of them. */
  waived: Set<string>
  stale: PlanWaiver[]
  unreadable?: string
}

/** The log beside the plan, matched against it: what a command asks for the ids a waiver covers. */
export async function readPlanWaivers(planPath: string, plan: PlanDraft | Plan): Promise<PlanWaiversRead> {
  const log = await readPlanDecisions(planPath)
  const { waivers, stale } = planWaivers(plan, log.decisions)
  return { waivers, waived: new Set(waivers.keys()), stale, ...(log.unreadable ? { unreadable: log.unreadable } : {}) }
}

/**
 * Reads the plan's records under `root` and the decision log beside the plan, and lays both
 * over `status`, with what the approval of the plan's current hash accepted. What every command
 * reports through; a file that will not read lifts nothing and says so.
 */
export async function overlayVerification(
  root: string,
  planPath: string,
  plan: PlanDraft | Plan,
  status: PlanStatus,
  derivation: PlanTaskDerivation,
  options: {
    /** A state file that would not read before this command replaced it, which a fresh read cannot show. */
    replacedUnreadable?: string
    /** The log this run already read, so a command judges and reports through one reading of it. */
    waivers?: PlanWaiversRead
    /** The approval this run already read, for the same reason; `undefined` is a draft nobody approved. */
    approval?: PlanApprovalStanding
    /** The records to lay over in place of the state file's: a fresh-clone run's own, which it never writes. */
    records?: Readonly<Record<string, PlanStepRecord>>
  } = {},
): Promise<{ status: PlanStatus<PlanElementState>; verification: PlanVerificationSummary }> {
  const slug = planSlug(planPath)
  const read: { state?: { steps: Readonly<Record<string, PlanStepRecord>> }; unreadable?: string } = options.records ? { state: { steps: options.records } } : await readPlanState(root, slug)
  const records = read.state?.steps ?? {}
  const files = Object.values(records).flatMap((record) => Object.keys(record.fingerprint.files))
  const approval = 'approval' in options ? options.approval : await readPlanApprovalStanding(planPath, plan)
  const applied = applyVerification(status, derivation, records, planDigest(plan), await hashFiles(root, files), plan, approvedAcceptance(approval))
  const unreadable =
    read.unreadable ?? (options.replacedUnreadable ? `${options.replacedUnreadable}; this run replaced it, and its other records are gone` : undefined)
  const log = options.waivers ?? (await readPlanWaivers(planPath, plan))
  const work = Object.entries(records).flatMap(([stepId, record]) => (record.work ? [[stepId, record.work] as const] : []))
  return {
    status: applyWaivers(applied.status, log.waivers),
    verification: {
      stateFile: toPosixRelative(root, planStatePath(root, slug)),
      staleSteps: applied.staleSteps,
      ...(unreadable ? { unreadable } : {}),
      decisionsFile: toPosixRelative(root, planDecisionsPath(planPath)),
      staleWaivers: log.stale,
      ...(log.unreadable ? { decisionsUnreadable: log.unreadable } : {}),
      ...(work.length > 0 ? { work: Object.fromEntries(work) } : {}),
    },
  }
}

/** Fingerprinted files whose hash differs from the record's; one recorded unreadable never matches. */
export function changedFiles(record: PlanStepRecord, hashes: ReadonlyMap<string, string | null>): string[] {
  return Object.entries(record.fingerprint.files)
    .filter(([file, hash]) => hash === null || hashes.get(file) !== hash)
    .map(([file]) => file)
}

/**
 * Whether a verified record still stands: same plan, every fingerprinted file hashing as it did,
 * and every element it rested on a waiver for still waived. A record fingerprints nothing only
 * where the step had nothing file-shaped to watch (`scaffold`, a `drop`, an element no reader
 * finds a file for), so it stands on the plan digest alone, or the loop (§7) could never end.
 * `waived` defaults to none, which retires a record resting on one rather than keeping it.
 */
export function recordStillHolds(record: PlanStepRecord, digest: string, hashes: ReadonlyMap<string, string | null>, waived: ReadonlySet<string> = new Set()): boolean {
  return recordStands(record, digest, hashes) && record.waived.every((id) => waived.has(id))
}

/**
 * The fingerprinted files that changed since a record was verified, when they are all that keeps
 * it from standing: the step was done, and a later step wrote into a file it watched. Its verify
 * commands are re-run then, not the step re-implemented. Empty for a record that stands or fails
 * {@link recordStillHolds} for any other reason.
 */
export function recordDrift(record: PlanStepRecord, digest: string, hashes: ReadonlyMap<string, string | null>, waived: ReadonlySet<string> = new Set()): string[] {
  if (record.outcome !== 'verified' || record.planDigest !== digest || !record.waived.every((id) => waived.has(id))) return []
  return changedFiles(record, hashes)
}

/**
 * A behaviour as its test is written from: every field but its description and `alreadyHolds`, with
 * the route, the command and the expected page read through to what a test spells (method and path,
 * the generator call, page and module). A red run seen for one shape says nothing of another; marking
 * a behaviour changes no test, so a red run outlives the mark. `undefined` for an id the plan does not declare.
 */
export function behaviourShape(plan: PlanDraft | Plan, id: string): string | undefined {
  const behaviour = plan.tasks.flatMap((task) => task.acceptance).find((candidate) => candidate.id === id)
  if (!behaviour) return undefined
  const { description: _description, alreadyHolds: _alreadyHolds, route: routeId, command: commandId, expect, ...rest } = behaviour
  const route = plan.routes.find((candidate) => candidate.id === routeId)
  // A revision that changes the generator under one id runs another command (RFC 0046 §3).
  const command = plan.commands.find((candidate) => candidate.id === commandId)
  const view = expect.inertia === undefined ? undefined : plan.views.find((candidate) => candidate.id === expect.inertia)
  const page = view ? { page: view.page, ...(view.module === undefined ? {} : { module: view.module }) } : expect.inertia
  return sha256(
    canonicalJson({
      ...rest,
      route: route ? { method: route.method, path: route.path } : routeId,
      command: command ? { call: command.command } : commandId,
      expect: { ...expect, ...(page === undefined ? {} : { inertia: page }) },
    }),
  )
}

/**
 * The behaviours of `ids` whose red run one of `records` carries to `plan`: seen failing in a
 * verified `tests:fail` run at the shape the plan states now, whatever plan hash or step that run
 * named (a revision may move a behaviour to another task). Once the implementation exists the run
 * cannot be repeated, so a revision leaving a behaviour's test as it was keeps the observation. A
 * behaviour marked `alreadyHolds` keeps one too: a revision that drops the mark asks for it again.
 */
export function carriedRedRuns(records: Iterable<PlanStepRecord>, plan: PlanDraft | Plan, ids: readonly string[]): Map<string, PlanRedRun> {
  const recorded = recordedRedRuns(records)
  const carried = new Map<string, PlanRedRun>()
  for (const id of ids) {
    const shape = behaviourShape(plan, id)
    const red = recorded.get(id)?.find((candidate) => candidate.shape === shape)
    if (red) carried.set(id, red)
  }
  return carried
}

/** Every red run `records` hold, by behaviour id, whatever shape it was seen at. */
export function recordedRedRuns(records: Iterable<PlanStepRecord>): Map<string, PlanRedRun[]> {
  const recorded = new Map<string, PlanRedRun[]>()
  for (const record of records) {
    for (const { id, red } of record.acceptance) {
      if (!red) continue
      const runs = recorded.get(id)
      if (runs) runs.push(red)
      else recorded.set(id, [red])
    }
  }
  return recorded
}

export type PlanRecordJudgement =
  | { state: 'verified' }
  | { state: 'drifted'; files: string[] }
  | { state: 'outdated' }
  | { state: 'waiver-withdrawn' }
  | { state: 'failed' | 'blocked' | 'incomplete' }

/**
 * What a step's record says now, in the terms {@link recordStillHolds} and {@link recordDrift}
 * decide by: taken against another digest it is `outdated`, and a verified one that stands on its
 * files but not on the decision log is `waiver-withdrawn`.
 */
export function judgeStepRecord(record: PlanStepRecord, digest: string, hashes: ReadonlyMap<string, string | null>, waived: ReadonlySet<string>): PlanRecordJudgement {
  if (recordStillHolds(record, digest, hashes, waived)) return { state: 'verified' }
  const files = recordDrift(record, digest, hashes, waived)
  if (files.length > 0) return { state: 'drifted', files }
  if (record.planDigest !== digest) return { state: 'outdated' }
  return record.outcome === 'verified' ? { state: 'waiver-withdrawn' } : { state: record.outcome }
}

/** Verified against this plan digest, every fingerprinted file hashing as it did: what a record must be to count at all. */
export function recordStands(record: PlanStepRecord, digest: string, hashes: ReadonlyMap<string, string | null>): boolean {
  return record.outcome === 'verified' && record.planDigest === digest && changedFiles(record, hashes).length === 0
}
