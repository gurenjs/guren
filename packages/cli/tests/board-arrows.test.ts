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
    routes: [{ name: 'posts.store', method: 'POST', path: '/posts', action: 'PostController.store', middleware: [], hasInlineMiddleware: false, bindings: {} }],
    sideEffects: { event: [entry(POST_CREATED), entry(POSTS_CHANGED)], listener: [entry(NOTIFY)], job: [entry(PROCESS)], mail: [], notification: [entry(PUBLISHED)] },
    eventFlow: flow,
  }
  return planAppState({ detail: detail as unknown as PlanAppDetail })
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

  test('should leave unjudged an arrow with an unlinked end or a pair of kinds the flow cannot show', () => {
    expect(judge([['loose', 'created'], ['post', 'created'], ['created', 'store'], ['published', 'created']])).toEqual([
      { arrow: 'loose>created', state: 'unjudged' },
      { arrow: 'post>created', state: 'unjudged' },
      { arrow: 'created>store', state: 'unjudged' },
      { arrow: 'published>created', state: 'unjudged' },
    ])
  })

  test('should read every linked arrow unknown when the flow itself could not be read', () => {
    expect(judge([['store', 'created']], app({ unreadable: 'app/Http/Controllers/PostController.ts could not be parsed' }))).toEqual([
      { arrow: 'store>created', state: 'unknown' },
    ])
  })
})
