/**
 * Which routes the existing tests request (RFC 0030 §2): `TestApp` calls read from each
 * test file's AST, matched against the route graph. A receiver is a `TestApp` only where
 * the file says so, matched by name within the file (not by scope) and never across
 * files; a request on what an imported helper returns is reported unresolved, as is a
 * path the file does not spell. Route patterns are lexed with `PATH_PARAM_PATTERN` and
 * compared here, since `@guren/cli` does not depend on hono at runtime.
 */

import { posix } from 'node:path'

import type { File } from '@babel/types'

import { literalString, memberKeyName, unwrapTypeAssertion, walk, type BabelNode } from './ast-walk'
import { toPosixRelative } from './discovery'
import type { ParseCache } from './parse-cache'
import { bracketedTokens } from './plan/acceptance-status'
import { importedLocals, importedNamespaces } from './plugin-calls'
import { PATH_PARAM_PATTERN } from './utils'

const TESTING = '@guren/testing'

/**
 * `TestApp` members returning a `PendingTestResponse`, by the method of the route that answers;
 * `tests/test-requests.test.ts` pins them to the class. hono answers a HEAD with the GET route.
 */
export const REQUEST_METHODS: Readonly<Record<string, string>> = { get: 'GET', head: 'GET', post: 'POST', put: 'PUT', patch: 'PATCH', delete: 'DELETE', query: 'QUERY' }
/** `TestApp` members returning a `TestApp` or a promise of one; `withCsrf(path = '/')` also GETs its path. */
export const BUILDERS: ReadonlySet<string> = new Set(['actingAs', 'json', 'withHeaders', 'withHeader', 'withCsrf'])

/** The `TestApp` member that runs a console command (RFC 0046 §1); `tests/test-requests.test.ts` pins it to the class. */
export const CONSOLE_METHOD = 'console'
/** The member asserting an order on a response or a console result (RFC 0046 §2), pinned to those classes by the same test. */
export const ORDER_ASSERTION = 'assertOrdered'
/** The member asserting rows on a response or a console result (RFC 0047 §1), pinned to those classes by the same test. */
export const ROWS_ASSERTION = 'assertRows'

/** A `TestApp` fake an expected side effect is asserted on (RFC 0044 §4), by the member that binds it. */
export type FakeKind = 'events' | 'broadcasts' | 'queue' | 'notifications'
export const FAKE_METHODS: Readonly<Record<string, FakeKind>> = { fakeEvents: 'events', fakeBroadcasts: 'broadcasts', fakeQueue: 'queue', fakeNotifications: 'notifications' }

/** What an assertion says of a class: `classAt` is its class argument, `'list'` an array of them, `null` every class. */
interface AssertionShape {
  says: 'happens' | 'never' | 'times'
  classAt: number | 'list' | null
}

/** Every `assert*` member of each fake; `tests/plan-expected-side-effects.test.ts` pins them to the classes of `@guren/testing`. */
export const FAKE_ASSERTIONS: Readonly<Record<FakeKind, Readonly<Record<string, AssertionShape>>>> = {
  events: {
    assertDispatched: { says: 'happens', classAt: 0 },
    assertDispatchedWith: { says: 'happens', classAt: 0 },
    assertDispatchedInOrder: { says: 'happens', classAt: 'list' },
    assertDispatchedTimes: { says: 'times', classAt: 0 },
    assertNotDispatched: { says: 'never', classAt: 0 },
    assertNothingDispatched: { says: 'never', classAt: null },
  },
  broadcasts: {
    assertBroadcast: { says: 'happens', classAt: 0 },
    assertBroadcastOn: { says: 'happens', classAt: 1 },
    assertBroadcastTimes: { says: 'times', classAt: 0 },
    assertNotBroadcast: { says: 'never', classAt: 0 },
    assertNothingBroadcast: { says: 'never', classAt: null },
  },
  queue: {
    assertPushed: { says: 'happens', classAt: 0 },
    assertPushedOn: { says: 'happens', classAt: 1 },
    assertPushedWithDelay: { says: 'happens', classAt: 0 },
    assertPushedTimes: { says: 'times', classAt: 0 },
    assertNotPushed: { says: 'never', classAt: 0 },
    assertNothingPushed: { says: 'never', classAt: null },
  },
  notifications: {
    assertSent: { says: 'happens', classAt: 0 },
    assertSentTo: { says: 'happens', classAt: 1 },
    assertSentTimes: { says: 'times', classAt: 0 },
    assertNotSent: { says: 'never', classAt: 0 },
    assertNothingSent: { says: 'never', classAt: null },
  },
}

export interface FakeAssertion extends TestRequestSite {
  fake: FakeKind
  says: AssertionShape['says']
  /** The class, imported from a module of its name; `null` for an assertion on every class of the fake. */
  className: string | null
  /** The module the class is imported from, app-relative without an extension, or the package specifier. */
  from?: string
  /** The line the fake's binding is made on; the assertion's own line for a `fake*()` chained into it. */
  boundLine: number
  /** The count a `times` assertion spells. */
  times?: number
}

/** An assertion on a fake whose class or count the file does not spell. */
export interface UnreadFakeAssertion extends TestRequestSite {
  fake: FakeKind
  reason: string
}

/** A `console()` call on a `TestApp` whose command name the file spells. */
export interface ConsoleRun extends TestRequestSite {
  name: string
}

/** A `console()` call whose name or receiver the file does not spell. */
export interface UnreadConsoleRun extends TestRequestSite {
  reason: string
}

/** What an `assertOrdered()` argument may spell: strings, numbers, arrays and objects of them. */
export type OrderLiteral = string | number | OrderLiteral[] | { [key: string]: OrderLiteral }

/** The request or `console()` call an assertion is made on the result of, by that call's line and text. */
export interface OrderTarget {
  line: number
  text: string
}

/** An `assertOrdered()` on the result of a request or a `console()` call: chained on it, or on a `const` bound to it. */
export interface OrderAssertion extends TestRequestSite {
  on: OrderTarget
  literal: OrderLiteral
}

/** An `assertOrdered()` whose argument is outside the literal grammar, or whose receiver is no call the reader binds. */
export interface UnreadOrderAssertion extends TestRequestSite {
  on?: OrderTarget
  reason: string
}

/** What an `assertRows()` argument may spell: the order grammar with booleans, `null` and negative numbers, which a row may hold. */
export type RowsLiteral = null | boolean | string | number | RowsLiteral[] | { [key: string]: RowsLiteral }

/** An `assertRows()` on the result of a request or a `console()` call, bound as an `assertOrdered()` is. */
export interface RowsAssertion extends TestRequestSite {
  on: OrderTarget
  literal: RowsLiteral
}

/** An `assertRows()` whose argument is outside the literal grammar, or whose receiver is no call the reader binds. */
export type UnreadRowsAssertion = UnreadOrderAssertion

/** A path segment the file spells, or one a runtime value fills whole. */
export type TestRequestSegment = { literal: string } | { runtime: true }

type TestRequestTarget =
  | { kind: 'path'; method: string; segments: TestRequestSegment[] }
  | { kind: 'tool'; name: string }

export interface TestRequestSite {
  /** App-relative, POSIX separators. */
  file: string
  line: number
  /** The call as written: `POST /tickets/${…}/close`, or `agent().call('tickets_close')`. */
  text: string
}

export interface TestRequest extends TestRequestSite {
  target: TestRequestTarget
}

export type UnresolvedReason = 'dynamicPath' | 'partialSegment' | 'unknownReceiver' | 'localReceiver' | 'routePattern' | 'routeOrder'

export interface UnresolvedTestRequest extends TestRequestSite {
  reason: UnresolvedReason
  /** The HTTP method; absent for an agent tool call, which only a route publishing a tool can answer. */
  method?: string
}

