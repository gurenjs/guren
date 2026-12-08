/**
 * Whether each acceptance behaviour's test still requests the route the behaviour names (RFC 0030 §5)
 * or runs its console command, and asserts each side effect (RFC 0044 §4), the order (RFC 0046 §4) and
 * the rows (RFC 0047 §3) it expects, read from `test-requests.ts`'s per-case scan. Tamper detection, not proof: a call the
 * file spells passes whether or not it runs. One the reader cannot resolve is reported apart, never as a miss.
 */

import { join } from 'node:path'

import { ParseCache } from '../parse-cache'
import { SIDE_EFFECT_DIRS } from '../discovery'
import { CONSOLE_METHOD, mayReach, ORDER_ASSERTION, ROWS_ASSERTION, scanTestCaseRequests, testCoverage, type FakeAssertion, type FakeKind, type OrderTarget, type RowsLiteral, type TestCaseRequests, type TestCaseScan, type TestRequestRoute, type TestRequestSite, type UnresolvedReason } from '../test-requests'
import { readPlanConsoleCommand } from './console-command'
import { EXPECTABLE_SIDE_EFFECTS, sideEffectClassPath } from './expected-side-effects'
import type { Plan, PlanAcceptance, PlanDraft, PlanSideEffect } from './schema'

export interface BehaviourRequestFindings {
  /** Behaviours whose tests request another route, or none. */
  misses: string[]
  /** Behaviours whose tests make a request, or hand the `TestApp` on, in a way this reader cannot resolve. */
  unreadable: string[]
  /** Behaviours whose tests assert on no fake a side effect they expect. */
  unasserted: string[]
  /** Behaviours whose tests may assert it in a way this reader cannot resolve. */
  unreadAssertions: string[]
  /** Behaviours whose tests run another console command, or none. */
  unrun: string[]
  /** Behaviours whose tests may run their command in a way this reader cannot resolve. */
  unreadRuns: string[]
  /** Behaviours whose tests assert the order they expect on no result of their request or command. */
  unordered: string[]
  /** Behaviours whose tests may assert it in a way this reader cannot resolve. */
  unreadOrders: string[]
  /** Behaviours whose tests assert an entry of the rows they expect on no result of their request or command. */
  unlisted: string[]
  /** Behaviours whose tests may assert it in a way this reader cannot resolve. */
  unreadRows: string[]
}

/** The test files `plan:verify` selected: app-relative, and each id's carriers among them. */
export interface BehaviourTestSelection {
  files: readonly string[]
  carriers: ReadonlyMap<string, readonly string[]>
}

type BehaviourPlan = Pick<Plan | PlanDraft, 'tasks' | 'routes' | 'sideEffects' | 'commands'>

const UNRESOLVED: Record<UnresolvedReason, string> = {
  dynamicPath: 'a path the file does not spell',
  partialSegment: 'a path segment mixing text with a runtime value',
  unknownReceiver: 'a request on what an imported helper returns',
  localReceiver: 'a request on what a function of the file returns with no `TestApp` return type: annotate it `TestApp` or `Promise<TestApp>`',
  routePattern: 'a route pattern this reader cannot compare',
  routeOrder: 'a route registered before it that may answer first',
}

/** The fakes an expected side effect is asserted on: an event reaches listeners or a broadcast. */
const FAKES_OF: Partial<Record<PlanSideEffect['kind'], readonly FakeKind[]>> = { event: ['events', 'broadcasts'], job: ['queue'], notification: ['notifications'] }
const FAKE_MEMBER: Record<FakeKind, string> = { events: 'fakeEvents()', broadcasts: 'fakeBroadcasts()', queue: 'fakeQueue()', notifications: 'fakeNotifications()' }
const HAPPENS: Partial<Record<PlanSideEffect['kind'], string>> = { event: 'dispatched', job: 'pushed', notification: 'sent' }

/** Whether `assertion` says what the behaviour expects of `effect`: that it happens, never happens, or happens `times` times. */
function meets(assertion: FakeAssertion, effect: PlanSideEffect, times: number | undefined): boolean {
  if (!FAKES_OF[effect.kind]?.includes(assertion.fake)) return false
  if (assertion.className !== null && (assertion.className !== effect.name || assertion.from !== sideEffectClassPath(effect, SIDE_EFFECT_DIRS[effect.kind]))) return false
  // An event emitted and not broadcast passes every broadcast assertion that it never happened.
  if (times === 0) return assertion.fake !== 'broadcasts' && (assertion.says === 'never' || (assertion.says === 'times' && assertion.times === 0))
  if (times === undefined) return assertion.says === 'happens' || (assertion.says === 'times' && (assertion.times ?? 0) > 0)
  return assertion.says === 'times' && assertion.times === times
}

