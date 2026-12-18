/**
 * What the screens task's `pages` step writes beside its routes (RFC 0040 §5): a page data type per resource a
 * created view names (RFC 0021 §6), and the fixture's seed and entries, one per route it registered on `prototype`.
 * Pure: the caller reads the fixture and the route manifest, and writes the result.
 */

import type { Node, ObjectExpression, ObjectMethod, ObjectProperty } from '@babel/types'

import { collectionName } from '../inflect'
import { prototypeTypesPath, prototypeTypesSpecifier } from '../make-feature-prototype'
import { parseSourceFile } from '../parse-cache'
import { insertImport } from '../patch-helpers'
import { PROTOTYPE_FIXTURE_FILE } from '../prototype-check'
import { quoteString } from '../schema-columns'
import { escapeTemplateLiteral, isIdentifier, pagesAccessor, PATH_PARAM_PATTERN, quoteObjectKey } from '../utils'
import { unionMembers } from './field-status'
import type { PlanScaffoldUnwritten } from './scaffold-http'
import type { PlanAction, PlanDraft, PlanRoute, PlanView } from './schema'
import type { PlanScreensDataType, PlanScreensWrites } from './screens-writes'

export const PROTOTYPE_UNWRITTEN_FILE = 'resources/js/prototype/unwritten.ts'
const SEED_ROWS = 3

export const PROTOTYPE_UNWRITTEN_SOURCE = `/**
 * A value plan:scaffold could not write into a prototype fixture entry. It
 * typechecks as anything and throws when the entry runs, naming what to write.
 */
export function unwritten(what: string): never {
  throw new Error(\`The prototype fixture does not answer \${what} yet: write it in resources/js/prototype/index.ts.\`)
}
`

/** A named route the fixture may redirect to, as `.guren/routes.gen.ts` lists the application's. */
export interface ManifestRoute {
  name: string
  method: string
  path: string
}

export function screensDataTypeName(type: PlanScreensDataType): string {
  return `${type.model.name}Data`
}

export function screensDataTypeFile(type: PlanScreensDataType): { elements: string[]; path: string; contents: string } {
  const { model, resource } = type
  const name = screensDataTypeName(type)
  const fields = resource.fields.map((field) => `  ${quoteObjectKey(field.name)}: ${field.type}`)
  const contents = `/**
 * The ${model.name} shape the prototype pages render. When the backend arrives,
 * ${resource.name} serializes to this same type, so what the customer saw
 * is what the API delivers.
 */
export interface ${name} extends Record<string, unknown> {
${fields.join('\n')}
}
`
  // No element: the resource is the entity's scaffold step's to write, and the file only types the pages.
  return { elements: [], path: prototypeTypesPath(model.name), contents }
}

export { prototypeTypesSpecifier }

/** The `state()` key a data type's rows live under. */
export function stateKey(type: PlanScreensDataType): string {
  const plural = collectionName(type.model.name)
  return plural.charAt(0).toLowerCase() + plural.slice(1)
}

/** A sample of `type` for row `index`, or `undefined` when its members name nothing this can write a value of. */
function sample(field: string, type: string, index: number): string | undefined {
  const members = unionMembers(type)
  if (!members) return undefined
  const concrete = members.filter((member) => member !== 'null')
  for (const member of concrete) {
    if (member === 'number') return field === 'id' ? String(index) : String(index * 10)
    if (member === 'string') return /(?:At|Date|On)$/u.test(field) ? quoteString(`2026-01-0${index}T09:00:00.000Z`) : quoteString(`Sample ${field} ${index}`)
    if (member === 'boolean') return index % 2 === 1 ? 'true' : 'false'
    if (/^'[^'\\]*'$/u.test(member) || /^"[^"\\]*"$/u.test(member) || /^-?\d+(?:\.\d+)?$/u.test(member) || member === 'true' || member === 'false') return member
    if (isListType(member)) return '[]'
  }
  return members.includes('null') ? 'null' : undefined
}

