import type { StepEvidenceRoute } from '../dev-center-evidence'
import type { PlanDecision } from '../dev-center-links'
import type { DocsViewerOpenPlan, DocsViewerStepState } from '../docs-viewer-plans'
import type { RuntimeErrorResult } from '../runtime-errors'

export type DevCenterPlan = DocsViewerOpenPlan

/** `person`: nothing moves until someone reads the plan and decides. `agent`: the loop can continue on its own. */
export interface PlanAttention {
  who: 'person' | 'agent'
  /** The decision it waits on, which the inbox groups by (RFC 0040 §12). */
  reason: 'unreadable' | 'review' | 'stalled' | 'close' | 'progress'
  title: string
  detail: string
}

/** The docs viewer's step colours (`.state-*` in docs-viewer-page/index.html), so a step reads alike in both. */
export const STEP_TONE: Record<DocsViewerStepState, 'ok' | 'warn' | 'danger' | 'muted'> = {
  verified: 'ok',
  drifted: 'warn',
  incomplete: 'warn',
  blocked: 'warn',
  'waiver-withdrawn': 'warn',
  failed: 'danger',
  outdated: 'muted',
  'not-run': 'muted',
}

/** Read from the overview alone: a held step needs the application read, which only `plan:next` does. */
export function planAttention(plan: DevCenterPlan): PlanAttention {
  if (plan.standing === 'unreadable' || plan.standing === 'baseline-removed') {
    return { who: 'person', reason: 'unreadable', title: 'Cannot be judged', detail: plan.reason ?? 'The plan or its approvals would not read.' }
  }
  if ((plan.standing === 'draft' || plan.standing === 'unapproved') && plan.feedback?.current) {
    return { who: 'person', reason: 'review', title: 'Review saved', detail: 'Tell the agent to revise the plan from your review, or approve it with plan:approve once it says what you mean to build.' }
  }
  if (plan.standing === 'draft') {
    return { who: 'person', reason: 'review', title: 'Review and approve', detail: 'A draft. Review it here, answer its open questions, and approve it with plan:approve.' }
  }
  if (plan.standing === 'proposed') {
    return { who: 'person', reason: 'review', title: 'Approve its pull request', detail: 'Proposed for approval by merging: review and approve the pull request that carries it (someone other than its author), merge it, then the agent runs plan:approve --from-merge.' }
  }
  if (plan.standing === 'unapproved') {
    return { who: 'person', reason: 'review', title: 'Approve the edited plan', detail: 'Edited after it was approved, so plan:next refuses it until it is approved again.' }
  }
  if (plan.unreadable?.length) {
    return { who: 'person', reason: 'unreadable', title: 'Records would not read', detail: 'The step outcomes and waivers below may be incomplete until the files named under Records read again.' }
  }
  const stalled = plan.steps.find((step) => step.stall)
  if (stalled?.stall) {
    return { who: 'person', reason: 'stalled', title: `Stalled on ${stalled.id}`, detail: `${stalled.stall.reason} Fix the environment, revise the plan, or waive the element with plan:waive.` }
  }
  // plan:next hands out nothing for a plan that derives no steps, and the overview's next command is plan:close.
  if (plan.steps.length === 0) {
    return { who: 'person', reason: 'close', title: 'Nothing to implement', detail: 'The plan derives no steps. Close it with plan:close, or revise it.' }
  }
  const unverified = plan.steps.find((step) => step.state !== 'verified')
  if (!unverified) {
    return { who: 'person', reason: 'close', title: 'Ready to close', detail: 'Every step is verified. Read the work, then close the plan with plan:close.' }
  }
  const active = plan.steps.find((step) => step.active)
  return { who: 'agent', reason: 'progress', title: 'In progress', detail: active ? `Marked by plan:next: ${active.id}.` : `Next unverified step: ${unverified.id}.` }
}

/**
 * The decision the attention card names, which the page checks with a dry run and copies (RFC 0030 §8).
 * A waiver is offered on the stalled step instead, where its elements are listed.
 */
export function attentionDecision(plan: DevCenterPlan): Exclude<PlanDecision, 'waive'> | undefined {
  if (plan.standing === 'draft' || plan.standing === 'unapproved') return 'approve'
  if (plan.standing !== 'approved' || plan.unreadable?.length || plan.steps.some((step) => step.stall)) return undefined
  return plan.steps.every((step) => step.state === 'verified') ? 'close' : undefined
}

export function verifiedCount(plan: DevCenterPlan): number {
  return plan.steps.filter((step) => step.state === 'verified').length
}

/** Each plan with its attention, the ones waiting on a person first, each group in the overview's order. */
export function sortPlans(plans: DevCenterPlan[]): Array<{ plan: DevCenterPlan; attention: PlanAttention }> {
  const judged = plans.map((plan) => ({ plan, attention: planAttention(plan) }))
  return [...judged.filter(({ attention }) => attention.who === 'person'), ...judged.filter(({ attention }) => attention.who === 'agent')]
}

/** Steps in task order, grouped under the task each belongs to. */
export function stepsByTask(plan: DevCenterPlan): Array<{ task: string; steps: DevCenterPlan['steps'] }> {
  const groups: Array<{ task: string; steps: DevCenterPlan['steps'] }> = []
  for (const step of plan.steps) {
    const last = groups.at(-1)
    if (last?.task === step.task) last.steps.push(step)
    else groups.push({ task: step.task, steps: [step] })
  }
  return groups
}

type RuntimeErrorEvent = Extract<RuntimeErrorResult, { status: 'available' }>['events'][number]

/**
 * The retained events a step's routes account for: the event's registered route has a step route's
 * method and path. An event with no route, or an ambiguous one, is never attributed.
 */
export function stepRuntimeErrors(routes: readonly StepEvidenceRoute[], events: readonly RuntimeErrorEvent[]): RuntimeErrorEvent[] {
  return events.filter((event) => event.correlation === 'matched' && event.route
    && routes.some((route) => route.method === event.route!.method && route.path === event.route!.pattern))
}