function describeExpected(effect: PlanSideEffect, times: number | undefined): string {
  const verb = HAPPENS[effect.kind] ?? 'sent'
  if (times === 0) return `${effect.name} is never ${verb}`
  return `${effect.name} is ${verb}${times === undefined ? '' : ` ${times} time${times === 1 ? '' : 's'}`}`
}

/** A carrying case that requests the behaviour's route or runs its command, with those calls. */
interface RequestingCase {
  entry: TestCaseRequests
  requestLines: readonly number[]
  sites: readonly TestRequestSite[]
}

/**
 * Whether an absence is measured on the request: a fake bound before a request the case's own body makes, and asserted
 * after it. Only an absence needs it, since a positive assertion on a fake bound late fails when it runs.
 */
function measured({ entry, requestLines }: RequestingCase, assertion: FakeAssertion): boolean {
  return requestLines.some((line) => line > entry.line && assertion.boundLine < line && line < assertion.line)
}

/** Each side effect `behaviour` expects that no carrying case requesting its route asserts on its fake, as a miss or as unread. */
function judgeExpected(
  plan: BehaviourPlan,
  behaviour: PlanAcceptance,
  cases: readonly RequestingCase[],
  unread: ReadonlySet<string>,
  findings: BehaviourRequestFindings,
): void {
  for (const expected of behaviour.expect.sideEffects ?? []) {
    const effect = plan.sideEffects.find((candidate) => candidate.id === expected.element)
    const fakes = effect === undefined || !EXPECTABLE_SIDE_EFFECTS.has(effect.kind) ? undefined : FAKES_OF[effect.kind]
    if (effect === undefined || fakes === undefined) {
      // plan:approve refuses these; a draft that names one lifts nothing through it.
      findings.unasserted.push(`[${behaviour.id}] expects ${expected.element}, which no fake asserts by class: expect an event, job or notification`)
      continue
    }
    const met = (found: RequestingCase, assertion: FakeAssertion): boolean => meets(assertion, effect, expected.times) && (expected.times !== 0 || measured(found, assertion))
    if (cases.some((found) => found.entry.assertions.some((assertion) => met(found, assertion)))) continue
    const sites = new Set(unread)
    const path = sideEffectClassPath(effect, SIDE_EFFECT_DIRS[effect.kind])
    for (const found of cases) {
      for (const site of found.entry.unreadAssertions) if (fakes.includes(site.fake)) sites.add(`${site.file}:${site.line} ${site.text} (${site.reason})`)
      for (const assertion of found.entry.assertions) {
        const where = `${assertion.file}:${assertion.line} ${assertion.text}`
        if (assertion.className === effect.name && assertion.from !== path) sites.add(`${where} (its class is imported from ${assertion.from}, not ${path})`)
        else if (meets(assertion, effect, expected.times)) sites.add(`${where} (its fake is not bound before a request in the test's own body and asserted after it)`)
      }
    }
    const what = `${describeExpected(effect, expected.times)} on ${fakes.map((fake) => FAKE_MEMBER[fake]).join(' or ')}`
    if (sites.size > 0) findings.unreadAssertions.push(`[${behaviour.id}] cannot tell whether its test asserts that ${what}: ${[...sites].join('; ')}`)
    else findings.unasserted.push(`[${behaviour.id}] no test carrying it asserts that ${what}`)
  }
}

function describeRoute(route: TestRequestRoute): string {
  return `${route.method} ${route.path}${route.toolName === undefined ? '' : ` or agent().call('${route.toolName}')`}`
}

/** Objects hold the same keys in any order and arrays the same entries in the same order: `by` is the tie-break, `fields` the line. */
function sameLiteral(literal: RowsLiteral, expected: unknown): boolean {
  if (Array.isArray(literal)) return Array.isArray(expected) && literal.length === expected.length && literal.every((entry, index) => sameLiteral(entry, expected[index]))
  if (literal === null || typeof literal !== 'object') return literal === expected
  if (typeof expected !== 'object' || expected === null || Array.isArray(expected)) return false
  const keys = Object.keys(expected).filter((key) => (expected as Record<string, unknown>)[key] !== undefined)
  return keys.length === Object.keys(literal).length && keys.every((key) => Object.hasOwn(literal, key) && sameLiteral(literal[key]!, (expected as Record<string, unknown>)[key]))
}