function seedOf(type: PlanScreensDataType, unwritten: PlanScaffoldUnwritten[]): string {
  const key = stateKey(type)
  const name = screensDataTypeName(type)
  const rows: string[] = []
  for (let index = 1; index <= SEED_ROWS; index += 1) {
    const values = type.resource.fields.map((field) => ({ field, value: sample(field.name, field.type, index) }))
    const missing = values.find((entry) => entry.value === undefined)
    if (missing) {
      unwritten.push({ element: type.resource.id, detail: `seed ${key}`, reason: `plan:scaffold writes no sample of ${missing.field.name} (${missing.field.type}), so the seed starts empty` })
      return `    ${key}: [] as ${name}[],`
    }
    rows.push(`      { ${values.map((entry) => `${quoteObjectKey(entry.field.name)}: ${entry.value}`).join(', ')} },`)
  }
  return [`    ${key}: [`, ...rows, `    ] as ${name}[],`].join('\n')
}

interface PathParam {
  /** The key the fixture's `params` and a route's `redirect()` take, `*` included. */
  label: string
  optional: boolean
}

/** A path's parameters as Hono lexes them (`PATH_PARAM_PATTERN`): the label with its `*`, the constraint dropped. */
function pathParams(path: string): PathParam[] {
  return Array.from(path.matchAll(PATH_PARAM_PATTERN), (match) => ({ label: match[2]!, optional: match[0].endsWith('?') }))
}

/** The parameter a segment is, or `undefined` for a literal. */
function segmentParam(segment: string): PathParam | undefined {
  return segment.startsWith(':') ? pathParams(`/${segment}`)[0] : undefined
}

function segmentsOf(path: string): string[] {
  return path.split('/').filter((segment) => segment !== '')
}

/** `to` cut at its query, which follows a `?` with a `=` after it before any `/`, never an optional parameter's `?`. */
function splitQuery(to: string): { path: string; query: string } {
  const at = to.search(/\?(?=[^/]*=)/u)
  return at === -1 ? { path: to, query: '' } : { path: to.slice(0, at), query: to.slice(at) }
}

/** Whether `target` has the shape of `to`: the same number of segments, a literal where `to` has that literal. */
function sameShape(target: string, to: string): boolean {
  const [left, right] = [segmentsOf(target), segmentsOf(to)]
  return left.length === right.length && left.every((segment, index) => segmentParam(segment) !== undefined || segment === right[index])
}

/** A list type as a page prop states it: `X[]`, `readonly X[]`, `Array<X>`, `ReadonlyArray<X>`. */
function isListType(type: string): boolean {
  const compact = type.replace(/\s+/gu, '')
  return compact.endsWith('[]') || /^(?:Readonly)?Array<.+>$/u.test(compact)
}

interface EntryParts {
  body: string
  uses: Set<string>
  usesPages: boolean
  usesUnwritten: boolean
}

class EntryWriter {
  readonly uses = new Set<string>()
  usesPages = false
  usesUnwritten = false

  constructor(
    readonly route: PlanRoute,
    private readonly unwrittenList: PlanScaffoldUnwritten[],
  ) {}

  stub(element: string, detail: string, reason: string): string {
    this.usesUnwritten = true
    this.unwrittenList.push({ element, detail, reason })
    return `unwritten(${quoteString(`${this.route.name ?? this.route.id} ${detail}`)})`
  }

  /** The request's value of a parameter its path always holds; an optional one may be absent, so it is not forwarded. */
  param(label: string): string | undefined {
    if (!pathParams(this.route.path).some((param) => param.label === label && !param.optional)) return undefined
    this.uses.add('params')
    return isIdentifier(label) ? `params.${label}` : `params[${quoteString(label)}]`
  }
}

