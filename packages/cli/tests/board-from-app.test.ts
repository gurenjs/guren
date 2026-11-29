import { describe, expect, test } from 'bun:test'

import { actionKey, seedBoardFromFlow } from '../src/board/from-app'
import { liesIn } from '../src/board/geometry'
import { BoardSchema, type Board } from '../src/board/schema'
import { layerBoard } from '../src/board/text'
import type { EventFlow, EventFlowOwner, ModuleSideEffectTarget } from '../src/event-flow'

/** A board seeded from the event flow (RFC 0044 §3, `board:new --from-app`), on a flow of its own. */
const target = (kind: ModuleSideEffectTarget['kind'], className: string, module: string | null = null): ModuleSideEffectTarget => {
  const dir = { event: 'Events', listener: 'Listeners', job: 'Jobs', mail: 'Mail', notification: 'Notifications' }[kind]
  return { kind, className, module, file: `${module === null ? '' : `modules/${module}/`}app/${dir}/${className}.ts` }
}
const ORDER_PLACED = target('event', 'OrderPlaced')
const SEND_RECEIPT = target('listener', 'SendReceipt')
const RECEIPT_MAIL = target('mail', 'ReceiptMail')
const SHIP_ORDER = target('job', 'ShipOrder')
const INVOICE_PAID = target('event', 'InvoicePaid', 'billing')
const LOOSE_MAIL = target('mail', 'NewsletterMail')
const TARGETS = [ORDER_PLACED, SEND_RECEIPT, RECEIPT_MAIL, SHIP_ORDER, INVOICE_PAID, LOOSE_MAIL]

const action = (className: string, member: string, module: string | null = null): EventFlowOwner => ({
  kind: 'controller', className, member, file: `${module === null ? '' : `modules/${module}/`}app/Http/Controllers/${className}.ts`,
})
const owner = (of: ModuleSideEffectTarget): EventFlowOwner => ({ kind: of.kind as 'job' | 'listener', file: of.file, className: of.className, member: 'handle' })
const site = (form: EventFlow['sites'][number]['form'], from: EventFlowOwner, to: ModuleSideEffectTarget): EventFlow['sites'][number] => ({ form, strength: 'use', target: to, owner: from, file: from.file, line: 1 })

const FLOW: EventFlow = {
  sites: [
    site('emit', action('OrderController', 'store'), ORDER_PLACED),
    site('dispatch', action('OrderController', 'store'), SHIP_ORDER),
    site('send', owner(SEND_RECEIPT), RECEIPT_MAIL),
    site('emit', action('InvoiceController', 'pay', 'billing'), INVOICE_PAID),
    site('emit', { kind: 'other', file: 'app/Services/Reports.ts', className: 'Reports', member: 'run' }, ORDER_PLACED),
  ],
  listens: [{ listener: SEND_RECEIPT, event: ORDER_PLACED, via: 'declared', file: SEND_RECEIPT.file, line: 3 }],
  unread: [],
  unparsed: [],
}

function seed(options: { module?: string; event?: string } = {}, targets = TARGETS, flow = FLOW): Board {
  const result = seedBoardFromFlow(targets, flow, { title: 'Orders', locale: 'en', ...options })
  if ('refused' in result) throw new Error(result.refused)
  expect(BoardSchema.safeParse(result.board).success).toBe(true)
  return result.board
}

const notesOf = (board: Board) => board.notes.map(({ id, kind, text, section, link }) => ({ id, kind, text, section, link })).sort((a, b) => a.id.localeCompare(b.id))
const arrowsOf = (board: Board) => board.arrows.map(({ from, to, kind }) => `${from}${kind === 'async' ? ' ~> ' : ' -> '}${to}`).sort()

