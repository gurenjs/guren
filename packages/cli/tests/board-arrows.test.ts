import { describe, expect, test } from 'bun:test'

import { judgeBoardArrows } from '../src/board/arrows'
import type { Board } from '../src/board/schema'
import type { EventFlow, EventFlowOwner, SideEffectTarget } from '../src/event-flow'
import type { PlanAppDetail } from '../src/plan/app-detail'
import { planAppState } from './plan-fixture'

/** Board arrows against the event flow (RFC 0044 §3), on a flow shaped like `examples/blog`'s. */
const target = (kind: SideEffectTarget['kind'], className: string, dir: string): SideEffectTarget => ({ kind, className, file: `app/${dir}/${className}.ts` })
const POST_CREATED = target('event', 'PostCreated', 'Events')
const POSTS_CHANGED = target('event', 'PostsChanged', 'Events')
const NOTIFY = target('listener', 'NotifyFollowers', 'Listeners')
const PUBLISHED = target('notification', 'PostPublished', 'Notifications')
const PROCESS = target('job', 'ProcessPost', 'Jobs')
const controller = (member: string): EventFlowOwner => ({ kind: 'controller', file: 'app/Http/Controllers/PostController.ts', className: 'PostController', member })
const listener: EventFlowOwner = { kind: 'listener', file: NOTIFY.file, className: NOTIFY.className, member: 'handle' }

const FLOW: EventFlow = {
  sites: [
    { form: 'emit', strength: 'use', target: POST_CREATED, owner: controller('store'), file: 'app/Http/Controllers/PostController.ts', line: 10 },
    { form: 'broadcast', strength: 'use', target: POSTS_CHANGED, owner: controller('store'), file: 'app/Http/Controllers/PostController.ts', line: 12 },
    { form: 'send', strength: 'use', target: PUBLISHED, owner: listener, file: NOTIFY.file, line: 8 },
  ],
  listens: [{ listener: NOTIFY, event: POST_CREATED, via: 'declared', file: NOTIFY.file, line: 5 }],
  unread: [{ form: 'dispatch', owner: controller('update'), file: 'app/Http/Controllers/PostController.ts', line: 20 }],
  unparsed: [],
}

function app(flow: EventFlow | { unreadable: string } = FLOW): ReturnType<typeof planAppState> {
  const entry = (effect: SideEffectTarget) => ({ className: effect.className, module: null, file: effect.file, usedIn: [], unprovenIn: [], mentionedIn: [] })
  const detail = {
    routes: [{ name: 'posts.store', method: 'POST', path: '/posts', action: 'PostController.store', module: null, middleware: [], hasInlineMiddleware: false, bindings: {} }],
    sideEffects: { event: [entry(POST_CREATED), entry(POSTS_CHANGED)], listener: [entry(NOTIFY)], job: [entry(PROCESS)], mail: [], notification: [entry(PUBLISHED)] },
    eventFlow: flow,
  }
  return planAppState({ actions: ['PostController.store', 'PostController.update'], detail: detail as unknown as PlanAppDetail })
}

type Note = Board['notes'][number]
const note = (id: string, kind: Note['kind'], link?: Note['link']): Note => ({ id, kind, text: id, x: 0, y: 0, ...(link ? { link } : {}) })
const NOTES: Note[] = [
  note('store', 'command', { kind: 'route', name: 'posts.store' }),
  note('update', 'command', { kind: 'action', name: 'PostController.update' }),
  note('created', 'event', { kind: 'event', name: 'PostCreated' }),
  note('changed', 'event', { kind: 'event', name: 'PostsChanged' }),
  note('notify', 'reaction', { kind: 'listener', name: 'NotifyFollowers' }),
  note('published', 'external', { kind: 'notification', name: 'PostPublished' }),
  note('process', 'command', { kind: 'job', name: 'ProcessPost' }),
  note('post', 'aggregate', { kind: 'model', name: 'Post' }),
  note('ghost', 'command', { kind: 'action', name: 'PostController.nothere' }),
  note('billing', 'command', { kind: 'action', name: 'PostController.store', module: 'billing' }),
  note('loose', 'event'),
]

const judge = (pairs: Array<[string, string]>, reading = app()) =>
  judgeBoardArrows(pairs.map(([from, to]) => ({ from, to })), NOTES, reading).map(({ from, to, state, through }) => ({ arrow: `${from}>${to}`, state, ...(through ? { through } : {}) }))

