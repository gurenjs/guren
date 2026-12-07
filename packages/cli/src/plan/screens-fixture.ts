/**
 * What the screens task's `pages` step writes beside its routes (RFC 0040 §5): a page data type per resource a
 * created view names (RFC 0021 §6), and the fixture's seed and entries, one per route it registered on `prototype`.
 * Pure: the caller reads the fixture and the route manifest, and writes the result.
 */

import { collectionName } from '../inflect'
import { prototypeTypesPath, prototypeTypesSpecifier } from '../make-feature-prototype'
import { insertImport } from '../patch-helpers'
import { quoteString } from '../schema-columns'
import { isIdentifier, pagesAccessor, quoteObjectKey } from '../utils'
import { unionMembers } from './field-status'
import type { PlanScaffoldUnwritten } from './scaffold-http'
import type { PlanAction, PlanDraft, PlanRoute, PlanView } from './schema'
import type { PlanScreensDataType, PlanScreensWrites } from './screens-writes'

export const PROTOTYPE_UNWRITTEN_FILE = 'resources/js/prototype/unwritten.ts'
// The anchors the `add prototype` template ships, which `make:feature --prototype` appends at too.
const STATE_ANCHOR = 'state: () => ({'
const ROUTES_ANCHOR = 'routes: {'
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
function stateKey(type: PlanScreensDataType): string {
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
    if (/^'(?:[^'\\]|\\.)*'$/u.test(member) || /^"(?:[^"\\]|\\.)*"$/u.test(member) || /^-?\d+(?:\.\d+)?$/u.test(member) || member === 'true' || member === 'false') return member
    if (member.endsWith('[]') || member.startsWith('Array<')) return '[]'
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

/** A path's parameter names in order, constraints and optional marks dropped. */
function parameterNames(path: string): string[] {
  return path.split('/').flatMap((segment) => {
    const match = /^:([A-Za-z_$][\w$]*)/u.exec(segment)
    return match ? [match[1]!] : []
  })
}

function segmentsOf(path: string): string[] {
  return path.split('/').filter((segment) => segment !== '')
}

/** Whether `target` has the shape of `to`: the same number of segments, a literal where `to` has that literal. */
function sameShape(target: string, to: string): boolean {
  const [left, right] = [segmentsOf(target), segmentsOf(to)]
  return left.length === right.length && left.every((segment, index) => segment.startsWith(':') || segment === right[index])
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

  param(name: string): string | undefined {
    if (!parameterNames(this.route.path).includes(name)) return undefined
    this.uses.add('params')
    return isIdentifier(name) ? `params.${name}` : `params[${quoteString(name)}]`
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
    if (prop.type.trim().endsWith('[]') || prop.type.trim().startsWith('Array<')) {
      writer.uses.add('state')
      return `${key}: ${rows}`
    }
    const names = parameterNames(route.path)
    const hasId = type.resource.fields.some((field) => field.name === 'id' && (unionMembers(field.type) ?? []).includes('number'))
    if (names.length !== 1 || !hasId || !isIdentifier(prop.name)) {
      return `${key}: ${writer.stub(view.id, `prop ${prop.name}`, `one ${type.model.name} is found by its id from the route's one parameter, and ${route.path} ${names.length === 1 ? `reads no ${hasId ? 'identifier prop' : 'numeric id field'}` : `has ${names.length} parameters`}`)}`
    }
    writer.uses.add('state').add('notFound')
    lookups.push(`      const ${prop.name} = ${rows}.find((item) => item.id === Number(${writer.param(names[0]!)}))`, `      if (!${prop.name}) return notFound()`)
    return prop.name
  })
  const call = `page(${pagesAccessor(...view.page.split('/'))}, ${props.length === 0 ? '{}' : `{ ${props.join(', ')} }`})`
  return lookups.length === 0 ? call : `{\n${lookups.join('\n')}\n      return ${call}\n    }`
}

