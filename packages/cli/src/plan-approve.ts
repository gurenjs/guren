/**
 * `guren plan:approve` (RFC 0030 §4): the one place a plan's `baseline` is stamped, and the
 * record of its approval beside it. A draft gets `rev` and `contextHash` once, here; a plan
 * that already carries a baseline (a revision carries its parent's) is never restamped,
 * since the baseline is inside the hash every approval and waiver names.
 * It refuses while a §2 check fails or a question is open: silence approves nothing. On a
 * baselined plan, a finding the plan's own finished work explains is settled first. Approving
 * accepts the elements no behaviour can reach as complete on their step's run, and says which.
 */

import { realpath } from 'node:fs/promises'
import { basename, resolve } from 'node:path'

import { CliError, formatSchemaIssues } from './cli-error'
import { toPosixRelative } from './discovery'
import { appSectionWords } from './plan/app-targets'
import { readPlanFile } from './plan-render'
import type { PlanAppState } from './plan/app-state'
import { approvalAt, approvalReadings, heldAlters, planApprovalsPath, readPlanApprovals, recordPlanApproval, requireReadableApprovals, type HeldAlter, type PlanApproval } from './plan/approvals'
import { planProposalPath, readPlanProposal, writePlanProposal } from './plan/proposal'
import { gitAuthor, planBesideExclusions, requireConfirmedPlan, writeFileAtomic } from './plan/beside'
import { stampContextHash, type PlanContextStamp } from './plan/freshness'
import { planHash } from './plan/identity'
import { behaviourCanReach, groupElementsWithoutBehaviour, planElementsWithoutBehaviour, type PlanElementWithoutBehaviour } from './plan/reach'
import { formatPlanLaneForecast, planLaneForecast, type PlanLaneForecastEntry } from './plan/lane-forecast'
import { hasBaseline } from './plan/render'
import { PlanSchema, type Plan, type PlanDraft } from './plan/schema'
import { savedFeedbackFile } from './plan/saved-feedback'
import { PLAN_STATE_DIR, planSlug } from './plan/state'
import { readAlterProperties } from './plan/status'
import { settleBuiltFindings, validatePlan } from './plan/validate'
import { runCaptured, type CapturedExec } from './subprocess'

export const PLAN_APPROVE_REPORT_VERSION = 1

/** What `--json` prints. */
export interface PlanApproveReport {
  reportVersion: typeof PLAN_APPROVE_REPORT_VERSION
  plan: { file: string; title: string; hash: string }
  /** Relative to the application root, POSIX separators. */
  approvalsFile: string
  /** Set when this run stamped the baseline and rewrote the plan file; absent when the plan carried one. */
  stamped?: { rev: string; elements: number; unstamped: PlanContextStamp['unstamped'] }
  approval: PlanApproval
  /** The hash was approved before, and nothing was written. */
  alreadyApproved: boolean
  /** Every refusal ran and nothing was written: the plan file, the baseline and the approvals are as they were. */
  dryRun: boolean
  /** Elements whose collision or absence did not refuse, since the application reads as the plan leaves them. */
  builtByPlan?: string[]
  /** `alter` elements whose readings (RFC 0030 §6) this run wrote to the approvals file, carried over or read now; absent when it wrote none. */
  readingsRecorded?: string[]
  /**
   * Advisory, never a refusal: `alter`s whose readable planned properties all held at approval,
   * judged on the approval entry's readings, so none of those can complete them. Absent when none.
   */
  heldAlters?: Array<HeldAlter & { message: string }>
  /**
   * The elements no behaviour can reach (RFC 0030 §4), which the approval entry accepts as complete
   * on their step's verified run alone, `plan:status` then reporting them `accepted`. Absent when none.
   */
  acceptedWithoutBehaviour?: PlanElementWithoutBehaviour[]
  /** The ids of those this run added to an entry approved before plan:approve recorded them; absent when it added none. */
  acceptanceRecorded?: string[]
  /** What a person will still read of the implementation (RFC 0040 §5): a lower bound, never a refusal. */
  forecast: PlanLaneForecastEntry[]
  /** Set by `--propose` (RFC 0040 §5): the proposal written instead of an approval, relative to the application root. */
  proposalFile?: string
}