function pageEntry(view: PlanView, writer: EntryWriter, dataTypes: ReadonlyMap<string, PlanScreensDataType>, route: PlanRoute): string {
  writer.uses.add('page')
  writer.usesPages = true
  const lookups: string[] = []
  const props = view.props.map((prop) => {
    const key = quoteObjectKey(prop.name)
    const type = prop.resource ? dataTypes.get(prop.resource) : undefined
    if (!type) return `${key}: ${writer.stub(view.id, `prop ${prop.name}`, 'no page data type the screens task writes holds it')}`
    const rows = `state.${stateKey(type)}`
    if (isListType(prop.type)) {
      writer.uses.add('state')
      return `${key}: ${rows}`
    }
    const params = pathParams(route.path)
    const hasId = type.resource.fields.some((field) => field.name === 'id' && (unionMembers(field.type) ?? []).includes('number'))
    const one = params.length === 1 && !params[0]!.optional ? params[0]! : undefined
    if (!hasId || !one) {
      const why = !hasId ? `${type.resource.name} has no numeric id field` : params.length === 1 ? `its parameter ${params[0]!.label} is optional` : `${route.path} has ${params.length} parameters`
      return `${key}: ${writer.stub(view.id, `prop ${prop.name}`, `one ${type.model.name} is found by its id from the route's one parameter, and ${why}`)}`
    }
    // Asked only now: asking marks `params` as read, which a stub does not.
    const value = writer.param(one.label)!
    writer.uses.add('state').add('notFound')
    // Numbered, so no prop name can shadow the context or be a reserved word.
    const row = `row${lookups.length / 2}`
    lookups.push(`      const ${row} = ${rows}.find((item) => item.id === Number(${value}))`, `      if (!${row}) return notFound()`)
    return `${key}: ${row}`
  })
  const call = `page(${pagesAccessor(...view.page.split('/'))}, ${props.length === 0 ? '{}' : `{ ${props.join(', ')} }`})`
  return lookups.length === 0 ? call : `{\n${lookups.join('\n')}\n      return ${call}\n    }`
}

/** A `to` naming a route: each of its parameters taken from the route answering, by label. */
function namedRedirectEntry(name: string, writer: EntryWriter, targets: readonly ManifestRoute[], element: string): string {
  const target = targets.find((candidate) => candidate.method === 'GET' && candidate.name === name)
  if (!target) return writer.stub(element, `redirect to ${name}`, `${name} names no GET route the run registers or .guren/routes.gen.ts lists`)
  // The typed helper requires an optional parameter too, and its URL builder keeps a token it is not given.
  const values = pathParams(target.path).map((param) => ({ label: param.label, value: param.optional ? undefined : writer.param(param.label) }))
  if (values.some((entry) => entry.value === undefined)) {
    return writer.stub(element, `redirect to ${name}`, `${target.path} takes a parameter ${writer.route.path} does not always hold`)
  }
  writer.uses.add('redirect')
  const params = values.length === 0 ? '' : `, { ${values.map((entry) => `${quoteObjectKey(entry.label)}: ${entry.value}`).join(', ')} }`
  return `redirect(${quoteString(target.name)}${params})`
}

function redirectEntry(to: string, writer: EntryWriter, targets: readonly ManifestRoute[], element: string): string {
  if (!to.startsWith('/')) return namedRedirectEntry(to, writer, targets, element)
  const { path, query } = splitQuery(to)
  const toSegments = segmentsOf(path)
  const valueOf = (segment: string): string | undefined => {
    const param = segmentParam(segment)
    return param ? (param.optional ? undefined : writer.param(param.label)) : quoteString(segment)
  }
  // A query has no place in a named redirect's parameters, so it goes by path.
  const target = query === '' ? targets.find((candidate) => candidate.method === 'GET' && sameShape(candidate.path, path)) : undefined
  if (target) {
    const values = segmentsOf(target.path).flatMap((segment, index) => {
      const param = segmentParam(segment)
      return param ? [{ label: param.label, value: valueOf(toSegments[index]!) }] : []
    })
    if (values.every((entry) => entry.value !== undefined)) {
      writer.uses.add('redirect')
      const params = values.length === 0 ? '' : `, { ${values.map((entry) => `${quoteObjectKey(entry.label)}: ${entry.value}`).join(', ')} }`
      return `redirect(${quoteString(target.name)}${params})`
    }
  }
  const pieces = toSegments.map((segment) => {
    const param = segmentParam(segment)
    if (!param) return escapeTemplateLiteral(segment)
    const value = param.optional ? undefined : writer.param(param.label)
    return value === undefined ? undefined : `\${encodeURIComponent(${value})}`
  })
  if (pieces.every((piece) => piece !== undefined)) {
    writer.uses.add('location')
    return `location(\`/${pieces.join('/')}${escapeTemplateLiteral(query)}\`)`
  }
  return writer.stub(element, `redirect to ${to}`, `${to} names a parameter ${writer.route.path} does not always hold, and no named GET route takes its place`)
}

