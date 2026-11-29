/**
 * The one reader of the event flow (RFC 0044 §1): where the application's source dispatches,
 * registers or sends a side-effect class, and from which class member. A use is a call of the
 * framework's own API taking the class, or an instance of it, as its subject:
 * `Job.dispatch()`, `queue.dispatch(Job)`, `schedule.job(Job)`, `events.emit(new E())`,
 * `events.listen(L)` or `events.on(E, …)` holding `L`, `mail.send()` on a `new M()`,
 * `notifications.send(to, new N())`. Anything else naming the class is a mention only.
 * Read off the AST, so a comment, a string, an import and a type position never count.
 */

import { dirname, join, resolve } from 'node:path'
import type { File } from '@babel/types'

import { memberKeyName, topLevelDeclaration, unwrapTypeAssertion, walk, type BabelNode } from './ast-walk'
import { applicationSources, classNameFromPath, discoverControllerFiles, discoverSideEffectFiles, SIDE_EFFECT_DIRS, toPosixRelative } from './discovery'
import { extractClassDeclaration } from './model-parser'
import type { ParseCache } from './parse-cache'
import { importsByLocal, specifierBase, withoutExtension, type ImportEntry } from './schema-binding'
import { readSourceClassIdentities, withoutSourceTwins } from './source-class-identities'
import type { PlanAppSideEffectKind } from './plan/app-detail'

export interface SideEffectTarget {
  kind: PlanAppSideEffectKind
  className: string
  /** App-relative, as the detail reports it. */
  file: string
}

/** How a file refers to a class: a use, a use this cannot confirm, or a name only. Stronger first. */
type Reference = 'use' | 'unproven' | 'mention'
const REFERENCE_STRENGTH: Record<Reference, number> = { use: 2, unproven: 1, mention: 0 }
const REFERENCE_FIELD = { use: 'usedIn', unproven: 'unprovenIn', mention: 'mentionedIn' } as const

/** A target with the module its file sits in, `null` for the project root. */
export type ModuleSideEffectTarget = SideEffectTarget & { module: string | null }

/**
 * Every side-effect class the source declares, read from source alone (no import), the source
 * ahead of an emitted twin: what `events.md` and `board:new --from-app` scan the flow for.
 */
export async function readSideEffectTargets(cwd: string): Promise<ModuleSideEffectTarget[]> {
  const kinds = Object.keys(SIDE_EFFECT_DIRS) as PlanAppSideEffectKind[]
  const found = await Promise.all(kinds.map(async (kind) => withoutSourceTwins(await readSourceClassIdentities(cwd, (root) => discoverSideEffectFiles(root, kind))).kept
    .map((identity) => ({ kind, file: identity.file, className: identity.className, module: identity.module }))))
  return found.flat()
}

export interface SideEffectUses {
  /** Per target file: the app files that use it, that may use it, and that only name it. */
  byFile: Map<string, Record<(typeof REFERENCE_FIELD)[Reference], string[]>>
  /** App files that did not parse, where a use would go unseen. */
  unparsed: string[]
  /** App files constructing `AutoDiscovery`, whose listeners are registered by no name the source spells. */
  discoversListeners: string[]
}

/**
 * How a site causes its target. `broadcast` is `broadcastEvent()`, kept apart from `emit` because
 * the broadcast manager publishes to channels and runs no listener, and never counted towards
 * {@link SideEffectUses}, so `plan:status` reads `wired` as it did.
 */
export type EventFlowForm = 'emit' | 'broadcast' | 'listen' | 'dispatch' | 'schedule' | 'send'

/** The class and member holding a call. `other` is any file no graph node stands for: a provider, a service, a routes file. */
export type EventFlowOwner =
  | { kind: 'controller' | 'job' | 'listener'; file: string; className: string; member: string }
  | { kind: 'other'; file: string; className?: string; member?: string }

export interface EventFlowSite {
  form: EventFlowForm
  /** A `send` that enqueues (`mail.queue()`) rather than sends now; absent otherwise. */
  queued?: true
  strength: Exclude<Reference, 'mention'>
  target: SideEffectTarget
  owner: EventFlowOwner
  file: string
  line: number
}

/** A listener and the event it handles: its `static event` (`declared`), or an `on()`/`once()` handler holding it (`registered`). */
export interface EventFlowListen {
  listener: SideEffectTarget
  event: SideEffectTarget
  via: 'declared' | 'registered'
  file: string
  line: number
}

/** A call of an event-flow method whose subject the reader could not resolve (`events.emit(event)` with `event` a parameter). */
export interface EventFlowUnread {
  form: EventFlowForm
  owner: EventFlowOwner
  file: string
  line: number
}

export interface EventFlow {
  sites: EventFlowSite[]
  listens: EventFlowListen[]
  unread: EventFlowUnread[]
  /** App files that did not parse, whose sites are missing. */
  unparsed: string[]
}

