/**
 * `guren plan:verify` (RFC 0030 §6): run a step's verify commands and tests against the
 * application, record the result under `.guren/plans/`, and report the plan's status with
 * that verification laid over it. Unlike `plan:status` it executes: `bun test` boots the
 * app and `db:migrate` opens the database.
 */

import { basename } from 'node:path'

import { isConfirmedApiOnlyApp } from './app-surface'
import { CliError } from './cli-error'
import { readScripts } from './command-output'
import { devCenterPlanLine, planPagePath } from './dev-center-links'
import { toPosixRelative } from './discovery'
import { refuseSharedPlanSlug } from './plan-check'
import { readPlanFile } from './plan-render'
import { formatPlanStatus, type PlanStatusReport, PLAN_STATUS_REPORT_VERSION } from './plan-status'
import type { PlanAppState } from './plan/app-state'
import { approvedReadings, requirePlanApproval, requirePlanWork, requireScreensTaskWhileProposed, workedWhileProposed } from './plan/approvals'
import { judgeFreshness, type PlanFreshness } from './plan/freshness'
import { hasBaseline } from './plan/render'
import { describeDependency, HELD_STEP_REMEDY, judgeStepContext, stepInProgress, type PlanStepContext } from './plan/step-context'
import type { Plan, PlanDraft } from './plan/schema'
import { planDigest, planSlug, readPlanState, writePlanStepRecord, type PlanStepRecord, type PlanStepWork } from './plan/state'
import { judgePlan, type PlanStatus } from './plan/status'
import { derivePlanTasks, findPlanStep, planStepIds, SCREENS_TASK_ID } from './plan/tasks'
import { behaviourShape, hashFiles, overlayVerification, readPlanWaivers, recordDrift, recordStillHolds, type PlanVerificationSummary } from './plan/verification'
import { PlanVerifier, type PlanStepVerification } from './plan/verify'
import { measureStepWork, stepWork } from './plan/work'
import { runCaptured } from './subprocess'

/** Per command. A migration or a suite past this is an environment to look at, not a slow step. */
export const DEFAULT_VERIFY_TIMEOUT_MS = 10 * 60 * 1000

export interface PlanVerifyReport extends PlanStatusReport {
  /** The Dev Center page of this plan, for the person deciding what the agent cannot. */
  devCenter: string
  /** The steps this run verified, in the order they ran. */
  steps: PlanStepVerification[]
  /** Steps a whole-plan run left alone: verified before, at a fingerprint that still matches. */
  skipped: string[]
  /**
   * Steps verified before whose fingerprinted files changed since, re-checked and recorded here:
   * a drifted `--step` itself, the drifted steps before it once it verified, and in a whole-plan
   * run every drifted step once the others verified. A `tests:fail` step is re-checked without a
   * run ({@link PlanVerifier.recheckTests}).
   */
  reverified: string[]
  /**
   * Drifted steps this run left verified for a later one: not re-checked, since a step they share
   * commands with did not verify, or re-checked into `blocked` (the environment's) or into a
   * failed static re-check, which a run of `tests:fail` could never answer.
   */
  recheckPending: string[]
  verification: PlanVerificationSummary
  /**
   * The steps this run covered that depend on an element stale against the baseline (RFC
   * 0030 §4). Reported beside the outcome and never folded into it: `blocked` is the
   * environment's and `failed` the implementation's, and staleness is neither.
   */
  staleContext?: PlanStepContext[]
}

export interface PlanVerifyFileOptions {
  /** Loaded with `detail`; a function is called once, after `codegen` has run. */
  app: PlanAppState | (() => Promise<PlanAppState>)
  /** The application root: where the commands run and the state is written. */
  appRoot: string
  cwd?: string
  /** One step id; every step in task order when absent. */
  step?: string
  timeoutMs?: number
  /**
   * A fresh-clone run (RFC 0040 §4): these steps, in task order, with no state file read or written, and the
   * behaviours whose red run the change's commits showed carried as seen failing before their implementation.
   */
  fresh?: { steps: readonly string[]; redRuns: readonly string[] }
}

/** The record a fresh-clone run starts from: the red runs a change's commits showed, which no state file holds. */
export function observedRedRunRecord(plan: PlanDraft | Plan, ids: readonly string[], digest: string, at: string): PlanStepRecord {
  return {
    outcome: 'verified',
    planDigest: digest,
    ranAt: at,
    durationMs: 0,
    commands: [],
    acceptance: ids.flatMap((id) => {
      const shape = behaviourShape(plan, id)
      return shape === undefined ? [] : [{ id, status: 'failing' as const, red: { shape, ranAt: at } }]
    }),
    incomplete: [],
    waived: [],
    fingerprint: { files: {}, environment: { runtime: '', platform: '', arch: '', hostname: '' } },
  }
}

