/**
 * The plans half of the docs viewer's payload (RFC 0030 §7, the docs viewer amendment), which
 * `guren_get_plans` also returns: every plan not closed at its current hash, with its approval,
 * its derived steps and their records.
 * Plan JSON, approvals, the decision log, `.guren/plans/` and the files a record fingerprinted
 * only: the payload is rebuilt on a poll, so nothing here imports the application.
 */
import { isConfirmedApiOnlyApp } from './app-surface'
import { commandFix, formatFixCommand } from './check-result'
import { relativeUnreadableDirs, toPosixRelative } from './discovery'
import { discoverPlanFiles, type PlanDiscovery } from './plan-check'
import { readPlanFile } from './plan-render'
import { readPlanApprovalStanding } from './plan/approvals'
import { touchedModels } from './plan/close-docs'
import { planHashOrNull } from './plan/identity'
import { readPlanClosedHash } from './plan/open-plan'
import { readSavedPlanFeedback, summarizeSavedFeedback, type SavedFeedbackSummary } from './plan/saved-feedback'
import type { Plan } from './plan/schema'
import { planDigest, planSlug, readPlanState } from './plan/state'
import { describePlanTask, derivePlanTasks, listPlanSteps } from './plan/tasks'
import { hashFiles, judgeStepRecord, readPlanWaivers } from './plan/verification'

export type DocsViewerPlanStanding = 'draft' | 'approved' | 'unapproved' | 'proposed' | 'baseline-removed' | 'unreadable'

/**
 * `outdated`: a record taken against another version of the plan, which counts for nothing now.
 * `waiver-withdrawn`: verified here, over a waiver the decision log does not hold.
 */
export type DocsViewerStepState = 'verified' | 'drifted' | 'failed' | 'blocked' | 'incomplete' | 'outdated' | 'waiver-withdrawn' | 'not-run'

export interface DocsViewerPlanStep {
  id: string
  task: string
  state: DocsViewerStepState
  ranAt?: string
  /** `drifted` only: the fingerprinted files that changed since the step verified. */
  changed?: string[]
  /** The step `plan:next` marked, which the Stop hook verifies on every stop. */
  active?: boolean
  stall?: { at: string; reason: string }
}

export interface DocsViewerOpenPlan {
  /** App-relative, POSIX separators. */
  file: string
  /** `planSlug()` of the plan's path: its state file's name and its Dev Center page. */
  slug: string
  title: string
  standing: DocsViewerPlanStanding
  /** Why the plan cannot be judged or approved as it stands. */
  reason?: string
  approval?: { at: string; by?: string }
  /** The models it adds, alters or renames. */
  entities: string[]
  /** The plan builds its screens first, so the Dev Center offers its walk (RFC 0040 §5). */
  screens?: true
  steps: DocsViewerPlanStep[]
  waivers: Array<{ elementId: string; reason: string; at: string; by?: string }>
  /** `.guren/plans/<slug>.state.json`, the decision log or the saved review would not read. */
  unreadable?: string[]
  /** The review the Dev Center saved for this plan (RFC 0030 §8), counted rather than carried. */
  feedback?: SavedFeedbackSummary
  /** The commands the records say come next, in order; a reading of them, not `plan:next`'s decision. */
  next: string[]
  /** `plan:status` for what the viewer does not read: element states and freshness. */
  status: string
}

/** A directory that exists and would not list. `dir` is app-relative, `.` for the app root. */
export interface DocsViewerUnreadableDir {
  dir: string
  reason: string
}

export interface DocsViewerPlans {
  open: DocsViewerOpenPlan[]
  /** The current hash of every readable plan, by app-relative file; `null` for a draft. */
  hashes: Map<string, string | null>
  /** Plan directories that would not list: the plans in them are missing from `open`. */
  unreadable: DocsViewerUnreadableDir[]
}

/** A plan command as `guren check` prints a fix, so both quote a path alike. */
export function planCommand(subcommand: string, file: string): string {
  return formatFixCommand(commandFix(subcommand, file))
}

