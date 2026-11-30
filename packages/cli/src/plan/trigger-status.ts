/**
 * A side effect's planned triggers read against the event-flow reader (RFC 0044 §4), pure: each
 * id in `triggeredBy` is a property that matches where `detail.eventFlow` has a site of the form
 * the side effect takes from that action or class to this one, or, for a listener, a pairing with
 * its event. A match is on existence alone: a call found in the source shows the side effect is
 * wired, never that it runs, so `restsOnReach()` lifts nothing on it.
 */

import { classNameFromPath, moduleNameFromRelPath } from '../discovery'
import type { EventFlow, EventFlowForm, EventFlowOwner, SideEffectTarget } from '../event-flow'
import type { PlanAppUnreadable } from './app-state'
import { differ, existenceMatch, unknown, type PlanPropertyStatus } from './property-status'
import type { PlanDraft, PlanSideEffect } from './schema'

/** The forms that cause each kind of side effect, as `board/arrows.ts` reads a board's arrows. */
const CAUSED_BY: Record<Exclude<PlanSideEffect['kind'], 'listener'>, readonly EventFlowForm[]> = {
  event: ['emit', 'broadcast'],
  job: ['dispatch', 'schedule'],
  mail: ['send'],
  notification: ['send'],
}

/** What each kind's call is called in a property's reading. */
const VERB: Record<PlanSideEffect['kind'], string> = { event: 'emits', job: 'dispatches', listener: 'handles', mail: 'sends', notification: 'sends' }

/** A trigger as the code names it once the plan is done: an action's `Class.action`, a class's name. */
interface Trigger {
  kind: 'action' | PlanSideEffect['kind']
  name: string
  module: string | null
}

export interface TriggerReading {
  properties: PlanPropertyStatus[]
  /** The files holding a matched site or pairing: removing the call unwires the side effect. */
  files: string[]
  /** Why the triggers do not yet show it wired: a trigger with no site, or one the reader could not settle. */
  missing: Array<{ property: PlanPropertyStatus; note: string }>
}

function resolveTrigger(plan: PlanDraft, id: string): Trigger | undefined {
  for (const controller of plan.controllers) {
    const action = controller.actions.find((candidate) => candidate.id === id)
    if (action) return { kind: 'action', name: `${controller.className}.${action.name}`, module: controller.module ?? null }
  }
  const effect = plan.sideEffects.find((candidate) => candidate.id === id)
  return effect ? { kind: effect.kind, name: effect.name, module: effect.module ?? null } : undefined
}

function sameClass(target: Pick<SideEffectTarget, 'kind' | 'className' | 'file'>, kind: string, name: string, module: string | null): boolean {
  return target.kind === kind && target.className === name && moduleNameFromRelPath(target.file) === module
}

function ownedBy(owner: EventFlowOwner, trigger: Trigger): boolean {
  if (trigger.kind === 'action') {
    return owner.kind === 'controller' && `${owner.className}.${owner.member}` === trigger.name && moduleNameFromRelPath(owner.file) === trigger.module
  }
  return (owner.kind === 'job' || owner.kind === 'listener') && owner.kind === trigger.kind && owner.className === trigger.name && moduleNameFromRelPath(owner.file) === trigger.module
}

/** Why a missing site of `trigger` cannot be ruled out: a call there the reader could not follow, or its file unparsed. */
function doubtAt(flow: EventFlow, trigger: Trigger): string | undefined {
  const unread = flow.unread.find((entry) => ownedBy(entry.owner, trigger))
  if (unread) return `a ${unread.form} call in ${unread.file} could not be followed to a class`
  const className = trigger.kind === 'action' ? trigger.name.split('.')[0] : trigger.name
  const unparsed = flow.unparsed.find((file) => classNameFromPath(file) === className && moduleNameFromRelPath(file) === trigger.module)
  return unparsed ? `${unparsed} did not parse` : undefined
}

/** `triggeredBy` read against `flow`; `undefined` when the side effect plans none. */
export function readTriggers(plan: PlanDraft, effect: PlanSideEffect, flow: EventFlow | PlanAppUnreadable | undefined): TriggerReading | undefined {
  if (effect.triggeredBy === undefined) return undefined
  const module = effect.module ?? null
  const reading: TriggerReading = { properties: [], files: [], missing: [] }
  for (const id of effect.triggeredBy) {
    const property = `triggeredBy ${id}`
    const trigger = resolveTrigger(plan, id)
    const planned = trigger?.name ?? id
    const settle = (status: PlanPropertyStatus, note?: string): void => {
      reading.properties.push(status)
      if (note !== undefined) reading.missing.push({ property: status, note })
    }
    if (trigger === undefined) {
      settle(unknown(property, id, 'the plan declares no action or side effect of that id'), `${id} names nothing the plan declares`)
      continue
    }
    if (flow === undefined || 'unreadable' in flow) {
      const why = flow === undefined ? 'the event flow was not read' : `the event flow could not be read (${flow.unreadable})`
      settle(unknown(property, planned, why), why)
      continue
    }
    if (effect.kind === 'listener') {
      const pairing = trigger.kind === 'event'
        ? flow.listens.find((listen) => sameClass(listen.listener, 'listener', effect.name, module) && sameClass(listen.event, 'event', trigger.name, trigger.module))
        : undefined
      if (pairing) {
        reading.files.push(pairing.file)
        settle(existenceMatch(property, planned))
        continue
      }
      // A registration the reader could not follow may be this one, and so may a listener file it could not parse.
      const registration = flow.unread.find((entry) => entry.form === 'listen')
      const unparsed = flow.unparsed.find((file) => classNameFromPath(file) === effect.name && moduleNameFromRelPath(file) === module)
      const why = registration ? `a listener registration in ${registration.file} could not be followed to its event` : unparsed ? `${unparsed} did not parse` : undefined
      if (why) settle(unknown(property, planned, why), why)
      else settle(differ(property, planned, 'not paired'), `${effect.name} is not registered for ${planned}`)
      continue
    }
    const site = flow.sites.find((candidate) => CAUSED_BY[effect.kind as keyof typeof CAUSED_BY].includes(candidate.form) && sameClass(candidate.target, effect.kind, effect.name, module) && ownedBy(candidate.owner, trigger))
    if (site) {
      reading.files.push(site.file)
      settle(existenceMatch(property, planned))
      continue
    }
    const why = doubtAt(flow, trigger)
    if (why) settle(unknown(property, planned, why), why)
    else settle(differ(property, planned, 'no call'), `nothing in ${planned} ${VERB[effect.kind]} ${effect.name}`)
  }
  reading.files = [...new Set(reading.files)].sort()
  return reading
}
