/**
 * The one rule for reading an edge of the event flow (RFC 0044 §3, §4): which forms cause each
 * kind of side effect, which call an action or a class owns, which listener handles an event, and
 * when a missing edge cannot be ruled out. `board:status` reads a board's arrows and `plan:status`
 * a side effect's `triggeredBy` through it, so the two cannot disagree about one edge.
 */

import { classNameFromPath, moduleNameFromRelPath } from './discovery'
import type { EventFlow, EventFlowForm, EventFlowListen, EventFlowOwner, EventFlowSite, SideEffectTarget } from './event-flow'

export type FlowSideEffectKind = SideEffectTarget['kind']
export type FlowSentKind = Exclude<FlowSideEffectKind, 'listener'>

/** An end of an edge: an action by `Class.action` (any module when `module` is absent), or a class in its module. */
export type FlowEnd =
  | { kind: 'action'; action: string; module?: string | null }
  | FlowClass

export interface FlowClass {
  kind: FlowSideEffectKind
  className: string
  module: string | null
  /** The class's file where the caller resolved one, which tells apart two classes of one name in one root. */
  file?: string
}

/** The forms that cause each kind of side effect a call can cause; a listener is paired, never caused. */
export const CAUSE_FORMS: Record<FlowSentKind, readonly EventFlowForm[]> = {
  event: ['emit', 'broadcast'],
  job: ['dispatch', 'schedule'],
  mail: ['send'],
  notification: ['send'],
}

export function isFlowClass(target: Pick<SideEffectTarget, 'kind' | 'className' | 'file'>, end: FlowClass): boolean {
  if (end.file !== undefined) return target.kind === end.kind && target.file === end.file
  return target.kind === end.kind && target.className === end.className && moduleNameFromRelPath(target.file) === end.module
}

/** Whether `source` holds the call: the action's own member, or a job's or listener's class. */
export function ownsCall(owner: EventFlowOwner, source: FlowEnd): boolean {
  if (source.kind === 'action') {
    return owner.kind === 'controller' && `${owner.className}.${owner.member}` === source.action
      && (source.module === undefined || moduleNameFromRelPath(owner.file) === source.module)
  }
  if (source.kind !== 'job' && source.kind !== 'listener') return false
  return owner.kind === source.kind && isFlowClass({ kind: owner.kind, className: owner.className, file: owner.file }, source)
}

/** The site where `source` causes `target`, if the reader found one. */
export function findCause(flow: EventFlow, source: FlowEnd, target: FlowClass & { kind: FlowSentKind }): EventFlowSite | undefined {
  return flow.sites.find((site) => CAUSE_FORMS[target.kind].includes(site.form) && isFlowClass(site.target, target) && ownsCall(site.owner, source))
}

/** The pairing of `listener` with `event`: its `static event`, or an `on()` handler holding it. */
export function findPairing(flow: EventFlow, listener: FlowClass, event: FlowClass): EventFlowListen | undefined {
  return flow.listens.find((listen) => isFlowClass(listen.listener, listener) && isFlowClass(listen.event, event))
}

/**
 * Whether something registers `listener` for `event`: an `on(event, …)` handler running it, or a
 * use that registers the class by its own `static event` (`events.listen()`, a construction the
 * dispatcher reads) where that names `event`. An `on()` for another event does not count.
 */
export function registeredFor(flow: EventFlow, listener: FlowClass, event: FlowClass): boolean {
  const handlerAt = (file: string, line: number): boolean =>
    flow.listens.some((listen) => listen.via === 'registered' && listen.file === file && listen.line === line && isFlowClass(listen.listener, listener))
  if (flow.listens.some((listen) => listen.via === 'registered' && isFlowClass(listen.listener, listener) && isFlowClass(listen.event, event))) return true
  const declared = flow.listens.some((listen) => listen.via === 'declared' && isFlowClass(listen.listener, listener) && isFlowClass(listen.event, event))
  return declared && flow.sites.some((site) => site.form === 'listen' && site.strength === 'use' && isFlowClass(site.target, listener) && !handlerAt(site.file, site.line))
}

/** Why a missing call from `source` cannot be ruled out: an unread call there, or its own file unparsed. */
export function callDoubt(flow: EventFlow, source: FlowEnd): string | undefined {
  const unread = flow.unread.find((entry) => ownsCall(entry.owner, source))
  if (unread) return `a ${unread.form} call in ${unread.file} could not be followed to a class`
  // A call is owned by the file it sits in, so only the source's own file can hide one.
  const className = source.kind === 'action' ? source.action.split('.')[0] : source.className
  const module = source.module
  const own = source.kind === 'action' ? undefined : source.file
  const unparsed = flow.unparsed.find((file) => (own !== undefined ? file === own : classNameFromPath(file) === className && (module === undefined || moduleNameFromRelPath(file) === module)))
  return unparsed ? `${unparsed} did not parse` : undefined
}

/**
 * Why a missing pairing cannot be ruled out: a registration the reader could not follow to its
 * event, or any file that did not parse, since an `on()` registration may sit in any file.
 */
export function pairingDoubt(flow: EventFlow): string | undefined {
  const registration = flow.unread.find((entry) => entry.form === 'listen')
  if (registration) return `a listener registration in ${registration.file} could not be followed to its event`
  const unparsed = flow.unparsed[0]
  return unparsed ? `${unparsed} did not parse, and a listener registration may sit there` : undefined
}