export interface PlanApproveFileOptions {
  /**
   * Resolved after the plan parses. A plan with an `alter` needs it loaded with `detail`, or no
   * reading is recorded and a later approval has to record them.
   */
  app: PlanAppState | ((plan: PlanDraft) => Promise<PlanAppState>)
  /** Where `git rev-parse HEAD` and `git config` are asked, and what paths are reported relative to. */
  appRoot: string
  cwd?: string
  now?: () => Date
  exec?: CapturedExec
  /** Approve although a section could not be read, leaving its elements unstamped. */
  allowUnstamped?: boolean
  /** Run every refusal and write nothing; the report says what a real run would record. */
  dryRun?: boolean
  /**
   * Write `proposal.json` in place of an approval (RFC 0040 §5): the plan is approved by merging its pull request with
   * a review by someone other than its author, which `--from-merge` reads. `approvals.json` is never written.
   */
  propose?: boolean
}

export async function planApproveFile(planPath: string, options: PlanApproveFileOptions): Promise<PlanApproveReport> {
  const { path, plan, document } = await readPlanFile(planPath, options.cwd)
  requireConfirmedPlan(path, plan)
  const appRoot = resolve(options.appRoot)
  const exec = options.exec ?? runCaptured
  const app = typeof options.app === 'function' ? await options.app(plan) : options.app

  const settled = settleBuiltFindings(plan, app, validatePlan(plan, app))
  const blockers = [
    ...settled.checks
      .filter((result) => result.status === 'fail')
      .map((result) => `  ${result.elementId ? `${result.elementId}: ` : ''}${result.message}`),
    ...plan.questions.map((question) => `  question ${question.id} is unanswered: ${question.question}`),
  ]
  if (blockers.length > 0) {
    // The review page writes nothing, so a reader who answered there lands here with the plan unchanged.
    const answerHint =
      plan.questions.length > 0
        ? `\nAn answer chosen on the review page does not change the plan file. Send the agent the prompt the page copies with "Copy prompt for the agent", or remove each answered question yourself with plan:revise (--edited with a copy of the plan, or --ops with a remove op), passing the page's feedback with --feedback. A review saved in the Dev Center is in ${savedFeedbackFile(planSlug(path))}, which plan:revise applies when --feedback is omitted.`
        : ''
    throw new CliError(
      `${path} is not approved while a check fails or a question is open; an assumption nobody confirmed is not approved by silence.\n${blockers.join('\n')}${answerHint}`,
    )
  }
  // Read before anything is written, so a file that will not read leaves the plan file untouched too.
  const approvals = requireReadableApprovals(await readPlanApprovals(path))

  let approved: Plan
  let stamped: PlanApproveReport['stamped']
  if (hasBaseline(plan)) {
    approved = plan
  } else {
    const rev = await headRevision(appRoot, exec)
    await refuseDirtyTree(appRoot, path, exec)
    const stamp = stampContextHash(plan, app)
    // A baseline is never restamped, so an element left out here stays unstamped for good.
    if (stamp.unstamped.length > 0 && !options.allowUnstamped) {
      const sections = [...new Set(stamp.unstamped.flatMap((entry) => entry.sections))]
      throw new CliError(
        `The application's ${sections.map(appSectionWords).join(', ')} could not be read, so these elements would get no context hash and never be judged fresh or stale:\n${stamp.unstamped
          .map((entry) => `  ${entry.id}: ${entry.reason}`)
          .join('\n')}\nFix what the reason names, or pass --allow-unstamped to approve without them.`,
      )
    }
    // The author's document plus the baseline, so an omitted section stays omitted in the file.
    const stampedDocument = { ...(document as Record<string, unknown>), baseline: { rev, contextHash: stamp.contextHash } }
    const parsed = PlanSchema.safeParse(stampedDocument)
    if (!parsed.success) throw new CliError(`The stamped plan does not match the plan schema:\n${formatSchemaIssues(parsed.error)}`)
    if (!options.dryRun) await writeFileAtomic(path, `${JSON.stringify(stampedDocument, null, 2)}\n`)
    approved = parsed.data
    stamped = { rev, elements: Object.keys(stamp.contextHash).length, unstamped: stamp.unstamped }
  }

  const hash = planHash(approved)
  const by = await gitAuthor(appRoot, exec)
  const current = readAlterProperties(approved, app)
  const readings = approvalReadings(approvals, approved, current)
  // Computed from the approved plan alone, never carried from another hash's entry.
  const withoutBehaviour = planElementsWithoutBehaviour(approved)
  const approval: PlanApproval = {
    hash,
    approvedAt: (options.now ?? (() => new Date()))().toISOString(),
    ...(by ? { approvedBy: by } : {}),
    ...(readings.properties.length > 0 ? { readings } : {}),
    ...(withoutBehaviour.length > 0 ? { acceptedWithoutBehaviour: withoutBehaviour.map((entry) => entry.id) } : {}),
  }
  if (options.propose) {
    const existing = approvalAt(approvals, hash)
    // A proposal already at this hash stays as it is: rewriting it would change its digest and drop a merge's approval.
    const proposed = (await readPlanProposal(path)).value?.hash === hash
    if (!existing && !proposed && !options.dryRun) {
      await writePlanProposal(path, { hash, proposedAt: approval.approvedAt, ...(by ? { proposedBy: by } : {}), ...(approval.readings ? { readings: approval.readings } : {}), ...(approval.acceptedWithoutBehaviour ? { acceptedWithoutBehaviour: approval.acceptedWithoutBehaviour } : {}) })
    }
    return {
      reportVersion: PLAN_APPROVE_REPORT_VERSION,
      plan: { file: basename(path), title: approved.title, hash },
      approvalsFile: toPosixRelative(appRoot, planApprovalsPath(path)),
      proposalFile: toPosixRelative(appRoot, planProposalPath(path)),
      ...(stamped ? { stamped } : {}),
      approval: existing ?? approval,
      alreadyApproved: existing !== undefined,
      dryRun: options.dryRun === true,
      ...(settled.built.length > 0 ? { builtByPlan: settled.built } : {}),
      forecast: planLaneForecast(approved),
    }
  }
  const recorded = await recordPlanApproval(path, approvals, approval, { dryRun: options.dryRun })
  const readingsRecorded = [...new Set(recorded.readingsAdded.map((reading) => reading.element))]
  const entry = recorded.existing ?? approval
  const acceptedIds = new Set(entry.acceptedWithoutBehaviour ?? [])
  const accepted = withoutBehaviour.filter((element) => acceptedIds.has(element.id))
  const reachable = behaviourCanReach(approved)
  const warnings = heldAlters(approved, current, entry.readings?.properties ?? []).map((alter) => ({ ...alter, message: heldAlterMessage(alter, reachable.has(alter.element)) }))
  return {
    reportVersion: PLAN_APPROVE_REPORT_VERSION,
    plan: { file: basename(path), title: approved.title, hash },
    approvalsFile: toPosixRelative(appRoot, planApprovalsPath(path)),
    ...(stamped ? { stamped } : {}),
    approval: entry,
    alreadyApproved: recorded.existing !== undefined,
    dryRun: options.dryRun === true,
    ...(settled.built.length > 0 ? { builtByPlan: settled.built } : {}),
    ...(readingsRecorded.length > 0 ? { readingsRecorded } : {}),
    ...(warnings.length > 0 ? { heldAlters: warnings } : {}),
    ...(accepted.length > 0 ? { acceptedWithoutBehaviour: accepted } : {}),
    ...(recorded.existing && recorded.acceptedAdded.length > 0 ? { acceptanceRecorded: recorded.acceptedAdded } : {}),
    forecast: planLaneForecast(approved),
  }
}

