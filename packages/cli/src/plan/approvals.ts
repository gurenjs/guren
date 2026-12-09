/**
 * A plan's approvals (RFC 0030 §4, §9): `{ hash, approvedAt, approvedBy }` beside the plan,
 * never inside it, since approval metadata is outside the hash it names. Committed, like the
 * decision log: who approved is also who the repository's history says committed it.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'

import { z } from 'zod'

import { CliError } from '../cli-error'
import { planSiblingPath, readBesideRecord, writeFileAtomic, type BesideRecordRead } from './beside'
import { canonicalJson, planHash } from './identity'
import { planAppRoot, planPathInApp, planProposalDigest, readPlanMergeApproval, readPlanProposal, type PlanMergeApproval, type PlanProposal } from './proposal'
import { hasBaseline } from './render'
import { listPlanAlterIds, type Plan, type PlanDraft } from './schema'
import { SCREENS_TASK_ID } from './tasks'
import type { PlanPropertyReading } from './status'

const PLAN_APPROVALS_VERSION = 1

const PlanPropertyReadingSchema = z.object({
  element: z.string(),
  label: z.string(),
  property: z.string(),
  planned: z.string().optional(),
  verdict: z.enum(['match', 'differ', 'unknown']),
}) satisfies z.ZodType<PlanPropertyReading>

const PlanApprovalSchema = z.object({
  /** `planHash()` of the approved plan, baseline included. */
  hash: z.string(),
  approvedAt: z.string(),
  /** Whoever `git config` named, where it answered. */
  approvedBy: z.string().optional(),
  /**
   * How each planned property of the plan's `alter`s read before its work (RFC 0030 §6): the
   * earliest reading under the same baseline, else the one taken at this approval. Outside the
   * hash, so a re-approval can add the ones missing; it never replaces one.
   */
  readings: z.object({ baseline: z.string(), properties: z.array(PlanPropertyReadingSchema) }).optional(),
  /**
   * The elements no behaviour can reach (`planElementsWithoutBehaviour()`), which approving
   * accepted as complete on their step's verified run alone (RFC 0030 §4). Outside the hash and
   * never carried to another one; absent on an approval recorded before plan:approve wrote it.
   */
  acceptedWithoutBehaviour: z.array(z.string()).optional(),
  /** Set on an approval read from a merged pull request (RFC 0040 §5): where it happened. Never written to the approvals file. */
  merged: z.object({ repository: z.string(), pull: z.number(), mergeCommit: z.string() }).optional(),
})

const PlanApprovalsSchema = z.object({
  approvalsVersion: z.literal(PLAN_APPROVALS_VERSION),
  approvals: z.array(PlanApprovalSchema),
})

export type PlanApproval = z.infer<typeof PlanApprovalSchema>
export type PlanApprovals = z.infer<typeof PlanApprovalsSchema>

export function planApprovalsPath(planPath: string): string {
  return planSiblingPath(planPath, 'approvals')
}

export function readPlanApprovals(planPath: string): Promise<BesideRecordRead<PlanApprovals>> {
  return readBesideRecord(planApprovalsPath(planPath), PlanApprovalsSchema, 'approvals')
}

/**
 * The approvals `read` found, or an empty record where there is no file. A file that would not
 * read is refused rather than replaced: it is a committed record nobody can rebuild.
 */
export function requireReadableApprovals(read: BesideRecordRead<PlanApprovals>): PlanApprovals {
  if (read.unreadable) {
    throw new CliError(`${read.unreadable}\nThe approvals file is a committed record, so this command will not replace it. Fix the file, then run this again.`)
  }
  return read.value ?? { approvalsVersion: PLAN_APPROVALS_VERSION, approvals: [] }
}

/** The approval given at `hash`, if any. */
export function approvalAt(approvals: PlanApprovals, hash: string): PlanApproval | undefined {
  return approvals.approvals.find((candidate) => candidate.hash === hash)
}

/**
 * Appends in the order approvals were given. A hash already approved keeps its entry, and gains
 * only the readings and accepted elements `approval` carries that it lacks; nothing is written
 * when it lacks none.
 */
