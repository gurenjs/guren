/**
 * Which side effects a behaviour can expect (RFC 0044 §4), the one list the §2 check, the tests step,
 * `plan:verify`, reach and the close remedy share, and which expectation a faked upstream hides.
 */

import type { Plan, PlanDraft, PlanSideEffect } from './schema'

/** What a fake records by class: never a listener, which no faked event runs, nor a mail, whose class `fakeMail()` never sees. */
export const EXPECTABLE_SIDE_EFFECTS: ReadonlySet<PlanSideEffect['kind']> = new Set(['event', 'job', 'notification'])

/**
 * The event or job `expected` also holds that `effect` is sent behind, read up its `triggeredBy`: a test
 * faking it runs no listener of the event and never runs the job, so nothing there sends `effect`.
 */
export function fakedUpstream(plan: Pick<Plan | PlanDraft, 'sideEffects'>, effect: PlanSideEffect, expected: ReadonlySet<string>): PlanSideEffect | undefined {
  const byId = new Map(plan.sideEffects.map((candidate) => [candidate.id, candidate]))
  const seen = new Set<string>([effect.id])
  const pending = [...(effect.triggeredBy ?? [])]
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    const trigger = byId.get(id)
    if (seen.has(id) || trigger === undefined) continue
    seen.add(id)
    if (expected.has(id) && (trigger.kind === 'event' || trigger.kind === 'job')) return trigger
    pending.push(...(trigger.triggeredBy ?? []))
  }
  return undefined
}