describe('judgeBoardArrows', () => {
  test('should find an emit and a broadcast from the action a route runs, and a listener of the event', () => {
    expect(judge([['store', 'created'], ['store', 'changed'], ['created', 'notify'], ['changed', 'notify']])).toEqual([
      { arrow: 'store>created', state: 'present' },
      { arrow: 'store>changed', state: 'present' },
      { arrow: 'created>notify', state: 'present' },
      { arrow: 'changed>notify', state: 'missing' },
    ])
  })

  test('should follow an event to what its listener sends, naming the listener', () => {
    expect(judge([['created', 'published'], ['notify', 'published']])).toEqual([
      { arrow: 'created>published', state: 'present', through: 'NotifyFollowers' },
      { arrow: 'notify>published', state: 'present' },
    ])
  })

  test('should read an arrow unknown, never missing, from a source holding a call it could not follow', () => {
    expect(judge([['update', 'process'], ['store', 'process']])).toEqual([
      { arrow: 'update>process', state: 'unknown' },
      { arrow: 'store>process', state: 'missing' },
    ])
  })

  test('should leave unjudged an arrow with an unlinked end, a link the app lacks, or a pair of kinds the flow cannot show', () => {
    expect(judge([['loose', 'created'], ['post', 'created'], ['created', 'store'], ['published', 'created'], ['ghost', 'created'], ['billing', 'created']])).toEqual([
      { arrow: 'loose>created', state: 'unjudged' },
      { arrow: 'post>created', state: 'unjudged' },
      { arrow: 'created>store', state: 'unjudged' },
      { arrow: 'published>created', state: 'unjudged' },
      { arrow: 'ghost>created', state: 'unjudged' },
      { arrow: 'billing>created', state: 'unjudged' },
    ])
  })

  test('should read every judged pair unknown when the flow could not be read, and keep the rest unjudged', () => {
    expect(judge([['store', 'created'], ['post', 'created']], app({ unreadable: 'app/Http/Controllers/PostController.ts could not be parsed' }))).toEqual([
      { arrow: 'store>created', state: 'unknown' },
      { arrow: 'post>created', state: 'unjudged' },
    ])
  })

  test('should read an event arrow unknown while a listener registration could not be followed', () => {
    const flow: EventFlow = { ...FLOW, unread: [{ form: 'listen', owner: { kind: 'other', file: 'app/Providers/EventServiceProvider.ts' }, file: 'app/Providers/EventServiceProvider.ts', line: 3 }] }
    expect(judge([['changed', 'notify'], ['changed', 'published']], app(flow))).toEqual([
      { arrow: 'changed>notify', state: 'unknown' },
      { arrow: 'changed>published', state: 'unknown' },
    ])
  })

  test('should find the emit of a module controller a root route runs', () => {
    const BILLING = target('event', 'InvoicePaid', 'Events')
    const owner: EventFlowOwner = { kind: 'controller', file: 'modules/billing/app/Http/Controllers/InvoiceController.ts', className: 'InvoiceController', member: 'pay' }
    const flow: EventFlow = { sites: [{ form: 'emit', strength: 'use', target: BILLING, owner, file: owner.file, line: 4 }], listens: [], unread: [], unparsed: [] }
    const entry = { className: BILLING.className, module: null, file: BILLING.file, usedIn: [], unprovenIn: [], mentionedIn: [] }
    const detail = {
      routes: [{ name: 'invoices.pay', method: 'POST', path: '/invoices/:id/pay', action: 'InvoiceController.pay', module: null, middleware: [], hasInlineMiddleware: false, bindings: {} }],
      sideEffects: { event: [entry], listener: [], job: [], mail: [], notification: [] },
      eventFlow: flow,
    }
    const reading = planAppState({ actions: [{ name: 'InvoiceController.pay', module: 'billing' }], detail: detail as unknown as PlanAppDetail })
    const notes = [note('pay', 'command', { kind: 'route', name: 'invoices.pay' }), note('paid', 'event', { kind: 'event', name: 'InvoicePaid' })]
    expect(judgeBoardArrows([{ from: 'pay', to: 'paid' }], notes, reading).map((arrow) => arrow.state)).toEqual(['present'])
  })

  test('should read an event arrow unknown while a listener file did not parse', () => {
    const LATE = target('listener', 'ArchivePost', 'Listeners')
    const flow: EventFlow = { ...FLOW, unparsed: [LATE.file] }
    const reading = app(flow)
    const sideEffects = (reading.detail as unknown as { sideEffects: Record<string, unknown[]> }).sideEffects
    sideEffects.listener = [...sideEffects.listener!, { className: LATE.className, module: null, file: LATE.file, usedIn: [], unprovenIn: [], mentionedIn: [] }]
    expect(judge([['changed', 'notify'], ['changed', 'published'], ['store', 'created']], reading)).toEqual([
      { arrow: 'changed>notify', state: 'unknown' },
      { arrow: 'changed>published', state: 'unknown' },
      { arrow: 'store>created', state: 'present' },
    ])
  })

  test('should bind a link to the source file, not its emitted twin listed first', () => {
    const twin = { className: 'PostCreated', module: null, file: 'app/Events/PostCreated.js', usedIn: [], unprovenIn: [], mentionedIn: [] }
    const reading = app()
    const sideEffects = (reading.detail as unknown as { sideEffects: Record<string, unknown[]> }).sideEffects
    sideEffects.event = [twin, ...sideEffects.event!]
    expect(judge([['store', 'created']], reading)).toEqual([{ arrow: 'store>created', state: 'present' }])
  })

  test('should leave unjudged an arrow to a link the app lacks even while the flow could not be read', () => {
    expect(judge([['ghost', 'created']], app({ unreadable: 'app/Http/Controllers/PostController.ts could not be parsed' }))).toEqual([
      { arrow: 'ghost>created', state: 'unjudged' },
    ])
  })
})
