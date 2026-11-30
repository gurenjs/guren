/**
 * Which side effects a behaviour can expect (RFC 0044 §4), the one list the §2 check, the tests step,
 * `plan:verify`, reach and the close remedy share, and which expectation a faked upstream hides.
 */

import type { Plan, PlanDraft, PlanSideEffect } from './schema'

/** What a fake records by class: never a listener, which no faked event runs, nor a mail, whose class `fakeMail()` never sees. */
export const EXPECTABLE_SIDE_EFFECTS: ReadonlySet<PlanSideEffect['kind']> = new Set(['event', 'job', 'notification'])

/** The kinds whose fake runs nothing downstream: a faked event manager runs no listener, a faked queue no job. */
export type FakedKind = 'event' | 'job'

/** What the fakes a behaviour's test binds keep from running: one per kind it expects, whatever the class. */
export function fakedKinds(plan: Pick<Plan | PlanDraft, 'sideEffects'>, expected: Iterable<string>): Set<FakedKind> {
  const ids = new Set(expected)
  return new Set(plan.sideEffects.filter((effect) => ids.has(effect.id)).flatMap((effect): FakedKind[] => (effect.kind === 'event' || effect.kind === 'job' ? [effect.kind] : [])))
}

/**
 * The event or job of a `faked` kind that `effect` is sent behind, read up its `triggeredBy`: the fake is
 * service-wide, so it runs no listener of any event, or no job, and nothing there sends `effect`.
 */
export function fakedUpstream(plan: Pick<Plan | PlanDraft, 'sideEffects'>, effect: PlanSideEffect, faked: ReadonlySet<FakedKind>): PlanSideEffect | undefined {
  const byId = new Map(plan.sideEffects.map((candidate) => [candidate.id, candidate]))
  const seen = new Set<string>([effect.id])
  const pending = [...(effect.triggeredBy ?? [])]
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    const trigger = byId.get(id)
    if (seen.has(id) || trigger === undefined) continue
    seen.add(id)
    if ((trigger.kind === 'event' || trigger.kind === 'job') && faked.has(trigger.kind)) return trigger
    pending.push(...(trigger.triggeredBy ?? []))
  }
  return undefined
}

/** The side effects the behaviours `acceptanceIds` expect to happen, which a `tests` run holds them to asserting. */
export function assertedSideEffectIds(plan: Pick<Plan | PlanDraft, 'tasks'>, acceptanceIds: Iterable<string>): string[] {
  const wanted = new Set(acceptanceIds)
  const behaviours = plan.tasks.flatMap((task) => task.acceptance).filter((behaviour) => wanted.has(behaviour.id))
  return [...new Set(behaviours.flatMap((behaviour) => (behaviour.expect.sideEffects ?? []).filter((entry) => entry.times !== 0).map((entry) => entry.element)))].sort()
}

/** Where a side effect's class lives, app-relative and without an extension: what a test's import of it resolves to. */
export function sideEffectClassPath(effect: PlanSideEffect, directory: string): string {
  return `${effect.module === undefined ? '' : `modules/${effect.module}/`}${directory}/${effect.name}`
}