export async function recordPlanApproval(
  planPath: string,
  approvals: PlanApprovals,
  approval: PlanApproval,
  options: { dryRun?: boolean } = {},
): Promise<{ existing?: PlanApproval; readingsAdded: PlanPropertyReading[]; acceptedAdded: string[] }> {
  const path = planApprovalsPath(planPath)
  const write = async (entries: PlanApproval[]) => {
    if (!options.dryRun) await writeFileAtomic(path, `${JSON.stringify({ ...approvals, approvals: entries }, null, 2)}\n`)
  }
  const existing = approvalAt(approvals, approval.hash)
  if (!existing) {
    await write([...approvals.approvals, approval])
    return { readingsAdded: approval.readings?.properties ?? [], acceptedAdded: approval.acceptedWithoutBehaviour ?? [] }
  }
  const held = existing.readings?.properties ?? []
  const added = approval.readings ? approval.readings.properties.filter((reading) => !held.some((entry) => sameReading(entry, reading))) : []
  const accepted = existing.acceptedWithoutBehaviour ?? []
  const acceptedAdded = (approval.acceptedWithoutBehaviour ?? []).filter((id) => !accepted.includes(id))
  if (added.length === 0 && acceptedAdded.length === 0) return { existing, readingsAdded: [], acceptedAdded: [] }
  const updated: PlanApproval = {
    ...existing,
    ...(added.length > 0 && approval.readings ? { readings: { baseline: approval.readings.baseline, properties: [...held, ...added] } } : {}),
    ...(acceptedAdded.length > 0 ? { acceptedWithoutBehaviour: [...accepted, ...acceptedAdded] } : {}),
  }
  await write(approvals.approvals.map((entry) => (entry === existing ? updated : entry)))
  return { existing: updated, readingsAdded: added, acceptedAdded }
}

/** Names the baseline a reading was taken under: readings carry over only within one, since another is another plan's start. */
export function baselineDigest(plan: Plan): string {
  return createHash('sha256').update(canonicalJson(plan.baseline), 'utf8').digest('hex')
}

/** One reading per element, name in code, property and planned value; the earliest is the one that counts. */
export function sameReading(a: PlanPropertyReading, b: PlanPropertyReading): boolean {
  return a.element === b.element && a.label === b.label && a.property === b.property && a.planned === b.planned
}

/**
 * The readings an approval of `plan` records: every reading the approvals already hold under the
 * plan's baseline, earliest first, then each of `current` (how the application reads now) they
 * lack. A reading taken late can only miss a change, never credit one: a property that already
 * matched is never counted, and one that did not has moved since.
 */
export function approvalReadings(approvals: PlanApprovals, plan: Plan, current: readonly PlanPropertyReading[]): NonNullable<PlanApproval['readings']> {
  const baseline = baselineDigest(plan)
  const earlier = approvals.approvals.flatMap((entry) => (entry.readings?.baseline === baseline ? entry.readings.properties : []))
  const properties: PlanPropertyReading[] = []
  for (const reading of [...earlier, ...current]) {
    if (!properties.some((held) => sameReading(held, reading))) properties.push(reading)
  }
  return { baseline, properties }
}

/** An `alter` whose readable planned properties all read `match` at approval (RFC 0030 §6), so none of them can show its change. */
export interface HeldAlter {
  element: string
  label: string
  held: string[]
  /** Read `unknown` at approval: a match on one of these still counts. */
  unread: string[]
  /** `false` when the element is not read now (its section unreadable, or it is not found), so this rests on the recorded readings alone. */
  readNow: boolean
}

/**
 * The `alter`s of `plan` that {@link HeldAlter} describes, judged on the verdicts `recorded` (the
 * approval entry's readings, which `judgePlan()` counts against) holds for the keys `current`
 * reads now. An element `current` does not read (its section unreadable, or it is not found) is
 * judged on every recorded reading of its id, so a re-approval that adds none keeps the answer.
 * An element with no readable reading, all `unknown` or none planned, is not one.
 */
export function heldAlters(plan: PlanDraft | Plan, current: readonly PlanPropertyReading[], recorded: readonly PlanPropertyReading[]): HeldAlter[] {
  return listPlanAlterIds(plan).flatMap((id): HeldAlter[] => {
    const keys = current.filter((reading) => reading.element === id)
    const readings = keys.length > 0 ? keys.flatMap((key) => recorded.find((reading) => sameReading(reading, key)) ?? []) : recorded.filter((reading) => reading.element === id)
    const held = readings.filter((reading) => reading.verdict === 'match')
    if (held.length === 0 || readings.some((reading) => reading.verdict === 'differ')) return []
    const unread = readings.filter((reading) => reading.verdict === 'unknown')
    return [
      { element: id, label: held[0]!.label, held: held.map((reading) => reading.property), unread: unread.map((reading) => reading.property), readNow: keys.length > 0 },
    ]
  })
}

/**
 * The readings the approval of the plan's current hash recorded, which `judgePlan()` counts an
 * `alter`'s matches against: none for an approval that recorded none, `undefined` without one.
 */
export function approvedReadings(standing: PlanApprovalStanding | undefined): PlanPropertyReading[] | undefined {
  return standing?.state === 'approved' ? (standing.approval.readings?.properties ?? []) : undefined
}

/**
 * What the approval of the plan's current hash accepted as complete without a behaviour, which the
 * verification overlay lifts on its step's run: none for an approval that recorded none, `undefined`
 * without one. Never another hash's: a revision accepts at its own approval.
 */
