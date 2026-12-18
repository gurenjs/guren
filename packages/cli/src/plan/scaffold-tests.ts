/**
 * The test skeletons of a plan's `tests` step (RFC 0030 §5, Part 3 item 7a), pure like `scaffold.ts`: one `TestApp`
 * test per behaviour, titled `[<id>] <description>`, with its route's request or its command's `console()` call.
 * A seeded row is a `forceCreate()` on its root model, the test signs in as the row its actor names, and a path
 * parameter bound to the one seeded row of its model reads that row (RFC 0048 §3).
 * What the plan says only in prose (the `given` setup, another actor, any other path parameter) is a `given()` call that throws,
 * and an expectation the skeleton cannot write is an `unwritten()` call that throws, so every case fails until written.
 * Requests are spelled so `test-requests.ts` reads each back to its route, and `console()`, `assertOrdered()` (RFC 0046
 * §4) and `assertRows()` (RFC 0047 §3) literals so it reads them back to the behaviour.
 */

import { MODELS_DIR, SIDE_EFFECT_DIRS } from '../discovery'
import { collectionSlug } from '../inflect'
import { quoteString } from '../schema-columns'
import { escapeTemplateLiteral, importSpecifier, isBindingName, PATH_PARAM_PATTERN, quoteObjectKey } from '../utils'
import { alreadyHoldingIds, bracketedTokens, isAcceptanceId, SKELETON_BOOT_FAILED } from './acceptance-status'
import { rowsArgument } from './behaviour-requests'
import { readPlanConsoleCommand } from './console-command'
import { EXPECTABLE_SIDE_EFFECTS, fakedKinds, fakedUpstream } from './expected-side-effects'
import type { PlanScaffoldFile } from './scaffold'
import type { PlanScaffoldUnwritten } from './scaffold-http'
import type { PlanAcceptance, PlanColumn, PlanDraft, PlanModel, PlanRoute, PlanSeedRow, PlanSideEffect } from './schema'
import type { SeedModelFacts } from './seed-attributes'
import type { SeedLiteral } from './seed-literals'
import { seedRowText } from './seed-rows'
import { planCommandPlacements, type PlanDerivedStep, type PlanDerivedTask, type PlanTaskDerivation } from './tasks'

export interface PlanTestsApp {
  /** The app-relative entry whose default export is the application: `src/app.ts` or `app.ts`. */
  entry: string
  /** The root's model classes, by name, with the app-relative file declaring each. */
  modelFiles: Readonly<Record<string, string>>
  /** The root's event, job and notification classes as `<kind>:<Class>`, with the app-relative file exporting each. */
  sideEffectFiles?: Readonly<Record<string, string>>
  /** The app-relative file exporting the console kernel by the name `kernel` (`src/console.ts`), when there is one. */
  consoleEntry?: string
  /** What a seeded row of each root model is written from, by model id (`seedModelFacts()`); a row of a model absent here is a `given()` call. */
  seedModels?: Readonly<Record<string, SeedModelFacts>>
}

/** A seeded row that writes a fixed value into every attribute of a set two rows may not share. */
export interface PlanFixedUniqueSeed {
  /** The behaviour seeding it. */
  element: string
  /** The row's `as`. */
  row: string
  model: string
  attributes: string[]
}

export interface PlanTestsOutput {
  file: PlanScaffoldFile
  /** Expectations written as an `unwritten()` call, which the agent writes by hand. */
  unwritten: PlanScaffoldUnwritten[]
  /** Seeded rows a row left by an earlier case or run collides with, since nothing written here resets the database. */
  fixedUnique: PlanFixedUniqueSeed[]
  /** The step's behaviours {@link planMayPassNow} lists: their tests may pass before the implementation, which `tests:fail` refuses. */
  mayPassNow: string[]
  /** Why nothing may be written. Non-empty means the output is not to be used. */
  refusals: string[]
}

/** Why a behaviour's route answers before its task's implementation exists. */
export type PlanRouteAnswersBefore =
  | { kind: 'exists'; route: string; change: 'existing' | 'alter' | 'rename' }
  | { kind: 'wired'; route: string; task: string }

/** A behaviour whose test may pass before its task's implementation exists, so `tests:fail` refuses its step. */
export interface PlanMayPassNow {
  id: string
  /** The `tests` step that runs it. */
  step: string
  because: PlanRouteAnswersBefore
}

/**
 * Whether `route` answers once `task`'s `tests` step runs: the plan does not add it (a rename usually
 * keeps its path), or a task ahead of `task` mounts it. That task owns the route, or owns the action
 * and none of its routes, which completes only by mounting another task's route (RFC 0030 §5).
 */
export function routeAnswersBefore(plan: PlanDraft, derivation: PlanTaskDerivation, task: PlanDerivedTask, route: PlanRoute): PlanRouteAnswersBefore | undefined {
  const { kind } = route.change
  if (kind === 'existing' || kind === 'alter' || kind === 'rename') return { kind: 'exists', route: route.id, change: kind }
  if (kind !== 'add') return undefined
  const owns = (candidate: PlanDerivedTask, id: string): boolean => candidate.steps.some((step) => step.elementIds.includes(id))
  const ahead = derivation.tasks.slice(0, Math.max(0, derivation.tasks.findIndex((candidate) => candidate.id === task.id)))
  const mounting = ahead.find(
    (candidate) =>
      owns(candidate, route.id) || (owns(candidate, route.action) && !plan.routes.some((other) => other.action === route.action && owns(candidate, other.id))),
  )
  return mounting ? { kind: 'wired', route: route.id, task: mounting.id } : undefined
}

// Must match the message `withCsrf()` throws in packages/testing/src/test-app.ts for the default path.
export const PLAN_TESTS_CSRF_ABSENT = 'withCsrf(): GET / did not set an XSRF-TOKEN cookie.'

/** Names the file declares itself, which a parameter or a model import must not take. */
const FILE_NAMES: ReadonlySet<string> = new Set([
  'beforeAll', 'describe', 'expect', 'test', 'TestApp', 'TestConsoleKernel', 'booted', 'ready', 'client', 'consoleKernel', 'given', 'unwritten',
  'actor', 'response', 'body', 'kernel', 'result', 'http', 'events', 'queue', 'notifications',
])

/** Globals the file reads (`new Date()`, `Object.keys()`), and names a module cannot bind, which a variable must not take. */
const GLOBAL_NAMES: ReadonlySet<string> = new Set(['Date', 'Object', 'Error', 'String', 'Number', 'JSON', 'Promise', 'console', 'import', 'eval', 'arguments', 'undefined', 'NaN', 'Infinity'])

