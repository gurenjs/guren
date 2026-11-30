/**
 * A side effect's planned triggers read against the event-flow reader (RFC 0044 §4), pure: each
 * id in `triggeredBy` is a property that matches where `detail.eventFlow` has a site of the form
 * the side effect takes from that action or class to this one, or, for a listener, a pairing with
 * its event, read through `event-flow-match.ts` as `board:status` reads an arrow. A match is on
 * existence alone: a call found in the source shows the side effect is wired, never that it runs.
 */

import type { EventFlow } from '../event-flow'
import { callDoubt, findCause, findPairing, pairingDoubt, type FlowClass, type FlowEnd, type FlowSentKind } from '../event-flow-match'
import type { PlanAppUnreadable } from './app-state'
import { differ, existenceMatch, unknown, type PlanPropertyStatus } from './property-status'
import type { PlanDraft, PlanSideEffect } from './schema'

/** What each kind's call is called in a note, and in a scaffolded action's comment. */
export const TRIGGER_VERB: Record<PlanSideEffect['kind'], string> = { event: 'emits', job: 'dispatches', listener: 'handles', mail: 'sends', notification: 'sends' }

export interface TriggerReading {
  properties: PlanPropertyStatus[]
  /** The files holding a matched site or pairing: removing the call unwires the side effect. */
  files: string[]
  /** Why the triggers do not yet show it wired: a trigger with no site, or one the reader could not settle. */
  missing: Array<{ property: PlanPropertyStatus; note: string }>
}

/** A trigger as the code names it once the plan is done: an action's `Class.action`, a class's name. */
function resolveTrigger(plan: PlanDraft, id: string): FlowEnd | undefined {
  for (const controller of plan.controllers) {
    const action = controller.actions.find((candidate) => candidate.id === id)
    if (action) return { kind: 'action', action: `${controller.className}.${action.name}`, module: controller.module ?? null }
  }
  const effect = plan.sideEffects.find((candidate) => candidate.id === id)
  return effect ? { kind: effect.kind, className: effect.name, module: effect.module ?? null } : undefined
}

const nameOf = (end: FlowEnd): string => (end.kind === 'action' ? end.action : end.className)

/** `triggeredBy` read against `flow`; `undefined` when the side effect plans none. */
export function readTriggers(plan: PlanDraft, effect: PlanSideEffect, flow: EventFlow | PlanAppUnreadable | undefined): TriggerReading | undefined {
  if (effect.triggeredBy === undefined) return undefined
  const self: FlowClass = { kind: effect.kind, className: effect.name, module: effect.module ?? null }
  const reading: TriggerReading = { properties: [], files: [], missing: [] }
  for (const id of effect.triggeredBy) {
    const property = `triggeredBy ${id}`
    const trigger = resolveTrigger(plan, id)
    const settle = (status: PlanPropertyStatus, note?: string): void => {
      reading.properties.push(status)
      if (note !== undefined) reading.missing.push({ property: status, note })
    }
    if (trigger === undefined) {
      settle(unknown(property, id, 'the plan declares no action or side effect of that id'), `${id} names nothing the plan declares`)
      continue
    }
    const planned = nameOf(trigger)
    if (flow === undefined || 'unreadable' in flow) {
      const why = flow === undefined ? 'the event flow was not read' : `the event flow could not be read (${flow.unreadable})`
      settle(unknown(property, planned, why), why)
      continue
    }
    if (effect.kind === 'listener') {
      const pairing = trigger.kind === 'event' ? findPairing(flow, self, trigger) : undefined
      if (pairing) {
        reading.files.push(pairing.file)
        settle(existenceMatch(property, planned))
        continue
      }
      const why = pairingDoubt(flow)
      if (why) settle(unknown(property, planned, why), why)
      else settle(differ(property, planned, 'not paired'), `${effect.name} does not handle ${planned} (no static event or on() handler pairs them)`)
      continue
    }
    const site = findCause(flow, trigger, self as FlowClass & { kind: FlowSentKind })
    if (site) {
      reading.files.push(site.file)
      settle(existenceMatch(property, planned))
      continue
    }
    const why = callDoubt(flow, trigger)
    if (why) settle(unknown(property, planned, why), why)
    else {
      // A call in a helper method or a service is read as that member's, never the action's.
      const where = trigger.kind === 'action' ? `${planned} itself` : planned
      settle(differ(property, planned, 'no call'), `nothing in ${where} ${TRIGGER_VERB[effect.kind]} ${effect.name}`)
    }
  }
  reading.files = [...new Set(reading.files)].sort()
  return reading
}