/** `@guren/core`, `@guren/server` and their subpaths (`@guren/server/events`). */
const FRAMEWORK_PACKAGE = /^@guren\/(core|server)(\/|$)/

const JOB_STATICS = new Set(['dispatch', 'dispatchAfter'])
const EMITS = new Set(['emit', 'emitParallel'])
const LISTENS_WITH_HANDLER = new Set(['on', 'once'])
const MAIL_SENDS = new Set(['send', 'queue'])
const NOTIFICATION_SENDS = new Set(['send', 'sendNow', 'sendToMany', 'sendNowToMany'])
const LITERALS = new Set(['StringLiteral', 'NumericLiteral', 'BooleanLiteral', 'NullLiteral', 'BigIntLiteral', 'TemplateLiteral', 'RegExpLiteral'])

/** TypeScript nodes wrapping a value, whose `expression` is walked; every other `TS*` node is a type. */
const TS_VALUE_WRAPPERS = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'TSInstantiationExpression', 'TSExportAssignment'])
const TYPE_KEYS = new Set(['typeAnnotation', 'typeParameters', 'typeArguments', 'returnType', 'superTypeParameters', 'implements'])
const LOOPS = new Set(['ForStatement', 'ForInStatement', 'ForOfStatement'])
const INVOKERS = new Set(['call', 'apply'])
const BIND = new Set(['bind'])
/** Members every object and function has: calling one on a listener says nothing of handling an event. */
const INHERITED_MEMBERS = new Set([
  'constructor',
  'toString',
  'toLocaleString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
  ...BIND,
  ...INVOKERS,
])

interface Target extends SideEffectTarget {
  /** Absolute path without its extension, which is what an import specifier resolves to. */
  base: string
  /** A mail module declaring no class: the functions it exports, each call of which is a send. */
  sendingFunctions?: Set<string>
}

/** A local binding: the targets it holds an instance of (`const e = new E()`), empty for any other. */
type Scope = Map<string, Target[]>

/** The class member a node sits in, as the walk enters it; `className` is absent for an anonymous class. */
interface Member {
  className?: string
  member: string
}

interface FileScan {
  found: Map<Target, Reference>
  discoversListeners: boolean
  sites: Array<Omit<EventFlowSite, 'target' | 'owner'> & { target: Target; owner: Member | undefined }>
  listens: Array<Omit<EventFlowListen, 'listener' | 'event'> & { listener: Target; event: Target }>
  unread: Array<Omit<EventFlowUnread, 'owner'> & { owner: Member | undefined }>
}

/**
 * One pass over the application's source. `uses` is the per-file view `plan:status` reads a
 * side effect's `wired` from (RFC 0030 §6); `flow` is every site with the member holding it.
 */
export async function scanEventFlow(root: string, cache: ParseCache, targets: SideEffectTarget[]): Promise<{ uses: SideEffectUses; flow: EventFlow }> {
  // Scanned with no target too: an unread call (an event from a package) is no less unread for that.
  const [indexed, controllerFiles] = await Promise.all([
    Promise.all(targets.map((target) => indexTarget(root, cache, target))),
    discoverControllerFiles(root).then((files) => new Set(files.map((file) => toPosixRelative(root, file)))),
  ])
  const byFile = new Map(targets.map((target) => [target.file, { usedIn: new Set<string>(), unprovenIn: new Set<string>(), mentionedIn: new Set<string>() }]))
  const unparsed: string[] = []
  const discoversListeners: string[] = []
  const flow: EventFlow = { sites: [], listens: [], unread: [], unparsed }
  const ownerOf = ownerResolver(indexed, controllerFiles)

  // A `.js` beside its source is a stale build an import does not load, so a call left in it is no call.
  const { kept: sources } = withoutSourceTwins((await applicationSources(root)).map((file) => ({ file })))
  for (const { file: filePath } of sources) {
    const file = toPosixRelative(root, filePath)
    const parsed = await cache.get(filePath)
    if (!parsed) {
      unparsed.push(file)
      continue
    }
    const scan = scanFile(root, filePath, file, parsed.ast, indexed)
    if (scan.discoversListeners) discoversListeners.push(file)
    for (const [target, kind] of scan.found) {
      if (target.file === file) continue
      byFile.get(target.file)![REFERENCE_FIELD[kind]].add(file)
    }
    for (const site of scan.sites) flow.sites.push({ ...site, target: publicTarget(site.target), owner: ownerOf(file, site.owner) })
    for (const listen of scan.listens) flow.listens.push({ ...listen, listener: publicTarget(listen.listener), event: publicTarget(listen.event) })
    for (const unread of scan.unread) flow.unread.push({ ...unread, owner: ownerOf(file, unread.owner) })
  }

  return {
    uses: {
      byFile: new Map([...byFile].map(([file, found]) => [file, { usedIn: [...found.usedIn], unprovenIn: [...found.unprovenIn], mentionedIn: [...found.mentionedIn] }])),
      unparsed,
      discoversListeners,
    },
    flow,
  }
}