/** A seeded row's variable, and what its model's insert was written from; no facts for a row left to `given()`. */
interface SeededRow {
  variable: string
  facts?: SeedModelFacts
}

/** A string key a path segment holds as it stands: no separator, no escape, and no `.` or `..` a URL resolves away. */
const PLAIN_SEGMENT = /^[\w~-][\w.~-]*$/u

/** The `TestApp` fake an expected side effect is asserted on (RFC 0044 §4), and its assertions by what the plan expects. */
const FAKES: Partial<Record<PlanSideEffect['kind'], { binding: string; member: string; happens: string; times: string; never: string }>> = {
  event: { binding: 'events', member: 'fakeEvents', happens: 'assertDispatched', times: 'assertDispatchedTimes', never: 'assertNotDispatched' },
  job: { binding: 'queue', member: 'fakeQueue', happens: 'assertPushed', times: 'assertPushedTimes', never: 'assertNotPushed' },
  notification: { binding: 'notifications', member: 'fakeNotifications', happens: 'assertSent', times: 'assertSentTimes', never: 'assertNotSent' },
}

/** A file name from a plan id or slug: what a path segment may hold on every platform. */
function fileSegment(text: string): string {
  return text.replace(/[^A-Za-z0-9_.-]/gu, '-')
}

function taskFileName(task: PlanDerivedTask): string {
  switch (task.title.kind) {
    case 'foundation':
      return 'foundation'
    case 'screens':
      return 'screens'
    case 'entity':
      return collectionSlug(task.title.name)
    case 'story':
      return fileSegment(task.title.intent)
    case 'cross':
      return task.title.models.map(fileSegment).join('-')
  }
}

/** One file per plan and task, so a second plan on the same entity writes a file of its own. */
export function planTestsFilePath(slug: string, task: PlanDerivedTask): string {
  return planTestsFilePathNumbered(slug, task, 1)
}

/** The `n`th file of a task's tests: the first is {@link planTestsFilePath}, a revision's additions go to `-2`, `-3` and on. */
export function planTestsFilePathNumbered(slug: string, task: PlanDerivedTask, n: number): string {
  return `tests/plans/${fileSegment(slug)}/${taskFileName(task)}${n > 1 ? `-${n}` : ''}.test.ts`
}

/**
 * Prose written into the file loses its brackets: a `[AC-…]` token in it would read as a behaviour
 * this file carries, which `plan:verify` selects files by and the drift re-check counts.
 */
function prose(text: string): string {
  return text.replace(/\[/gu, '(').replace(/\]/gu, ')').replace(/\s+/gu, ' ').trim()
}

/** A JSON value as a TypeScript expression. */
function literal(value: unknown): string {
  if (typeof value === 'string') return quoteString(value)
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(literal).join(', ')}]`
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length === 0) return '{}'
  // A literal `__proto__` key sets the prototype; a computed one is an own property, as JSON.parse makes it.
  return `{ ${entries.map(([key, entry]) => `${key === '__proto__' ? "['__proto__']" : quoteObjectKey(key)}: ${literal(entry)}`).join(', ')} }`
}

/** `.name`, or `['name']` where the name is no identifier. */
function memberAccess(name: string): string {
  return /^[A-Za-z_$][\w$]*$/u.test(name) ? `.${name}` : `[${quoteString(name)}]`
}

function parseJson(text: string): unknown {
  return JSON.parse(text) as unknown
}

function queryString(input: PlanAcceptance['input']): string {
  if (!input?.length) return ''
  const pairs = input.map(({ name, json }) => {
    const value = parseJson(json)
    return `${encodeURIComponent(name)}=${encodeURIComponent(typeof value === 'string' ? value : JSON.stringify(value))}`
  })
  return `?${pairs.join('&')}`
}

// A bare `*` segment takes any value, which the test has to choose like a parameter's.
const WILDCARD_SEGMENT = /(?<=^|\/)\*(?=\/|$)/u

/** The names of a route path's parameters. */
function pathParameters(path: string): string[] {
  return [...path.matchAll(PATH_PARAM_PATTERN)].map((match) => parameterLabel(match[2]!))
}

function parameterLabel(name: string): string {
  return name.replace(/\*$/u, '')
}

/** A route path as code, each parameter a whole-segment interpolation, which is what `test-requests.ts` reads as filling it. */
class RequestPath {
  /** The parameters whose value is left to a variable the test declares. */
  readonly params: Array<{ label: string; variable: string }> = []
  private readonly values = new Map<string, string>()

  /** `known` is the expression of each parameter the test already has a value for. */
  constructor(private readonly taken: ReadonlySet<string>, private readonly known: ReadonlyMap<string, string>) {}

  /** The route's own path: a parameter with no known value gets a variable. */
  request(path: string, suffix: string): string {
    return this.render(path, suffix, (label) => {
      const value = this.known.get(label) ?? this.variable(label)
      this.values.set(label, value)
      return value
    })!
  }

  /** A path that may use only the route's parameters; `null` when it names another, whose value only the implementation knows. */
  redirect(path: string): string | null {
    return this.render(path, '', (label) => this.values.get(label) ?? null)
  }

  private variable(label: string): string {
    const known = this.params.find((param) => param.label === label)
    if (known) return known.variable
    // A fallback `paramN` and a later label of that name would otherwise both be declared.
    const free = (name: string): boolean => !this.taken.has(name) && !this.params.some((param) => param.variable === name)
    let variable = label
    for (let n = this.params.length + 1; !(isBindingName(variable) && free(variable)); n += 1) variable = `param${n}`
    this.params.push({ label, variable })
    return variable
  }

  private render(path: string, suffix: string, fill: (label: string) => string | null): string | null {
    const pieces: string[] = []
    let last = 0
    for (const { 0: token, 1: boundary, 2: name, index } of path.matchAll(PATH_PARAM_PATTERN)) {
      const variable = fill(parameterLabel(name!))
      if (variable === null) return null
      pieces.push(escapeTemplateLiteral(path.slice(last, index) + boundary), `\${${variable}}`)
      last = index + token.length
    }
    const [head, ...afterWildcards] = path.slice(last).split(WILDCARD_SEGMENT)
    pieces.push(escapeTemplateLiteral(head!))
    for (const rest of afterWildcards) {
      const variable = fill('wildcard')
      if (variable === null) return null
      pieces.push(`\${${variable}}`, escapeTemplateLiteral(rest))
    }
    if (pieces.length === 1) return quoteString(path + suffix)
    return `\`${pieces.join('')}${escapeTemplateLiteral(suffix)}\``
  }
}