export function approvedAcceptance(standing: PlanApprovalStanding | undefined): ReadonlySet<string> | undefined {
  return standing?.state === 'approved' ? new Set(standing.approval.acceptedWithoutBehaviour ?? []) : undefined
}

/** The commands that refuse a plan no approval names; `plan:status` names them rather than refusing. */
export const PLAN_APPROVAL_GATED_COMMANDS = ['plan:next', 'plan:scaffold', 'plan:verify', 'plan:waive', 'plan:close'] as const

/**
 * Whether an approval names the plan's current hash. `baseline-removed` is a draft with approvals
 * beside it: deleting `baseline` would otherwise turn an approved plan back into a draft no gate asks about.
 * `hash` is `planHash()` of a plan with a baseline and `null` for a draft.
 */
export type PlanApprovalStanding =
  | { state: 'approved'; hash: string; approval: PlanApproval }
  | { state: 'unapproved'; hash: string }
  | { state: 'proposed'; hash: string; proposal: PlanProposal }
  | { state: 'baseline-removed'; hash: null; approvals: number; proposed?: true }
  | { state: 'unreadable'; hash: string | null; reason: string }

export type PlanApprovedStanding = Extract<PlanApprovalStanding, { state: 'approved' }>

/** GitHub's answer read for one run and never cached (`change:evidence` in a fresh clone), held to the same bindings as the cache. */
export type PlanMergeReading = Omit<PlanMergeApproval, 'mergeApprovalVersion'>

const mergeReadings = new AsyncLocalStorage<{ root: string; readings: readonly PlanMergeReading[] }>()

const realPath = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

/**
 * Runs `fn` with these readings seen by every approval read inside it (plan:verify, check, the browser map), as a cache
 * that is never written. Like the cache, which sits under its app root, a reading binds only plans of `appRoot`.
 */
export function withPlanMergeReadings<T>(appRoot: string, readings: readonly PlanMergeReading[], fn: () => Promise<T>): Promise<T> {
  return readings.length === 0 ? fn() : mergeReadings.run({ root: realPath(appRoot), readings }, fn)
}

function runReadings(planPath: string): readonly PlanMergeReading[] {
  const scope = mergeReadings.getStore()
  return scope && realPath(planAppRoot(planPath)) === scope.root ? scope.readings : []
}

/** `undefined` for a draft with no approvals file, or an empty one: nobody approved anything there to guard. */
export async function readPlanApprovalStanding(planPath: string, plan: PlanDraft | Plan): Promise<PlanApprovalStanding | undefined> {
  const hash = hasBaseline(plan) ? planHash(plan) : null
  const read = await readPlanApprovals(planPath)
  if (read.unreadable) return { state: 'unreadable', hash, reason: read.unreadable }
  const approvals = read.value?.approvals ?? []
  if (hash === null) {
    if (approvals.length > 0) return { state: 'baseline-removed', hash, approvals: approvals.length }
    // A proposal is stamped with the baseline, so a draft beside one lost it; the merge cache alone is git-ignored and may outlive it.
    const proposal = await readPlanProposal(planPath)
    return proposal.value || proposal.unreadable ? { state: 'baseline-removed', hash, approvals: 0, proposed: true } : undefined
  }
  const approval = read.value && approvalAt(read.value, hash)
  if (approval) return { state: 'approved', hash, approval }
  // A proposal at this hash is approved once a merged, reviewed pull request said so; else it waits on that merge.
  const proposal = (await readPlanProposal(planPath)).value
  if (proposal?.hash !== hash) return { state: 'unapproved', hash }
  const binds = (reading: PlanMergeReading | undefined): reading is PlanMergeReading => reading?.hash === hash && reading.plan === planPathInApp(planPath) && reading.proposal === planProposalDigest(proposal)
  const merged = runReadings(planPath).find(binds) ?? await readPlanMergeApproval(planPath)
  if (!binds(merged)) return { state: 'proposed', hash, proposal }
  return {
    state: 'approved',
    hash,
    approval: {
      hash,
      approvedAt: merged.approvedAt,
      approvedBy: merged.approver,
      ...(proposal.readings ? { readings: proposal.readings } : {}),
      ...(proposal.acceptedWithoutBehaviour ? { acceptedWithoutBehaviour: proposal.acceptedWithoutBehaviour } : {}),
      merged: { repository: merged.repository, pull: merged.pull, mergeCommit: merged.mergeCommit },
    },
  }
}