/** Agrees with `plan:status`'s `unjudged` reason and `plan:close`'s remedies: `reachable` is `behaviourCanReach()`. */
function heldAlterMessage(alter: HeldAlter, reachable: boolean): string {
  let shows = 'none shows the change'
  if (alter.unread.length > 0) {
    const which = alter.unread.length === 1 ? 'it' : 'one of them'
    shows = `${alter.unread.join(', ')} read unknown then, and only a match on ${which} can still show the change (a property no reader sees never matches)`
  } else if (alter.readNow) {
    shows += ', so plan:status reports it unjudged'
  } else {
    shows += ' (it is not read now, so this rests on the readings recorded at approval)'
  }
  const otherwise = reachable
    ? 'it completes only through a verified behaviour that reaches it, or by a waiver'
    : "this approval accepts its step's verified run as completing it, since no behaviour can reach it, though no reading will show the change"
  return `${alter.element} (${alter.label}): every readable planned property already held at approval (${alter.held.join(', ')}); ${shows}. State the change in a property the application does not hold yet and approve the plan again, or expect that ${otherwise}.`
}

/**
 * `contextHash` reads the working tree and `rev` names a commit, so the two agree only on a
 * clean tree. The plan, its page, its sibling records, a write's leftover temp file and the
 * state directory are excluded: approving and rendering write them. Pathspecs are relative
 * to `appRoot`, which need not be the repository root; both sides are real paths.
 */