/** Whether a has/missing value is a literal the model's record types the column as. */
function comparesWith(column: PlanColumn, value: unknown): boolean {
  if (value === null) return column.nullable
  switch (column.type) {
    case 'string':
    case 'text':
    case 'uuid':
      return typeof value === 'string'
    case 'integer':
      return Number.isInteger(value)
    case 'number':
      return typeof value === 'number'
    case 'boolean':
      return typeof value === 'boolean'
    default:
      // A decimal reads back as a string, a date as a Date and JSON as anything: no literal is typed as all of them.
      return false
  }
}

class TestsEmitter {
  readonly unwritten: PlanScaffoldUnwritten[] = []
  readonly fixedUnique: PlanFixedUniqueSeed[] = []
  readonly mayPassNow: Array<{ id: string; because: PlanRouteAnswersBefore }> = []
  readonly refusals: string[] = []
  readonly models = new Map<string, string>()
  /** Side-effect classes a test asserts on, by name, with the file each is imported from. */
  readonly classes = new Map<string, string>()
  private readonly taken: ReadonlySet<string>
  /** The side effect classes the file may import, which a seeded row or a path parameter must not shadow. */
  private readonly sideEffectNames: ReadonlySet<string>
  private readonly holding: ReadonlySet<string>
  private usesGiven = false
  private usesUnwritten = false
  private usesClient = false
  private usesKernel = false
  private usesExpect = false
  /** Whether the behaviour being written has an `unwritten()` call, or a `given()` one that sets something up (see {@link namedActor}). */
  private placeholder = false

  constructor(
    private readonly plan: PlanDraft,
    private readonly path: string,
    private readonly app: PlanTestsApp,
    /** `undefined` for every route of a step that runs no `tests:fail`, where passing at once is what is asked. */
    private readonly answersBefore: (route: PlanRoute) => PlanRouteAnswersBefore | undefined,
    /** Whether the task writing these tests generates the command, after its `tests` step (RFC 0046 §3). */
    private readonly generatesHere: (command: string) => boolean,
  ) {
    this.taken = new Set([...FILE_NAMES, ...GLOBAL_NAMES, ...plan.models.map((model) => model.name)])
    this.sideEffectNames = new Set(plan.sideEffects.map((effect) => effect.name))
    this.holding = alreadyHoldingIds(plan)
  }

  private leave(behaviour: PlanAcceptance, detail: string, reason: string, lines: string[]): void {
    this.unwritten.push({ element: behaviour.id, detail, reason })
    this.usesUnwritten = true
    this.placeholder = true
    lines.push(`    unwritten(${quoteString(prose(`${detail}: ${reason}`))})`)
  }

  private given(prompt: string, binding?: { name: string; type: string }, verbatim = false): string {
    this.usesGiven = true
    this.placeholder = true
    const call = `given${binding ? `<${binding.type}>` : ''}(${quoteString(verbatim ? prompt : prose(prompt))})`
    return binding ? `    const ${binding.name} = ${call}` : `    ${call}`
  }

  /** Only `auth` / `auth:*` middleware, a policy, or a `forbidden` behaviour says the request needs a signed-in user; `unauthenticated` never does. */
  private needsUser(behaviour: PlanAcceptance, route: PlanRoute): boolean {
    if (behaviour.kind === 'unauthenticated') return false
    const action = this.plan.controllers.flatMap((controller) => controller.actions).find((candidate) => candidate.id === route.action)
    const middleware = [...route.middleware, ...(action?.authorization.middleware ?? [])]
    return behaviour.kind === 'forbidden' || action?.authorization.policy !== undefined || middleware.some((name) => name === 'auth' || name.startsWith('auth:'))
  }

  /**
   * The `given()` call for an actor no seeded row names, and the variable it binds; '' for a request made as a guest.
   * `user` is a signed-in user on every route; a free-text role may be a signed-out one (`visitor`) where the route needs
   * no user, so `undefined` is allowed there. On such a route the call does not count as a setup: whoever asks, a route
   * that answers already may pass the test now.
   */
  private namedActor(behaviour: PlanAcceptance, route: PlanRoute, lines: string[]): string {
    if (behaviour.actor === 'guest' || behaviour.kind === 'unauthenticated') return ''
    const needed = this.needsUser(behaviour, route)
    const signedIn = needed || behaviour.actor === 'user'
    const { placeholder } = this
    lines.push(this.given(`the actor: ${behaviour.actor}${signedIn ? '' : ' (undefined requests as a guest)'}`, { name: 'actor', type: signedIn ? 'object' : 'object | undefined' }))
    if (!needed) this.placeholder = placeholder
    return 'actor'
  }

  /** The model class a database row is read through, imported from the root; a reason when the row cannot be. */
  private modelFor(table: string): { model: PlanModel; reason?: undefined } | { model?: undefined; reason: string } {
    const model = this.plan.models.find((candidate) => candidate.table === table)
    if (!model) return { reason: `no model of the plan declares the table ${table}` }
    if (model.module) return { reason: `${model.name} is in the module ${model.module}, whose models a root test does not import` }
    const file = this.app.modelFiles[model.name]
    if (file === undefined) return { reason: `the application root declares no ${model.name} model yet` }
    if (FILE_NAMES.has(model.name)) return { reason: `${model.name} would shadow a name the test file declares` }
    this.models.set(model.name, file)
    return { model }
  }

  /** The side effect a test asserts on, its class imported from the root; a reason when it cannot be. */
  private sideEffectFor(id: string): { effect: PlanSideEffect; reason?: undefined } | { effect?: undefined; reason: string } {
    const effect = this.plan.sideEffects.find((candidate) => candidate.id === id)
    if (!effect) return { reason: `the plan declares no side effect ${id}` }
    if (!EXPECTABLE_SIDE_EFFECTS.has(effect.kind) || !FAKES[effect.kind]) return { reason: `no fake records a ${effect.kind} by its class` }
    if (effect.module) return { reason: `${effect.name} is in the module ${effect.module}, whose classes a root test does not import` }
    const file = this.app.sideEffectFiles?.[`${effect.kind}:${effect.name}`]
    if (file === undefined) return { reason: `no file at ${SIDE_EFFECT_DIRS[effect.kind]}/${effect.name}.ts exports ${effect.name} yet, so the test cannot import it` }
    if (this.taken.has(effect.name) || (this.classes.get(effect.name) ?? file) !== file) return { reason: `${effect.name} would shadow a name the test file declares` }
    this.classes.set(effect.name, file)
    return { effect }
  }

