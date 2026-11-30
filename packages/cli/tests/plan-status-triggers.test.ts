import { describe, expect, test } from 'bun:test'

import type { EventFlow, EventFlowOwner, SideEffectTarget } from '../src/event-flow'
import type { PlanAppDetail } from '../src/plan/app-detail'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { judgePlan, readAlterProperties, type PlanElementStatus } from '../src/plan/status'
import { planAppState } from './plan-fixture'

/** A side effect's `triggeredBy` read by `plan:status` against the event flow (RFC 0044 §4), on a fixture of its own. */
const CONTROLLER_FILE = 'app/Http/Controllers/OrderController.ts'
const target = (kind: SideEffectTarget['kind'], className: string, dir: string): SideEffectTarget => ({ kind, className, file: `app/${dir}/${className}.ts` })
const PLACED = target('event', 'OrderPlaced', 'Events')
const RECEIPT = target('listener', 'SendReceipt', 'Listeners')
const SHIP = target('job', 'ShipOrder', 'Jobs')
const store: EventFlowOwner = { kind: 'controller', file: CONTROLLER_FILE, className: 'OrderController', member: 'store' }
const PROVIDER = 'app/Providers/EventServiceProvider.ts'
const provider: EventFlowOwner = { kind: 'other', file: PROVIDER }

const FLOW: EventFlow = {
  sites: [
    { form: 'emit', strength: 'use', target: PLACED, owner: store, file: CONTROLLER_FILE, line: 9 },
    // `events.listen(SendReceipt)`, which registers it for its own `static event`.
    { form: 'listen', strength: 'use', target: RECEIPT, owner: provider, file: PROVIDER, line: 7 },
  ],
  listens: [{ listener: RECEIPT, event: PLACED, via: 'declared', file: RECEIPT.file, line: 4 }],
  unread: [],
  unparsed: [],
}

function detail(flow: EventFlow | { unreadable: string } | undefined, listenerUses: string[] = ['app/Providers/EventServiceProvider.ts']): PlanAppDetail {
  const entry = (effect: SideEffectTarget, usedIn: string[] = []) => ({ className: effect.className, module: null, file: effect.file, usedIn, unprovenIn: [], mentionedIn: [] })
  return {
    routes: [],
    mounts: { entry: 'mounted', modules: {}, files: { entry: ['src/app.ts'], descriptors: {} } },
    tables: [],
    models: [],
    unparsedModelFiles: [],
    actions: [{ key: 'OrderController.store', module: null, file: CONTROLLER_FILE, pages: [], calls: [], abilities: [], identifiers: [], validates: [] }],
    controllers: [{ className: 'OrderController', module: null, file: CONTROLLER_FILE }],
    controllerCollisions: [],
    pages: [],
    validators: [],
    resources: [],
    resourcePayloads: [],
    policies: [],
    routeFiles: [],
    sideEffects: { event: [entry(PLACED, [CONTROLLER_FILE])], listener: [entry(RECEIPT, listenerUses)], job: [entry(SHIP, [CONTROLLER_FILE])], mail: [], notification: [] },
    ...(flow ? { eventFlow: flow } : {}),
  } as unknown as PlanAppDetail
}

const effect = (id: string, kind: SideEffectTarget['kind'], name: string, change: Record<string, unknown>, triggeredBy?: string[]) => ({
  id, change, kind, name, trigger: 'when an order is placed', description: 'd', ...(triggeredBy ? { triggeredBy } : {}),
})

function plan(sideEffects: unknown[]): PlanDraft {
  return PlanDraftSchema.parse({
    planVersion: 3,
    title: 'Orders',
    summary: 'Triggers.',
    locale: 'en',
    scope: { goals: [], nonGoals: [] },
    controllers: [{ id: 'c', change: { kind: 'existing' }, className: 'OrderController', actions: [{ id: 'a', change: { kind: 'existing' }, name: 'store', authorization: { middleware: [] }, response: { kind: 'empty' }, rules: [] }] }],
    sideEffects,
  })
}

const only = (elements: PlanElementStatus[], id: string): PlanElementStatus => elements.find((element) => element.id === id)!