export async function planVerifyFile(planPath: string, options: PlanVerifyFileOptions): Promise<PlanVerifyReport> {
  const { path, plan } = await readPlanFile(planPath, options.cwd)
  // Judged on the plan this run read, never a caller's earlier reading: the file may have changed since.
  // Before anything runs or is recorded: a result about a hash nobody approved verifies nothing anyone agreed to.
  // A fresh run is change:evidence's for an approved plan: a checkout where the plan is only proposed verifies nothing there.
  const standing = options.fresh ? await requirePlanApproval(path, plan, 'no step is verified against it') : await requirePlanWork(path, plan, 'no step is verified against it')
  const approval = standing?.state === 'approved' ? standing : undefined
  // RFC 0040 §5: under a proposal the screens task alone is verified, and it does not verify over work beyond it.
  const proposed = standing?.state === 'proposed'
  const readings = approvedReadings(approval)
  const app = options.app
  const loadApp = typeof app === 'function' ? app : async () => app
  const root = options.appRoot
  await refuseSharedPlanSlug(root, path, 'no step is verified against it')
  // The app is not loaded before the first codegen: a load imports the routes file, and Bun
  // caches a failed import of a generated file for the process, codegen or no codegen.
  const derivation = derivePlanTasks(plan, { apiOnly: await isConfirmedApiOnlyApp(root).catch(() => false) })
  const digest = planDigest(plan)
  const slug = planSlug(path)

  const fresh = options.fresh
  const before = fresh ? { state: undefined, unreadable: undefined } : await readPlanState(root, slug)
  // Read once: the elements this run leaves out of a record and the ones its report lifts
  // must be the same set, and a second read could answer differently.
  const log = await readPlanWaivers(path, plan)
  let stepIds: string[]
  let rechecks: string[]
  const skipped: string[] = []
  const records = before.state?.steps ?? {}
  const hashes = await hashFiles(root, Object.values(records).flatMap((record) => Object.keys(record.fingerprint.files)))
  const drifted = (id: string): boolean => records[id] !== undefined && recordDrift(records[id], digest, hashes, log.waived).length > 0
  const worked = (id: string): boolean => {
    const task = findPlanStep(derivation, id)?.task
    return task !== undefined && workedWhileProposed(standing, task)
  }
  if (fresh) {
    const ids = planStepIds(derivation)
    const unknown = fresh.steps.find((id) => !ids.includes(id))
    if (unknown !== undefined) throw new CliError(`No step "${unknown}" is derived from this plan.`)
    stepIds = ids.filter((id) => fresh.steps.includes(id))
    rechecks = []
  } else if (options.step === undefined) {
    // A proposal whose screens task waits for the foundation has nothing to verify: said, rather than an empty run.
    const screens = derivation.tasks.find((task) => task.id === SCREENS_TASK_ID)
    const first = screens?.steps[0]
    if (screens && first) requireScreensTaskWhileProposed(path, standing, screens, first.id, 'no step is verified against it')
    // A whole-plan run redoes nothing that stands. The record lives in this checkout only, so a
    // fresh one has nothing to keep; a `tests` step run again under a revision passes on the red
    // runs its record carries (`carriedRedRuns()`), and without one it cannot pass once implemented.
    stepIds = planStepIds(derivation).filter(worked).filter((id) => {
      const record = records[id]
      if (record && recordStillHolds(record, digest, hashes, log.waived)) {
        skipped.push(id)
        return false
      }
      return true
    })
    rechecks = stepIds.filter(drifted)
    stepIds = stepIds.filter((id) => !drifted(id))
  } else if (findPlanStep(derivation, options.step)) {
    const found = findPlanStep(derivation, options.step)!
    requireScreensTaskWhileProposed(path, standing, found.task, options.step, 'no step is verified against it')
    const ids = planStepIds(derivation)
    rechecks = ids.slice(0, ids.indexOf(options.step)).filter(worked).filter(drifted)
    stepIds = [options.step]
  } else {
    throw new CliError(`No step "${options.step}" is derived from this plan. The steps are:\n${planStepIds(derivation).map((id) => `  ${id}`).join('\n')}`)
  }

  // One app load answers both: the status after codegen, and freshness for a plan with a baseline.
  let judged: Promise<{ status: PlanStatus; freshness?: PlanFreshness }> | undefined
  const judge = () =>
    (judged ??= loadApp().then((loadedApp) => ({ status: judgePlan(plan, loadedApp, readings, derivation), ...(hasBaseline(plan) ? { freshness: judgeFreshness(plan, loadedApp) } : {}) })))
  const verifier = new PlanVerifier(plan, derivation, {
    root,
    planDigest: digest,
    status: async () => (await judge()).status,
    exec: runCaptured,
    timeoutMs: options.timeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS,
    scripts: await readScripts(root),
    waived: log.waived,
    proposed,
    previous: fresh ? { 'change:observed': observedRedRunRecord(plan, fresh.redRuns, digest, new Date().toISOString()) } : records,
  })
  const steps: PlanStepVerification[] = []
  const reverified: string[] = []
  const recheckPending: string[] = []
  const planFile = toPosixRelative(root, path)
  /**
   * Runs one step and records it unless it stays pending; true where it ran commands and did not
   * verify. Commands are shared across one run's steps, so a drifted step re-checked beside such a
   * one would inherit its failure.
   */
  const run = async (stepId: string): Promise<boolean> => {
    const record = records[stepId]
    const recheck = record !== undefined && drifted(stepId)
    const tests = findPlanStep(derivation, stepId)?.step.verify.includes('tests:fail') === true
    const statically = recheck && tests
    const ran = statically ? await verifier.recheckTests(stepId, record) : await verifier.verify(stepId)
    // A fresh-clone run measures no work and records nothing: the checkout's own records are not its to replace.
    if (fresh) {
      steps.push(ran)
      return ran.record.outcome !== 'verified'
    }
    const work = await stepWork({
      stepId,
      planFile,
      active: before.state?.active,
      previous: record,
      outcome: ran.record.outcome,
      measure: (from) => measureStepWork(root, path, from),
    })
    const verification = { ...ran, record: { ...ran.record, work } }
    steps.push(verification)
    const verified = verification.record.outcome === 'verified'
    // A failed static re-check stays drifted: once recorded, the next run would ask a `tests:fail` it can never pass.
    if (recheck && (verification.record.outcome === 'blocked' || (statically && !verified))) recheckPending.push(stepId)
    else {
      await writePlanStepRecord(root, slug, stepId, verification.record)
      if (recheck) reverified.push(stepId)
    }
    return !statically && !verified
  }
  for (const stepId of stepIds) await run(stepId)
  let deferred = steps.some((step) => step.record.outcome !== 'verified')
  for (const stepId of rechecks) {
    if (deferred) recheckPending.push(stepId)
    else deferred = await run(stepId)
  }

  const overlaid = await overlayVerification(root, path, plan, await verifier.status(), derivation, {
    replacedUnreadable: before.unreadable,
    waivers: log,
    approval,
    ...(fresh ? { records: Object.fromEntries(steps.map((step) => [step.stepId, step.record])) } : {}),
  })
  const { freshness } = await judge()
  const contexts = freshness ? judgeStepContext(plan, freshness, derivation, { inProgress: stepInProgress(before.state?.active) }) : new Map<string, PlanStepContext>()
  const staleContext = steps.map((step) => step.stepId).flatMap((id) => {
    const context = contexts.get(id)
    return context && context.stale.length > 0 ? [context] : []
  })
  return {
    reportVersion: PLAN_STATUS_REPORT_VERSION,
    plan: { file: basename(path), title: plan.title, hash: standing?.hash ?? null },
    devCenter: planPagePath(slug),
    ...overlaid.status,
    verification: overlaid.verification,
    steps,
    skipped,
    reverified,
    recheckPending,
    ...(freshness ? { freshness } : {}),
    ...(approval ? { approval } : {}),
    ...(staleContext.length > 0 ? { staleContext } : {}),
  }
}