function publicTarget({ kind, className, file }: Target): SideEffectTarget {
  return { kind, className, file }
}

/** A job or listener class is its target's kind; a class in a controller file is a controller; anything else is `other`. */
function ownerResolver(targets: Target[], controllerFiles: Set<string>): (file: string, member: Member | undefined) => EventFlowOwner {
  return (file, member) => {
    if (!member?.className) return { kind: 'other', file }
    const { className } = member
    const own = targets.find((target) => target.file === file && target.className === className && (target.kind === 'job' || target.kind === 'listener'))
    if (own) return { kind: own.kind as 'job' | 'listener', file, className, member: member.member }
    if (controllerFiles.has(file)) return { kind: 'controller', file, className, member: member.member }
    return { kind: 'other', file, className, member: member.member }
  }
}

async function indexTarget(root: string, cache: ParseCache, target: SideEffectTarget): Promise<Target> {
  const absolute = resolve(root, target.file)
  const indexed: Target = { ...target, base: withoutExtension(absolute) }
  if (target.kind !== 'mail') return indexed
  const parsed = await cache.get(absolute)
  return parsed && !declaresClass(parsed.ast, target.className) ? { ...indexed, sendingFunctions: exportedFunctions(parsed.ast) } : indexed
}

function declaresClass(ast: File, className: string): boolean {
  return ast.program.body.some((node) => {
    const declaration = extractClassDeclaration(node)
    return declaration !== null && (declaration.id?.name === className || node.type === 'ExportDefaultDeclaration')
  })
}

function exportedFunctions(ast: File): Set<string> {
  const names = new Set<string>()
  for (const node of ast.program.body) {
    if (node.type !== 'ExportNamedDeclaration' || node.source) continue
    if (node.declaration?.type === 'FunctionDeclaration' && node.declaration.id) names.add(node.declaration.id.name)
    for (const declarator of topLevelDeclaration(node)?.declarations ?? []) {
      const init = declarator.init ? unwrapTypeAssertion(declarator.init) : undefined
      if (declarator.id.type === 'Identifier' && (init?.type === 'ArrowFunctionExpression' || init?.type === 'FunctionExpression')) names.add(declarator.id.name)
    }
  }
  return names
}

/** A function of any form, methods included: the node that opens a scope of its own. A signature has no body. */
function isFunction(node: BabelNode): boolean {
  return Array.isArray(node.params) && node.body != null
}

function memberName(node: BabelNode): string | undefined {
  const property = node.property as BabelNode
  if (!node.computed && property.type === 'Identifier') return property.name as string
  if (node.computed && property.type === 'StringLiteral') return property.value as string
  return undefined
}

/** The patterns a destructuring pattern holds directly; an `AssignmentPattern` is its caller's to split. */
function nestedPatterns(pattern: BabelNode): Array<BabelNode | null> {
  switch (pattern.type) {
    case 'RestElement':
      return [pattern.argument as BabelNode]
    case 'TSParameterProperty':
      return [pattern.parameter as BabelNode]
    case 'ArrayPattern':
      return pattern.elements as Array<BabelNode | null>
    case 'ObjectPattern':
      return (pattern.properties as BabelNode[]).map((property) => (property.type === 'RestElement' ? property : property.value) as BabelNode)
    default:
      return []
  }
}

function isMember(node: BabelNode): boolean {
  return node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression'
}

/** Names an assignment, an update or a `for (x of …)` head anywhere in the file writes to, destructured ones included. */
function assignedNames(ast: File): Set<string> {
  const names = new Set<string>()
  const collect = (target: BabelNode | null | undefined): void => {
    if (!target) return
    const pattern = unwrapTypeAssertion(target)
    if (pattern.type === 'Identifier') names.add(pattern.name as string)
    else if (pattern.type === 'AssignmentPattern') collect(pattern.left as BabelNode)
    else nestedPatterns(pattern).forEach(collect)
  }
  walk(ast.program, (node) => {
    if (node.type === 'AssignmentExpression') collect(node.left as BabelNode)
    else if (node.type === 'UpdateExpression') collect(node.argument as BabelNode)
    else if (node.type === 'ForOfStatement' || node.type === 'ForInStatement') {
      const head = node.left as BabelNode
      // A `var` in a loop head assigns the function's binding on every turn; `let` / `const` bind afresh.
      if (head.type !== 'VariableDeclaration') collect(head)
      else if (head.kind === 'var') (head.declarations as BabelNode[]).forEach((declarator) => collect(declarator.id as BabelNode))
    }
  })
  return names
}

function sameTargets(left: Target[], right: Target[]): boolean {
  return left.length === right.length && left.every((target) => right.includes(target))
}

/** A barrel re-exports its directory's modules, so an import of the directory (or its index) reaches the file. */
function reaches(target: Target, base: string): boolean {
  const dir = dirname(target.base)
  return base === target.base || base === dir || base === join(dir, 'index')
}