async function refuseDirtyTree(appRoot: string, planPath: string, exec: CapturedExec): Promise<void> {
  const [root, plan] = await Promise.all([realpath(appRoot), realpath(planPath)])
  const excluded = planBesideExclusions(root, plan, { records: true })
  let run
  try {
    run = await exec(['git', 'status', '--porcelain', '--untracked-files=all', '--', '.', ...excluded, `:(exclude)${PLAN_STATE_DIR}`], root)
  } catch (error) {
    run = { exitCode: -1, stdout: '', stderr: (error as Error).message }
  }
  if (run.exitCode !== 0) {
    throw new CliError(`Cannot tell whether the working tree under ${root} is clean, so the baseline is not stamped: git status failed (${run.stderr.trim() || `exit ${run.exitCode}`}).`)
  }
  const dirty = run.stdout.split('\n').map((line) => line.trimEnd()).filter((line) => line.length > 0)
  if (dirty.length === 0) return
  throw new CliError(
    `The working tree under ${root} has uncommitted changes (paths relative to the repository root), and the baseline hashes the tree against HEAD. Commit or discard them first:\n${dirty
      .slice(0, 10)
      .map((line) => `  ${line}`)
      .join('\n')}${dirty.length > 10 ? `\n  … and ${dirty.length - 10} more` : ''}`,
  )
}

/** A rev that names no commit cannot be checked out later, so no repository and no commit are both refusals. */
async function headRevision(appRoot: string, exec: CapturedExec): Promise<string> {
  const refuse = (detail: string): never => {
    throw new CliError(
      `Cannot stamp the plan's baseline: ${appRoot} has no commit git can name (${detail}). baseline.rev records the commit the plan was written against; commit the application first.`,
    )
  }
  try {
    const run = await exec(['git', 'rev-parse', '--verify', 'HEAD'], appRoot)
    const rev = run.stdout.trim()
    if (run.exitCode !== 0 || rev.length === 0) return refuse(run.stderr.trim() || `git exited ${run.exitCode}`)
    return rev
  } catch (error) {
    return refuse((error as Error).message)
  }
}