/** `3 files (1 binary), +120 -8 since 1a2b3c4d5e6f`, or why the work was not measured. */
export function describeStepWork(work: PlanStepWork): string {
  if (!work.measured) return `not measured, ${work.reason}`
  const binary = work.files.filter((file) => file.added === null).length
  const files = `${work.files.length} ${work.files.length === 1 ? 'file' : 'files'}${binary > 0 ? ` (${binary} binary)` : ''}`
  return `${files}, +${work.added} -${work.removed} since ${work.from.slice(0, 12)}`
}

type PlanOrderFailure = NonNullable<PlanStepRecord['acceptance'][number]['order']>

/** The headline `assertOrdered()` prints, rebuilt from the record (RFC 0046 §4). */
function describeOrderFailure(order: PlanOrderFailure): string {
  if (order.outcome === 'violated') {
    const at = order.at ?? 1
    return `order violated: ${escapeControls(order.key ?? '')}${order.direction ? ` ${order.direction}` : ''}, at rows ${at} and ${at + 1}`
  }
  return `order ${order.outcome}: ${escapeControls(order.reason ?? order.key ?? '')}`
}

type PlanRowsFailure = NonNullable<PlanStepRecord['acceptance'][number]['rows']>

/** The headline `assertRows()` prints, rebuilt from the record without its source, which the payload does not carry (RFC 0047 §3). */
function describeRowsFailure(rows: PlanRowsFailure): string {
  if (rows.outcome !== 'violated') return `rows ${rows.outcome}: ${escapeControls(rows.reason ?? '')}`
  if (rows.expected === 'missing') return `rows violated: holds a row expected missing, at row ${rows.at ?? 1}`
  const count = rows.count ?? 0
  return `rows violated: holds no row the test expects, among ${count} row${count === 1 ? '' : 's'}`
}