/** Each file hashed once per payload, however many plans' records fingerprint it. */
function fileHasher(appRoot: string): (files: string[]) => Promise<Map<string, string | null>> {
  const cache = new Map<string, Promise<string | null>>()
  return async (files) => {
    const missing = files.filter((file) => !cache.has(file))
    if (missing.length > 0) {
      const read = hashFiles(appRoot, missing)
      for (const file of missing) cache.set(file, read.then((hashes) => hashes.get(file) ?? null))
    }
    return new Map(await Promise.all(files.map(async (file) => [file, await cache.get(file)!] as const)))
  }
}

function unreadablePlan(file: string, slug: string, reason: string): DocsViewerOpenPlan {
  return { file, slug, title: file, standing: 'unreadable', reason, entities: [], steps: [], waivers: [], next: [], status: planCommand('plan:status', file) }
}

const NO_SAVED_REVIEW: Awaited<ReturnType<typeof readSavedPlanFeedback>> = {}

interface PlanReadContext {
  appRoot: string
  apiOnly: boolean
  hash: (files: string[]) => Promise<Map<string, string | null>>
  /** `PlanDiscovery.sharedSlugs`: the Dev Center saves no review for them, so none is attributed. */
  sharedSlugs: ReadonlyMap<string, readonly string[]>
}

async function readViewerPlan(context: PlanReadContext, path: string, file: string, slug: string): Promise<{ open?: DocsViewerOpenPlan; hash?: string | null }> {
  const { appRoot, apiOnly } = context
  const command = (subcommand: string): string => planCommand(subcommand, file)
  const plan = (await readPlanFile(path, appRoot)).plan
  const hash = planHashOrNull(plan)
  if (hash !== null) {
    const closed = await readPlanClosedHash(appRoot, slug)
    if ('unreadable' in closed) throw new Error(closed.unreadable)
    // A revision approved after the close carries another hash, and is open work again.
    if (closed.hash === hash) return { hash }
  }

  const [standingRead, stateRead, log, review] = await Promise.all([
    readPlanApprovalStanding(path, plan),
    readPlanState(appRoot, slug),
    readPlanWaivers(path, plan),
    context.sharedSlugs.has(slug) ? NO_SAVED_REVIEW : readSavedPlanFeedback(appRoot, slug),
  ])
  const standing: DocsViewerPlanStanding = standingRead?.state ?? 'draft'
  const digest = planDigest(plan)
  const records = stateRead.state?.steps ?? {}
  // Only a verified record of this digest is judged by its files; the others never read them.
  const standingRecords = Object.values(records).filter((record) => record.outcome === 'verified' && record.planDigest === digest)
  const hashes = await context.hash(standingRecords.flatMap((record) => Object.keys(record.fingerprint.files)))
  const active = stateRead.state?.active?.plan === file ? stateRead.state.active : undefined
  // plan:next drops an approval stall once the gate passes, so an approved plan's is already answered.
  const stalled = active?.stalled && !(active.stalled.cause === 'approval' && standingRead?.state === 'approved') ? active.stalled : undefined

  const steps = listPlanSteps(derivePlanTasks(plan, { apiOnly })).map(({ task, step }): DocsViewerPlanStep => {
    const record = records[step.id]
    const judged = record ? judgeStepRecord(record, digest, hashes, log.waived) : undefined
    const marked = active?.step === step.id
    return {
      id: step.id,
      task: describePlanTask(task.title),
      state: judged?.state ?? 'not-run',
      ...(record ? { ranAt: record.ranAt } : {}),
      ...(judged?.state === 'drifted' ? { changed: judged.files } : {}),
      ...(marked ? { active: true } : {}),
      ...(marked && stalled ? { stall: { at: stalled.at, reason: stalled.reason } } : {}),
    }
  })

  let next: string[] = []
  let reason: string | undefined
  if (standingRead === undefined) next = [command('plan:render'), command('plan:approve')]
  else if (standingRead.state === 'unapproved') next = [command('plan:approve')]
  else if (standingRead.state === 'proposed') {
    reason = 'Proposed for approval by merging its pull request: an approving review by someone other than its author, then the merge, approves it.'
    next = [`${command('plan:approve')} --from-merge`]
  }
  else if (standingRead.state === 'approved') next = [command(steps.every((step) => step.state === 'verified') ? 'plan:close' : 'plan:next')]
  else if (standingRead.state === 'baseline-removed') {
    reason = `The plan has no baseline, but ${standingRead.approvals} approval(s) are recorded beside it: restore the baseline, keep the new draft in a file of its own, or approve it again.`
    next = [command('plan:approve')]
  } else reason = `The approvals beside the plan cannot be read, so it counts as approved by no one: ${standingRead.reason}`

  const unreadable = [stateRead.unreadable, log.unreadable, review.unreadable].filter((entry): entry is string => entry !== undefined)
  return {
    hash,
    open: {
      file,
      slug,
      title: plan.title,
      standing,
      ...(reason ? { reason } : {}),
      ...(standingRead?.state === 'approved'
        ? { approval: { at: standingRead.approval.approvedAt, ...(standingRead.approval.approvedBy ? { by: standingRead.approval.approvedBy } : {}) } }
        : {}),
      entities: touchedModels(plan as Plan).map((model) => model.name),
      ...(plan.screens === 'first' ? { screens: true as const } : {}),
      steps,
      waivers: [...log.waivers.values()].map(({ elementId, reason: why, at, by }) => ({ elementId, reason: why, at, ...(by ? { by } : {}) })),
      ...(unreadable.length > 0 ? { unreadable } : {}),
      ...(review.saved ? { feedback: summarizeSavedFeedback(review.saved, slug, digest) } : {}),
      next,
      status: command('plan:status'),
    },
  }
}