describe('seedBoardFromFlow', () => {
  test('should write a linked note per element, an arrow per pair and a section per module', () => {
    const board = seed()
    expect(notesOf(board)).toEqual([
      { id: 'invoice_controller_pay', kind: 'command', text: 'InvoiceController.pay', section: 'module_billing', link: { kind: 'action', name: 'InvoiceController.pay', module: 'billing' } },
      { id: 'invoice_paid', kind: 'event', text: 'InvoicePaid', section: 'module_billing', link: { kind: 'event', name: 'InvoicePaid', module: 'billing' } },
      { id: 'newsletter_mail', kind: 'external', text: 'NewsletterMail', section: 'app', link: { kind: 'mail', name: 'NewsletterMail' } },
      { id: 'order_controller_store', kind: 'command', text: 'OrderController.store', section: 'app', link: { kind: 'action', name: 'OrderController.store' } },
      { id: 'order_placed', kind: 'event', text: 'OrderPlaced', section: 'app', link: { kind: 'event', name: 'OrderPlaced' } },
      { id: 'receipt_mail', kind: 'external', text: 'ReceiptMail', section: 'app', link: { kind: 'mail', name: 'ReceiptMail' } },
      { id: 'send_receipt', kind: 'reaction', text: 'SendReceipt', section: 'app', link: { kind: 'listener', name: 'SendReceipt' } },
      { id: 'ship_order', kind: 'command', text: 'ShipOrder', section: 'app', link: { kind: 'job', name: 'ShipOrder' } },
    ])
    expect(arrowsOf(board)).toEqual([
      'invoice_controller_pay -> invoice_paid',
      'order_controller_store -> order_placed',
      'order_controller_store ~> ship_order',
      'order_placed -> send_receipt',
      'send_receipt -> receipt_mail',
    ])
    expect(board.sections.map((section) => [section.id, section.title])).toEqual([['app', 'Application'], ['module_billing', 'billing']])
  })

  test('should place every note inside its section, a flow\'s later steps to the right', () => {
    const board = seed()
    for (const note of board.notes) expect(liesIn(note, board.sections.find((section) => section.id === note.section)!)).toBe(true)
    const x = (id: string) => board.notes.find((note) => note.id === id)!.x
    expect(x('order_controller_store')).toBeLessThan(x('order_placed'))
    expect(x('order_placed')).toBeLessThan(x('send_receipt'))
    expect(x('send_receipt')).toBeLessThan(x('receipt_mail'))
  })

  test('should keep an event, what causes it, its listeners and what they send under --event', () => {
    expect(notesOf(seed({ event: 'OrderPlaced' })).map((note) => note.id)).toEqual(['order_controller_store', 'order_placed', 'receipt_mail', 'send_receipt'])
  })

  test('should keep one module\'s notes under --module, "app" naming the root', () => {
    expect(notesOf(seed({ module: 'billing' })).map((note) => note.id)).toEqual(['invoice_controller_pay', 'invoice_paid'])
    expect(notesOf(seed({ module: 'app' })).map((note) => note.section)).not.toContain('module_billing')
  })

  test('should refuse an event the code lacks and a module with nothing in the flow', () => {
    expect(seedBoardFromFlow(TARGETS, FLOW, { title: 'x', locale: 'en', event: 'Nothing' })).toEqual({ refused: 'No event named Nothing was found in the code.' })
    expect(seedBoardFromFlow(TARGETS, FLOW, { title: 'x', locale: 'en', module: 'shipping' })).toEqual({ refused: 'Nothing in shipping emits, listens, dispatches or sends.' })
  })

  test('should refuse a flow past a board limit with the counts and the flags that narrow it', () => {
    const many = Array.from({ length: 501 }, (_, index) => target('event', `Happened${index}`))
    const result = seedBoardFromFlow(many, { sites: [], listens: [], unread: [], unparsed: [] }, { title: 'x', locale: 'en' })
    expect(result).toEqual({ refused: 'The code\'s event flow is too large for one board: 501 notes (at most 500). Narrow it with --module <name> or --event <Class>.' })
  })

  test('should give two elements of one name distinct ids, and keep a long name whole up to 32 characters', () => {
    const board = seed({}, [target('event', 'PostPublished'), target('notification', 'PostPublished'), target('notification', 'NewPostPublishedNotification')], { sites: [], listens: [], unread: [], unparsed: [] })
    expect(board.notes.map((note) => note.id).sort()).toEqual(['new_post_published_notification', 'post_published', 'post_published_2'])
  })

  test('should cut a longer name at a word, else at 32 characters, and rename a name every object inherits', () => {
    const noBreak = `X${'a'.repeat(40)}`
    const board = seed({}, [target('event', 'AbcdefghijAbcdefghijAbcdefghijAb'), target('event', noBreak), target('event', 'Constructor')], { sites: [], listens: [], unread: [], unparsed: [] })
    expect(board.notes.map((note) => note.id).sort()).toEqual(['abcdefghij_abcdefghij_abcdefghij', 'constructor_2', `x${'a'.repeat(31)}`])
  })

  test('should give modules whose names spell one id distinct sections', () => {
    const board = seed({}, [target('event', 'Paid', 'Billing'), target('event', 'Refunded', 'billing-v2'), target('event', 'Voided', 'billing_v2')], { sites: [], listens: [], unread: [], unparsed: [] })
    expect(board.sections.map((section) => section.id).sort()).toEqual(['module_billing', 'module_billing_v2', 'module_billing_v2_2'])
  })

  test('should draw an arrow async only when every call behind it queues', () => {
    const store = action('OrderController', 'store')
    const flow: EventFlow = { ...FLOW, sites: [...FLOW.sites, site('schedule', store, SHIP_ORDER)] }
    expect(arrowsOf(seed({}, TARGETS, flow))).toContain('order_controller_store ~> ship_order')
    const waited: EventFlow = { ...FLOW, sites: [...FLOW.sites, site('send', store, SHIP_ORDER)] }
    expect(arrowsOf(seed({}, TARGETS, waited))).toContain('order_controller_store -> ship_order')
  })

  test('should draw a queued mail send async', () => {
    const queued: EventFlow = { ...FLOW, sites: FLOW.sites.map((entry) => (entry.target === RECEIPT_MAIL ? { ...entry, queued: true as const } : entry)) }
    expect(arrowsOf(seed({}, TARGETS, queued))).toContain('send_receipt ~> receipt_mail')
  })

  test('should leave out a call made in a controller member that is no action, and say where', () => {
    const helper = site('emit', action('OrderController', '#announce'), ORDER_PLACED)
    const flow: EventFlow = { ...FLOW, sites: [...FLOW.sites, { ...helper, line: 42 }] }
    const actions = new Set([actionKey('OrderController.store', null), actionKey('InvoiceController.pay', 'billing')])
    const result = seedBoardFromFlow(TARGETS, flow, { title: 'x', locale: 'en', actions })
    if ('refused' in result) throw new Error(result.refused)
    expect(result.board.notes.map((note) => note.text)).not.toContain('OrderController.#announce')
    expect(result.outsideActions).toEqual([{ file: 'app/Http/Controllers/OrderController.ts', line: 42, member: 'OrderController.#announce' }])
  })

  test('should keep a flow running left to right across module sections', () => {
    const PAID = target('event', 'Paid', 'billing')
    const THANK = target('listener', 'ThankCustomer')
    const flow: EventFlow = {
      sites: [site('emit', action('InvoiceController', 'pay', 'billing'), PAID)],
      listens: [{ listener: THANK, event: PAID, via: 'declared', file: THANK.file, line: 1 }],
      unread: [],
      unparsed: [],
    }
    const board = seed({}, [PAID, THANK], flow)
    const x = (id: string) => board.notes.find((note) => note.id === id)!.x
    expect(x('invoice_controller_pay')).toBeLessThan(x('paid'))
    expect(x('paid')).toBeLessThan(x('thank_customer'))
  })

  test('should place notes in the layers board:show orders them by', () => {
    const [A, B, C] = ['A', 'B', 'C'].map((name) => target('job', name))
    const flow: EventFlow = {
      sites: [site('dispatch', owner(A!), C!), site('dispatch', owner(A!), B!), site('dispatch', owner(B!), C!), site('dispatch', owner(C!), B!)],
      listens: [],
      unread: [],
      unparsed: [],
    }
    const board = seed({}, [A!, B!, C!], flow)
    const { column } = layerBoard(board)
    const byX = [...board.notes].sort((a, b) => a.x - b.x).map((note) => column.get(note.id))
    expect(byX).toEqual([...byX].sort((a, b) => a! - b!))
  })

  test('should start a column of sections beside the first when they no longer fit one above another', () => {
    const targets = Array.from({ length: 81 }, (_, index) => target('event', 'Happened', `mod${index}`))
    const board = seed({}, targets, { sites: [], listens: [], unread: [], unparsed: [] })
    expect(board.sections).toHaveLength(81)
    expect(new Set(board.sections.map((section) => section.x)).size).toBe(2)
  })

  test('should narrow --event to one module when --module is given too', () => {
    expect(notesOf(seed({ event: 'InvoicePaid', module: 'billing' })).map((note) => note.id)).toEqual(['invoice_controller_pay', 'invoice_paid'])
    expect(seedBoardFromFlow(TARGETS, FLOW, { title: 'x', locale: 'en', event: 'OrderPlaced', module: 'billing' })).toEqual({ refused: 'No event named OrderPlaced in billing was found in the code.' })
  })
})