function entryOf(route: PlanRoute, action: PlanAction | undefined, plan: PlanDraft, dataTypes: ReadonlyMap<string, PlanScreensDataType>, targets: readonly ManifestRoute[], unwritten: PlanScaffoldUnwritten[]): EntryParts {
  const writer = new EntryWriter(route, unwritten)
  const response = action?.response
  let body: string
  if (response?.kind === 'inertia') {
    const view = plan.views.find((candidate) => candidate.id === response.view)
    body = view ? pageEntry(view, writer, dataTypes, route) : writer.stub(route.id, 'page', `its view ${response.view} is not in the plan`)
  } else if (response?.kind === 'redirect') body = redirectEntry(response.to, writer, targets, route.id)
  else body = writer.stub(route.id, 'response', `a fixture has no answer for a ${response?.kind ?? 'missing'} response`)
  return { body, uses: writer.uses, usesPages: writer.usesPages, usesUnwritten: writer.usesUnwritten }
}

export interface ScreensFixtureEdit {
  /** The fixture as the step leaves it; absent when a refusal stands. */
  content?: string
  refusals: string[]
  unwritten: PlanScaffoldUnwritten[]
  /** Whether an entry calls `unwritten()`, which `PROTOTYPE_UNWRITTEN_FILE` exports. */
  usesUnwritten: boolean
}

interface FixtureObject {
  /** The offset just past the object's `{`. */
  open: number
  keys: Set<string>
}

/** The object `state` returns and the `routes` object of the fixture's `definePrototype({ … })` call, read from its syntax. */
function fixtureObjects(fixture: string): { state: FixtureObject; routes: FixtureObject } | undefined {
  const ast = parseSourceFile(fixture, PROTOTYPE_FIXTURE_FILE)
  if (!ast) return undefined
  let found: { state: FixtureObject; routes: FixtureObject } | undefined
  const visit = (node: unknown): void => {
    if (found || !node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const child of node) visit(child)
      return
    }
    const value = node as Node
    if (value.type === 'CallExpression' && value.callee.type === 'Identifier' && value.callee.name === 'definePrototype' && value.arguments[0]?.type === 'ObjectExpression') {
      const property = (name: string): Node | undefined => (value.arguments[0] as ObjectExpression).properties
        .find((entry): entry is ObjectProperty => entry.type === 'ObjectProperty' && !entry.computed && keyOf(entry) === name)?.value
      const state = property('state')
      const stateObject = state?.type === 'ArrowFunctionExpression' && state.body.type === 'ObjectExpression' ? state.body : undefined
      const routes = property('routes')
      if (stateObject && routes?.type === 'ObjectExpression') found = { state: objectOf(stateObject), routes: objectOf(routes) }
      return
    }
    for (const [key, child] of Object.entries(value)) if (key !== 'loc' && !key.endsWith('Comments')) visit(child)
  }
  visit(ast.program)
  return found
}

function keyOf(property: ObjectProperty | ObjectMethod): string | undefined {
  if (property.computed) return undefined
  return property.key.type === 'Identifier' ? property.key.name : property.key.type === 'StringLiteral' ? property.key.value : undefined
}

function objectOf(object: ObjectExpression): FixtureObject {
  const keys = new Set(object.properties.flatMap((entry) => (entry.type === 'SpreadElement' ? [] : [keyOf(entry)].filter((key): key is string => key !== undefined))))
  return { open: object.start! + 1, keys }
}

/**
 * The seed of each data type and an entry per route the screens scaffold registers, spliced in at the start of
 * `state`'s object and `routes`, as the `add prototype` template lays them out, with their imports. `manifest` is the application's named routes, read beside the plan's own.
 */
/**
 * `keepState` is a revision's run over a step scaffolded before: a data type whose state key the fixture holds is
 * left as it is (its rows are the author's by now) rather than refused, and only the missing seeds are written.
 */