  /** A variable for a seeded row: its `as` where that is free, else the first free `<as>Row`, `<as>Row2`, … */
  private seedVariable(as: string, used: ReadonlyMap<string, SeededRow>): string {
    const free = (name: string): boolean => isBindingName(name) && !this.taken.has(name) && !this.sideEffectNames.has(name) && ![...used.values()].some((row) => row.variable === name)
    if (free(as)) return as
    for (let n = 1; ; n += 1) {
      const name = `${as}Row${n === 1 ? '' : n}`
      if (free(name)) return name
    }
  }

  /** A seeded value as the literal its attribute takes, a `Date` from a time's text; `undefined` when the value is no such literal or the type did not read. */
  private seedLiteral(kind: SeedLiteral | undefined, nullable: boolean, value: unknown): string | undefined {
    if (value === null) return nullable ? 'null' : undefined
    if (kind === 'json') return literal(value)
    if (kind === 'Date') return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? `new Date(${quoteString(value)})` : undefined
    return kind !== undefined && typeof value === kind ? literal(value) : undefined
  }

  /**
   * Each seeded row as a `forceCreate()` on its root model, in the listed order (RFC 0048 §3), bound to a
   * variable when a later row or the test (`readRows`) reads it; an attribute the insert needs and the seed
   * leaves out, or a value it cannot write as its attribute's type, is an `unwritten()` value. A row the test
   * cannot write (no root model file or readable table yet, an insert that returns no row) is a `given()`.
   */
  private seedRows(behaviour: PlanAcceptance, readRows: ReadonlySet<string | undefined>, lines: string[]): Map<string, SeededRow> {
    const seed = behaviour.seed ?? []
    const read = new Map<string, Set<string>>()
    for (const row of seed) for (const ref of row.refs ?? []) read.set(ref.row, (read.get(ref.row) ?? new Set()).add(ref.column ?? 'id'))
    const rows = new Map<string, SeededRow>()
    for (const row of seed) {
      const bound = read.has(row.as) || readRows.has(row.as)
      const variable = bound ? this.seedVariable(row.as, rows) : undefined
      const insert = this.seedInsert(behaviour, row, rows, bound)
      rows.set(row.as, { variable: variable ?? row.as, facts: insert?.facts })
      if (insert === undefined) {
        const columns = [...(read.get(row.as) ?? [])]
        const type = columns.length === 0 ? 'object' : `{ ${columns.map((column) => `${quoteObjectKey(column)}: never`).join('; ')} }`
        lines.push(this.given(seedRowText(row), variable === undefined ? undefined : { name: variable, type }, true))
      } else lines.push(variable === undefined ? `    await ${insert.code}` : `    const ${variable} = await ${insert.code}`)
    }
    return rows
  }

  /** The root model a seeded row is inserted through; `undefined` when the test cannot write the insert. */
  private seedTarget(row: PlanSeedRow): { model: PlanModel; file: string; facts: SeedModelFacts } | undefined {
    const model = this.plan.models.find((candidate) => candidate.id === row.model)
    if (model === undefined || model.module !== undefined || FILE_NAMES.has(model.name)) return undefined
    const file = this.app.modelFiles[model.name]
    const facts = this.app.seedModels?.[model.id]
    return file === undefined || facts === undefined ? undefined : { model, file, facts }
  }

  /** Whether the row's insert returns `key` with a value a path segment holds as it stands. */
  private returnsPathKey(row: PlanSeedRow, key: string): boolean {
    const facts = this.seedTarget(row)?.facts
    const kind = facts?.literals[key]
    if (!facts?.returnsRow || facts.createOnly?.includes(key) || (kind !== 'number' && kind !== 'string')) return false
    const stated = row.values?.find((value) => value.name === key)
    if (stated !== undefined) {
      const value = parseJson(stated.json)
      return typeof value === kind && (typeof value !== 'string' || PLAIN_SEGMENT.test(value))
    }
    return !facts.nullable.includes(key) && !(kind === 'string' && row.refs?.some((ref) => ref.name === key))
  }

  /**
   * The seeded row and key each bound path parameter names, where the plan makes it certain: the route binds
   * the model at this parameter alone, and the behaviour seeds one row of it, whose insert returns the key.
   * Never the row the actor names: seeded to sign in, it does not say whose record the request is for.
   */
  private pathRows(behaviour: PlanAcceptance, route: PlanRoute, actor: string | undefined): Map<string, { row: string; key: string }> {
    const found = new Map<string, { row: string; key: string }>()
    const labels = pathParameters(route.path)
    for (const binding of route.bind) {
      const [row, ...others] = (behaviour.seed ?? []).filter((candidate) => candidate.model === binding.model)
      if (row === undefined || others.length > 0 || row.as === actor || !labels.includes(binding.param)) continue
      if (route.bind.some((other) => other !== binding && (other.model === binding.model || other.param === binding.param))) continue
      const key = binding.key ?? 'id'
      if (this.returnsPathKey(row, key)) found.set(binding.param, { row: row.as, key })
    }
    return found
  }

