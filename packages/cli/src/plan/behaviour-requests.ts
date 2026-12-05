/**
 * Whether each acceptance behaviour's test still requests the route the behaviour names
 * (RFC 0030 §5), and asserts on a fake each side effect it expects (RFC 0044 §4), read from
 * `test-requests.ts`'s per-case scan. Tamper detection, not proof: a call the file spells passes
 * whether or not it runs. One the reader cannot resolve is never read as a miss; it is reported apart.
 */

import { join } from 'node:path'

import { ParseCache } from '../parse-cache'
import { SIDE_EFFECT_DIRS } from '../discovery'
import { mayReach, scanTestCaseRequests, testCoverage, type FakeAssertion, type FakeKind, type TestCaseRequests, type TestCaseScan, type TestRequestRoute, type UnresolvedReason } from '../test-requests'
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
}

/** The test files `plan:verify` selected: app-relative, and each id's carriers among them. */
export interface BehaviourTestSelection {
  files: readonly string[]
  carriers: ReadonlyMap<string, readonly string[]>
}

type BehaviourPlan = Pick<Plan | PlanDraft, 'tasks' | 'routes' | 'sideEffects'>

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

/** A carrying case that requests the behaviour's route, with the lines of those requests. */
interface RequestingCase {
  entry: TestCaseRequests
  requestLines: readonly number[]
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
  const findings: BehaviourRequestFindings = { misses: [], unreadable: [], unasserted: [], unreadAssertions: [] }
  const behaviours = new Map(plan.tasks.flatMap((task) => task.acceptance.map((behaviour) => [behaviour.id, behaviour] as const)))
  for (const id of ids) {
    const files = carriers.get(id) ?? []
    const behaviour = behaviours.get(id)
    if (!behaviour) continue
    // Nothing reads a `console()` or `assertOrdered()` call yet, and a test nothing reads must not verify its step (RFC 0046 §4).
    if (behaviour.route === undefined) {
      findings.unreadable.push(`[${id}] runs the console command ${behaviour.command}, and this CLI does not read a command's test yet`)
      continue
    }
    if (behaviour.expect.order !== undefined) {
      findings.unreadable.push(`[${id}] expects an order, and this CLI does not read an assertOrdered() call yet`)
      continue
    }
    if (files.length === 0) continue
    const planned = plan.routes.find((route) => route.id === behaviour.route)
    if (!planned) {
      findings.unreadable.push(`[${id}] names ${behaviour.route}, which is not a route of the plan`)
      continue
    }
    const route: TestRequestRoute = { method: planned.method, path: planned.path, ...(planned.agent ? { toolName: planned.agent.toolName } : {}) }
    const cases = scan.cases.get(id) ?? []
    // Code the reader does not follow, which may request the route or assert on a fake.
    const opaque = new Set<string>()
    for (const entry of cases) for (const site of entry.handedOff) opaque.add(`${site.file}:${site.line} hands the TestApp to ${site.text}`)
    for (const file of files) {
      if (scan.unparsed.includes(file)) opaque.add(`${file} does not parse`)
      for (const site of scan.opaqueTitles) if (site.file === file) opaque.add(`${file}:${site.line} a test titled ${site.text}`)
    }
    const coverages = cases.map((entry) => testCoverage(entry, [route], { runtimeFillsConstraints: true }))
    const requesting = cases.flatMap((entry, index): RequestingCase[] => {
      const requests = coverages[index]!.byRoute.get(0) ?? []
      return requests.length > 0 ? [{ entry, requestLines: requests.map((request) => request.line) }] : []
    })
    if (requesting.length > 0) {
      if (options.sideEffects !== false) judgeExpected(plan, behaviour, requesting, opaque, findings)
      continue
    }

    const unread = new Set<string>()
    cases.forEach((entry, index) => {
      for (const request of coverages[index]!.uncertainByRoute.get(0) ?? []) unread.add(`${request.file}:${request.line} ${request.text} (${UNRESOLVED[request.reason]})`)
      for (const request of entry.unresolved) if (mayReach(request, route)) unread.add(`${request.file}:${request.line} ${request.text} (${UNRESOLVED[request.reason]})`)
    })
    for (const site of opaque) unread.add(site)
    const target = describeRoute(route)
    if (unread.size > 0) {
      findings.unreadable.push(`[${id}] cannot tell whether its test requests ${target}: ${[...unread].join('; ')}`)
      continue
    }
    const made = new Set([
      ...cases.map((entry) => `${entry.file}:${entry.line} requests ${entry.requests.map((request) => request.text).join(', ') || 'nothing'}`),
      ...(scan.bodiless.get(id) ?? []).map((site) => `${site.file}:${site.line} is a test with no body`),
    ])
    if (made.size === 0) findings.misses.push(`[${id}] is in no test or describe title in ${files.join(', ')}, so no test of it requests ${target}`)
    else findings.misses.push(`[${id}] no test carrying it requests ${target}: ${[...made].join('; ')}`)
  }
  return findings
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

/** Whether the findings leave every behaviour's test requesting its route and asserting what it expects. */
export function behaviourRequestsHold(findings: BehaviourRequestFindings): boolean {
  return findings.misses.length + findings.unreadable.length + findings.unasserted.length + findings.unreadAssertions.length === 0
}

/** The command outcome a finding makes, or `undefined` when every behaviour's test requests its route and asserts what it expects. */
export function behaviourRequestFailure(findings: BehaviourRequestFindings): { reason: string; findings: string[] } | undefined {
  const all = [...findings.misses, ...findings.unreadable, ...findings.unasserted, ...findings.unreadAssertions]
  if (all.length === 0) return undefined
  let reason: string
  if (findings.misses.length > 0) reason = 'a behaviour\'s test does not request the route the behaviour names'
  else if (findings.unreadable.length > 0) reason = 'a behaviour\'s test requests its route in a way this check cannot read: spell the request in the test'
  else if (findings.unasserted.length > 0) reason = 'a behaviour\'s test does not assert, on the fake the request runs under, a side effect the behaviour expects'
  else reason = 'a behaviour\'s test asserts a side effect in a way this check cannot read: spell the assertion and its class in the test'
  return { reason, findings: all }
}