export function composeScreensFixture(plan: PlanDraft, writes: PlanScreensWrites, fixture: string, manifest: readonly ManifestRoute[], options: { keepState?: boolean } = {}): ScreensFixtureEdit {
  const refusals: string[] = []
  const unwritten: PlanScaffoldUnwritten[] = []
  const objects = fixtureObjects(fixture)
  if (!objects) {
    return { refusals: ['The fixture has no definePrototype({ … }) whose `state` returns an object literal and whose `routes` is one, to write the seed and entries into.'], unwritten, usesUnwritten: false }
  }
  const routes = writes.files.flatMap((file) => file.routes)
  const actions = new Map(plan.controllers.flatMap((controller) => controller.actions.map((action) => [action.id, action] as const)))
  const dataTypes = new Map(writes.dataTypes.map((type) => [type.resource.id, type]))
  // A redirect names a route the manifest lists by the time the pages typecheck: the application's as it is now (an
  // altered route keeps its current path until its task), or one this run registers.
  const targets: ManifestRoute[] = [
    ...routes.flatMap((route) => (route.name ? [{ name: route.name, method: route.method, path: route.path }] : [])),
    ...manifest,
  ]

  const seeded = writes.dataTypes.filter((type) => !objects.state.keys.has(stateKey(type)))
  if (!options.keepState) {
    for (const type of writes.dataTypes) {
      if (objects.state.keys.has(stateKey(type))) refusals.push(`The fixture's state already holds ${stateKey(type)}.`)
    }
  }
  const entries: string[] = []
  let usesPages = false
  let usesUnwritten = false
  for (const route of routes) {
    if (!route.name) continue
    if (objects.routes.keys.has(route.name)) {
      refusals.push(`The fixture already answers ${route.name}.`)
      continue
    }
    const parts = entryOf(route, actions.get(route.action), plan, dataTypes, targets, unwritten)
    usesPages ||= parts.usesPages
    usesUnwritten ||= parts.usesUnwritten
    const context = [...parts.uses].sort().join(', ')
    entries.push(`    // ${route.name}: written by plan:scaffold for the screens task\n    ${quoteString(route.name)}: (${context ? `{ ${context} }` : ''}) => ${parts.body},`)
  }
  if (refusals.length > 0) return { refusals, unwritten, usesUnwritten }

  const seeds = seeded.map((type) => seedOf(type, unwritten))
  let content = fixture
  // The later offset is spliced first, so the earlier one stays where it was read.
  const splices = [{ at: objects.routes.open, text: entries }, { at: objects.state.open, text: seeds }].filter((splice) => splice.text.length > 0).sort((a, b) => b.at - a.at)
  for (const { at, text } of splices) content = `${content.slice(0, at)}\n${text.join('\n')}${content.slice(at)}`
  const imports = [
    ...seeded.map((type) => `import type { ${screensDataTypeName(type)} } from '${prototypeTypesSpecifier(type.model.name)}'`),
    ...(usesPages ? ["import { pages } from '@/.guren/pages.gen'"] : []),
    ...(usesUnwritten ? ["import { unwritten } from './unwritten'"] : []),
  ]
  for (const statement of imports) content = insertImport(content, statement) ?? content
  return { content, refusals, unwritten, usesUnwritten }
}

/** The keys the fixture's `state()` object holds, or none when the fixture does not read as `composeScreensFixture()` reads it. */
export function fixtureStateKeys(fixture: string): Set<string> {
  return new Set(fixtureObjects(fixture)?.state.keys ?? [])
}

/** The named routes `.guren/routes.gen.ts` lists, one per manifest line codegen writes. */
export function readRouteManifest(source: string): ManifestRoute[] {
  const routes: ManifestRoute[] = []
  for (const match of source.matchAll(/^ {2}'((?:[^'\\]|\\.)+)': \{ method: '([A-Z]+)', path: '((?:[^'\\]|\\.)*)' \},$/gmu)) {
    routes.push({ name: match[1]!.replace(/\\(.)/gu, '$1'), method: match[2]!, path: match[3]!.replace(/\\(.)/gu, '$1') })
  }
  return routes
}