/**
 * The order `behaviour` expects, held to an `assertOrdered()` on the result of the planned request or command
 * whose literal equals it: one on another response would otherwise satisfy it.
 */
function judgeOrder(behaviour: PlanAcceptance, cases: readonly RequestingCase[], unread: ReadonlySet<string>, target: string, findings: BehaviourRequestFindings): void {
  const expected = behaviour.expect.order
  if (expected === undefined) return
  const onTarget = (found: RequestingCase, on: OrderTarget): boolean => found.sites.some((site) => site.line === on.line && site.text === on.text)
  if (cases.some((found) => found.entry.orders.some((order) => onTarget(found, order.on) && sameLiteral(order.literal, expected)))) return
  const sites = new Set(unread)
  const made = new Set<string>()
  for (const found of cases) {
    for (const site of found.entry.unreadOrders) if (site.on === undefined || onTarget(found, site.on)) sites.add(`${site.file}:${site.line} ${site.text} (${site.reason})`)
    for (const order of found.entry.orders) made.add(`${order.file}:${order.line} ${order.text} ${onTarget(found, order.on) ? 'states another order' : `is on ${order.on.text}`}`)
  }
  if (sites.size > 0) findings.unreadOrders.push(`[${behaviour.id}] cannot tell whether its test asserts its order on ${target}: ${[...sites].join('; ')}`)
  else findings.unordered.push(`[${behaviour.id}] no test carrying it asserts its order with ${ORDER_ASSERTION}() on the result of ${target}${made.size > 0 ? `: ${[...made].join('; ')}` : ''}`)
}

/** A plan's rows entry in the form `assertRows()` takes: each row an object from name to the value its JSON text parses to. The scaffold writes this literal. */
export function rowsArgument(entry: NonNullable<PlanAcceptance['expect']['rows']>[number]): Record<string, unknown> {
  const row = (pairs: ReadonlyArray<{ name: string; json: string }>): Record<string, unknown> => Object.fromEntries(pairs.map((pair) => [pair.name, JSON.parse(pair.json) as unknown]))
  return { rows: entry.rows, ...(entry.has === undefined ? {} : { has: row(entry.has) }), ...(entry.missing === undefined ? {} : { missing: row(entry.missing) }) }
}

/** Each rows entry `behaviour` expects, held to an `assertRows()` on the result of the planned request or command whose literal equals it. */
function judgeRows(behaviour: PlanAcceptance, cases: readonly RequestingCase[], unread: ReadonlySet<string>, target: string, findings: BehaviourRequestFindings): void {
  const onTarget = (found: RequestingCase, on: OrderTarget): boolean => found.sites.some((site) => site.line === on.line && site.text === on.text)
  for (const [position, entry] of (behaviour.expect.rows ?? []).entries()) {
    const expected = rowsArgument(entry)
    if (cases.some((found) => found.entry.rows.some((rows) => onTarget(found, rows.on) && sameLiteral(rows.literal, expected)))) continue
    const sites = new Set(unread)
    const made = new Set<string>()
    for (const found of cases) {
      for (const site of found.entry.unreadRows) if (site.on === undefined || onTarget(found, site.on)) sites.add(`${site.file}:${site.line} ${site.text} (${site.reason})`)
      for (const rows of found.entry.rows) made.add(`${rows.file}:${rows.line} ${rows.text} ${onTarget(found, rows.on) ? 'states other rows' : `is on ${rows.on.text}`}`)
    }
    const what = `expect.rows[${position}] on ${target}`
    if (sites.size > 0) findings.unreadRows.push(`[${behaviour.id}] cannot tell whether its test asserts ${what}: ${[...sites].join('; ')}`)
    else findings.unlisted.push(`[${behaviour.id}] no test carrying it asserts ${what} with ${ROWS_ASSERTION}(${JSON.stringify(expected)})${made.size > 0 ? `: ${[...made].join('; ')}` : ''}`)
  }
}

/**
 * An id no file carries is left to the tests themselves, which report it pending. A whole
 * path segment filled at runtime reaches a constrained parameter here: whether the value
 * passes the constraint is the run's to find, as a 404.
 */