export function formatPlanApprove(report: PlanApproveReport): string {
  const lines = [`${report.plan.title} (${report.plan.file})`, '']
  if (report.dryRun) return formatDryRun(report, lines)
  if (report.stamped) {
    lines.push(`Stamped the baseline at ${report.stamped.rev}: ${report.stamped.elements} element(s) hashed.`)
    if (report.stamped.unstamped.length > 0) {
      lines.push(`Not hashed, since their section could not be read: ${report.stamped.unstamped.map((entry) => entry.id).join(', ')}`)
    }
  }
  if (report.builtByPlan) {
    lines.push(`Built as the plan leaves them, so their collision or absence is the plan's own work: ${report.builtByPlan.join(', ')}`)
  }
  if (report.proposalFile && !report.alreadyApproved) {
    lines.push(`Proposed ${report.plan.hash}, written to ${report.proposalFile}; nothing is approved. Merging its pull request with an approving review by someone other than its author approves it: run guren plan:approve ${report.plan.file} --from-merge after the merge.`)
  } else if (!report.alreadyApproved) {
    lines.push(`Approved ${report.plan.hash}, recorded in ${report.approvalsFile}.`)
  } else if (report.readingsRecorded) {
    lines.push(`Already approved at ${report.approval.approvedAt}; recorded the readings it lacked in ${report.approvalsFile}: ${report.readingsRecorded.join(', ')}.`)
    if (report.acceptanceRecorded) lines.push('It lacked the acceptance below too, which is recorded there now.')
  } else if (report.acceptanceRecorded) {
    lines.push(`Already approved at ${report.approval.approvedAt}; recorded the acceptance below, which it lacked, in ${report.approvalsFile}.`)
  } else {
    lines.push(`Already approved at ${report.approval.approvedAt}; ${report.approvalsFile} was left alone.`)
  }
  if (report.acceptedWithoutBehaviour) lines.push('', ...acceptanceLines(report.acceptedWithoutBehaviour, 'Accepted'))
  if (report.heldAlters) {
    lines.push('', 'Warning, advisory (the approval stands):', ...report.heldAlters.map((alter) => `  ${alter.message}`))
  }
  lines.push('', ...formatPlanLaneForecast(report.forecast))
  return lines.join('\n')
}

function acceptanceLines(elements: readonly PlanElementWithoutBehaviour[], verb: string): string[] {
  return [
    `${verb} as complete on their step's verified run, since no behaviour can reach them (plan:status reports each one accepted once that run holds, and plan:close needs no waiver for it):`,
    ...groupElementsWithoutBehaviour(elements).map((line) => `  ${line}`),
  ]
}

function formatDryRun(report: PlanApproveReport, lines: string[]): string {
  if (report.stamped) lines.push(`Would stamp the baseline at ${report.stamped.rev}: ${report.stamped.elements} element(s) hashed.`)
  if (report.builtByPlan) lines.push(`Built as the plan leaves them: ${report.builtByPlan.join(', ')}`)
  if (report.proposalFile && !report.alreadyApproved) lines.push(`Would propose ${report.plan.hash}, written to ${report.proposalFile}.`)
  else if (!report.alreadyApproved) lines.push(`Would approve ${report.plan.hash}, recorded in ${report.approvalsFile}.`)
  else if (report.readingsRecorded) lines.push(`Already approved; would record the readings it lacks: ${report.readingsRecorded.join(', ')}.`)
  else if (!report.acceptanceRecorded) lines.push(`Already approved at ${report.approval.approvedAt}; a real run writes nothing.`)
  if (report.acceptanceRecorded) lines.push(`Already approved; would record the acceptance it lacks: ${report.acceptanceRecorded.join(', ')}.`)
  if (report.acceptedWithoutBehaviour) lines.push('', ...acceptanceLines(report.acceptedWithoutBehaviour, 'Would accept'))
  if (report.heldAlters) lines.push('', 'Warning, advisory:', ...report.heldAlters.map((alter) => `  ${alter.message}`))
  lines.push('', ...formatPlanLaneForecast(report.forecast))
  lines.push('', 'Dry run: nothing was written.')
  return lines.join('\n')
}