export interface TestRequestScan {
  requests: TestRequest[]
  unresolved: UnresolvedTestRequest[]
  /** Test files that did not parse, so their requests were not read. */
  unparsed: string[]
}

export interface TestRequestRoute {
  method: string
  path: string
  toolName?: string
}

const RUNTIME = Symbol('runtime')
type PathPart = string | typeof RUNTIME

/** Stands for a runtime value inside a joined path, and for a param token inside a masked route path. */
const HOLE = '\u{E000}'

interface Receivers {
  aliases: ReadonlySet<string>
  namespaces: ReadonlySet<string>
  /** Value imports, whose calls return something the file does not show. */
  imported: ReadonlySet<string>
  /** Every same-file function by name; one not in `functions` returns what its annotation does not say. */
  local: ReadonlySet<string>
  names: Set<string>
  functions: Set<string>
  /** Bindings holding what such a call returned, and which kind of call it was. */
  foreign: Map<string, ForeignReason>
  agents: Set<string>
  /** Bindings holding a fake a `TestApp` bound; `mixed` for a name bound to two kinds in the file. */
  fakes: Map<string, FakeKind | 'mixed'>
  /** The first line each fake binding is made on. */
  fakeLines: Map<string, number>
}

type ForeignReason = Extract<UnresolvedReason, 'unknownReceiver' | 'localReceiver'>

/** `TestApp`, an alias of it, or `testing.TestApp` through a namespace import, as a type or a value. */
function namesTestApp(name: BabelNode, receivers: Receivers): boolean {
  if (name.type === 'Identifier') return receivers.aliases.has(name.name as string)
  const [namespace, member] = name.type === 'TSQualifiedName'
    ? [name.left as BabelNode, name.right as BabelNode]
    : name.type === 'MemberExpression' && !name.computed ? [name.object as BabelNode, name.property as BabelNode] : []
  return namespace?.type === 'Identifier' && receivers.namespaces.has(namespace.name as string)
    && member?.type === 'Identifier' && member.name === 'TestApp'
}

function typeNamesTestApp(node: BabelNode | undefined, receivers: Receivers): boolean {
  if (!node) return false
  if (node.type === 'TSTypeAnnotation') return typeNamesTestApp(node.typeAnnotation as BabelNode, receivers)
  if (node.type === 'TSUnionType') return (node.types as BabelNode[]).some((type) => typeNamesTestApp(type, receivers))
  if (node.type !== 'TSTypeReference') return false
  const name = node.typeName as BabelNode
  if (namesTestApp(name, receivers)) return true
  const params = (node.typeParameters as BabelNode | undefined)?.params as BabelNode[] | undefined
  return name.type === 'Identifier' && name.name === 'Promise' && params?.length === 1 && typeNamesTestApp(params[0], receivers)
}

function valueImports(ast: File): Set<string> {
  const names = new Set<string>()
  for (const statement of ast.program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.importKind === 'type') continue
    for (const specifier of statement.specifiers) {
      if (specifier.type === 'ImportSpecifier' && specifier.importKind === 'type') continue
      names.add(specifier.local.name)
    }
  }
  return names
}

/** `const NAME = '…'` anywhere in the file; a name bound twice to different strings is dropped. */
function stringConstants(ast: File): Map<string, string> {
  const values = new Map<string, string | null>()
  walk(ast.program, (node) => {
    if (node.type !== 'VariableDeclaration' || node.kind !== 'const') return
    for (const declarator of node.declarations as BabelNode[]) {
      const id = declarator.id as BabelNode
      if (id.type !== 'Identifier') continue
      const value = literalString(declarator.init)
      const name = id.name as string
      values.set(name, values.has(name) && values.get(name) !== value ? null : value)
    }
  })
  const constants = new Map<string, string>()
  for (const [name, value] of values) if (value !== null) constants.set(name, value)
  return constants
}

interface CalleeMember {
  object: BabelNode
  name: string
  line: number
}

function calleeMember(node: BabelNode): CalleeMember | undefined {
  if (node.type !== 'CallExpression') return undefined
  const callee = node.callee as BabelNode
  if (callee.type !== 'MemberExpression' && callee.type !== 'OptionalMemberExpression') return undefined
  const property = callee.property as BabelNode
  const name = memberKeyName({ computed: Boolean(callee.computed), key: property as never })
  // The method's own line: a chain puts the receiver lines above the call.
  return name === undefined ? undefined : { object: callee.object as BabelNode, name, line: property.loc?.start.line ?? 0 }
}

function isTestApp(value: unknown, receivers: Receivers): boolean {
  const node = unwrapTypeAssertion(value as BabelNode)
  if (!node) return false
  if (node.type === 'AwaitExpression') return isTestApp(node.argument, receivers)
  if (node.type === 'Identifier') return receivers.names.has(node.name as string)
  if (node.type !== 'CallExpression') return false
  const callee = node.callee as BabelNode
  if (callee.type === 'Identifier') return receivers.functions.has(callee.name as string)
  const member = calleeMember(node)
  if (!member) return false
  if (namesTestApp(unwrapTypeAssertion(member.object), receivers)) return true
  return BUILDERS.has(member.name) && isTestApp(member.object, receivers)
}

/**
 * What a call to an imported function returns, or to a same-file one not annotated to return a
 * `TestApp`: either may be a `TestApp` the file never names.
 */
function foreignReason(value: unknown, receivers: Receivers): ForeignReason | undefined {
  const node = unwrapTypeAssertion(value as BabelNode)
  if (!node || isTestApp(node, receivers)) return undefined
  if (node.type === 'AwaitExpression') return foreignReason(node.argument, receivers)
  if (node.type === 'Identifier') return receivers.foreign.get(node.name as string)
  if (node.type !== 'CallExpression') return undefined
  const callee = node.callee as BabelNode
  if (callee.type === 'Identifier') {
    const name = callee.name as string
    if (receivers.imported.has(name)) return 'unknownReceiver'
    return receivers.local.has(name) ? 'localReceiver' : undefined
  }
  const member = calleeMember(node)
  return member !== undefined && BUILDERS.has(member.name) ? foreignReason(member.object, receivers) : undefined
}

function isAgent(value: unknown, receivers: Receivers): boolean {
  const node = unwrapTypeAssertion(value as BabelNode)
  if (node.type === 'Identifier') return receivers.agents.has(node.name as string)
  const member = calleeMember(node)
  return member?.name === 'agent' && isTestApp(member.object, receivers)
}

/** The fake `value` is: a binding of one, or a `fake*()` call on a `TestApp`. */
function fakeKind(value: unknown, receivers: Receivers): FakeKind | 'mixed' | undefined {
  const node = unwrapTypeAssertion(value as BabelNode)
  if (!node) return undefined
  if (node.type === 'Identifier') return receivers.fakes.get(node.name as string)
  const member = calleeMember(node)
  return member !== undefined && Object.hasOwn(FAKE_METHODS, member.name) && isTestApp(member.object, receivers) ? FAKE_METHODS[member.name] : undefined
}

function returnsTestApp(fn: BabelNode, receivers: Receivers): boolean {
  if (typeNamesTestApp(fn.returnType as BabelNode | undefined, receivers)) return true
  const body = fn.body as BabelNode
  return fn.type === 'ArrowFunctionExpression' && body.type !== 'BlockStatement' && isTestApp(body, receivers)
}