export function judgeBehaviourRequests(
  plan: BehaviourPlan,
  ids: readonly string[],
  scan: TestCaseScan,
  carriers: ReadonlyMap<string, readonly string[]>,
  // A `tests:fail` run is not held to them: a class the step cannot import yet leaves its assertion to write.
  options: { sideEffects?: boolean } = {},
): BehaviourRequestFindings {
  const findings: BehaviourRequestFindings = { misses: [], unreadable: [], unasserted: [], unreadAssertions: [], unrun: [], unreadRuns: [], unordered: [], unreadOrders: [], unlisted: [], unreadRows: [] }
  const behaviours = new Map(plan.tasks.flatMap((task) => task.acceptance.map((behaviour) => [behaviour.id, behaviour] as const)))
  for (const id of ids) {
    const files = carriers.get(id) ?? []
    const behaviour = behaviours.get(id)
    if (!behaviour) continue
    if (files.length === 0) continue
    const cases = scan.cases.get(id) ?? []
    // Code the reader does not follow, which may request the route, run the command or assert what is expected.
    const opaque = new Set<string>()
    for (const entry of cases) for (const site of entry.handedOff) opaque.add(`${site.file}:${site.line} hands the TestApp to ${site.text}`)
    for (const file of files) {
      if (scan.unparsed.includes(file)) opaque.add(`${file} does not parse`)
      for (const site of scan.opaqueTitles) if (site.file === file) opaque.add(`${file}:${site.line} a test titled ${site.text}`)
    }
    const bodiless = (scan.bodiless.get(id) ?? []).map((site) => `${site.file}:${site.line} is a test with no body`)
    const found = behaviour.route === undefined ? runningCases(plan, behaviour, cases, opaque, bodiless, files, findings) : requestingCases(plan, behaviour, cases, opaque, bodiless, files, findings)
    if (found === undefined) continue
    if (options.sideEffects !== false) judgeExpected(plan, behaviour, found.cases, opaque, findings)
    judgeOrder(behaviour, found.cases, opaque, found.target, findings)
    judgeRows(behaviour, found.cases, opaque, found.target, findings)
  }
  return findings
}

interface Requested {
  cases: RequestingCase[]
  /** The planned request or command as a finding names it. */
  target: string
}

/** The carrying cases that request the behaviour's route, or `undefined` once the miss is in `findings`. */
function requestingCases(
  plan: BehaviourPlan,
  behaviour: PlanAcceptance,
  cases: readonly TestCaseRequests[],
  opaque: ReadonlySet<string>,
  bodiless: readonly string[],
  files: readonly string[],
  findings: BehaviourRequestFindings,
): Requested | undefined {
  const { id } = behaviour
  const planned = plan.routes.find((route) => route.id === behaviour.route)
  if (!planned) {
    findings.unreadable.push(`[${id}] names ${behaviour.route}, which is not a route of the plan`)
    return undefined
  }
  const route: TestRequestRoute = { method: planned.method, path: planned.path, ...(planned.agent ? { toolName: planned.agent.toolName } : {}) }
  const target = describeRoute(route)
  const coverages = cases.map((entry) => testCoverage(entry, [route], { runtimeFillsConstraints: true }))
  const requesting = cases.flatMap((entry, index): RequestingCase[] => {
    const requests = coverages[index]!.byRoute.get(0) ?? []
    return requests.length > 0 ? [{ entry, requestLines: requests.map((request) => request.line), sites: requests }] : []
  })
  if (requesting.length > 0) return { cases: requesting, target }

  const unread = new Set<string>()
  cases.forEach((entry, index) => {
    for (const request of coverages[index]!.uncertainByRoute.get(0) ?? []) unread.add(`${request.file}:${request.line} ${request.text} (${UNRESOLVED[request.reason]})`)
    for (const request of entry.unresolved) if (mayReach(request, route)) unread.add(`${request.file}:${request.line} ${request.text} (${UNRESOLVED[request.reason]})`)
  })
  for (const site of opaque) unread.add(site)
  if (unread.size > 0) {
    findings.unreadable.push(`[${id}] cannot tell whether its test requests ${target}: ${[...unread].join('; ')}`)
    return undefined
  }
  const made = new Set([...cases.map((entry) => `${entry.file}:${entry.line} requests ${entry.requests.map((request) => request.text).join(', ') || 'nothing'}`), ...bodiless])
  if (made.size === 0) findings.misses.push(`[${id}] is in no test or describe title in ${files.join(', ')}, so no test of it requests ${target}`)
  else findings.misses.push(`[${id}] no test carrying it requests ${target}: ${[...made].join('; ')}`)
  return undefined
}

