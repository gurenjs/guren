/**
 * A board's arrows read against the event flow (RFC 0044 §3), pure. An arrow is judged when the
 * pair of kinds is one the flow can show and both its notes link something the application has;
 * the flow is `detail.eventFlow`, the reading `board:status` already makes, so a report holds one
 * reading of the application. Advisory, as the note states are.
 */

import { classNameFromPath, moduleNameFromRelPath } from '../discovery'
import type { EventFlow, EventFlowForm, EventFlowOwner } from '../event-flow'
import { isUnreadable, type PlanAppState, type PlanAppUnreadable } from '../plan/app-state'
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

type SideEffectKind = 'event' | 'listener' | 'job' | 'mail' | 'notification'
type SentKind = Exclude<SideEffectKind, 'listener'>
const SENT: Record<SentKind, readonly EventFlowForm[]> = {
  event: ['emit', 'broadcast'],
  job: ['dispatch', 'schedule'],
  mail: ['send'],
  notification: ['send'],
}
const CAUSES: ReadonlySet<BoardLink['kind']> = new Set(['action', 'route', 'job', 'listener'])

/** The pairs of link kinds the RFC's table holds; any other arrow is `unjudged` whatever the app. */
function judgedPair(from: BoardLink['kind'], to: BoardLink['kind']): boolean {
  if (CAUSES.has(from)) return to === 'event' || to === 'job' || to === 'mail' || to === 'notification'
  if (from === 'event') return to === 'listener' || to === 'job' || to === 'mail' || to === 'notification'
  return false
}

/** A note's link as the application holds it: the action a route runs, the file of a side-effect class. */
type Resolved =
  | { kind: 'action'; action: string; module: string | null }
  | { kind: SideEffectKind; file: string; className: string }

/** The link resolved, `absent` where the app has no such element, or why the section could not say. */
function resolve(link: BoardLink, app: PlanAppState): Resolved | 'absent' | { unread: string } {
  const detail = app.detail!
  if (link.kind === 'action') {
    if (isUnreadable(app.actions)) return { unread: app.actions.unreadable }
    const module = link.module ?? null
    return app.actions.some((entry) => entry.name === link.name && entry.module === module) ? { kind: 'action', action: link.name, module } : 'absent'
  }
  if (link.kind === 'route') {
    if (isUnreadable(detail.routes)) return { unread: detail.routes.unreadable }
    const route = detail.routes.find((entry) => entry.name === link.name)
    if (route?.action !== undefined) return { kind: 'action', action: route.action, module: route.module }
    if (route) return 'absent'
    return detail.routesIncomplete ? { unread: detail.routesIncomplete } : 'absent'
  }
  if (link.kind === 'model' || link.kind === 'page') return 'absent'
  const section = detail.sideEffects[link.kind]
  if (isUnreadable(section)) return { unread: section.unreadable }
  const found = section.find((entry) => entry.className === link.name && entry.module === (link.module ?? null))
  return found ? { kind: link.kind, file: found.file, className: found.className } : 'absent'
}

function isOwner(owner: EventFlowOwner, source: Resolved): boolean {
  if (source.kind === 'action') {
    return owner.kind === 'controller' && `${owner.className}.${owner.member}` === source.action && moduleNameFromRelPath(owner.file) === source.module
  }
  return (source.kind === 'job' || source.kind === 'listener') && owner.kind === source.kind && owner.file === source.file
}

/** Why a missing arrow from `source` cannot be ruled out: an unread call there, or its file unparsed. */
function uncertain(flow: EventFlow, source: Resolved): string | undefined {
  const unread = flow.unread.find((entry) => isOwner(entry.owner, source))
  if (unread) return `a ${unread.form} call in ${unread.file} could not be followed to a class`
  // A call is owned by the file it sits in, so only the source's own file can hide one.
  const unparsed = source.kind === 'action'
    ? flow.unparsed.find((file) => classNameFromPath(file) === source.action.split('.')[0])
    : flow.unparsed.find((file) => file === source.file)
  return unparsed ? `${unparsed} did not parse` : undefined
}

/** Why an event's listeners may be more than the flow paired: a registration it could not read, or a listener's own doubt. */
function uncertainListeners(flow: EventFlow, event: Extract<Resolved, { file: string }>, also?: (listener: Resolved) => string | undefined): string | undefined {
  const registration = flow.unread.find((entry) => entry.form === 'listen')
  if (registration) return `a listener registration in ${registration.file} could not be followed to its event`
  for (const listen of flow.listens.filter((entry) => entry.event.file === event.file)) {
    const why = also?.({ kind: 'listener', file: listen.listener.file, className: listen.listener.className })
    if (why) return why
  }
  return undefined
}

function sends(flow: EventFlow, source: Resolved, target: SentKind, file: string): boolean {
  return flow.sites.some((site) => SENT[target].includes(site.form) && site.target.file === file && isOwner(site.owner, source))
}

function judge(flow: EventFlow, source: Resolved, target: Extract<Resolved, { file: string }>): Pick<BoardArrowStatus, 'state' | 'through' | 'reason'> {
  const unknownOr = (why: string | undefined): Pick<BoardArrowStatus, 'state' | 'reason'> => (why ? { state: 'unknown', reason: why } : { state: 'missing' })
  if (source.kind === 'event') {
    if (target.kind === 'listener') {
      const paired = flow.listens.some((listen) => listen.event.file === source.file && listen.listener.file === target.file)
      return paired ? { state: 'present' } : unknownOr(uncertainListeners(flow, source))
    }
    const sentKind = target.kind as SentKind
    for (const listen of flow.listens.filter((entry) => entry.event.file === source.file)) {
      const listener: Resolved = { kind: 'listener', file: listen.listener.file, className: listen.listener.className }
      if (sends(flow, listener, sentKind, target.file)) return { state: 'present', through: listen.listener.className }
    }
    return unknownOr(uncertainListeners(flow, source, (listener) => uncertain(flow, listener)))
  }
  if (sends(flow, source, target.kind as SentKind, target.file)) return { state: 'present' }
  return unknownOr(uncertain(flow, source))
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
    if (unreadApp !== undefined || 'unreadable' in app) return { ...ends, state: 'unknown', reason: unreadApp ?? 'the application could not be read' }
    const flow = app.detail!.eventFlow as EventFlow
    const source = resolve(from, app)
    const target = resolve(to, app)
    for (const end of [source, target]) if (typeof end === 'object' && 'unread' in end) return { ...ends, state: 'unknown', reason: end.unread }
    if (source === 'absent' || target === 'absent') return { ...ends, state: 'unjudged', reason: 'a note it joins links nothing the application has yet' }
    return { ...ends, ...judge(flow, source as Resolved, target as Extract<Resolved, { file: string }>) }
  })
}