  private seedInsert(behaviour: PlanAcceptance, row: PlanSeedRow, rows: ReadonlyMap<string, SeededRow>, bound: boolean): { code: string; facts: SeedModelFacts } | undefined {
    const target = this.seedTarget(row)
    // An insert that returns no row (MySQL has no RETURNING) gives whatever reads the row nothing to read.
    if (target === undefined || (bound && !target.facts.returnsRow) || (row.refs ?? []).some((ref) => !rows.has(ref.row))) return undefined
    const { model, file, facts } = target
    this.models.set(model.name, file)
    const nullable = new Set(facts.nullable)
    const entries: string[] = []
    const fixed = new Set<string>()
    const leave = (name: string, reason: string): void => {
      const detail = `seed ${row.as}.${name}`
      this.unwritten.push({ element: behaviour.id, detail, reason })
      this.usesUnwritten = true
      this.placeholder = true
      entries.push(`${quoteObjectKey(name)}: unwritten(${quoteString(prose(`${detail}: ${reason}`))})`)
    }
    for (const value of row.values ?? []) {
      const kind = facts.literals[value.name]
      const written = this.seedLiteral(kind, nullable.has(value.name), parseJson(value.json))
      if (written !== undefined) {
        entries.push(`${quoteObjectKey(value.name)}: ${written}`)
        // A null shares no unique value with another row; a reference reads a row this case inserted.
        if (written !== 'null') fixed.add(value.name)
      } else if (value.json.trim() === 'null') leave(value.name, `${model.name}.${value.name} is not known to take null`)
      else leave(value.name, kind === undefined ? `the type ${model.name}.${value.name} reads back as did not read, so ${value.json} is not written` : `${value.json} is no literal of the ${kind} ${model.name}.${value.name} reads back as`)
    }
    for (const ref of row.refs ?? []) {
      const target = rows.get(ref.row)!
      const column = ref.column ?? 'id'
      const expression = `${target.variable}${memberAccess(column)}`
      // A row left to given() types what it is read for as never, which fits any attribute.
      if (target.facts === undefined) {
        entries.push(`${quoteObjectKey(ref.name)}: ${expression}`)
        continue
      }
      const from = target.facts.literals[column]
      const to = facts.literals[ref.name]
      if (from === undefined || to === undefined || from !== to) leave(ref.name, `${ref.row}.${column} is not known to read back as the type ${model.name}.${ref.name} takes`)
      else if (target.facts.nullable.includes(column) && !nullable.has(ref.name)) leave(ref.name, `${ref.row}.${column} may be null, and ${model.name}.${ref.name} is not known to take null`)
      else entries.push(`${quoteObjectKey(ref.name)}: ${expression}`)
    }
    const set = new Set([...(row.values ?? []).map((value) => value.name), ...(row.refs ?? []).map((ref) => ref.name)])
    for (const name of facts.required) {
      if (!set.has(name)) leave(name, `the seed gives ${model.name}.${name} no value, and an insert needs one`)
    }
    for (const attributes of facts.unique ?? []) {
      if (attributes.every((name) => fixed.has(name))) this.fixedUnique.push({ element: behaviour.id, row: row.as, model: model.name, attributes: [...attributes] })
    }
    return { code: `${model.name}.forceCreate(${entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`})`, facts }
  }

  /** Whether a `has` row was written, which a route that does not exist yet cannot satisfy. */
  private databaseRow(behaviour: PlanAcceptance, row: NonNullable<PlanAcceptance['expect']['database']>[number], lines: string[]): boolean {
    let failsUnrouted = false
    for (const [side, values] of [['has', row.has], ['missing', row.missing]] as const) {
      if (!values?.length) continue
      const detail = `database ${row.table} ${side} ${values.map((value) => `${value.name} = ${value.json}`).join(', ')}`
      const found = this.modelFor(row.table)
      if (!found.model) {
        this.leave(behaviour, detail, found.reason, lines)
        continue
      }
      const model = found.model
      const conditions: string[] = []
      let reason: string | undefined
      for (const value of values) {
        const column = model.columns.find((candidate) => candidate.name === value.name || candidate.columnName === value.name)
        const parsed = parseJson(value.json)
        if (!column) reason ??= `${value.name} is no column the plan declares on ${model.name}`
        else if (!comparesWith(column, parsed)) reason ??= `${value.json} is no literal a ${column.type}${column.nullable ? ' (nullable)' : ''} column compares with`
        else conditions.push(`${quoteObjectKey(column.name)}: ${literal(parsed)}`)
      }
      if (reason !== undefined) {
        this.leave(behaviour, detail, reason, lines)
        continue
      }
      this.usesExpect = true
      lines.push(`    expect(await ${model.name}.where({ ${conditions.join(', ')} }).first())${side === 'has' ? '.not.toBeNull()' : '.toBeNull()'}`)
      if (side === 'has') failsUnrouted = true
    }
    return failsUnrouted
  }

  /** Each expected side effect, asserted on a fake bound before the request or command, which `using` releases when the test ends. */
  private expectedSideEffects(behaviour: PlanAcceptance): { fakes: Map<string, string>; asserted: string[]; failsUnrouted: boolean } {
    const fakes = new Map<string, string>()
    const asserted: string[] = []
    let failsUnrouted = false
    const faked = fakedKinds(this.plan, (behaviour.expect.sideEffects ?? []).map((entry) => entry.element))
    for (const expected of behaviour.expect.sideEffects ?? []) {
      const detail = `sideEffects ${expected.element}${expected.times === undefined ? '' : ` times ${expected.times}`}`
      const planned = this.plan.sideEffects.find((candidate) => candidate.id === expected.element)
      const upstream = planned && fakedUpstream(this.plan, planned, faked)
      if (planned && upstream) {
        // A faked event runs no listener and a faked job never runs, so this test cannot see what they would send.
        const service = upstream.kind === 'event' ? 'events' : 'the queue'
        this.leave(behaviour, detail, `${planned.name} is sent behind ${upstream.name}, and this test fakes ${service}: assert it in a second test carrying this id that does not`, asserted)
        if (expected.times !== 0) failsUnrouted = true
        continue
      }
      const found = this.sideEffectFor(expected.element)
      const fake = found.effect && FAKES[found.effect.kind]
      if (!found.effect || !fake) this.leave(behaviour, detail, found.reason ?? 'no fake records it', asserted)
      else {
        fakes.set(fake.binding, fake.member)
        const name = found.effect.name
        if (expected.times === undefined) asserted.push(`    ${fake.binding}.${fake.happens}(${name})`)
        else if (expected.times === 0) asserted.push(`    ${fake.binding}.${fake.never}(${name})`)
        else asserted.push(`    ${fake.binding}.${fake.times}(${name}, ${expected.times})`)
      }
      // One that must happen fails against a route that does not exist; one that must not happen passes there.
      if (expected.times !== 0) failsUnrouted = true
    }
    return { fakes, asserted, failsUnrouted }
  }

  /**
   * A behaviour that runs a console command (RFC 0046 §4): the `console()` call with the name the plan's
   * `make:command` call gives, then its exit code and order on the result, then the rows and side effects.
   * It fails first because the task generates the command after this test's step, so the kernel has no
   * command of that name yet, and is never listed by {@link planMayPassNow}.
   */
  private commandTest(behaviour: PlanAcceptance & { command: string }, title: string): string {
    const element = this.plan.commands.find((candidate) => candidate.id === behaviour.command)
    const read = element && readPlanConsoleCommand(element.command)
    if (!read || 'unread' in read) {
      // §2 refuses such a behaviour before approval; this guards a plan no check has read.
      this.refusals.push(`${behaviour.id} names the command ${behaviour.command}, which is no make:command call of the plan that names a console command.`)
      return ''
    }
    const lines: string[] = []
    for (const setup of behaviour.given) lines.push(this.given(setup))
    this.seedRows(behaviour, new Set(), lines)
    const reason = read.module !== undefined
      ? `it is written into the module ${read.module}, whose kernel a root test does not import`
      : !this.generatesHere(behaviour.command)
        ? `${behaviour.command} is generated by another task, so this test could pass before its implementation exists`
        : this.app.consoleEntry === undefined
          ? 'the application has no src/console.ts that parses and exports the console kernel as kernel'
          : undefined
    if (reason !== undefined) {
      this.leave(behaviour, `command ${read.name}`, `${reason}: run it through TestApp.console() and assert what the behaviour expects`, lines)
      return `  test(${title}, async () => {\n${lines.join('\n')}\n  })`
    }

    this.usesKernel = true
    // Loaded before the fakes, so what importing src/console.ts sends is not counted as the command's.
    lines.push('    const kernel = await consoleKernel()')
    const { fakes, asserted } = this.expectedSideEffects(behaviour)
    for (const [binding, member] of fakes) lines.push(`    using ${binding} = (await ready()).${member}()`)
    const call = `await (await ready()).console(kernel, ${quoteString(read.name)})`
    const { exitCode, order } = behaviour.expect
    const chain = [
      ...(exitCode === undefined ? [] : [`.assertExitCode(${exitCode})`]),
      ...(behaviour.expect.rows ?? []).map((entry) => `.assertRows(${literal(rowsArgument(entry))})`),
      ...(order === undefined ? [] : [`.assertOrdered(${literal(order)})`]),
    ]
    if (chain.length === 0) lines.push(`    ${call}`)
    else lines.push(`    const result = ${call}`, `    result${chain.join('')}`)
    for (const row of behaviour.expect.database ?? []) this.databaseRow(behaviour, row, lines)
    lines.push(...asserted)
    return `  test(${title}, async () => {\n${lines.join('\n')}\n  })`
  }

  test(behaviour: PlanAcceptance): string {
    const title = quoteString(`[${behaviour.id}] ${prose(behaviour.description)}`)
    const lines: string[] = []
    this.placeholder = false
    if (behaviour.route === undefined) {
      if (behaviour.command !== undefined) return this.commandTest({ ...behaviour, command: behaviour.command }, title)
      this.refusals.push(`${behaviour.id} names neither a route nor a command.`)
      return ''
    }
    const route = this.plan.routes.find((candidate) => candidate.id === behaviour.route)
    if (!route) {
      // §2 refuses a behaviour naming no route before approval; this guards a plan no check has read.
      this.refusals.push(`${behaviour.id} names the route ${behaviour.route}, which the plan does not declare.`)
      return ''
    }

    this.usesClient = true
    for (const setup of behaviour.given) lines.push(this.given(setup))
    const actor = behaviour.actor === 'guest' ? undefined : behaviour.actor
    const pathRows = this.pathRows(behaviour, route, actor)
    const rows = this.seedRows(behaviour, new Set([actor, ...[...pathRows.values()].map(({ row }) => row)]), lines)
    // A seeded row named as the actor signs in as that row, and a guest as nobody (RFC 0048 §1).
    const user = (actor === undefined ? undefined : rows.get(actor)?.variable) ?? this.namedActor(behaviour, route, lines)
    const known = new Map([...pathRows].flatMap(([param, { row, key }]) => {
      const seeded = rows.get(row)
      return seeded?.facts === undefined ? [] : [[param, `${seeded.variable}${memberAccess(key)}`] as const]
    }))
    const path = new RequestPath(new Set([...this.taken, ...this.sideEffectNames, ...[...rows.values()].map((row) => row.variable)]), known)
    const safe = route.method === 'GET'
    const url = path.request(route.path, safe ? queryString(behaviour.input) : '')
    for (const param of path.params) lines.push(this.given(`the :${param.label} parameter`, { name: param.variable, type: 'number | string' }))

    const { fakes, asserted, failsUnrouted: effectsFailUnrouted } = this.expectedSideEffects(behaviour)
    if (fakes.size > 0) {
      // Primed first, so withCsrf()'s GET / is not counted by the fakes the planned request is measured on.
      lines.push(`    const http = await client(${user})`)
      for (const [binding, member] of fakes) lines.push(`    using ${binding} = (await ready()).${member}()`)
    }

    const body = !safe && behaviour.input?.length ? `, ${literal(Object.fromEntries(behaviour.input.map(({ name, json }) => [name, parseJson(json)])))}` : ''
    const view = behaviour.expect.inertia === undefined ? undefined : this.plan.views.find((candidate) => candidate.id === behaviour.expect.inertia)
    // Accept: application/json takes the page as JSON through the same renderer, without the X-Inertia version check's 409.
    const receiver = `${fakes.size > 0 ? 'http' : `(await client(${user}))`}${view ? '.json()' : ''}`
    const chain: string[] = []
    const after: string[] = []
    let failsUnrouted = false
    const { status, redirect, errors } = behaviour.expect
    if (status !== undefined) {
      chain.push(`.assertStatus(${status})`)
      failsUnrouted = status !== 404
    }
    if (redirect !== undefined) {
      const target = path.redirect(redirect)
      if (target === null) this.leave(behaviour, `redirect ${redirect}`, 'it names a parameter the route does not, whose value only the implementation knows', after)
      else {
        chain.push(`.assertRedirect(${target})`)
        failsUnrouted = true
      }
    }
    if (behaviour.expect.inertia !== undefined) {
      if (view) {
        chain.push(`.assertInertia(${quoteString(view.page)})`)
        failsUnrouted = true
      } else this.leave(behaviour, `inertia ${behaviour.expect.inertia}`, 'the plan declares no such view', after)
    }
    // Before the order, so a failed case reports which rows are there before their order (RFC 0047 §3).
    for (const entry of behaviour.expect.rows ?? []) {
      chain.push(`.assertRows(${literal(rowsArgument(entry))})`)
      // A missing route's 404 holds none of the rows a plan names, so the call fails as unreadable there.
      failsUnrouted = true
    }
    // On the request itself, so `plan:verify` ties it to the planned request (RFC 0046 §4); a missing route answers no rows.
    if (behaviour.expect.order !== undefined) {
      chain.push(`.assertOrdered(${literal(behaviour.expect.order)})`)
      failsUnrouted = true
    }
    const request = `${receiver}.${route.method.toLowerCase()}(${url}${body})${chain.join('')}`
    if (errors?.length) {
      this.usesExpect = true
      lines.push(`    const response = await ${request}`)
      lines.push('    const body = await response.json<{ errors?: Record<string, unknown> }>()')
      lines.push(`    expect(Object.keys(body.errors ?? {})).toEqual(expect.arrayContaining([${errors.map((field) => quoteString(field)).join(', ')}]))`)
      failsUnrouted = true
    } else {
      lines.push(`    await ${request}`)
    }
    lines.push(...after)
    for (const row of behaviour.expect.database ?? []) {
      if (this.databaseRow(behaviour, row, lines)) failsUnrouted = true
    }
    lines.push(...asserted)
    if (effectsFailUnrouted) failsUnrouted = true
    if (status === 404) {
      this.leave(behaviour, 'status 404', 'a route that does not exist yet answers 404 as well, so assert what tells the two apart', lines)
    } else if (!failsUnrouted) {
      this.leave(behaviour, 'expect', 'nothing written here fails against a route that does not exist yet, so assert what the behaviour changes', lines)
    }
    // A setup or an `unwritten()` call is where the test is made to fail first; a marked behaviour is asked to pass.
    const before = this.placeholder || this.holding.has(behaviour.id) ? undefined : this.answersBefore(route)
    if (before) this.mayPassNow.push({ id: behaviour.id, because: before })
    return `  test(${title}, async () => {\n${lines.join('\n')}\n  })`
  }

  /** The header lines naming each seeded set of unique attributes, which no reset written here keeps apart across cases and runs. */
  private fixedUniqueNote(): string[] {
    if (this.fixedUnique.length === 0) return []
    // prose() keeps a name holding a line break from ending the comment.
    const named = [...new Set(this.fixedUnique.map(({ model, attributes }) => prose(uniqueLabel(model, attributes))))]
    return [
      `// Seeds below write fixed values into columns two rows may not share (${named.join(', ')}). Rows stay in the`,
      '// database after a run, so a later case or run seeding the same value fails at its insert, before its request:',
      '// reset the test database before each case, or delete those rows yourself. resetDatabase() from config/database.ts',
      '// drops every table and migrates again, so point the tests at a database of their own first (TEST_DATABASE_URL on SQLite).',
    ]
  }

  source(planFile: string, stepId: string, describeName: string, tests: readonly string[]): string {
    const testImports = ['beforeAll', 'describe', ...(this.usesExpect ? ['expect'] : []), 'test']
    const imports = [
      `import { ${testImports.join(', ')} } from 'bun:test'`,
      `import { TestApp${this.usesKernel ? ', type TestConsoleKernel' : ''} } from '@guren/testing'`,
      ...[...this.models, ...this.classes].sort(([left], [right]) => (left < right ? -1 : 1)).map(([name, file]) => `import { ${name} } from '${importSpecifier(this.path, file)}'`),
    ]
    const helpers = [
      [
        `// Written by plan:scaffold from ${prose(planFile)} (${stepId}). Keep each title's id, and the request or`,
        '// console() call it makes: plan:verify finds a behaviour by its id, and each test fails until its implementation exists.',
        '// Rows are yours to set up and clean up: a row another test left can pass or fail a database expectation.',
        ...this.fixedUniqueNote(),
        '// The beforeAll below boots the application before any hook or setup of yours runs; open a hook of your',
        '// own with `await ready()`, so a boot that fails is what each test reports rather than a database error.',
        ...(this.plan.screens === 'first'
          ? ['// Prototype fixtures are off: a route still on its fixture answers 501 once its middleware and contract pass.']
          : []),
        'let booted: Promise<TestApp> | undefined',
      ].join('\n'),
      [
        '/** The booted application; once a boot fails, every call rejects with that failure. */',
        'function ready(): Promise<TestApp> {',
        `  booted ??= import('${importSpecifier(this.path, this.app.entry)}')`,
        `    .then(({ default: app }) => TestApp.fromApp(app${this.plan.screens === 'first' ? ', { prototypeFixtures: false }' : ''}))`,
        '    .catch((error: unknown) => {',
        `      throw new Error(\`${SKELETON_BOOT_FAILED} \${error instanceof Error ? error.message : String(error)}\`, { cause: error })`,
        '    })',
        '  return booted',
        '}',
      ].join('\n'),
      ...(this.usesClient
        ? [
          [
            '/** The application, acting as `actor` when given; primed for CSRF where it is mounted. */',
            'async function client(actor?: object): Promise<TestApp> {',
            '  const http = actor === undefined ? await ready() : (await ready()).actingAs(actor)',
            '  try {',
            '    return await http.withCsrf()',
            '  } catch (error) {',
            '    // For an application with no CSRF middleware, which issues no XSRF-TOKEN; one mounting it with `cookie: false` is not handled.',
            `    if (error instanceof Error && error.message.startsWith(${quoteString(PLAN_TESTS_CSRF_ABSENT)})) return http`,
            '    throw error',
            '  }',
            '}',
          ].join('\n'),
          ]
        : []),
      ...(this.usesKernel && this.app.consoleEntry !== undefined
        ? [
          [
            '/** The console kernel, imported once the application has booted, so a boot that fails is what each test reports. */',
            'async function consoleKernel(): Promise<TestConsoleKernel> {',
            '  await ready()',
            `  const { kernel } = await import('${importSpecifier(this.path, this.app.consoleEntry)}')`,
            '  return kernel',
            '}',
          ].join('\n'),
          ]
        : []),
      [
        '// A beforeAll that throws fails as one unnamed case, so the failure is printed for plan:verify and kept in',
        "// `booted` for each test to rethrow by name. Bun's hook timeout defaults to 5 s, shorter than some boots.",
        'beforeAll(async () => {',
        '  await ready().catch((error: unknown) => {',
        '    console.error(`error: ${error instanceof Error ? error.message : String(error)}`)',
        '  })',
        '}, 120_000)',
      ].join('\n'),
      ...(this.usesGiven
        ? ["/** Setup the plan states in prose: replace each call with that setup, or the test fails here. */\nfunction given<T = void>(setup: string): T {\n  throw new Error(`Write this setup first: ${setup}`)\n}"]
        : []),
      ...(this.usesUnwritten
        ? ["/** An expectation the plan states, or a value an insert needs, that plan:scaffold could not write: replace each call with it. */\nfunction unwritten(expectation: string): never {\n  throw new Error(`Write this assertion first: ${expectation}`)\n}"]
        : []),
    ]
    return `${imports.join('\n')}\n\n${helpers.join('\n\n')}\n\ndescribe(${quoteString(prose(describeName))}, () => {\n${tests.join('\n\n')}\n})\n`
  }
}