/** Grows the receiver names to a fixed point, since a binding may be declared before what makes it one. */
function collectReceivers(ast: File, local: ReadonlySet<string>): Receivers {
  const receivers: Receivers = {
    aliases: importedLocals(ast, { specifier: TESTING, exportName: 'TestApp' }),
    namespaces: importedNamespaces(ast, TESTING),
    imported: valueImports(ast),
    local,
    names: new Set(),
    functions: new Set(),
    foreign: new Map(),
    agents: new Set(),
    fakes: new Map(),
    fakeLines: new Map(),
  }
  const addTo = (set: Set<string>, name: string): boolean => (set.has(name) ? false : (set.add(name), true))
  const bindFake = (name: string, value: unknown): boolean => {
    const fake = fakeKind(value, receivers)
    const current = receivers.fakes.get(name)
    if (fake === undefined || current === fake || current === 'mixed') return false
    receivers.fakes.set(name, current === undefined ? fake : 'mixed')
    const line = (value as BabelNode).loc?.start.line ?? 0
    receivers.fakeLines.set(name, Math.min(receivers.fakeLines.get(name) ?? line, line))
    return true
  }
  const bind = (name: string, value: unknown): boolean => {
    if (bindFake(name, value)) return true
    if (isTestApp(value, receivers)) return addTo(receivers.names, name)
    if (isAgent(value, receivers)) return addTo(receivers.agents, name)
    const reason = foreignReason(value, receivers)
    const current = receivers.foreign.get(name)
    // Names match across scopes, so two bindings of one name must only escalate, never trade places, or the loop never settles.
    if (reason === undefined || current === reason || current === 'unknownReceiver') return false
    receivers.foreign.set(name, reason)
    return true
  }
  for (let changed = true; changed;) {
    changed = false
    walk(ast.program, (node) => {
      if (node.type === 'Identifier' && typeNamesTestApp(node.typeAnnotation as BabelNode | undefined, receivers)) {
        changed = addTo(receivers.names, node.name as string) || changed
      } else if (node.type === 'VariableDeclarator' && (node.id as BabelNode).type === 'Identifier') {
        const name = (node.id as BabelNode).name as string
        const init = node.init as BabelNode | null
        if (init && (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression')) {
          if (returnsTestApp(init, receivers)) changed = addTo(receivers.functions, name) || changed
        } else if (init) changed = bind(name, init) || changed
      } else if (node.type === 'AssignmentExpression' && (node.left as BabelNode).type === 'Identifier') {
        changed = bind((node.left as BabelNode).name as string, node.right) || changed
      } else if (node.type === 'FunctionDeclaration' && node.id && returnsTestApp(node, receivers)) {
        changed = addTo(receivers.functions, (node.id as BabelNode).name as string) || changed
      }
    })
  }
  return receivers
}

/** The parts a path argument spells, a runtime value standing for what the file does not; `null` when nothing is spelled. */
function pathParts(value: unknown, constants: ReadonlyMap<string, string>): PathPart[] | null {
  const node = unwrapTypeAssertion(value as BabelNode)
  const literal = literalString(node)
  if (literal !== null) return [literal]
  if (node.type === 'Identifier' && constants.has(node.name as string)) return [constants.get(node.name as string)!]
  const part = (expression: unknown): PathPart[] => pathParts(expression, constants) ?? [RUNTIME]
  if (node.type === 'TemplateLiteral') {
    const quasis = node.quasis as Array<{ value: { cooked?: string | null } }>
    const expressions = node.expressions as BabelNode[]
    return quasis.flatMap((quasi, index) => [quasi.value.cooked ?? '', ...(index < expressions.length ? part(expressions[index]) : [])])
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = pathParts(node.left, constants)
    return left === null ? null : [...left, ...part(node.right)]
  }
  return null
}

/**
 * Segments of the path before any query or fragment, or why they cannot be read. Empty
 * segments are kept, since hono is strict: `/posts/` is `['posts', '']`, not `/posts`.
 */
function pathSegments(parts: readonly PathPart[]): TestRequestSegment[] | 'dynamicPath' | 'partialSegment' {
  const joined = parts.map((part) => (part === RUNTIME ? HOLE : part)).join('')
  const origin = /^https?:\/\/[^/?#]*/u.exec(joined)?.[0] ?? ''
  const path = (joined.slice(origin.length).split(/[?#]/u)[0] ?? '') || '/'
  if (origin.includes(HOLE) || !path.startsWith('/')) return 'dynamicPath'
  const segments: TestRequestSegment[] = []
  for (const segment of path.slice(1).split('/')) {
    if (!segment.includes(HOLE)) segments.push({ literal: segment })
    else if (segment === HOLE) segments.push({ runtime: true })
    else return 'partialSegment'
  }
  return segments
}

function describePath(method: string, parts: readonly PathPart[]): string {
  return `${method} ${parts.map((part) => (part === RUNTIME ? '${…}' : part)).join('')}`
}

function startsLikePath(parts: readonly PathPart[] | null): boolean {
  const first = parts?.[0]
  return typeof first === 'string' && (first.startsWith('/') || /^https?:\/\//u.test(first))
}

type ScannedCall =
  | { kind: 'request'; request: TestRequest }
  | { kind: 'unresolved'; request: UnresolvedTestRequest }
  /** A call handing a `TestApp` (or its agent) to code the file may not show, which could request anything. */
  | { kind: 'handoff'; site: TestRequestSite; callee?: string }
  | { kind: 'assertions'; assertions: FakeAssertion[] }
  | { kind: 'unreadAssertions'; assertions: UnreadFakeAssertion[] }
  | { kind: 'console'; run: ConsoleRun }
  | { kind: 'unreadConsole'; run: UnreadConsoleRun }
  | { kind: 'order'; order: OrderAssertion }
  | { kind: 'unreadOrder'; order: UnreadOrderAssertion }
  | { kind: 'rows'; rows: RowsAssertion }
  | { kind: 'unreadRows'; rows: UnreadRowsAssertion }

function calleeText(callee: BabelNode): string | undefined {
  if (callee.type === 'Identifier') return callee.name as string
  if (callee.type !== 'MemberExpression' && callee.type !== 'OptionalMemberExpression') return undefined
  const object = calleeText(callee.object as BabelNode)
  const name = memberKeyName({ computed: Boolean(callee.computed), key: callee.property as never })
  return object === undefined || name === undefined ? undefined : `${object}.${name}`
}

interface ScannedEntry {
  /** The call's source offset, which the case scan places it by. */
  start: number
  call: ScannedCall
}

/** Local name → class, for each value import of a module named after what it imports (`import { X } from '../Events/X'`). */
function classImports(ast: File, file: string): Map<string, { name: string; from: string }> {
  const classes = new Map<string, { name: string; from: string }>()
  for (const statement of ast.program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.importKind === 'type') continue
    const specifier = statement.source.value
    const resolved = specifier.startsWith('.') ? posix.join(posix.dirname(file), specifier) : specifier.startsWith('@/') ? specifier.slice(2) : specifier
    const from = resolved.replace(/\.[cm]?[jt]sx?$/u, '')
    const module = from.split('/').pop()
    if (module === undefined) continue
    for (const entry of statement.specifiers) {
      if (entry.type === 'ImportDefaultSpecifier') classes.set(entry.local.name, { name: module, from })
      if (entry.type !== 'ImportSpecifier' || entry.importKind === 'type') continue
      const imported = entry.imported.type === 'Identifier' ? entry.imported.name : entry.imported.value
      if (imported === module) classes.set(entry.local.name, { name: imported, from })
    }
  }
  return classes
}

/** An `assert*` call on a fake, with each class it names through an import of a module of that name. */
function scanAssertion(
  member: { object: BabelNode; name: string; line: number },
  args: BabelNode[],
  file: string,
  receivers: Receivers,
  classes: ReadonlyMap<string, { name: string; from: string }>,
): ScannedCall | undefined {
  const fake = fakeKind(member.object, receivers)
  if (fake === undefined) return undefined
  const site = { file, line: member.line }
  const receiver = unwrapTypeAssertion(member.object)
  const boundLine = receiver.type === 'Identifier' ? (receivers.fakeLines.get(receiver.name as string) ?? member.line) : member.line
  if (fake === 'mixed') {
    const kinds = (Object.keys(FAKE_ASSERTIONS) as FakeKind[]).filter((kind) => Object.hasOwn(FAKE_ASSERTIONS[kind], member.name))
    const reason = 'its receiver is a name the file binds to more than one kind of fake'
    return kinds.length === 0 ? undefined : { kind: 'unreadAssertions', assertions: kinds.map((kind) => ({ ...site, text: `${member.name}(…)`, fake: kind, reason })) }
  }
  if (!Object.hasOwn(FAKE_ASSERTIONS[fake], member.name)) return undefined
  const { says, classAt } = FAKE_ASSERTIONS[fake][member.name]!
  const unread = (reason: string): ScannedCall => ({ kind: 'unreadAssertions', assertions: [{ ...site, text: `${member.name}(…)`, fake, reason }] })
  if (classAt === null) return { kind: 'assertions', assertions: [{ ...site, text: `${member.name}()`, fake, says, className: null, boundLine }] }
  const listed = classAt === 'list' ? unwrapTypeAssertion(args[0] as BabelNode) : undefined
  if (classAt === 'list' && listed?.type !== 'ArrayExpression') return unread('its classes are not an array the file spells')
  const named = classAt === 'list' ? (listed!.elements as BabelNode[]) : [args[classAt]!]
  const assertions: FakeAssertion[] = []
  for (const argument of named) {
    const node = unwrapTypeAssertion(argument)
    if (node?.type !== 'Identifier') return unread('its class argument is not a name')
    const imported = classes.get(node.name as string)
    if (imported === undefined) return unread(`its class ${node.name as string} is not imported from a module of that name`)
    const className = imported.name
    let times: number | undefined
    if (says === 'times') {
      const count = unwrapTypeAssertion(args[(classAt as number) + 1] as BabelNode)
      if (count?.type !== 'NumericLiteral') return unread('its count is not a number the file spells')
      times = count.value as number
    }
    assertions.push({ ...site, text: `${member.name}(${className})`, fake, says, className, from: imported.from, boundLine, ...(times === undefined ? {} : { times }) })
  }
  return { kind: 'assertions', assertions }
}

function scanFile(ast: File, file: string, bindings: ReadonlyMap<string, readonly NameBinding[]>): ScannedEntry[] {
  const receivers = collectReceivers(ast, localFunctions(bindings))
  const constants = stringConstants(ast)
  const classes = classImports(ast, file)
  const entries: ScannedEntry[] = []
  const sent = (member: CalleeMember, args: BabelNode[]): ScannedCall | undefined => scanRequest(member, args, file, receivers, constants) ?? scanConsole(member, args, file, receivers)

  walk(ast.program, (node) => {
    if (node.type !== 'CallExpression' || typeof node.start !== 'number') return
    const args = node.arguments as BabelNode[]
    const member = calleeMember(node)
    const call = member && (sent(member, args) ?? scanAssertion(member, args, file, receivers, classes) ?? scanResultAssertion(member, args, file, node.start, bindings, sent))
    if (call) entries.push({ start: node.start, call })
    if (member && (isTestApp(member.object, receivers) || isAgent(member.object, receivers))) return
    if (args.some((arg) => isTestApp(arg, receivers) || isAgent(arg, receivers))) {
      const callee = calleeText(node.callee as BabelNode)
      const line = node.loc?.start.line ?? 0
      entries.push({ start: node.start, call: { kind: 'handoff', site: { file, line, text: `${callee ?? '<expression>'}(…)` }, ...(callee === undefined ? {} : { callee }) } })
    }
  })
  return entries
}

function scanRequest(
  member: { object: BabelNode; name: string; line: number },
  args: BabelNode[],
  file: string,
  receivers: Receivers,
  constants: ReadonlyMap<string, string>,
): ScannedCall | undefined {
  const { line } = member
  const primes = member.name === 'withCsrf'
  const method = primes ? 'GET' : REQUEST_METHODS[member.name]
  if (method !== undefined && (args.length > 0 || primes)) {
    const parts = args.length === 0 ? ['/'] : pathParts(args[0], constants)
    const text = parts === null ? `${method} <runtime>` : describePath(method, parts)
    if (isTestApp(member.object, receivers)) {
      const segments = parts === null ? 'dynamicPath' : pathSegments(parts)
      if (typeof segments === 'string') return { kind: 'unresolved', request: { file, line, text, reason: segments, method } }
      return { kind: 'request', request: { file, line, text, target: { kind: 'path', method, segments } } }
    }
    const reason = startsLikePath(parts) ? foreignReason(member.object, receivers) : undefined
    return reason === undefined ? undefined : { kind: 'unresolved', request: { file, line, text, reason, method } }
  }
  if (member.name === 'call' && args.length > 0 && isAgent(member.object, receivers)) {
    const name = literalString(args[0])
    const text = `agent().call(${name === null ? '<runtime>' : `'${name}'`})`
    if (name === null) return { kind: 'unresolved', request: { file, line, text, reason: 'dynamicPath' } }
    return { kind: 'request', request: { file, line, text, target: { kind: 'tool', name } } }
  }
  return undefined
}

/** A `console()` call on a `TestApp`, the command's name a string literal in its second argument (RFC 0046 §4). */
function scanConsole(member: CalleeMember, args: BabelNode[], file: string, receivers: Receivers): ScannedCall | undefined {
  if (member.name !== CONSOLE_METHOD) return undefined
  const site = { file, line: member.line }
  // A spread ahead of the name moves it off the second argument.
  const spread = args.slice(0, 2).some((argument) => argument.type === 'SpreadElement')
  const name = args.length < 2 || spread ? null : literalString(unwrapTypeAssertion(args[1]!))
  if (isTestApp(member.object, receivers)) {
    if (name === null) return { kind: 'unreadConsole', run: { ...site, text: 'console(<runtime>)', reason: spread ? 'its arguments are spread, so the name has no fixed place' : 'its command name is not a string literal' } }
    return { kind: 'console', run: { ...site, text: `console('${name}')`, name } }
  }
  const reason = foreignReason(member.object, receivers)
  if (reason === undefined) return undefined
  const receiver = reason === 'unknownReceiver' ? 'what an imported helper returns' : 'what a function of the file returns with no `TestApp` return type'
  return { kind: 'unreadConsole', run: { ...site, text: name === null ? 'console(<runtime>)' : `console('${name}')`, reason: `its receiver is ${receiver}` } }
}

interface NameBinding {
  start: number
  /** The block the name is bound in: a function for a parameter or a `var`, the file for an import. */
  block: Range
  /** What a `const <name> = <init>` binds it to; absent for every other form. */
  init?: BabelNode
  /** The function the name is declared as, or bound to where it is declared. */
  fn?: Range
}

const WHOLE: Range = { start: 0, end: Number.MAX_SAFE_INTEGER }

/** A function of any form, methods included, by shape: the node that opens a scope for its parameters. A signature has no body. */
function opensFunctionScope(node: BabelNode): boolean {
  return Array.isArray(node.params) && node.body != null
}

const BLOCKS: ReadonlySet<string> = new Set(['BlockStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'SwitchStatement', 'CatchClause', 'StaticBlock', 'TSModuleBlock'])

function patternNames(pattern: BabelNode | null | undefined): string[] {
  if (!pattern) return []
  if (pattern.type === 'Identifier') return [pattern.name as string]
  if (pattern.type === 'ObjectPattern') return (pattern.properties as BabelNode[]).flatMap((property) => patternNames((property.type === 'RestElement' ? property.argument : property.value) as BabelNode))
  if (pattern.type === 'ArrayPattern') return (pattern.elements as Array<BabelNode | null>).flatMap(patternNames)
  if (pattern.type === 'AssignmentPattern') return patternNames(pattern.left as BabelNode)
  if (pattern.type === 'RestElement') return patternNames(pattern.argument as BabelNode)
  return pattern.type === 'TSParameterProperty' ? patternNames(pattern.parameter as BabelNode) : []
}

/** Every binding of a name the file makes, each with the block it holds in, so a name is read by scope and not by spelling. */
function nameBindings(ast: File): Map<string, NameBinding[]> {
  const functions: Range[] = []
  const blocks: Range[] = []
  walk(ast.program, (node) => {
    const range = rangeOf(node)
    if (!range) return
    if (opensFunctionScope(node)) functions.push(range)
    if (opensFunctionScope(node) || BLOCKS.has(node.type)) blocks.push(range)
  })
  const innermost = (ranges: readonly Range[], at: number): Range =>
    ranges.filter((range) => at >= range.start && at < range.end).reduce((inner, range) => (range.end - range.start < inner.end - inner.start ? range : inner), WHOLE)
  const bindings = new Map<string, NameBinding[]>()
  const bind = (names: readonly string[], binding: NameBinding): void => {
    for (const name of names) bindings.set(name, [...(bindings.get(name) ?? []), binding])
  }
  walk(ast.program, (node) => {
    const start = node.start
    if (typeof start !== 'number') return
    if (node.type === 'ImportDeclaration') {
      bind((node.specifiers as BabelNode[]).map((specifier) => (specifier.local as BabelNode).name as string), { start, block: WHOLE })
    } else if (node.type === 'VariableDeclaration') {
      const scopes = node.kind === 'var' ? functions : blocks
      for (const declarator of node.declarations as BabelNode[]) {
        const id = declarator.id as BabelNode
        const init = declarator.init as BabelNode | null
        const at = typeof declarator.start === 'number' ? declarator.start : start
        const fn = id.type === 'Identifier' && isFunction(init) ? rangeOf(init) : undefined
        bind(patternNames(id), { start: at, block: innermost(scopes, at), ...(node.kind === 'const' && id.type === 'Identifier' && init ? { init } : {}), ...(fn ? { fn } : {}) })
      }
    } else if (node.type === 'CatchClause') {
      bind(patternNames(node.param as BabelNode | null), { start, block: rangeOf(node) ?? WHOLE })
    } else if (node.type === 'ClassDeclaration' && node.id) {
      bind([(node.id as BabelNode).name as string], { start, block: innermost(blocks, start) })
    }
    if (!opensFunctionScope(node)) return
    bind((node.params as BabelNode[]).flatMap(patternNames), { start, block: rangeOf(node) ?? WHOLE })
    // A declaration's own name is bound in the block around it, which is wider than the function.
    if (node.type === 'FunctionDeclaration' && node.id) {
      const fn = rangeOf(node)
      bind([(node.id as BabelNode).name as string], { start, block: innermost(blocks.filter((range) => range.start !== start), start), ...(fn ? { fn } : {}) })
    }
  })
  return bindings
}

/** What `name` is at `at`: its bindings in the innermost block that holds `at` and binds it. */
function bindingsInScope(bindings: ReadonlyMap<string, readonly NameBinding[]>, name: string, at: number): NameBinding[] {
  const held = (bindings.get(name) ?? []).filter((binding) => at >= binding.block.start && at < binding.block.end)
  const size = (binding: NameBinding): number => binding.block.end - binding.block.start
  const smallest = Math.min(...held.map(size))
  return held.filter((binding) => size(binding) === smallest)
}

/** The `const` a name is at `at`, when that is its one binding in scope and it is declared before `at`. */
function constInScope(bindings: ReadonlyMap<string, readonly NameBinding[]>, name: string, at: number): NameBinding | undefined {
  const nearest = bindingsInScope(bindings, name, at)
  return nearest.length === 1 && nearest[0]!.init !== undefined && nearest[0]!.start < at ? nearest[0] : undefined
}

/** The value an `assertOrdered()` argument spells, or `undefined` outside the literal grammar. */
function orderLiteral(value: unknown): OrderLiteral | undefined {
  const node = unwrapTypeAssertion(value as BabelNode)
  if (!node) return undefined
  const text = literalString(node)
  if (text !== null) return text
  if (node.type === 'NumericLiteral') return node.value as number
  if (node.type === 'ArrayExpression') {
    const entries = (node.elements as Array<BabelNode | null>).map((element) => (element ? orderLiteral(element) : undefined))
    return entries.some((entry) => entry === undefined) ? undefined : (entries as OrderLiteral[])
  }
  if (node.type !== 'ObjectExpression') return undefined
  const fields: Array<[string, OrderLiteral]> = []
  for (const property of node.properties as BabelNode[]) {
    if (property.type !== 'ObjectProperty' || property.computed) return undefined
    const key = property.key as BabelNode
    const name = key.type === 'Identifier' ? (key.name as string) : literalString(key)
    const field = orderLiteral(property.value)
    // A key spelled twice leaves which value the call reads to the runtime.
    if (name === null || field === undefined || fields.some(([seen]) => seen === name)) return undefined
    fields.push([name, field])
  }
  return Object.fromEntries(fields)
}

/** The value an `assertRows()` argument spells, or `undefined` outside the literal grammar. */
function rowsLiteral(value: unknown): RowsLiteral | undefined {
  const node = unwrapTypeAssertion(value as BabelNode)
  if (!node) return undefined
  const text = literalString(node)
  if (text !== null) return text
  if (node.type === 'NumericLiteral') return node.value as number
  if (node.type === 'BooleanLiteral') return node.value as boolean
  if (node.type === 'NullLiteral') return null
  if (node.type === 'UnaryExpression' && node.operator === '-' && (node.argument as BabelNode).type === 'NumericLiteral') return -((node.argument as BabelNode).value as number)
  if (node.type === 'ArrayExpression') {
    const entries = (node.elements as Array<BabelNode | null>).map((element) => (element ? rowsLiteral(element) : undefined))
    return entries.some((entry) => entry === undefined) ? undefined : (entries as RowsLiteral[])
  }
  if (node.type !== 'ObjectExpression') return undefined
  const fields: Array<[string, RowsLiteral]> = []
  for (const property of node.properties as BabelNode[]) {
    if (property.type !== 'ObjectProperty') return undefined
    const key = property.key as BabelNode
    // A computed key is read only as a string literal, which is how plan:scaffold spells `['__proto__']`: an own property.
    const name = property.computed ? literalString(key) : key.type === 'Identifier' ? (key.name as string) : key.type === 'NumericLiteral' ? String(key.value as number) : literalString(key)
    const field = rowsLiteral(property.value)
    // `__proto__` written plainly sets the prototype, so the call reads no such key; a key spelled twice is left to the runtime.
    if (name === null || (name === '__proto__' && !property.computed) || field === undefined || fields.some(([seen]) => seen === name)) return undefined
    fields.push([name, field])
  }
  return Object.fromEntries(fields)
}

/** The members a result returns itself from, so an assertion chained after one is still on that result. */
const SAME_RESULT = /^assert[A-Z]/u

/** An `assertOrdered()` (RFC 0046 §4) or `assertRows()` (RFC 0047 §3) call, bound to the request or `console()` call it is on the result of. */
function scanResultAssertion(
  member: CalleeMember,
  args: BabelNode[],
  file: string,
  start: number,
  bindings: ReadonlyMap<string, readonly NameBinding[]>,
  sent: (member: CalleeMember, args: BabelNode[]) => ScannedCall | undefined,
): ScannedCall | undefined {
  if (member.name !== ORDER_ASSERTION && member.name !== ROWS_ASSERTION) return undefined
  const site = { file, line: member.line, text: `${member.name}(…)` }
  // The call the receiver is the result of: through an `await`, an assertion chained on it, or the `const` in scope.
  const target = (value: unknown, at: number, depth = 0): OrderTarget | 'unresolved' | undefined => {
    const node = unwrapTypeAssertion(value as BabelNode)
    if (!node || depth > 32) return undefined
    if (node.type === 'AwaitExpression') return target(node.argument, at, depth + 1)
    if (node.type === 'Identifier') {
      const bound = constInScope(bindings, node.name as string, at)
      return bound === undefined ? undefined : target(bound.init, bound.start, depth + 1)
    }
    const callee = calleeMember(node)
    if (!callee) return undefined
    const call = sent(callee, node.arguments as BabelNode[])
    if (call?.kind === 'request') return { line: call.request.line, text: call.request.text }
    if (call?.kind === 'console') return { line: call.run.line, text: call.run.text }
    // A call the reader could not resolve shares a line and a text with one it could.
    if (call?.kind === 'unresolved' || call?.kind === 'unreadConsole') return 'unresolved'
    return SAME_RESULT.test(callee.name) ? target(callee.object, at, depth + 1) : undefined
  }
  const on = target(member.object, start)
  const unread = (reason: string, at?: OrderTarget): ScannedCall => {
    const found = { ...site, ...(at === undefined ? {} : { on: at }), reason }
    return member.name === ROWS_ASSERTION ? { kind: 'unreadRows', rows: found } : { kind: 'unreadOrder', order: found }
  }
  if (on === 'unresolved') return unread('it is on a request or a console() call this reader cannot resolve')
  if (on === undefined) return unread('its receiver is not a request or a console() call of the test, an assertion chained on one, nor a const bound to one')
  if (member.name === ROWS_ASSERTION) {
    const literal = args.length === 0 ? undefined : rowsLiteral(args[0])
    if (literal === undefined) return unread('its argument is not a literal of strings, numbers, booleans, null, arrays and objects', on)
    return { kind: 'rows', rows: { ...site, on, literal } }
  }
  const literal = args.length === 0 ? undefined : orderLiteral(args[0])
  if (literal === undefined) return unread('its argument is not a literal of strings, numbers, arrays and objects', on)
  return { kind: 'order', order: { ...site, on, literal } }
}

/** Every `TestApp` request the given test files spell. `files` are absolute. */
export async function scanTestRequests(root: string, files: readonly string[], cache: ParseCache): Promise<TestRequestScan> {
  const scan: TestRequestScan = { requests: [], unresolved: [], unparsed: [] }
  for (const absolute of files) {
    const file = toPosixRelative(root, absolute)
    const outcome = await cache.read(absolute)
    if (outcome.status !== 'parsed') {
      // Only a file that mentions TestApp can hold a request, so a parse failure elsewhere hides nothing.
      if (outcome.status === 'unreadable' || outcome.source.includes('TestApp')) scan.unparsed.push(file)
      continue
    }
    for (const { call } of scanFile(outcome.ast, file, nameBindings(outcome.ast))) {
      if (call.kind === 'request') scan.requests.push(call.request)
      else if (call.kind === 'unresolved') scan.unresolved.push(call.request)
    }
  }
  return scan
}

/** The requests a test case makes, for the ids its title or an enclosing `describe`'s carries. */
export interface TestCaseRequests extends Omit<TestRequestScan, 'unparsed'> {
  file: string
  line: number
  title: string
  /** Calls in the case handing a `TestApp` to code the file does not define, which may request anything. */
  handedOff: TestRequestSite[]
  /** Assertions on a fake a `TestApp` bound (RFC 0044 §4). */
  assertions: FakeAssertion[]
  unreadAssertions: UnreadFakeAssertion[]
  /** The console commands the case runs through `TestApp.console()` (RFC 0046 §4), kept out of the route requests. */
  consoleRuns: ConsoleRun[]
  unreadConsoleRuns: UnreadConsoleRun[]
  orders: OrderAssertion[]
  unreadOrders: UnreadOrderAssertion[]
  /** The `assertRows()` calls the case makes (RFC 0047 §3). */
  rows: RowsAssertion[]
  unreadRows: UnreadRowsAssertion[]
}

export interface TestCaseScan {
  /** Per accepted token, every `test`/`it`/`describe` whose literal title carries it. */
  cases: Map<string, TestCaseRequests[]>
  /** Test calls whose title is not all literal, so a token may hide in it. */
  opaqueTitles: TestRequestSite[]
  /** Per accepted token, the test calls carrying it with no callback (`test.todo('[AC-1] x')`). */
  bodiless: Map<string, TestRequestSite[]>
  /** Files that did not parse, so no case of theirs was read. */
  unparsed: string[]
}

const TEST_CALLEES = ['test', 'it', 'describe'] as const
const RUNNER = 'bun:test'

/** `test`, `test.only`, `test.each(rows)`, `it.if(c)`: the identifier a test call chain starts from. */
function chainRoot(callee: BabelNode): string | undefined {
  let node = callee
  for (;;) {
    if (node.type === 'Identifier') return node.name as string
    if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') node = node.object as BabelNode
    else if (node.type === 'CallExpression') node = node.callee as BabelNode
    else return undefined
  }
}

/** A title's text with each non-literal part as {@link HOLE}, so a token spanning one can be dropped. */
function titleText(value: unknown): string | null {
  const node = unwrapTypeAssertion(value as BabelNode)
  const literal = literalString(node)
  if (literal !== null) return literal
  if (node?.type !== 'TemplateLiteral') return null
  return (node.quasis as Array<{ value: { cooked?: string | null } }>).map((quasi) => quasi.value.cooked ?? '').join(HOLE)
}

interface Range {
  start: number
  end: number
}

function rangeOf(node: BabelNode): Range | undefined {
  return typeof node.start === 'number' && typeof node.end === 'number' ? { start: node.start, end: node.end } : undefined
}

function isFunction(node: BabelNode | undefined | null): node is BabelNode {
  return node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression'
}

/** The names the file declares a function under, in any scope. */
function localFunctions(bindings: ReadonlyMap<string, readonly NameBinding[]>): Set<string> {
  return new Set([...bindings].filter(([, bound]) => bound.some((binding) => binding.fn !== undefined)).map(([name]) => name))
}

function within(ranges: readonly Range[], start: number): boolean {
  return ranges.some((range) => start >= range.start && start < range.end)
}

/**
 * A case's body and, transitively, every same-file function called by name from inside it. The
 * name is read by scope: two suites that each declare a `run` do not lend each other's calls.
 */
function caseRanges(body: Range, bindings: ReadonlyMap<string, readonly NameBinding[]>, calls: ReadonlyArray<{ start: number; name: string }>): Range[] {
  const ranges = [body]
  const followed = new Set<number>()
  for (let grew = true; grew;) {
    grew = false
    for (const { start, name } of calls) {
      if (!within(ranges, start)) continue
      for (const { fn } of bindingsInScope(bindings, name, start)) {
        if (!fn || followed.has(fn.start)) continue
        followed.add(fn.start)
        ranges.push(fn)
        grew = true
      }
    }
  }
  return ranges
}

/**
 * The `TestApp` requests each test case makes, for the tokens `accept` takes. A case carries a
 * token its literal title or an enclosing `describe`'s holds, as the junit report reads it, and
 * makes the requests in its body and in the same-file functions it calls by name. `files` are absolute.
 */
export async function scanTestCaseRequests(root: string, files: readonly string[], cache: ParseCache, accept: (token: string) => boolean): Promise<TestCaseScan> {
  const scan: TestCaseScan = { cases: new Map(), opaqueTitles: [], bodiless: new Map(), unparsed: [] }
  for (const absolute of files) {
    const file = toPosixRelative(root, absolute)
    const outcome = await cache.read(absolute)
    if (outcome.status !== 'parsed') {
      scan.unparsed.push(file)
      continue
    }
    scanCases(outcome.ast, file, accept, scan)
  }
  return scan
}

function scanCases(ast: File, file: string, accept: (token: string) => boolean, scan: TestCaseScan): void {
  const runner = new Set<string>(TEST_CALLEES)
  for (const name of TEST_CALLEES) for (const local of importedLocals(ast, { specifier: RUNNER, exportName: name })) runner.add(local)
  const bindings = nameBindings(ast)
  const functions = localFunctions(bindings)
  const found = scanFile(ast, file, bindings)
  const calls: Array<{ start: number; name: string }> = []
  walk(ast.program, (node) => {
    const callee = node.type === 'CallExpression' ? (node.callee as BabelNode) : undefined
    if (callee?.type === 'Identifier' && functions.has(callee.name as string) && typeof node.start === 'number') calls.push({ start: node.start, name: callee.name as string })
  })

  walk(ast.program, (node) => {
    if (node.type !== 'CallExpression') return
    const root = chainRoot(node.callee as BabelNode)
    if (root === undefined || !runner.has(root)) return
    const args = node.arguments as BabelNode[]
    const body = args.slice(1).find(isFunction)
    const text = titleText(args[0])
    // `test.each(rows)` and `test.if(c)` carry no title: the call they return does.
    if (!body && text === null) return
    const line = node.loc?.start.line ?? 0
    const shown = text?.replaceAll(HOLE, '${…}') ?? '<runtime>'
    if (text === null || text.includes(HOLE)) scan.opaqueTitles.push({ file, line, text: shown })
    const tokens = new Set((text === null ? [] : bracketedTokens(text)).filter((token) => !token.includes(HOLE) && accept(token)))
    if (tokens.size === 0) return
    const range = body && rangeOf(body)
    if (!range) {
      for (const token of tokens) scan.bodiless.set(token, [...(scan.bodiless.get(token) ?? []), { file, line, text: shown }])
      return
    }
    const ranges = caseRanges(range, bindings, calls)
    const entry: TestCaseRequests = { file, line, title: shown, requests: [], unresolved: [], handedOff: [], assertions: [], unreadAssertions: [], consoleRuns: [], unreadConsoleRuns: [], orders: [], unreadOrders: [], rows: [], unreadRows: [] }
    for (const { start, call } of found) {
      if (!within(ranges, start)) continue
      if (call.kind === 'request') entry.requests.push(call.request)
      else if (call.kind === 'unresolved') entry.unresolved.push(call.request)
      else if (call.kind === 'assertions') entry.assertions.push(...call.assertions)
      else if (call.kind === 'unreadAssertions') entry.unreadAssertions.push(...call.assertions)
      else if (call.kind === 'console') entry.consoleRuns.push(call.run)
      else if (call.kind === 'unreadConsole') entry.unreadConsoleRuns.push(call.run)
      else if (call.kind === 'order') entry.orders.push(call.order)
      else if (call.kind === 'unreadOrder') entry.unreadOrders.push(call.order)
      else if (call.kind === 'rows') entry.rows.push(call.rows)
      else if (call.kind === 'unreadRows') entry.unreadRows.push(call.rows)
      else if (call.callee === undefined || !bindingsInScope(bindings, call.callee, start).some((binding) => binding.fn !== undefined)) entry.handedOff.push(call.site)
    }
    for (const token of tokens) scan.cases.set(token, [...(scan.cases.get(token) ?? []), entry])
  })
}

type Match = 'match' | 'none' | 'unknown'

interface PatternSegment {
  /** Regex source for the segment, or `null` for a lone `*`. */
  source: string | null
  /** The segment as the route spells it; only on a literal segment. */
  literal?: string
  /** A lone param token: what a runtime segment may fill, and a constraint that may span `/`. */
  param?: { constraint?: string; optional: boolean }
}

class UncompilablePattern extends Error {}

const compiled = new Map<string, RegExp | null>()

function compile(source: string): RegExp {
  let regex = compiled.get(source)
  if (regex === undefined) {
    try {
      // No `u` flag: hono compiles constraints without it, and `\_` is an error under it.
      regex = new RegExp(`^(?:${source})$`)
    } catch {
      regex = null
    }
    compiled.set(source, regex)
  }
  if (regex === null) throw new UncompilablePattern(source)
  return regex
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/** A route path as segments: param tokens are masked before the split, so a constraint's `/` stays in its token. */
function patternSegments(path: string): PatternSegment[] {
  const tokens: Array<{ constraint?: string; optional: boolean }> = []
  const masked = path.replace(PATH_PARAM_PATTERN, (token: string, boundary: string) => {
    const brace = token.indexOf('{')
    tokens.push({ ...(brace >= 0 ? { constraint: token.slice(brace + 1, token.lastIndexOf('}')) } : {}), optional: token.endsWith('?') })
    return `${boundary}${HOLE}`
  })
  let next = 0
  return (masked.startsWith('/') ? masked.slice(1) : masked).split('/').map((part): PatternSegment => {
    if (part === '*') return { source: null }
    if (!part.startsWith(HOLE)) return { source: escapeRegExp(part), literal: part }
    // Hono's label runs to the next `/` or `{`, so text after the token (`:id.json`) is part of the name.
    const param = tokens[next++]!
    return { source: param.constraint ?? '[^/]+', param }
  })
}

/**
 * Whether some request could match both paths: `false` only when, segment by segment, two literals differ, or the
 * counts differ where neither ends in `*`, which matches any rest (none included). A `*` elsewhere, a constraint or an
 * optional parameter may match anything.
 */
export function routePathsMayOverlap(a: string, b: string): boolean {
  const split = (path: string): { fixed: PatternSegment[]; rest: boolean } | undefined => {
    const segments = patternSegments(path)
    const rest = segments.at(-1)?.source === null
    const fixed = rest ? segments.slice(0, -1) : segments
    // Hono reads a `*` inside a segment (`/downloads*`) as a wildcard too, across `/`.
    return fixed.some((segment) => segment.source === null || segment.param?.constraint !== undefined || segment.param?.optional || segment.literal?.includes('*')) ? undefined : { fixed, rest }
  }
  const [left, right] = [split(a), split(b)]
  if (!left || !right) return true
  if (!left.rest && !right.rest && left.fixed.length !== right.fixed.length) return false
  if ((!right.rest && right.fixed.length < left.fixed.length) || (!left.rest && left.fixed.length < right.fixed.length)) return false
  const shared = Math.min(left.fixed.length, right.fixed.length)
  return left.fixed.slice(0, shared).every((segment, index) => segment.literal === undefined || right.fixed[index]!.literal === undefined || segment.literal === right.fixed[index]!.literal)
}

export interface RoutePathMatchOptions {
  /**
   * Read a runtime segment at a constrained parameter as filling it, one segment. For a caller
   * asking whether a request names the route, not whether its value passes: an unmatched value 404s.
   * Where one segment does not fit, the answer stays `unknown`, never `none`.
   */
  runtimeFillsConstraints?: boolean
}

function matchFrom(patterns: readonly PatternSegment[], pi: number, segments: readonly TestRequestSegment[], si: number, options: RoutePathMatchOptions): Match {
  if (pi === patterns.length) return si === segments.length ? 'match' : 'none'
  const pattern = patterns[pi]!
  const last = pi === patterns.length - 1
  const segment = segments[si]
  if (pattern.source === null) {
    if (last) return 'match'
    // A middle `*` takes one segment, and hono does not let it take an empty one.
    return segment === undefined || ('literal' in segment && segment.literal === '') ? 'none' : matchFrom(patterns, pi + 1, segments, si + 1, options)
  }
  if (last && pattern.param?.optional && si === segments.length) return 'match'
  if (segment === undefined) return 'none'
  const constraint = pattern.param?.constraint
  if ('runtime' in segment) {
    if (!pattern.param) return 'none'
    // A runtime value may fail the constraint, or span `/` and take the segments after it.
    if (constraint === undefined) return matchFrom(patterns, pi + 1, segments, si + 1, options)
    if (!options.runtimeFillsConstraints) return 'unknown'
    // Filling one segment is the reading asked for; a constraint spanning `/` may take more, which stays unknown.
    const filled = matchFrom(patterns, pi + 1, segments, si + 1, options)
    return filled === 'none' ? 'unknown' : filled
  }
  let result: Match = 'none'
  const settles = (match: Match): boolean => {
    if (match === 'unknown') result = 'unknown'
    return match === 'match'
  }
  if (compile(pattern.source).test(segment.literal) && settles(matchFrom(patterns, pi + 1, segments, si + 1, options))) return 'match'
  if (constraint === undefined) return result
  // A constraint may match `/` (`:path{.+}`) and take the spelled segments after it along.
  let joined = segment.literal
  for (let end = si + 1; end < segments.length; end += 1) {
    const following = segments[end]!
    if ('runtime' in following) return 'unknown'
    joined += `/${following.literal}`
    if (compile(pattern.source).test(joined) && settles(matchFrom(patterns, pi + 1, segments, end + 1, options))) return 'match'
  }
  return result
}

/**
 * Hono's matching of one route path: `:name`, `:name{re}`, an optional last `:name?`, a
 * trailing `*` (any rest, none included), a middle `*` (one non-empty segment).
 * A runtime segment fills a lone param; against a constraint it is `unknown`.
 * A constraint this engine cannot compile is `unknown` too, never read as no match.
 */
export function routePathMatches(path: string, segments: readonly TestRequestSegment[], options: RoutePathMatchOptions = {}): Match {
  try {
    return matchFrom(patternSegments(path), 0, segments, 0, options)
  } catch (error) {
    if (error instanceof UncompilablePattern) return 'unknown'
    throw error
  }
}

/**
 * Whether a route at `earlier`, registered first, answers every request a route at `later`
 * matches: hono dispatches to the first registered handler, so `match` means none reaches
 * `later`. `later` is read as one request, a lone parameter filled at runtime (and dropped,
 * when it is an optional last one). Only literals and unconstrained parameters make that
 * request stand for all of `later`'s, so with a constraint or a `*` a `match` is `unknown`.
 */
export function routePathCovers(earlier: string, later: string): Match {
  const patterns = patternSegments(later)
  const last = patterns.length - 1
  const exact = patterns.every((pattern, index) => pattern.source !== null && pattern.param?.constraint === undefined && (!pattern.param?.optional || index === last))
  const request = patterns.map((pattern): TestRequestSegment => (pattern.literal === undefined ? { runtime: true } : { literal: pattern.literal }))
  const requests = patterns[last]?.param?.optional ? [request, request.slice(0, -1)] : [request]
  const results = requests.map((segments) => routePathMatches(earlier, segments))
  if (results.includes('none')) return 'none'
  return exact && results.every((result) => result === 'match') ? 'match' : 'unknown'
}

export interface TestCoverage {
  /** Per route index, the requests that reach it. */
  byRoute: Map<number, TestRequestSite[]>
  /** Per route index, the requests its pattern could not be compared with. */
  uncertainByRoute: Map<number, UnresolvedTestRequest[]>
  /** What the scan could not read, which may reach any route {@link mayReach} allows. */
  unresolved: UnresolvedTestRequest[]
}

function push<T>(map: Map<number, T[]>, index: number, value: T): void {
  const list = map.get(index) ?? []
  list.push(value)
  map.set(index, list)
}

export interface RegisteredRoute {
  index: number
  /** The module whose registrar declared it, or `null` for the entry registrar's. */
  module: string | null
}

/**
 * Whether `earlier` registers before `later`, in `mountRoutes()`'s order: the entry registrar's
 * routes, then each module's in `createApp({ modules })` order, each scope in its list order.
 * The CLI loads modules in directory order instead, so two modules' routes are `undefined`.
 */
export function registeredBefore(earlier: RegisteredRoute, later: RegisteredRoute): boolean | undefined {
  if (earlier.module === later.module) return earlier.index < later.index
  if (earlier.module === null || later.module === null) return earlier.module === null
  return undefined
}

/** Whether a route registered under `routeMethod` answers a request of `requestMethod`, as hono dispatches it. */
export function answersMethod(routeMethod: string, requestMethod: string): boolean {
  const method = routeMethod.toUpperCase()
  return method === requestMethod || method === 'ALL'
}

export interface TestCoverageOptions extends RoutePathMatchOptions {
  /**
   * `routes` are the application's in registration order within each scope, `provenance[i]` the
   * module that declared route `i` (`null` for the entry registrar's), so a request is given to
   * the route hono answers it with. `modulesIncomplete` says a module's routes did not load.
   */
  registered?: { provenance: ReadonlyArray<string | null>; modulesIncomplete: boolean }
}

/**
 * Without `registered`, every matching route of the request's method is listed. With it, a route
 * another answers first gets nothing, and one an earlier route may answer first, or that only an
 * unknown module order puts first, gets the request as uncertain (`routeOrder`).
 */
export function testCoverage(scan: Pick<TestRequestScan, 'requests' | 'unresolved'>, routes: readonly TestRequestRoute[], options: TestCoverageOptions = {}): TestCoverage {
  const coverage: TestCoverage = { byRoute: new Map(), uncertainByRoute: new Map(), unresolved: [...scan.unresolved] }
  const { registered } = options
  for (const { target, ...site } of scan.requests) {
    if (target.kind === 'tool') {
      routes.forEach((route, index) => {
        if (route.toolName === target.name) push(coverage.byRoute, index, site)
      })
      continue
    }
    const uncertain = (reason: UnresolvedReason): UnresolvedTestRequest => ({ ...site, reason, method: target.method })
    if (registered === undefined) {
      routes.forEach((route, index) => {
        if (route.method.toUpperCase() !== target.method) return
        const match = routePathMatches(route.path, target.segments, options)
        if (match === 'match') push(coverage.byRoute, index, site)
        else if (match === 'unknown') push(coverage.uncertainByRoute, index, uncertain('routePattern'))
      })
      continue
    }
    const candidates: Array<RegisteredRoute & { match: Match }> = []
    routes.forEach((route, index) => {
      if (!answersMethod(route.method, target.method)) return
      const match = routePathMatches(route.path, target.segments, options)
      if (match !== 'none') candidates.push({ index, module: registered.provenance[index] ?? null, match })
    })
    for (const candidate of candidates) {
      let answeredFirst = false
      let contested = registered.modulesIncomplete && candidate.module !== null
      for (const other of candidates) {
        const before = registeredBefore(other, candidate)
        if (before === false) continue
        if (before && other.match === 'match') answeredFirst = true
        contested = true
      }
      if (answeredFirst) continue
      if (candidate.match === 'unknown') push(coverage.uncertainByRoute, candidate.index, uncertain('routePattern'))
      else if (contested) push(coverage.uncertainByRoute, candidate.index, uncertain('routeOrder'))
      else push(coverage.byRoute, candidate.index, site)
    }
  }
  return coverage
}

/** Whether an unresolved request could be one reaching `route`: its method, or a tool call on a route publishing one. */
export function mayReach(request: UnresolvedTestRequest, route: TestRequestRoute): boolean {
  return request.method === undefined ? route.toolName !== undefined : request.method === route.method.toUpperCase()
}