/** The carrying cases that run the behaviour's console command through `TestApp.console()`, or `undefined` once the miss is in `findings`. */
function runningCases(
  plan: BehaviourPlan,
  behaviour: PlanAcceptance,
  cases: readonly TestCaseRequests[],
  opaque: ReadonlySet<string>,
  bodiless: readonly string[],
  files: readonly string[],
  findings: BehaviourRequestFindings,
): Requested | undefined {
  const { id } = behaviour
  const command = plan.commands.find((candidate) => candidate.id === behaviour.command)
  const call = command === undefined ? undefined : readPlanConsoleCommand(command.command)
  if (call === undefined || 'unread' in call) {
    // plan:approve refuses these; a draft that names one runs nothing this check can name.
    findings.unreadRuns.push(`[${id}] names ${behaviour.command}, which is no make:command call of the plan that names a console command`)
    return undefined
  }
  const target = `${CONSOLE_METHOD}('${call.name}')`
  const running = cases.flatMap((entry): RequestingCase[] => {
    const runs = entry.consoleRuns.filter((run) => run.name === call.name)
    return runs.length > 0 ? [{ entry, requestLines: runs.map((run) => run.line), sites: runs }] : []
  })
  if (running.length > 0) return { cases: running, target }

  const unread = new Set(opaque)
  for (const entry of cases) for (const run of entry.unreadConsoleRuns) unread.add(`${run.file}:${run.line} ${run.text} (${run.reason})`)
  if (unread.size > 0) {
    findings.unreadRuns.push(`[${id}] cannot tell whether its test runs the console command ${call.name}: ${[...unread].join('; ')}`)
    return undefined
  }
  const made = new Set([...cases.map((entry) => `${entry.file}:${entry.line} runs ${entry.consoleRuns.map((run) => run.text).join(', ') || 'no console command'}`), ...bodiless])
  if (made.size === 0) findings.unrun.push(`[${id}] is in no test or describe title in ${files.join(', ')}, so no test of it runs the console command ${call.name}`)
  else findings.unrun.push(`[${id}] no test carrying it runs the console command ${call.name} through TestApp.${CONSOLE_METHOD}(): ${[...made].join('; ')}`)
  return undefined
}

/** Reads the selected files per test case and judges each of `ids`. */
export async function readBehaviourRequests(
  root: string,
  plan: BehaviourPlan,
  ids: readonly string[],
  selection: BehaviourTestSelection,
  options: { sideEffects?: boolean } = {},
): Promise<BehaviourRequestFindings> {
  const wanted = new Set(ids)
  const scan = await scanTestCaseRequests(root, selection.files.map((file) => join(root, file)), new ParseCache(), (token) => wanted.has(token))
  return judgeBehaviourRequests(plan, ids, scan, selection.carriers, options)
}

const REASONS: ReadonlyArray<[keyof BehaviourRequestFindings, string]> = [
  ['misses', 'a behaviour\'s test does not request the route the behaviour names'],
  ['unrun', 'a behaviour\'s test does not run the console command the behaviour names'],
  ['unreadable', 'a behaviour\'s test requests its route in a way this check cannot read: spell the request in the test'],
  ['unreadRuns', 'a behaviour\'s test runs its console command in a way this check cannot read: spell the name in the console() call on the TestApp'],
  ['unasserted', 'a behaviour\'s test does not assert, on the fake the request runs under, a side effect the behaviour expects'],
  ['unordered', 'a behaviour\'s test does not assert the order the behaviour expects on the result of its request or command'],
  ['unreadAssertions', 'a behaviour\'s test asserts a side effect in a way this check cannot read: spell the assertion and its class in the test'],
  ['unreadOrders', 'a behaviour\'s test asserts an order in a way this check cannot read: spell the assertOrdered() argument as a literal, on the awaited call or a const bound to it'],
  ['unlisted', 'a behaviour\'s test does not assert the rows the behaviour expects on the result of its request or command'],
  ['unreadRows', 'a behaviour\'s test asserts rows in a way this check cannot read: spell the assertRows() argument as a literal, on the awaited call or a const bound to it'],
]

/** Whether the findings leave every behaviour's test requesting its route or running its command, and asserting what it expects. */
export function behaviourRequestsHold(findings: BehaviourRequestFindings): boolean {
  return REASONS.every(([list]) => findings[list].length === 0)
}

/** The command outcome a finding makes, or `undefined` when every behaviour's test holds; the reason is the first kind found. */
export function behaviourRequestFailure(findings: BehaviourRequestFindings): { reason: string; findings: string[] } | undefined {
  const reason = REASONS.find(([list]) => findings[list].length > 0)?.[1]
  if (reason === undefined) return undefined
  const all = [...findings.misses, ...findings.unrun, ...findings.unreadable, ...findings.unreadRuns, ...findings.unasserted, ...findings.unordered, ...findings.unreadAssertions, ...findings.unreadOrders, ...findings.unlisted, ...findings.unreadRows]
  return { reason, findings: all }
}