/** Why `standing` stops a command, with what to run; `consequence` says what the command would otherwise have done. */
export function describeUnapproved(planPath: string, standing: Exclude<PlanApprovalStanding, PlanApprovedStanding>, consequence: string): string {
  switch (standing.state) {
    case 'unreadable':
      return `${standing.reason}\nNo approval of ${planPath} can be read, so ${consequence}. Fix the approvals file, then run this again.`
    case 'baseline-removed':
      return `${planPath} has lost its baseline, but ${standing.proposed ? 'a proposal is' : `${standing.approvals} approval(s) are`} recorded beside it, so ${consequence}: a plan is approved with its baseline, and without one it is no longer the plan anyone approved. Restore the baseline, keep the new draft in a file of its own, or run guren plan:approve ${planPath} to approve it again.`
    case 'proposed':
      return `${planPath} is proposed at its hash ${standing.hash} and not approved yet, so ${consequence}: merging its pull request with an approving review by someone other than its author approves it. After the merge, run guren plan:approve ${planPath} --from-merge; where there is no second person, the person approves it with guren plan:approve ${planPath}.`
    case 'unapproved':
      return `${planPath} is not approved at its current hash ${standing.hash}, so ${consequence}: it was edited after approval, or never approved, and what it says now may not be what anyone agreed to. Run guren plan:approve ${planPath} once the plan says what you mean to build.`
  }
}

/**
 * The approval naming the plan's current hash (RFC 0030 §4), or a refusal that says what to run;
 * `undefined` for a draft nobody approved, which the commands accepting drafts go on with.
 * An approvals file that will not read refuses: an approval nobody can read approves nothing.
 */
export async function requirePlanApproval(planPath: string, plan: Plan, consequence: string): Promise<PlanApprovedStanding>
export async function requirePlanApproval(planPath: string, plan: PlanDraft | Plan, consequence: string): Promise<PlanApprovedStanding | undefined>
export async function requirePlanApproval(planPath: string, plan: PlanDraft | Plan, consequence: string): Promise<PlanApprovedStanding | undefined> {
  const standing = await readPlanApprovalStanding(planPath, plan)
  if (standing === undefined || standing.state === 'approved') return standing
  throw new CliError(describeUnapproved(planPath, standing, consequence))
}

export type PlanProposedStanding = Extract<PlanApprovalStanding, { state: 'proposed' }>

/**
 * The standing a step is worked under (RFC 0040 §5): an approval, a draft nobody approved, or a screens-first plan's
 * proposal, under which its screens task alone is worked. A screens-first draft is refused until it is proposed,
 * since its baseline is what tells the screens' own work from a collision at approval.
 */
export async function requirePlanWork(planPath: string, plan: PlanDraft | Plan, consequence: string): Promise<PlanApprovedStanding | PlanProposedStanding | undefined> {
  const standing = await readPlanApprovalStanding(planPath, plan)
  if (standing === undefined) {
    if (plan.screens !== 'first') return undefined
    throw new CliError(
      `${planPath} builds its screens first and is a draft, so ${consequence}: it is proposed before its screens task is worked, which stamps the baseline its screens are told apart by. Run guren plan:approve ${planPath} --propose.`,
    )
  }
  if (standing.state === 'approved') return standing
  if (standing.state === 'proposed' && plan.screens === 'first') return standing
  throw new CliError(describeUnapproved(planPath, standing, consequence))
}

/**
 * Under a proposal only the screens task is worked, and every other task waits for the approval (RFC 0040 §5). The screens
 * task waits on Foundation alone, which waits for the approval too, so with Foundation live no step is worked at all.
 */
export function requireScreensTaskWhileProposed(
  planPath: string,
  standing: PlanApprovedStanding | PlanProposedStanding | undefined,
  task: { id: string; dependsOn: readonly string[] },
  stepId: string,
  consequence: string,
): void {
  if (standing?.state !== 'proposed') return
  const approve = `Merging its pull request with an approving review approves it; then run guren plan:approve ${planPath} --from-merge.`
  if (task.id !== SCREENS_TASK_ID) {
    throw new CliError(`${planPath} is proposed and not approved yet, so ${consequence}: until it is approved only its screens task (${SCREENS_TASK_ID}) is worked, and ${stepId} belongs to ${task.id}. ${approve}`)
  }
  if (task.dependsOn.length > 0) {
    throw new CliError(
      `${planPath} is proposed and not approved yet, so ${consequence}: its screens task waits for ${task.dependsOn.join(', ')}, whose work runs in production and so waits for the approval, and the screens with it. ${approve}`,
    )
  }
}

/** Whether a step of `task` is worked under `standing`: everything once approved, the screens task alone under a proposal while it waits on nothing. */
export function workedWhileProposed(standing: PlanApprovedStanding | PlanProposedStanding | undefined, task: { id: string; dependsOn: readonly string[] }): boolean {
  return standing?.state !== 'proposed' || (task.id === SCREENS_TASK_ID && task.dependsOn.length === 0)
}