/** `User.email`, or `Membership(teamId, userId)` for a set of several attributes. */
export function uniqueLabel(model: string, attributes: readonly string[]): string {
  return attributes.length === 1 ? `${model}.${attributes[0]}` : `${model}(${attributes.join(', ')})`
}

function describeTask(plan: PlanDraft, task: PlanDerivedTask): string {
  switch (task.title.kind) {
    case 'foundation':
      return `${plan.title}: foundation`
    case 'screens':
      return `${plan.title}: screens`
    case 'entity':
    case 'story':
      return task.title.name
    case 'cross':
      return task.title.models.join(', ')
  }
}

/** The step's tests, one per behaviour, through one emitter: what `emitPlanTests()` and `planMayPassNow()` share. */
function writeTests(plan: PlanDraft, derivation: PlanTaskDerivation, task: PlanDerivedTask, step: PlanDerivedStep, path: string, app: PlanTestsApp) {
  const failsFirst = step.verify.includes('tests:fail')
  const placements = planCommandPlacements(plan)
  const emitter = new TestsEmitter(
    plan,
    path,
    app,
    (route) => (failsFirst ? routeAnswersBefore(plan, derivation, task, route) : undefined),
    (command) => placements.get(command) === task.id,
  )
  const wanted = new Set(step.acceptanceIds)
  const behaviours = plan.tasks.flatMap((intent) => intent.acceptance).filter((behaviour) => wanted.has(behaviour.id))
  return { emitter, wanted, behaviours, tests: behaviours.map((behaviour) => emitter.test(behaviour)) }
}

