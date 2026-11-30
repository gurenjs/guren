/**
 * The one rule for why an element `plan:close` refuses is held and what moves it (RFC 0030 §7),
 * which `plan:close` prints and `plan:next` lists once every step is verified. Pure: the steps
 * come from the task derivation.
 */

import type { Plan, PlanDraft } from './schema'
import { awaitsVerification, type PlanElementState, type PlanElementStatus } from './status'
import { listPlanSteps, type PlanTaskDerivation } from './tasks'
import { behaviourCanReach, behaviourCarriers, planElementsWithoutBehaviour } from './reach'
import { cannotFingerprint, restsOnReach } from './verification'

interface BlockerContext {
  planArgument: string
  /** The step that verifies each element. */
  owners: Map<string, string>
  /** The steps whose behaviours reach each element, which is what lifts one `restsOnReach()` holds for. */
  carriers: Map<string, string[]>
  /** The elements a behaviour added to the plan could reach (`behaviourCanReach()`). */
  reachable: Set<string>
  /** `planElementsWithoutBehaviour()`: what an approval accepts as complete on its step's run alone. */
  withoutBehaviour: Set<string>
  /** What the approval of the plan's current hash accepted; `undefined` where none stands. */
  accepted: ReadonlySet<string> | undefined
  /** The side effects a behaviour can expect, by id: an event, job or notification, which a fake asserts by class. */
  expectable: ReadonlyMap<string, string>
}

export interface CloseBlocker {
  id: string
  state: PlanElementState
  /** The hold's note, or for no hold or an `incomplete` one the reader's reason or last note; absent when none says. */
  holds?: string
  /** The command that moves it. */
  moves: string
}

/**
 * Each element `plan:close` refuses, with what holds it and the command that moves it. `accepted`
 * is `approvedAcceptance()` of the standing the overlay judged through.
 */
export function describeCloseBlockers(
  plan: PlanDraft | Plan,
  derivation: PlanTaskDerivation,
  elements: ReadonlyArray<PlanElementStatus<PlanElementState>>,
  planArgument: string,
  accepted?: ReadonlySet<string>,
): CloseBlocker[] {
  const context: BlockerContext = {
    planArgument,
    owners: new Map(),
    carriers: behaviourCarriers(plan, derivation),
    reachable: behaviourCanReach(plan),
    withoutBehaviour: new Set(planElementsWithoutBehaviour(plan).map((entry) => entry.id)),
    accepted,
    expectable: new Map(plan.sideEffects.filter((effect) => EXPECTABLE.has(effect.kind)).map((effect) => [effect.id, effect.name])),
  }
  for (const { step } of listPlanSteps(derivation)) for (const id of step.elementIds) context.owners.set(id, step.id)
  return elements.map((element) => {
    const hold = element.hold
    const said = element.notes.filter((note) => note !== hold?.note).at(-1)
    const why = hold && hold.kind !== 'incomplete' ? hold.note : (element.reason ?? said)
    return { id: element.id, state: element.state, ...(why ? { holds: why.replace(/\.$/u, '') } : {}), moves: closeRemedy(element, context) }
  })
}

const EXPECTABLE: ReadonlySet<string> = new Set(['event', 'job', 'notification'])

/** The line pair `plan:close` refuses with and `plan:next` lists. */
export function formatCloseBlocker(blocker: CloseBlocker): string {
  return `  ${blocker.id}: ${blocker.state}${blocker.holds ? ` (${blocker.holds})` : ''}\n    ${blocker.moves}`
}

/**
 * Mirrors `applyVerification()`'s holds: a run it would not count is never suggested, so an
 * element no step's behaviour reaches and no approval accepted, or one with nothing to
 * fingerprint, is sent to plan:waive.
 */
function closeRemedy(element: PlanElementStatus<PlanElementState>, context: BlockerContext): string {
  const owner = context.owners.get(element.id)
  const verify = (step: string): string => `\`bunx guren plan:verify ${context.planArgument} --step ${step}\``
  const waive = `\`bunx guren plan:waive ${context.planArgument} ${element.id} --reason "<why>"\``
  const orWaive = `; or waive it: ${waive}`
  if (owner === undefined) return `No step of the plan verifies it, so no plan:verify run lifts it: waive it with ${waive}`
  if (element.state === 'blocked') return `Fix what keeps it from being read, then run ${verify(owner)}${orWaive}`
  if (element.hold?.kind === 'expired') return `Run ${verify(owner)} again, since that run no longer holds${orWaive}`
  if (!awaitsVerification(element)) {
    const target = element.state === 'planned' ? 'Implement it' : `Change the code until plan:status reports it ${element.completesAt}`
    return `${target}, then run ${verify(owner)}${orWaive}`
  }
  const withoutBehaviour = context.withoutBehaviour.has(element.id)
  // An accepted element needs its step's run and no behaviour: `applyVerification()` lifts it to `accepted`.
  const unmatched = restsOnReach(element) && !(withoutBehaviour && context.accepted?.has(element.id) === true)
  const carriers = context.carriers.get(element.id) ?? []
  const unreached = unmatched && carriers.length === 0
  // RFC 0044 §4: only a behaviour that names it reaches a side effect, so `reachable` never holds for one no behaviour expects.
  const expect = context.expectable.has(element.id)
    ? `Name it in a behaviour's \`expect.sideEffects\` and assert it on its fake in that behaviour's test, then approve the plan again and run plan:verify for the step carrying the behaviour; or `
    : ''
  if (unreached && !context.reachable.has(element.id)) {
    if (withoutBehaviour && context.accepted !== undefined) {
      if (expect) return `${expect}approve the plan again with \`bunx guren plan:approve ${context.planArgument}\`, which accepts it as complete without one, then run ${verify(owner)}${orWaive}`
      return `No planned property of it matched beyond its existence and no behaviour can reach it, and the approval of this hash did not accept it as complete without one: approve the plan again with \`bunx guren plan:approve ${context.planArgument}\`, which records that, then run ${verify(owner)} if plan:status does not report it accepted${orWaive}`
    }
    if (expect) return `${expect}waive it: ${waive}`
    return `No planned property of it matched beyond its existence and no behaviour can reach it, so no plan:verify run lifts it: waive it with ${waive}`
  }
  // Ahead of offering a behaviour: one added to the plan would still leave nothing to fingerprint.
  if (cannotFingerprint(element)) return `plan:verify cannot fingerprint it, so no run lifts it: waive it with ${waive}`
  if (unreached) {
    return `No planned property of it matched beyond its existence and no step's behaviour reaches it, so no plan:verify run lifts it: waive it with ${waive}, or add a behaviour that reaches it and approve the plan again`
  }
  const runs = unmatched && !carriers.includes(owner) ? [carriers[0]!, owner] : [owner]
  return `Run ${runs.map(verify).join(', then ')}${orWaive}`
}