/** The statements a block-like node holds, for the lexical bindings it opens. */
function blockStatements(node: BabelNode): BabelNode[] {
  if (node.type === 'SwitchStatement') return (node.cases as BabelNode[]).flatMap((entry) => entry.consequent as BabelNode[])
  if (LOOPS.has(node.type)) {
    const head = (node.init ?? node.left) as BabelNode | null | undefined
    return head?.type === 'VariableDeclaration' ? [head] : []
  }
  return node.body as BabelNode[]
}

/**
 * Inside the handler of an `on()` / `once()` call, what constructing or calling a listener
 * there counts as: a use when the event is an event class, unconfirmed when it is anything
 * else (a string event name, and equally a route or a process hook).
 */
type Registering = false | Exclude<Reference, 'mention'>

/** How one file refers to each target, the strongest reference winning, and every site with the member holding it. */
function scanFile(root: string, filePath: string, file: string, ast: File, targets: Target[]): FileScan {
  const imports = importsByLocal(ast.program.body)
  const reassigned = assignedNames(ast)
  const found = new Map<Target, Reference>()
  const scan: FileScan = { found, discoversListeners: false, sites: [], listens: [], unread: [] }
  const classes: Array<string | undefined> = []
  const members: Member[] = []
  /** The events of the `on()`/`once()` whose handler is being read, when its event is an app class. */
  let registeringEvents: Target[] = []
  const note = (hits: Target[], kind: Reference): void => {
    for (const target of hits) {
      const current = found.get(target)
      if (current === undefined || REFERENCE_STRENGTH[kind] > REFERENCE_STRENGTH[current]) found.set(target, kind)
    }
  }
  const lineOf = (node: BabelNode): number => (node.loc as { start: { line: number } } | undefined)?.start.line ?? 0
  const site = (hits: Target[], form: EventFlowForm, strength: Exclude<Reference, 'mention'>, node: BabelNode, queued?: true): void => {
    note(hits, strength)
    for (const target of hits) scan.sites.push({ form, ...(queued ? { queued } : {}), strength, target, owner: members.at(-1), file, line: lineOf(node) })
  }
  const registers = (listeners: Target[], strength: Exclude<Reference, 'mention'>, node: BabelNode): void => {
    site(listeners, 'listen', strength, node)
    for (const listener of listeners) {
      for (const event of registeringEvents) scan.listens.push({ listener, event, via: 'registered', file, line: lineOf(node) })
    }
  }
  /**
   * Whether a subject that resolved to no app class could still be one. Read are only a `new`
   * (of a class the reader does not track, a framework event) and a literal, which name no app
   * class; anything else (a name, a conditional, a spread, a call) could hold one.
   */
  const unresolvedSubject = (node: BabelNode | undefined): boolean => {
    if (!node) return false
    const value = unwrapTypeAssertion(node)
    return value.type !== 'NewExpression' && !LITERALS.has(value.type)
  }
  const unreadAt = (form: EventFlowForm, node: BabelNode): void => {
    scan.unread.push({ form, owner: members.at(-1), file, line: lineOf(node) })
  }
  /** `export default class extends Listener`: named from the file's path, as discovery and the controller scan name it. */
  const defaultExportedClass = (node: BabelNode): string | undefined => {
    const exported = ast.program.body.some((statement) => statement.type === 'ExportDefaultDeclaration' && (statement.declaration as unknown) === node)
    return exported ? classNameFromPath(file) : undefined
  }
  const withMember = (name: string, read: () => void): void => {
    members.push({ className: classes.at(-1), member: name })
    read()
    members.pop()
  }
  const ofKind = (hits: Target[], kind: PlanAppSideEffectKind): Target[] => hits.filter((target) => target.kind === kind)

  const lookup = (name: string, scopes: Scope[]): Target[] | undefined => {
    for (let index = scopes.length - 1; index >= 0; index -= 1) {
      const bound = scopes[index]!.get(name)
      if (bound) return bound
    }
    return undefined
  }

  /** The import a bare identifier names, unless a local binding shadows it. */
  const importOf = (node: BabelNode, scopes: Scope[]): ImportEntry | undefined =>
    node.type === 'Identifier' && !lookup(node.name as string, scopes) ? imports.get(node.name as string) : undefined

  /** The namespace import a member expression reads off (`Events.PostCreated`). */
  const namespaceOf = (member: BabelNode, scopes: Scope[]): ImportEntry | undefined => {
    const entry = importOf(unwrapTypeAssertion(member.object as BabelNode), scopes)
    return entry?.kind === 'namespace' ? entry : undefined
  }

  const importBase = (entry: ImportEntry): string | null => {
    const base = specifierBase(root, filePath, entry.source)
    return base === null ? null : withoutExtension(base)
  }

  /** The classes an expression names: an imported class, or a class off a namespace import. */
  const classesNamed = (node: BabelNode, scopes: Scope[]): Target[] => {
    const value = unwrapTypeAssertion(node)
    if (value.type === 'Identifier') {
      const entry = importOf(value, scopes)
      const base = entry && entry.kind !== 'namespace' ? importBase(entry) : null
      if (!entry || base === null) return []
      if (entry.kind === 'default') return targets.filter((target) => base === target.base)
      return targets.filter((target) => entry.imported === target.className && reaches(target, base))
    }
    if (isMember(value)) {
      const entry = namespaceOf(value, scopes)
      const base = entry ? importBase(entry) : null
      const name = memberName(value)
      if (base === null || name === undefined) return []
      return targets.filter((target) => target.className === name && reaches(target, base))
    }
    return []
  }

  /** What a binding holds; nothing for a name the file assigns to, since which value is current the order cannot say. */
  const heldBy = (name: string, scopes: Scope[]): Target[] => (reassigned.has(name) ? [] : (lookup(name, scopes) ?? []))

  /** The classes an expression holds an instance of: `new C()` itself, or a binding initialised with one. */
  const instancesOf = (node: BabelNode | undefined, scopes: Scope[]): Target[] => {
    if (!node) return []
    const value = unwrapTypeAssertion(node)
    if (value.type === 'NewExpression') return classesNamed(value.callee as BabelNode, scopes)
    if (value.type === 'Identifier') return heldBy(value.name as string, scopes)
    return []
  }

  /** A mail module's exported function, called by the name it is imported under. */
  const sendingFunction = (callee: BabelNode, scopes: Scope[]): Target[] => {
    const entry = importOf(unwrapTypeAssertion(callee), scopes)
    const base = entry?.kind === 'named' ? importBase(entry) : null
    if (!entry || base === null) return []
    return targets.filter((target) => target.sendingFunctions?.has(entry.imported) && reaches(target, base))
  }

  /**
   * The class or instance whose own member a call runs, stepping through a `call` / `apply`, or
   * through a `bind` where the bound function is itself the handler (`steps`). None for a member
   * every object has, a computed one (a string literal aside), or a member of a property
   * (`L.name.toUpperCase()`), which reads the class without running it.
   */
  const calledOn = (callee: BabelNode, scopes: Scope[], steps: ReadonlySet<string> = INVOKERS): Target[] => {
    let object = unwrapTypeAssertion(callee.object as BabelNode)
    let member = memberName(callee)
    if (member !== undefined && steps.has(member) && isMember(object) && classesNamed(object, scopes).length === 0) {
      member = memberName(object)
      object = unwrapTypeAssertion(object.object as BabelNode)
    }
    if (member === undefined || INHERITED_MEMBERS.has(member)) return []
    if (object.type === 'Identifier' && lookup(object.name as string, scopes)) return heldBy(object.name as string, scopes)
    return classesNamed(object, scopes)
  }

  /** The member a `bind` call binds (`listener.handle.bind(listener)`), which runs once the bound function is handed over as a handler or called. */
  const boundHandler = (handler: BabelNode | undefined, scopes: Scope[]): Target[] => {
    if (!handler) return []
    const value = unwrapTypeAssertion(handler)
    if (value.type !== 'CallExpression' && value.type !== 'OptionalCallExpression') return []
    const callee = unwrapTypeAssertion(value.callee as BabelNode)
    return isMember(callee) ? calledOn(callee, scopes, BIND) : []
  }

  /** An app event class, or a class the framework exports (`UserAuthenticated`), as `events.on()` takes one. */
  const namesAnEventClass = (node: BabelNode | undefined, scopes: Scope[]): boolean => {
    if (!node) return false
    if (classesNamed(node, scopes).some((target) => target.kind === 'event')) return true
    const value = unwrapTypeAssertion(node)
    const entry = isMember(value) ? namespaceOf(value, scopes) : importOf(value, scopes)
    return entry !== undefined && FRAMEWORK_PACKAGE.test(entry.source)
  }

  /** A listener's `static event = E`: the pair holds whatever registers the listener, `AutoDiscovery` included. */
  const declaredEvent = (value: BabelNode | null | undefined, scopes: Scope[], node: BabelNode): void => {
    const className = classes.at(-1)
    const listener = targets.find((target) => target.kind === 'listener' && target.file === file && target.className === className)
    if (!value || !listener) return
    const events = ofKind(classesNamed(value, scopes), 'event')
    for (const event of events) scan.listens.push({ listener, event, via: 'declared', file, line: lineOf(node) })
    // An event declared in this file or read through a local: the pair is unread, never absent. A framework event is no app class.
    if (events.length === 0 && unresolvedSubject(value) && !namesAnEventClass(value, scopes)) unreadAt('listen', node)
  }

  /** The uses a call makes, each with the form it takes. */
  const uses = (call: BabelNode, scopes: Scope[]): Array<{ hits: Target[]; form: EventFlowForm; queued?: true }> => {
    const callee = unwrapTypeAssertion(call.callee as BabelNode)
    const args = call.arguments as BabelNode[]
    const found: Array<{ hits: Target[]; form: EventFlowForm; queued?: true }> = [{ hits: sendingFunction(callee, scopes), form: 'send' }]
    if (!isMember(callee)) return found
    const method = memberName(callee)
    if (method === undefined) return found
    const subject = callee.object as BabelNode
    if (JOB_STATICS.has(method)) found.push({ hits: ofKind(classesNamed(subject, scopes), 'job'), form: 'dispatch' })
    if ((method === 'dispatch' || method === 'job') && args[0]) {
      found.push({ hits: ofKind(classesNamed(args[0], scopes), 'job'), form: method === 'job' ? 'schedule' : 'dispatch' })
    }
    if (EMITS.has(method)) found.push({ hits: ofKind(instancesOf(args[0], scopes), 'event'), form: 'emit' })
    if (method === 'listen' && args[0]) found.push({ hits: ofKind(classesNamed(args[0], scopes), 'listener'), form: 'listen' })
    if (MAIL_SENDS.has(method)) found.push({ hits: ofKind(instancesOf(chainRoot(subject), scopes), 'mail'), form: 'send', ...(method === 'queue' ? { queued: true as const } : {}) })
    if (NOTIFICATION_SENDS.has(method)) found.push({ hits: ofKind(instancesOf(args[1], scopes), 'notification'), form: 'send' })
    return found
  }

  /** `holds` reaches the name a pattern binds directly; a default of `new C()` holds `C`. */
  const bindName = (scope: Scope, pattern: BabelNode | null | undefined, scopes: Scope[], holds: Target[] = []): void => {
    if (!pattern) return
    if (pattern.type === 'Identifier') scope.set(pattern.name as string, holds)
    else if (pattern.type === 'AssignmentPattern') bindName(scope, pattern.left as BabelNode, scopes, instancesOf(pattern.right as BabelNode, scopes))
    else for (const nested of nestedPatterns(pattern)) bindName(scope, nested, scopes)
  }

  const bindDeclaration = (scope: Scope, declaration: BabelNode, scopes: Scope[]): void => {
    for (const declarator of declaration.declarations as BabelNode[]) {
      bindName(scope, declarator.id as BabelNode, scopes, instancesOf(declarator.init as BabelNode | undefined, scopes))
    }
  }

  /** `let`, `const`, `class` and `function` a block declares directly, as ES modules scope them. */
  const lexicalScope = (statements: BabelNode[], outer: Scope[], scope: Scope = new Map()): Scope => {
    const scopes = [...outer, scope]
    for (const statement of statements) {
      const node = statement.type.startsWith('Export') && statement.declaration ? (statement.declaration as BabelNode) : statement
      if (node.type === 'VariableDeclaration' && node.kind !== 'var') bindDeclaration(scope, node, scopes)
      else if ((node.type === 'ClassDeclaration' || node.type === 'FunctionDeclaration') && node.id) bindName(scope, node.id as BabelNode, scopes)
    }
    return scope
  }

  /** A function's scope: its parameters, every `var` in its body outside nested functions, and its body's lexical bindings. `body` is a block's statements, or an arrow's expression. */
  const functionScope = (body: BabelNode | BabelNode[], params: BabelNode[], outer: Scope[]): Scope => {
    const scope: Scope = new Map()
    const scopes = [...outer, scope]
    for (const param of params) bindName(scope, param, scopes)
    // A parameter defaulted to an instance is as much an initialisation as a `var`'s.
    const initialised = new Set([...scope].filter(([, holds]) => holds.length > 0).map(([name]) => name))
    const hoist = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(hoist)
      if (node === null || typeof node !== 'object' || typeof (node as BabelNode).type !== 'string') return
      const current = node as BabelNode
      if (isFunction(current) || current.type === 'ClassDeclaration' || current.type === 'ClassExpression' || current.type === 'ImportDeclaration') return
      if (current.type === 'VariableDeclaration' && current.kind === 'var') {
        // Initialised twice, a `var` holds whichever ran last, which the source order cannot say.
        for (const declarator of current.declarations as BabelNode[]) {
          const declared: Scope = new Map()
          bindName(declared, declarator.id as BabelNode, [...scopes, declared], instancesOf(declarator.init as BabelNode | undefined, scopes))
          for (const [name, holds] of declared) {
            if (declarator.init) {
              const previous = initialised.has(name) ? scope.get(name) : undefined
              scope.set(name, previous && !sameTargets(previous, holds) ? [] : holds)
              initialised.add(name)
            } else if (!scope.has(name)) scope.set(name, holds)
          }
        }
      }
      for (const key in current) if (key !== 'loc' && !key.endsWith('Comments')) hoist(current[key])
    }
    hoist(body)
    return lexicalScope(Array.isArray(body) ? body : [], outer, scope)
  }

  const visit = (value: unknown, scopes: Scope[], registering: Registering): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, scopes, registering)
      return
    }
    if (value === null || typeof value !== 'object' || typeof (value as BabelNode).type !== 'string') return
    const node = value as BabelNode
    const type = node.type

    if (type === 'ImportDeclaration' || type === 'ExportAllDeclaration' || (type === 'ExportNamedDeclaration' && node.source)) return
    if (type.startsWith('TS') && type !== 'TSParameterProperty') {
      if (TS_VALUE_WRAPPERS.has(type)) visit(node.expression, scopes, registering)
      return
    }

    if (isFunction(node)) {
      const params = node.params as BabelNode[]
      const body = node.body as BabelNode
      const contents = body.type === 'BlockStatement' ? (body.body as BabelNode[]) : body
      const inner = [...scopes, functionScope(contents, params, scopes)]
      if (node.computed) visit(node.key, scopes, registering)
      const read = (): void => {
        for (const param of params) visitPatternValues(param, inner, registering)
        visit(contents, inner, registering)
      }
      // Names the member this function is, not an action: a class field's value is named in the ClassProperty branch.
      if (type === 'ClassMethod' || type === 'ClassPrivateMethod') withMember(keyName(node), read)
      else read()
      return
    }
    if (type === 'StaticBlock') {
      withMember('<static>', () => visit(node.body, [...scopes, functionScope(node.body as BabelNode[], [], scopes)], registering))
      return
    }
    if (type === 'SwitchStatement') {
      visit(node.discriminant, scopes, registering)
      visit(node.cases, [...scopes, lexicalScope(blockStatements(node), scopes)], registering)
      return
    }
    if (type === 'BlockStatement' || LOOPS.has(type)) {
      visitChildren(node, [...scopes, lexicalScope(blockStatements(node), scopes)], registering)
      return
    }
    if (type === 'CatchClause') {
      const scope: Scope = new Map()
      bindName(scope, node.param as BabelNode, scopes)
      visit(node.body, [...scopes, scope], registering)
      return
    }

    if (type === 'Identifier') {
      if (!lookup(node.name as string, scopes)) note([...classesNamed(node, scopes), ...sendingFunction(node, scopes)], 'mention')
      return
    }

    if (type === 'NewExpression') {
      const entry = importOf(unwrapTypeAssertion(node.callee as BabelNode), scopes)
      if (entry?.imported === 'AutoDiscovery' && FRAMEWORK_PACKAGE.test(entry.source)) scan.discoversListeners = true
      if (registering) registers(ofKind(classesNamed(node.callee as BabelNode, scopes), 'listener'), registering, node)
    }

    if (type === 'CallExpression' || type === 'OptionalCallExpression') {
      const callee = unwrapTypeAssertion(node.callee as BabelNode)
      const method = isMember(callee) ? memberName(callee) : undefined
      const args = node.arguments as BabelNode[]
      const resolved = new Set<EventFlowForm>()
      for (const { hits, form, queued } of uses(node, scopes)) {
        site(hits, form, 'use', node, queued)
        if (hits.length > 0) resolved.add(form)
      }
      if (method === 'broadcastEvent') {
        const events = ofKind(instancesOf(args[0], scopes), 'event')
        // Recorded as a site and never noted: a broadcast runs no listener, and `wired` must read as it did.
        for (const target of events) scan.sites.push({ form: 'broadcast', strength: 'use', target, owner: members.at(-1), file, line: lineOf(node) })
        if (events.length > 0) resolved.add('broadcast')
      }
      if (method !== undefined) {
        for (const [form, subject] of unreadSubjects(method, args)) if (!resolved.has(form) && unresolvedSubject(subject)) unreadAt(form, node)
      }
      if (registering) {
        const hits = isMember(callee) ? calledOn(callee, scopes) : boundHandler(callee, scopes)
        registers(ofKind(hits, 'listener'), registering, node)
      }
      visit(node.callee, scopes, registering)
      if (method !== undefined && LISTENS_WITH_HANDLER.has(method)) {
        visit(args[0], scopes, registering)
        // `events.on(event, listener, options)` registers only its listener; any other `on()` is read whole.
        const kind = namesAnEventClass(args[0], scopes) ? 'use' : 'unproven'
        const outer = registeringEvents
        const before = scan.sites.length
        registeringEvents = kind === 'use' ? ofKind(classesNamed(args[0], scopes), 'event') : []
        registers(ofKind(boundHandler(args[1], scopes), 'listener'), kind, node)
        visit(args[1], scopes, kind)
        registeringEvents = outer
        // A handler running an app listener for an event it cannot name: the pair is unread, never absent.
        const runsListener = scan.sites.slice(before).some((entry) => entry.form === 'listen')
        if (kind === 'unproven' && runsListener && unresolvedSubject(args[0])) unreadAt('listen', node)
        visit(args.slice(2), scopes, kind === 'use' ? registering : kind)
      } else visit(args, scopes, registering)
      return
    }

    if (isMember(node)) {
      const namespaced = classesNamed(node, scopes)
      if (namespaced.length > 0) {
        note(namespaced, 'mention')
        return
      }
      visit(node.object, scopes, registering)
      if (node.computed) visit(node.property, scopes, registering)
      return
    }

    if (type === 'VariableDeclarator') {
      visitPatternValues(node.id as BabelNode, scopes, registering)
      visit(node.init, scopes, registering)
      return
    }
    if (type === 'ObjectProperty') {
      if (node.computed) visit(node.key, scopes, registering)
      visit(node.value, scopes, registering)
      return
    }
    if (type === 'ClassProperty' || type === 'ClassAccessorProperty' || type === 'ClassPrivateProperty') {
      if (node.computed) visit(node.key, scopes, registering)
      // A private property's decorators can name a class, which `mentionedIn` counts.
      if (type === 'ClassPrivateProperty') visit(node.decorators, scopes, registering)
      const name = keyName(node)
      if (node.static && name === 'event') declaredEvent(node.value as BabelNode | null | undefined, scopes, node)
      withMember(name, () => visit(node.value, scopes, registering))
      return
    }
    if (type === 'ClassDeclaration' || type === 'ClassExpression') {
      visit(node.superClass, scopes, registering)
      visit(node.decorators, scopes, registering)
      classes.push(((node.id as BabelNode | null)?.name as string | undefined) ?? defaultExportedClass(node))
      visit(node.body, scopes, registering)
      classes.pop()
      return
    }
    if (type === 'LabeledStatement') return visit(node.body, scopes, registering)
    if (type === 'BreakStatement' || type === 'ContinueStatement' || type === 'MetaProperty') return

    visitChildren(node, scopes, registering)
  }

  const visitChildren = (node: BabelNode, scopes: Scope[], registering: Registering): void => {
    for (const key in node) if (key !== 'loc' && !key.endsWith('Comments') && !TYPE_KEYS.has(key)) visit(node[key], scopes, registering)
  }

  /** A binding pattern names nothing; only its default values and computed keys are read. */
  const visitPatternValues = (pattern: BabelNode | null | undefined, scopes: Scope[], registering: Registering): void => {
    if (!pattern) return
    if (pattern.type === 'AssignmentPattern') {
      visitPatternValues(pattern.left as BabelNode, scopes, registering)
      visit(pattern.right, scopes, registering)
      return
    }
    if (pattern.type === 'ObjectPattern') {
      for (const property of pattern.properties as BabelNode[]) if (property.computed) visit(property.key, scopes, registering)
    }
    for (const nested of nestedPatterns(pattern)) visitPatternValues(nested, scopes, registering)
  }

  const body = ast.program.body as unknown as BabelNode[]
  visit(body, [functionScope(body, [], [])], false)
  return scan
}