/**
 * Every behaviour whose test, as `plan:scaffold` writes it, may pass before its implementation exists: one with no
 * `alreadyHolds` mark, on a route that answers already ({@link routeAnswersBefore}), with no `unwritten()` call and no
 * `given()` but the actor's on a route that needs no user. The scaffold reports it, the §2 checks warn on it before
 * approval. `rootModels` are the root's model classes now; a tests step finds them, and the plan's root side effects,
 * as the tasks ahead left them plus those its own task's scaffold step wrote.
 */
export function planMayPassNow(
  plan: PlanDraft,
  derivation: PlanTaskDerivation,
  rootModels: Iterable<string>,
  seedModels?: PlanTestsApp['seedModels'],
): PlanMayPassNow[] {
  const present = new Set(rootModels)
  const models = plan.models.filter((model) => !model.module)
  const effects = plan.sideEffects.filter((effect) => !effect.module)
  const key = (effect: PlanSideEffect, name = effect.name): string => `${effect.kind}:${name}`
  const presentEffects = new Set(effects.flatMap((effect) => {
    if (effect.change.kind === 'rename') return [key(effect, effect.change.from)]
    return effect.change.kind === 'add' ? [] : [key(effect)]
  }))
  const owned = (task: PlanDerivedTask, id: string): boolean => task.steps.some((owner) => owner.elementIds.includes(id))
  const found: PlanMayPassNow[] = []
  for (const task of derivation.tasks) {
    const step = task.steps.find((candidate) => candidate.kind === 'tests')
    if (step) {
      const scaffolded = task.steps.filter((candidate) => candidate.kind === 'scaffold').flatMap((candidate) => candidate.generates)
      const names = [...present, ...models.filter((model) => scaffolded.includes(model.id)).map((model) => model.name)]
      const modelFiles = Object.fromEntries(names.map((name) => [name, `${MODELS_DIR}/${name}.ts`]))
      const effectKeys = [...presentEffects, ...effects.filter((effect) => scaffolded.includes(effect.id)).map((effect) => key(effect))]
      const sideEffectFiles = Object.fromEntries(effectKeys.map((entry) => {
        const [kind, name] = entry.split(':') as [PlanSideEffect['kind'], string]
        return [entry, `${SIDE_EFFECT_DIRS[kind]}/${name}.ts`]
      }))
      const { emitter } = writeTests(plan, derivation, task, step, planTestsFilePath('plan', task), { entry: 'src/app.ts', modelFiles, sideEffectFiles, consoleEntry: 'src/console.ts', ...(seedModels ? { seedModels } : {}) })
      found.push(...emitter.mayPassNow.map(({ id, because }) => ({ id, step: step.id, because })))
    }
    for (const model of models.filter((candidate) => owned(task, candidate.id))) {
      if (model.change.kind === 'drop') present.delete(model.name)
      else if (model.change.kind === 'rename') present.delete(model.change.from)
      if (model.change.kind === 'add' || model.change.kind === 'rename') present.add(model.name)
    }
    for (const effect of effects.filter((candidate) => owned(task, candidate.id))) {
      if (effect.change.kind === 'drop') presentEffects.delete(key(effect))
      else if (effect.change.kind === 'rename') presentEffects.delete(key(effect, effect.change.from))
      if (effect.change.kind === 'add' || effect.change.kind === 'rename') presentEffects.add(key(effect))
    }
  }
  return found
}

