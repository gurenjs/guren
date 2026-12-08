/**
 * `guren plan:status` (RFC 0030 §6): what of a plan exists in the code, read the way
 * `check` and `doctor` read an application. It executes the routes file and imports
 * `db/schema.ts`, boots nothing and needs no database. The report is an observation,
 * so a plan with nothing implemented is as successful a run as a finished one.
 */

import { basename } from 'node:path'

import { readPlanFile } from './plan-render'
import type { PlanAppState } from './plan/app-state'
import { approvedReadings, PLAN_APPROVAL_GATED_COMMANDS, readPlanApprovalStanding, type PlanApprovalStanding } from './plan/approvals'
import { judgeFreshness, PLAN_FRESHNESS_VERDICTS, type PlanFreshness } from './plan/freshness'
import { planHash } from './plan/identity'
import { hasBaseline } from './plan/render'
import { judgePlan, PLAN_ELEMENT_STATES, PLAN_STATUS_SECTIONS, type PlanElementState, type PlanElementStatus, type PlanStatus } from './plan/status'
import { derivePlanTasks } from './plan/tasks'
import type { Plan, PlanDraft } from './plan/schema'
import { overlayVerification, type PlanVerificationSummary, type PlanWaiversRead } from './plan/verification'

/** Bumped when a field of {@link PlanStatusReport} changes meaning or goes away; additions do not bump it. */
export const PLAN_STATUS_REPORT_VERSION = 1

/** What `--json` prints. */
export interface PlanStatusReport extends PlanStatus<PlanElementState> {
  reportVersion: typeof PLAN_STATUS_REPORT_VERSION
  /** `screensFirst` is set for a plan with `"screens": "first"`, whose screens task is worked under a proposal. */
  plan: { file: string; title: string; hash: string | null; screensFirst?: true }
  /**
   * What `plan:verify` recorded under the application root, laid over the elements
   * (RFC 0030 §6). Absent when the command was given no application root to read it from.
   */
  verification?: PlanVerificationSummary
  /**
   * The application against `baseline.contextHash` (RFC 0030 §4). Absent for a draft,
   * which has no baseline to compare with.
   */
  freshness?: PlanFreshness
  /**
   * Whether an approval names the plan's current hash (RFC 0030 §4). Reported, never refused on:
   * the commands in `PLAN_APPROVAL_GATED_COMMANDS` refuse. Absent for a draft nobody approved.
   */
  approval?: PlanApprovalStanding
}

export interface PlanStatusFileOptions {
  /**
   * Loaded with `detail`, or nothing reads which app root an element sits in and every
   * element is `blocked`. Resolved after the plan parses.
   */
  app: PlanAppState | (() => Promise<PlanAppState>)
  cwd?: string
  /** Where `.guren/plans/` is read from. Without it, no verification is laid over the result. */
  appRoot?: string
  /** The plan the caller already read from `planPath`, so one run judges one reading of it. */
  read?: { path: string; plan: PlanDraft | Plan }
  /** The decision log the caller already read, for the same reason. */
  waivers?: PlanWaiversRead
  /** The approval the caller already read, for the same reason; `undefined` is a draft nobody approved. */
  approval?: PlanApprovalStanding
}

export async function planStatusFile(planPath: string, options: PlanStatusFileOptions): Promise<PlanStatusReport> {
  const { path, plan } = options.read ?? (await readPlanFile(planPath, options.cwd))
  const app = typeof options.app === 'function' ? await options.app() : options.app
  const approval = 'approval' in options ? options.approval : await readPlanApprovalStanding(path, plan)
  const derivation = derivePlanTasks(plan, { apiOnly: app.apiOnly })
  const status = judgePlan(plan, app, approvedReadings(approval), derivation)
  const head = {
    reportVersion: PLAN_STATUS_REPORT_VERSION,
    plan: {
      file: basename(path),
      title: plan.title,
      hash: approval?.hash ?? (hasBaseline(plan) ? planHash(plan) : null),
      ...(plan.screens === 'first' ? { screensFirst: true as const } : {}),
    },
  } satisfies Pick<PlanStatusReport, 'reportVersion' | 'plan'>
  const judged = { ...(hasBaseline(plan) ? { freshness: judgeFreshness(plan, app) } : {}), ...(approval ? { approval } : {}) }
  if (options.appRoot === undefined) return { ...head, ...status, ...judged }
  const overlaid = await overlayVerification(options.appRoot, path, plan, status, derivation, { waivers: options.waivers, approval })
  return { ...head, ...overlaid.status, verification: overlaid.verification, ...judged }
}

const SECTION_TITLES: Record<(typeof PLAN_STATUS_SECTIONS)[number], string> = {
  models: 'Models',
  columns: 'Columns',
  validators: 'Validators',
  controllers: 'Controllers',
  actions: 'Actions',
  routes: 'Routes',
  views: 'Views',
  resources: 'Resources',
  policies: 'Policies',
  sideEffects: 'Side effects',
  providers: 'Providers',
  config: 'Config',
  env: 'Environment',
  navigation: 'Navigation',
  commands: 'Commands',
}