/** A class member's name as written; a computed key is read as `<computed>`, since no value names it. */
function keyName(node: BabelNode): string {
  const key = node.key as BabelNode
  if (key.type === 'PrivateName') return `#${(key.id as BabelNode).name as string}`
  return memberKeyName({ computed: node.computed === true, key: { type: key.type, name: key.name as string | undefined, value: key.value } }) ?? '<computed>'
}

/**
 * The subject of each event-flow call whose shape is the framework's own, by arity, so that
 * `socket.emit(name, data)` or `store.dispatch(action)` is not read as one: `emit(event)`,
 * `broadcastEvent(event)`, `queue.dispatch(Job, payload)`, `schedule.job(Job, payload)` and
 * `notifications.send(to, notification)`. A mail is built by a chain the call does not name, and
 * `events.listen(L)` has the shape of `server.listen(port)`, so neither is judged.
 */
function unreadSubjects(method: string, args: BabelNode[]): Array<[EventFlowForm, BabelNode | undefined]> {
  if (EMITS.has(method) && args.length === 1) return [['emit', args[0]]]
  if (method === 'broadcastEvent') return [['broadcast', args[0]]]
  if (method === 'dispatch' && args.length >= 2) return [['dispatch', args[0]]]
  if (method === 'job' && args.length === 2) return [['schedule', args[0]]]
  if (NOTIFICATION_SENDS.has(method) && args.length === 2) return [['send', args[1]]]
  return []
}

/** The expression a builder chain starts from: `new M(manager).to(x).subject(y)` → `new M(manager)`. */
function chainRoot(node: BabelNode): BabelNode {
  let current = unwrapTypeAssertion(node)
  while (current.type === 'CallExpression' || current.type === 'OptionalCallExpression') {
    const callee = unwrapTypeAssertion(current.callee as BabelNode)
    if (!isMember(callee)) break
    current = unwrapTypeAssertion(callee.object as BabelNode)
  }
  return current
}
