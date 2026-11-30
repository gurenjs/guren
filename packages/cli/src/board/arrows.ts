/**
 * A board's arrows read against the event flow (RFC 0044 §3), pure. An arrow is judged when the
 * pair of kinds is one the flow can show and both its notes link something the application has;
 * the flow is `detail.eventFlow`, the reading `board:status` already makes, so a report holds one
 * reading of the application. Advisory, as the note states are.
 */

import { moduleNameFromRelPath } from '../discovery'
import type { EventFlow } from '../event-flow'
import { callDoubt, findCause, findPairing, isFlowClass, pairingDoubt, type FlowClass, type FlowEnd, type FlowSentKind } from '../event-flow-match'
import { isUnreadable, type PlanAppState, type PlanAppUnreadable } from '../plan/app-state'
import { withoutSourceTwins } from '../source-class-identities'
import type { BoardArrow, BoardLink, BoardNote } from './schema'

export const BOARD_ARROW_STATES = ['present', 'missing', 'unknown', 'unjudged'] as const
export type BoardArrowState = (typeof BOARD_ARROW_STATES)[number]

export interface BoardArrowStatus {
  from: string
  to: string
  state: BoardArrowState
  /** The listener an `event → job, mail, notification` arrow runs through; only on `present`. */
  through?: string
  /** Why the arrow was not judged, or why no reading settled it. */
  reason?: string
}

const CAUSES: ReadonlySet<BoardLink['kind']> = new Set(['action', 'route', 'job', 'listener'])

/** The pairs of link kinds the RFC's table holds; any other arrow is `unjudged` whatever the app. */
function judgedPair(from: BoardLink['kind'], to: BoardLink['kind']): boolean {
  if (CAUSES.has(from)) return to === 'event' || to === 'job' || to === 'mail' || to === 'notification'
  if (from === 'event') return to === 'listener' || to === 'job' || to === 'mail' || to === 'notification'
  return false
}

/** The link resolved, `absent` where the app has no such element, or why the section could not say. */
function resolve(link: BoardLink, app: PlanAppState): FlowEnd | 'absent' | { unread: string } {
  const detail = app.detail!
  if (link.kind === 'action') {
    if (isUnreadable(app.actions)) return { unread: app.actions.unreadable }
    const module = link.module ?? null
    return app.actions.some((entry) => entry.name === link.name && entry.module === module) ? { kind: 'action', action: link.name, module } : 'absent'
  }
  if (link.kind === 'route') {
    if (isUnreadable(detail.routes)) return { unread: detail.routes.unreadable }
    const route = detail.routes.find((entry) => entry.name === link.name)
    if (route?.action !== undefined) {
      // The route's module is its registrar's; the action's own is the one class of that name the app has.
      const named = isUnreadable(app.actions) ? [] : app.actions.filter((entry) => entry.name === route.action)
      return { kind: 'action', action: route.action, ...(named.length === 1 ? { module: named[0]!.module } : {}) }
    }
    if (route) return 'absent'
    return detail.routesIncomplete ? { unread: detail.routesIncomplete } : 'absent'
  }
  if (link.kind === 'model' || link.kind === 'page') return 'absent'
  const section = detail.sideEffects[link.kind]
  if (isUnreadable(section)) return { unread: section.unreadable }
  // The source ahead of its emitted twin, as the reader scans it, so a link binds the class the flow read.
  const found = withoutSourceTwins(section).kept.find((entry) => entry.className === link.name && entry.module === (link.module ?? null))
  return found ? { kind: link.kind, className: found.className, module: found.module, file: found.file } : 'absent'
}

/** Why an event's listeners may be more than the flow paired: `pairingDoubt()`, or a listener's own doubt. */
function uncertainListeners(flow: EventFlow, event: FlowClass, also?: (listener: FlowClass) => string | undefined): string | undefined {
  const doubt = pairingDoubt(flow)
  if (doubt) return doubt
  for (const listen of flow.listens.filter((entry) => isFlowClass(entry.event, event))) {
    const why = also?.(listenerOf(listen.listener.className, listen.listener.file))
    if (why) return why
  }
  return undefined
}

function listenerOf(className: string, file: string): FlowClass {
  return { kind: 'listener', className, module: moduleNameFromRelPath(file), file }
}

function judge(flow: EventFlow, source: FlowEnd, target: FlowClass): Pick<BoardArrowStatus, 'state' | 'through' | 'reason'> {
  const unknownOr = (why: string | undefined): Pick<BoardArrowStatus, 'state' | 'reason'> => (why ? { state: 'unknown', reason: why } : { state: 'missing' })
  if (source.kind === 'event') {
    if (target.kind === 'listener') return findPairing(flow, target, source) ? { state: 'present' } : unknownOr(uncertainListeners(flow, source))
    const sent = target as FlowClass & { kind: FlowSentKind }
    for (const listen of flow.listens.filter((entry) => isFlowClass(entry.event, source))) {
      if (findCause(flow, listenerOf(listen.listener.className, listen.listener.file), sent)) return { state: 'present', through: listen.listener.className }
    }
    return unknownOr(uncertainListeners(flow, source, (listener) => callDoubt(flow, listener)))
  }
  if (findCause(flow, source, target as FlowClass & { kind: FlowSentKind })) return { state: 'present' }
  return unknownOr(callDoubt(flow, source))
}

/** Every arrow of the board, in its order, judged against the flow the application was read with. */
export function judgeBoardArrows(arrows: readonly BoardArrow[], notes: readonly BoardNote[], app: PlanAppState | PlanAppUnreadable): BoardArrowStatus[] {
  const byId = new Map(notes.map((note) => [note.id, note]))
  const unreadApp = 'unreadable' in app ? app.unreadable
    : app.detail?.eventFlow === undefined ? 'the application was read without its event flow'
      : 'unreadable' in app.detail.eventFlow ? app.detail.eventFlow.unreadable : undefined
  return arrows.map((arrow): BoardArrowStatus => {
    const ends = { from: arrow.from, to: arrow.to }
    const from = byId.get(arrow.from)?.link
    const to = byId.get(arrow.to)?.link
    if (!from || !to) return { ...ends, state: 'unjudged', reason: 'a note it joins has no link' }
    if (!judgedPair(from.kind, to.kind)) return { ...ends, state: 'unjudged', reason: `the flow shows no ${from.kind} → ${to.kind} arrow` }
    if ('unreadable' in app || !app.detail) return { ...ends, state: 'unknown', reason: unreadApp ?? 'the application could not be read' }
    // An end the app is known not to have leaves the arrow out of judgement before any doubt counts.
    const source = resolve(from, app)
    const target = resolve(to, app)
    if (source === 'absent' || target === 'absent') return { ...ends, state: 'unjudged', reason: 'a note it joins links nothing the application has yet' }
    for (const end of [source, target]) if ('unread' in end) return { ...ends, state: 'unknown', reason: end.unread }
    if (unreadApp !== undefined) return { ...ends, state: 'unknown', reason: unreadApp }
    return { ...ends, ...judge(app.detail.eventFlow as EventFlow, source as FlowEnd, target as FlowClass) }
  })
}