/** What `plan:scaffold` writes for a `tests` step. Pure: the caller reads the application and writes the result. */
export function emitPlanTests(
  plan: PlanDraft,
  derivation: PlanTaskDerivation,
  task: PlanDerivedTask,
  step: PlanDerivedStep,
  context: { slug: string; planFile: string; path?: string },
  app: PlanTestsApp,
): PlanTestsOutput {
  const path = context.path ?? planTestsFilePath(context.slug, task)
  const { emitter, wanted, behaviours, tests } = writeTests(plan, derivation, task, step, path, app)
  const contents = emitter.source(context.planFile, step.id, describeTask(plan, task), tests)
  // A body, a database value, an error key or a page name is written as the plan spells it, and plan:verify would select the file by an id in it.
  const foreign = [...new Set(bracketedTokens(contents).filter((token) => isAcceptanceId(token) && !wanted.has(token)))]
  for (const id of foreign) emitter.refusals.push(`[${id}] would be carried by ${path}, which is not a behaviour of this step; plan:verify needs each behaviour in one test file.`)
  return {
    file: { elements: behaviours.map((behaviour) => behaviour.id), path, contents },
    unwritten: emitter.unwritten,
    fixedUnique: emitter.fixedUnique,
    mayPassNow: emitter.mayPassNow.map(({ id }) => id),
    refusals: emitter.refusals,
  }
}