function elementLines(element: PlanElementStatus<PlanElementState>, widths: { state: number; change: number; label: number }): string[] {
  const head = `  ${element.state.padEnd(widths.state)}  ${element.change.padEnd(widths.change)}  ${element.label.padEnd(widths.label)}  ${element.id}`
  const lines = [head.trimEnd()]
  if (element.reason) lines.push(`      ${element.reason}`)
  for (const property of element.properties) {
    if (property.verdict === 'differ') lines.push(`      differs: ${property.property} (planned ${property.planned}, found ${property.actual})`)
  }
  for (const note of element.notes) lines.push(`      ${note}`)
  return lines
}

export function formatPlanStatus(report: PlanStatusReport): string {
  const lines = [`${report.plan.title} (${report.plan.file})`, '']
  const widths = {
    state: Math.max(...PLAN_ELEMENT_STATES.map((state) => state.length)),
    change: 'existing'.length,
    label: Math.max(0, ...report.elements.map((element) => element.label.length)),
  }

  for (const section of PLAN_STATUS_SECTIONS) {
    const elements = report.elements.filter((element) => element.section === section)
    if (elements.length === 0) continue
    lines.push(SECTION_TITLES[section])
    for (const element of elements) lines.push(...elementLines(element, widths))
    lines.push('')
  }

  const { states, existing, properties, notCheckable } = report.summary
  const changed = PLAN_ELEMENT_STATES.reduce((total, state) => total + states[state], 0)
  lines.push(`Elements the plan changes: ${changed}`)
  lines.push(`  ${PLAN_ELEMENT_STATES.map((state) => `${state} ${states[state]}`).join(', ')}`)
  const named = (ids: string[]): string => (ids.length > 0 ? ` (${ids.join(', ')})` : '')
  lines.push(
    `Existing elements referenced: ${existing.found} found, ${existing.missing.length} missing${named(existing.missing)}, ${existing.unread.length} not readable${named(existing.unread)}`,
  )

  const compared = properties.match + properties.differ + properties.unknown
  lines.push(`Planned properties compared: ${compared} (match ${properties.match}, differ ${properties.differ}, not checkable ${properties.unknown})`)

  if (notCheckable.length > 0) {
    lines.push('', 'Planned, not checkable:')
    for (const entry of notCheckable) lines.push(`  ${entry.id}: ${entry.properties.join(', ')}`)
  }
  const verification = report.verification
  if (verification?.unreadable) lines.push('', `Verification records not read: ${verification.unreadable}`)
  if (verification && verification.staleSteps.length > 0) {
    lines.push('', `Verified against another plan or revision, so not counted: ${verification.staleSteps.join(', ')}`)
  }
  if (verification?.decisionsUnreadable) lines.push('', `Decision log not read: ${verification.decisionsUnreadable}`)
  if (verification && verification.staleWaivers.length > 0) {
    lines.push('', `Waived against another plan or revision, so not counted: ${verification.staleWaivers.map((waiver) => waiver.elementId).join(', ')}`)
  }
  if (verification && report.summary.states.waived > 0) lines.push('', `Waivers read from ${verification.decisionsFile}`)
  if (report.freshness) lines.push('', ...freshnessLines(report.freshness))
  if (report.approval) lines.push('', approvalLine(report.approval, report.plan.screensFirst === true))
  return lines.join('\n')
}

function approvalLine(standing: PlanApprovalStanding, screensFirst: boolean): string {
  const refusing = `${PLAN_APPROVAL_GATED_COMMANDS.join(', ')} refuse the plan`
  switch (standing.state) {
    case 'approved':
      return `Approved at this hash ${standing.approval.approvedAt}${standing.approval.approvedBy ? ` by ${standing.approval.approvedBy}` : ''}${standing.approval.merged ? ` in pull request #${standing.approval.merged.pull} of ${standing.approval.merged.repository}, merged as ${standing.approval.merged.mergeCommit.slice(0, 12)}` : ''}`
    case 'proposed':
      return `Proposed at this hash ${standing.proposal.proposedAt}, not approved: ${screensFirst ? `plan:next, plan:scaffold and plan:verify work its screens task alone unless it waits for a foundation task, and plan:waive and plan:close refuse the plan,` : refusing} until its pull request is merged with an approving review by someone other than its author and guren plan:approve --from-merge reads it.`
    case 'unapproved':
      return `Not approved at this hash: ${refusing} until guren plan:approve records an approval of it.`
    case 'baseline-removed':
      return `No baseline, but ${standing.approvals} approval(s) recorded beside the plan: ${refusing} until it is stamped and approved again.`
    case 'unreadable':
      return `Approvals not read, so ${refusing}: ${standing.reason}`
  }
}

function freshnessLines(freshness: PlanFreshness): string[] {
  const { summary, elements } = freshness
  const lines = [`Against the approved baseline: ${PLAN_FRESHNESS_VERDICTS.map((verdict) => `${verdict} ${summary[verdict]}`).join(', ')}`]
  for (const element of elements) {
    if (element.verdict !== 'stale') continue
    lines.push(`  stale  ${element.id}: ${element.reason}`)
    if (element.affects && element.affects.length > 0) lines.push(`         named by ${element.affects.join(', ')}`)
  }
  for (const verdict of ['unstamped', 'unjudged'] as const) {
    const ids = elements.filter((element) => element.verdict === verdict).map((element) => element.id)
    if (ids.length > 0) lines.push(`  ${verdict}: ${ids.join(', ')}`)
  }
  return lines
}
