/**
 * A board's arrows read against the event flow (RFC 0044 §3), pure. An arrow is judged when both
 * its notes carry a link the application has and the pair of kinds is one the flow can show; the
 * flow is `detail.eventFlow`, the reading `board:status` already makes, so a report holds one
 * reading of the application. Advisory, as the note states are.
 */

import type { EventFlow, EventFlowForm, EventFlowOwner } from '../event-flow'
import type { PlanAppDetail } from '../plan/app-detail'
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
const SENT: Record<Exclude<SideEffectKind, 'listener'>, readonly EventFlowForm[]> = {
  event: ['emit', 'broadcast'],
  job: ['dispatch', 'schedule'],
  mail: ['send'],
  notification: ['send'],
}

/** A note's link as the application holds it: the file of a side-effect class, the action a route runs. */
type Resolved =
  | { kind: 'action'; action: string; module: string | null }
  | { kind: SideEffectKind; file: string; className: string }

function resolve(link: BoardLink, detail: PlanAppDetail): Resolved | undefined {
  if (link.kind === 'action') return { kind: 'action', action: link.name, module: link.module ?? null }
  if (link.kind === 'route') {
    if (isUnreadable(detail.routes)) return undefined
    const action = detail.routes.find((route) => route.name === link.name)?.action
    return action === undefined ? undefined : { kind: 'action', action, module: null }
  }
  if (link.kind === 'model' || link.kind === 'page') return undefined
  const section = detail.sideEffects[link.kind]
  if (isUnreadable(section)) return undefined
  const found = section.find((entry) => entry.className === link.name && entry.module === (link.module ?? null))
  return found ? { kind: link.kind, file: found.file, className: found.className } : undefined
}

function isOwner(owner: EventFlowOwner, source: Resolved): boolean {
  if (source.kind === 'action') return owner.kind === 'controller' && `${owner.className}.${owner.member}` === source.action
  return (source.kind === 'job' || source.kind === 'listener') && owner.kind === source.kind && owner.file === source.file
}

/** Whether an unread call or an unparsed file could be the arrow: a call in the source the reader could not follow. */
function uncertain(flow: EventFlow, source: Resolved): string | undefined {
  const unread = flow.unread.find((entry) => isOwner(entry.owner, source))
  if (unread) return `a ${unread.form} call in ${unread.file} could not be followed to a class`
  if (flow.unparsed.length > 0 && source.kind !== 'action' && flow.unparsed.includes(source.file)) return `${source.file} did not parse`
  if (flow.unparsed.length > 0 && source.kind === 'action') return `${flow.unparsed.join(', ')} did not parse`
  return undefined
}

function sends(flow: EventFlow, source: Resolved, target: Extract<Resolved, { file: string }>): boolean {
  if (target.kind === 'listener') return false
  const forms = SENT[target.kind]
  return flow.sites.some((site) => forms.includes(site.form) && site.target.file === target.file && isOwner(site.owner, source))
}

function judge(flow: EventFlow, source: Resolved, target: Resolved): Pick<BoardArrowStatus, 'state' | 'through' | 'reason'> {
  if (target.kind === 'action') return { state: 'unjudged', reason: 'the flow shows no arrow into an action' }
  if (source.kind === 'event') {
    if (target.kind === 'listener') {
      const paired = flow.listens.some((listen) => listen.event.file === source.file && listen.listener.file === target.file)
      return paired ? { state: 'present' } : { state: 'missing' }
    }
    // Through a listener of the event that dispatches or sends it.
    for (const listen of flow.listens.filter((entry) => entry.event.file === source.file)) {
      const listener: Resolved = { kind: 'listener', file: listen.listener.file, className: listen.listener.className }
      if (sends(flow, listener, target)) return { state: 'present', through: listen.listener.className }
    }
    const listener = flow.listens.find((entry) => entry.event.file === source.file)
    const why = listener ? uncertain(flow, { kind: 'listener', file: listener.listener.file, className: listener.listener.className }) : undefined
    return why ? { state: 'unknown', reason: why } : { state: 'missing' }
  }
  if (source.kind === 'mail' || source.kind === 'notification') return { state: 'unjudged', reason: `a ${source.kind} sends nothing the flow reads` }
  if (target.kind === 'listener') return { state: 'unjudged', reason: 'a listener is reached through its event' }
  if (sends(flow, source, target)) return { state: 'present' }
  const why = uncertain(flow, source)
  return why ? { state: 'unknown', reason: why } : { state: 'missing' }
}

/** Every arrow of the board, in its order, judged against the flow the application was read with. */
export function judgeBoardArrows(arrows: readonly BoardArrow[], notes: readonly BoardNote[], app: PlanAppState | PlanAppUnreadable): BoardArrowStatus[] {
  const byId = new Map(notes.map((note) => [note.id, note]))
  const flowReading: EventFlow | string = 'unreadable' in app
    ? app.unreadable
    : app.detail?.eventFlow === undefined ? 'the application was read without its event flow'
      : 'unreadable' in app.detail.eventFlow ? app.detail.eventFlow.unreadable : app.detail.eventFlow
  return arrows.map((arrow): BoardArrowStatus => {
    const ends = { from: arrow.from, to: arrow.to }
    const from = byId.get(arrow.from)?.link
    const to = byId.get(arrow.to)?.link
    if (!from || !to) return { ...ends, state: 'unjudged', reason: 'a note it joins has no link' }
    if (typeof flowReading === 'string' || 'unreadable' in app || !app.detail) return { ...ends, state: 'unknown', reason: typeof flowReading === 'string' ? flowReading : 'the application could not be read' }
    const source = resolve(from, app.detail)
    const target = resolve(to, app.detail)
    if (!source || !target) return { ...ends, state: 'unjudged', reason: 'a note it joins links nothing the application has that the flow can show' }
    return { ...ends, ...judge(flowReading, source, target) }
  })
}