describe('plan:status on a side effect with triggeredBy', () => {
  test('should wire a side effect once every planned trigger matches, on existence alone', () => {
    const status = judgePlan(plan([
      effect('e', 'event', 'OrderPlaced', { kind: 'add' }, ['a']),
      effect('l', 'listener', 'SendReceipt', { kind: 'add' }, ['e']),
    ]), planAppState({ detail: detail(FLOW) }))

    const event = only(status.elements, 'e')
    expect(event.state).toBe('wired')
    expect(event.properties).toEqual([{ property: 'triggeredBy a', verdict: 'match', planned: 'OrderController.store', actual: 'OrderController.store', existence: true }])
    expect(event.files).toContain(CONTROLLER_FILE)
    expect(only(status.elements, 'l').state).toBe('wired')
  })

  test('should hold a side effect at present, not drifted, while a planned trigger has no call', () => {
    const status = judgePlan(plan([effect('j', 'job', 'ShipOrder', { kind: 'add' }, ['a'])]), planAppState({ detail: detail(FLOW) }))

    const job = only(status.elements, 'j')
    expect(job.state).toBe('present')
    expect(job.properties?.map((property) => property.verdict)).toEqual(['differ'])
    expect(job.notes).toContain('Not wired: nothing in OrderController.store itself dispatches ShipOrder.')
  })

  test('should leave it unconfirmed where the trigger holds a call the reader could not follow, or the flow did not read', () => {
    const unread: EventFlow = { ...FLOW, unread: [{ form: 'dispatch', owner: store, file: CONTROLLER_FILE, line: 12 }] }
    const doubted = only(judgePlan(plan([effect('j', 'job', 'ShipOrder', { kind: 'add' }, ['a'])]), planAppState({ detail: detail(unread) })).elements, 'j')
    expect(doubted.state).toBe('present')
    expect(doubted.properties?.map((property) => property.verdict)).toEqual(['unknown'])
    expect(doubted.notes).toContain(`Not confirmed as wired: a dispatch call in ${CONTROLLER_FILE} could not be followed to a class.`)

    const blind = only(judgePlan(plan([effect('e', 'event', 'OrderPlaced', { kind: 'add' }, ['a'])]), planAppState({ detail: detail({ unreadable: 'app/Http could not be listed' }) })).elements, 'e')
    expect(blind.state).toBe('present')
    expect(blind.properties?.[0]).toMatchObject({ verdict: 'unknown', reason: 'the event flow could not be read (app/Http could not be listed)' })
  })

  test('should not wire a listener its static event pairs while nothing registers it', () => {
    const unregistered: EventFlow = { ...FLOW, sites: FLOW.sites.filter((site) => site.form !== 'listen') }
    const listener = only(judgePlan(plan([effect('e', 'event', 'OrderPlaced', { kind: 'existing' }), effect('l', 'listener', 'SendReceipt', { kind: 'add' }, ['e'])]), planAppState({ detail: detail(unregistered, []) })).elements, 'l')
    expect(listener.properties?.map((property) => property.verdict)).toEqual(['match'])
    expect(listener.state).toBe('present')
    expect(listener.notes).toContain('Not confirmed as wired: nothing registers it for OrderPlaced: an events.listen() of it, or an on(OrderPlaced, …) handler running it.')
  })

  test('should not take an on() handler for another event as the registration for the planned one', () => {
    const CANCELLED = target('event', 'OrderCancelled', 'Events')
    const elsewhere: EventFlow = {
      ...FLOW,
      sites: [FLOW.sites[0]!, { form: 'listen', strength: 'use', target: RECEIPT, owner: provider, file: PROVIDER, line: 12 }],
      listens: [...FLOW.listens, { listener: RECEIPT, event: CANCELLED, via: 'registered', file: PROVIDER, line: 12 }],
    }
    const listener = only(judgePlan(plan([effect('e', 'event', 'OrderPlaced', { kind: 'existing' }), effect('l', 'listener', 'SendReceipt', { kind: 'add' }, ['e'])]), planAppState({ detail: detail(elsewhere) })).elements, 'l')
    expect(listener.state).toBe('present')
  })

  test('should hold an altered side effect whose trigger could not be read on its mount, never unjudged', () => {
    const altered = plan([effect('e', 'event', 'OrderPlaced', { kind: 'alter' }, ['a'])])
    const element = only(judgePlan(altered, planAppState({ detail: detail({ unreadable: 'app/Http could not be listed' }) }), []).elements, 'e')
    expect(element.state).toBe('present')
    expect(element.notes).toContain('Not confirmed as wired: the event flow could not be read (app/Http could not be listed).')
  })

  test('should leave a listener unpaired by a file that did not parse unknown, since a registration may sit there', () => {
    const unparsed: EventFlow = { ...FLOW, listens: [], unparsed: ['app/Providers/EventServiceProvider.ts'] }
    const listener = only(judgePlan(plan([effect('e', 'event', 'OrderPlaced', { kind: 'existing' }), effect('l', 'listener', 'SendReceipt', { kind: 'add' }, ['e'])]), planAppState({ detail: detail(unparsed) })).elements, 'l')
    expect(listener.properties?.[0]).toMatchObject({ verdict: 'unknown', reason: 'app/Providers/EventServiceProvider.ts did not parse, and a listener registration may sit there' })
    expect(listener.state).toBe('present')
  })

  test('should keep wiring a side effect with no triggeredBy by any use of its class', () => {
    expect(only(judgePlan(plan([effect('j', 'job', 'ShipOrder', { kind: 'add' })]), planAppState({ detail: detail(FLOW) })).elements, 'j').state).toBe('wired')
  })

  test('should give an altered side effect a readable property, credited against its reading at approval', () => {
    const altered = plan([effect('l', 'listener', 'SendReceipt', { kind: 'alter' }, ['e']), effect('e', 'event', 'OrderPlaced', { kind: 'existing' })])
    const before: EventFlow = { ...FLOW, listens: [] }
    const readings = readAlterProperties(altered, planAppState({ detail: detail(before) }))
    expect(readings).toEqual([{ element: 'l', label: 'SendReceipt', property: 'triggeredBy e', planned: 'OrderPlaced', verdict: 'differ' }])

    expect(only(judgePlan(altered, planAppState({ detail: detail(FLOW) }), readings).elements, 'l').state).toBe('wired')
  })
})