function redirectEntry(to: string, writer: EntryWriter, targets: readonly ManifestRoute[], element: string): string {
  const target = targets.find((candidate) => candidate.method === 'GET' && sameShape(candidate.path, to))
  const toSegments = segmentsOf(to)
  if (target) {
    const values = segmentsOf(target.path).flatMap((segment, index) => {
      const name = /^:([A-Za-z_$][\w$]*)/u.exec(segment)?.[1]
      if (!name) return []
      const from = toSegments[index]!
      const value = from.startsWith(':') ? writer.param(from.slice(1).replace(/[{?].*$/u, '')) : quoteString(from)
      return [{ name, value }]
    })
    if (values.every((entry) => entry.value !== undefined)) {
      writer.uses.add('redirect')
      const params = values.length === 0 ? '' : `, { ${values.map((entry) => `${quoteObjectKey(entry.name)}: ${entry.value}`).join(', ')} }`
      return `redirect(${quoteString(target.name)}${params})`
    }
  }
  const pieces = toSegments.map((segment) => (segment.startsWith(':') ? writer.param(segment.slice(1).replace(/[{?].*$/u, '')) : segment))
  if (pieces.every((piece) => piece !== undefined)) {
    writer.uses.add('location')
    const literal = toSegments.every((segment) => !segment.startsWith(':'))
    const path = `/${toSegments.map((segment, index) => (segment.startsWith(':') ? `\${${pieces[index]}}` : segment.replaceAll('`', '\\`').replaceAll('${', '\\${'))).join('/')}`
    return literal ? `location(${quoteString(path)})` : `location(\`${path}\`)`
  }
  return writer.stub(element, `redirect to ${to}`, `${to} names a parameter ${writer.route.path} does not declare, and no named GET route takes its place`)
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

/**
 * The seed of each data type and an entry per route the screens scaffold registers, spliced in at the template's
 * anchors with their imports. `manifest` is the application's named routes, read beside the plan's own.
 */
export function composeScreensFixture(plan: PlanDraft, writes: PlanScreensWrites, fixture: string, manifest: readonly ManifestRoute[]): ScreensFixtureEdit {
  const refusals: string[] = []
  const unwritten: PlanScaffoldUnwritten[] = []
  const stateAt = fixture.indexOf(STATE_ANCHOR)
  const routesAt = fixture.indexOf(ROUTES_ANCHOR)
  if (stateAt === -1 || routesAt === -1 || stateAt > routesAt) {
    return { refusals: [`The fixture has no \`${STATE_ANCHOR}\` ahead of \`${ROUTES_ANCHOR}\` to write the seed and entries at.`], unwritten, usesUnwritten: false }
  }
  const stateBlock = fixture.slice(stateAt, routesAt)
  const routes = writes.files.flatMap((file) => file.routes)
  const actions = new Map(plan.controllers.flatMap((controller) => controller.actions.map((action) => [action.id, action] as const)))
  const dataTypes = new Map(writes.dataTypes.map((type) => [type.resource.id, type]))
  // A redirect names a route the manifest will list: the application's, an existing one the plan keeps, or one this run registers.
  const targets: ManifestRoute[] = [
    ...[...routes, ...plan.routes.filter((route) => route.change.kind === 'existing' || route.change.kind === 'alter')]
      .flatMap((route) => (route.name ? [{ name: route.name, method: route.method, path: route.path }] : [])),
    ...manifest,
  ]

  for (const type of writes.dataTypes) {
    if (new RegExp(`(^|[\\s,{])${stateKey(type)}\\s*:`, 'u').test(stateBlock)) refusals.push(`The fixture's state already holds ${stateKey(type)}.`)
  }
  const entries: string[] = []
  let usesPages = false
  let usesUnwritten = false
  for (const route of routes) {
    if (!route.name) continue
    if (fixture.includes(`${quoteString(route.name)}:`) || fixture.includes(`"${route.name}":`)) {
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

  const seeds = writes.dataTypes.map((type) => seedOf(type, unwritten))
  let content = fixture
  // The routes splice comes first: it lies past the state anchor, so the state splice cannot move it.
  if (entries.length > 0) content = `${content.slice(0, routesAt + ROUTES_ANCHOR.length)}\n${entries.join('\n')}${content.slice(routesAt + ROUTES_ANCHOR.length)}`
  if (seeds.length > 0) content = `${content.slice(0, stateAt + STATE_ANCHOR.length)}\n${seeds.join('\n')}${content.slice(stateAt + STATE_ANCHOR.length)}`
  const imports = [
    ...writes.dataTypes.map((type) => `import type { ${screensDataTypeName(type)} } from '${prototypeTypesSpecifier(type.model.name)}'`),
    ...(usesPages ? ["import { pages } from '@/.guren/pages.gen'"] : []),
    ...(usesUnwritten ? ["import { unwritten } from './unwritten'"] : []),
  ]
  for (const statement of imports) content = insertImport(content, statement) ?? content
  return { content, refusals, unwritten, usesUnwritten }
}

/** The named routes `.guren/routes.gen.ts` lists, one per manifest line codegen writes. */
export function readRouteManifest(source: string): ManifestRoute[] {
  const routes: ManifestRoute[] = []
  for (const match of source.matchAll(/^ {2}'((?:[^'\\]|\\.)+)': \{ method: '([A-Z]+)', path: '((?:[^'\\]|\\.)*)' \},$/gmu)) {
    routes.push({ name: match[1]!.replace(/\\(.)/gu, '$1'), method: match[2]!, path: match[3]!.replace(/\\(.)/gu, '$1') })
  }
  return routes
}