/** The lines under a behaviour for a rows failure: the pattern, then each row shown with its number. */
function rowsFailureLines(rows: PlanRowsFailure): string[] {
  const first = rows.at ?? 1
  return [`      ${rows.expected}: ${escapeControls(JSON.stringify(rows.pattern))}`, ...rows.rows.map((row, offset) => `      ${first + offset}: ${escapeControls(row)}`)]
}

/** Rows and keys come from the application under test; a newline in one must not pass for a second line. */
function escapeControls(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (char) => {
    if (char === '\t') return '\\t'
    if (char === '\n') return '\\n'
    if (char === '\r') return '\\r'
    return `\\u${(char.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`
  })
}

/** One step's record as `plan:verify` prints it; the Stop hook prints the same lines. */
export function formatPlanStepRecord(stepId: string, record: PlanStepRecord): string[] {
  const lines = [`${stepId}: ${record.outcome} (${record.durationMs} ms)`]
  for (const command of record.commands) {
    lines.push(`  ${command.status.padEnd('blocked'.length)}  ${command.command.padEnd('db:migrate'.length)}  ${command.label}`)
    if (command.reason) lines.push(`      ${command.reason}`)
    for (const finding of command.findings) lines.push(`      ${finding}`)
  }
  for (const behaviour of record.acceptance) {
    const { order, rows } = behaviour
    // A failed case carries one message, so a behaviour shows its rows before its order when both failed in different cases.
    const headline = rows ? describeRowsFailure(rows) : order ? describeOrderFailure(order) : undefined
    lines.push(`  ${behaviour.status.padEnd('pending'.length)}  [${behaviour.id}]${headline ? `  ${headline}` : ''}`)
    if (rows) lines.push(...rowsFailureLines(rows))
    if (rows && order) lines.push(`      ${describeOrderFailure(order)}`)
    const first = order?.at ?? 1
    for (const [offset, row] of (order?.rows ?? []).entries()) lines.push(`      ${first + offset}: ${escapeControls(row)}`)
  }
  for (const element of record.incomplete) lines.push(`  not at its completion state: ${element}`)
  for (const element of record.beyondScreens ?? []) lines.push(`  built beyond the screens before approval: ${element}`)
  for (const element of record.waived) lines.push(`  waived, so not judged here: ${element}`)
  if (record.work) lines.push(`  work: ${describeStepWork(record.work)}`)
  return lines
}

export function formatPlanVerify(report: PlanVerifyReport): string {
  const lines: string[] = []
  const codegenFailed = report.steps.filter(({ record }) => record.commands.some((command) => command.command === 'codegen' && command.status !== 'pass'))
  for (const { stepId, record } of report.steps) {
    lines.push(...formatPlanStepRecord(stepId, record), '')
  }
  for (const context of report.staleContext ?? []) {
    const named = context.stale.map((element) => `${element.id} (${describeDependency(element)})`)
    lines.push(`${context.stepId}: depends on what changed since the plan was approved: ${named.join(', ')}; plan:next holds it until a person decides: ${HELD_STEP_REMEDY}`, '')
  }
  if (report.reverified.length > 0) lines.push(`Re-checked, since files they were verified at have changed: ${report.reverified.join(', ')}`, '')
  if (report.recheckPending.length > 0) {
    lines.push(`Left verified for a later run to re-check (a step they share commands with did not verify, the re-check was blocked, or a static re-check failed): ${report.recheckPending.join(', ')}`, '')
  }
  for (const stepId of report.skipped) lines.push(`${stepId}: verified before, and nothing it fingerprinted has changed`)
  if (report.skipped.length > 0) lines.push('')
  lines.push(`Recorded in ${report.verification.stateFile}`, '')
  if (codegenFailed.length > 0) {
    lines.push(`codegen did not pass in ${codegenFailed.map((step) => step.stepId).join(', ')}, so the status below was judged without the generated files.`, '')
  }
  // plan:verify runs only on an approved plan (or a draft), so the approval line would say nothing.
  lines.push(formatPlanStatus({ ...report, approval: undefined }))
  lines.push('', devCenterPlanLine(report.devCenter))
  return lines.join('\n')
}