/** Drafts included, unlike `readOpenPlan()` (plan/open-plan.ts), which counts approved plans only. */
export interface PlanOverview {
  schemaVersion: 1
  plans: DocsViewerOpenPlan[]
  /** The step `plan:next` marked in each plan that has one; `stall` once the Stop hook gave up on it. */
  active: Array<{ plan: string; step: string; stall?: { at: string; reason: string } }>
  unreadable: DocsViewerUnreadableDir[]
}

/** What `guren_get_plans` returns: the plans the docs viewer lists, with the directories that would not list. */
export async function readPlanOverview(appRoot: string): Promise<PlanOverview> {
  const { open, unreadable } = await readViewerPlans(appRoot, await discoverPlanFiles(appRoot))
  return {
    schemaVersion: 1,
    plans: open,
    active: open.flatMap((plan) =>
      plan.steps.filter((step) => step.active).map((step) => ({ plan: plan.file, step: step.id, ...(step.stall ? { stall: step.stall } : {}) })),
    ),
    unreadable,
  }
}

/** `discovery` is `discoverPlanFiles()`'s, whose `files` the docs viewer shares with the page lookup. */
export async function readViewerPlans(appRoot: string, discovery: PlanDiscovery): Promise<DocsViewerPlans> {
  const { files } = discovery
  const unreadable = relativeUnreadableDirs(appRoot, discovery.unreadable)
  if (files.length === 0) return { open: [], hashes: new Map(), unreadable }
  const context: PlanReadContext = { appRoot, apiOnly: await isConfirmedApiOnlyApp(appRoot).catch(() => false), hash: fileHasher(appRoot), sharedSlugs: discovery.sharedSlugs }
  // One plan the readers choke on is that plan's problem, never the whole payload's.
  const read = await Promise.all(
    files.map(async (path) => {
      const file = toPosixRelative(appRoot, path)
      const slug = planSlug(path)
      const entry: { open?: DocsViewerOpenPlan; hash?: string | null } = await readViewerPlan(context, path, file, slug).catch((error: unknown) => ({
        open: unreadablePlan(file, slug, (error as Error).message),
      }))
      return { file, ...entry }
    }),
  )
  const hashes = new Map<string, string | null>()
  for (const entry of read) if (entry.hash !== undefined) hashes.set(entry.file, entry.hash)
  return { open: read.flatMap((entry) => (entry.open ? [entry.open] : [])), hashes, unreadable }
}
