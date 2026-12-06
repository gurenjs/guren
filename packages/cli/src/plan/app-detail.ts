/**
 * What `plan:status` (RFC 0030 §6) compares a plan with, beyond the names the §2 checks
 * read: each reader's properties, and the evidence that something is mounted. Built by
 * `loadPlanAppState({ detail: true })` from the same scans, so the two commands cannot
 * disagree about what the application holds. Every section is a list or the reason it
 * could not be read; a reader that answers a lower bound says so beside its list.
 */

import type { AppConsoleCommands } from '../console-commands'
import { relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { RouteDefinition } from '@guren/server'
import type { File, Node, Statement } from '@babel/types'

import { memberKeyName, unwrapTypeAssertion, propertyValue, topLevelDeclaration } from '../ast-walk'
import { readEnvDeclarations, type EnvDeclaration } from '../env-declarations'
import { readNavigationEntries, type NavigationFileEntry } from '../navigation-file'
import { createAppListedFiles, createAppOptions, findModuleDescriptor, hidesKeys, moduleMountState } from '../app-entry'
import { CONTRACT_SEGMENTS } from '../contract-segments'
import type { ContextRoute } from '../context-route'
import type { RouterBindingLookup } from '../load-routes'
import { blankCommentsAndStrings, literalAbilities, VALIDATE_CALL_PATTERN, type ControllerMethodScan } from '../controller-methods'
import {
  CONFIG_DIR,
  discoverEntryFiles,
  PROVIDERS_DIR,
  discoverModuleRoutesFiles,
  discoverPolicyFiles,
  discoverResourceFiles,
  discoverRoutesFiles,
  discoverSideEffectFiles,
  discoverValidatorFiles,
  excludeBarrelFiles,
  listModuleNames,
  moduleNameFor,
  moduleNameFromRelPath,
  SIDE_EFFECT_DIRS,
  toPosixRelative,
  type SideEffectKind,
} from '../discovery'
import { moduleRoutesEntryFile } from '../import-resolution'
import { extractInertiaPageRefs, describeInertiaPageFilePropKeys } from '../inertia-pages'
import type { ModelRelationship } from '../model-parser'
import { readModelSources, type ModelSourceReading } from '../model-source-reading'
import type { PagePropKeys } from '../page-props-extractor'
import { readPageSources, type PageSourceReading } from '../page-source-reading'
import { ParseCache } from '../parse-cache'
import { sourceClassIdentities, type SourceClassIdentity } from '../source-class-identities'
import { resolveAppEntry } from '../provider-registrar'
import { REGISTRAR_EXPORT_NAMES, REGISTRAR_PATTERN, specifierName } from '../route-registrar'
import { importsByLocal, specifierBase, withoutExtension } from '../schema-binding'
import { readSchemaTables, withImportTimeout, type SourcedSchemaTable } from '../schema-runtime'
import { answersMethod, registeredBefore, routePathCovers } from '../test-requests'
import { extractPathParamNames } from '../utils'
import { discoverSectionFiles } from './discovery'
import { isUnreadable } from './unreadable'
import type { PlanAppScope, PlanAppUnreadable } from './app-state'
import { readResourcePayloads, readSchemaFields, type PlanAppResourcePayload, type PlanAppSchemaFields } from './field-readers'
import { readPolicyAbilities, type PlanAppPolicyAbilities } from './policy-abilities'
import { scanEventFlow, type EventFlow, type SideEffectUses } from '../event-flow'

/** `mounted`, or why this command could not confirm it. Absence of evidence is never `mounted`. */
export type PlanAppMount = 'mounted' | { unconfirmed: string }

export interface PlanAppRouteDetail {
  name?: string
  method: string
  path: string
  /** `ClassName.action`; absent for an inline or prototype handler. */
  action?: string
  middleware: string[]
  /** An inline middleware has no name, so a planned name missing from `middleware` is not visible rather than absent. */
  hasInlineMiddleware: boolean
  /** Route parameter → bound model class. */
  bindings: Record<string, string>
  /** Route parameter → its lookup column, for every parameter the router binds; absent when nothing read them. */
  bindingKeys?: Record<string, PlanAppBindingKey>
  agent?: { toolName?: string; readOnly?: boolean }
  /** Still answered by its prototype fixture (RFC 0021), so no controller action serves it. */
  prototype?: true
  /** The module whose registrar declared the route, or `null` for the entry registrar. */
  module: string | null
  /** The entry routes file, app-relative. A module's route is placed by its module's routes files. */
  file?: string
  /**
   * Exported validator symbols this registered route's contract schemas *are*, matched
   * by object identity rather than by name: the registrar ran, so a schema reached here
   * only from a call the application made.
   */
  contractSchemas: string[]
  /** Why a route registered before it may answer its requests; absent when none can. */
  shadowed?: Exclude<PlanAppMount, 'mounted'>
}

/** A bound parameter's lookup column: `null` for the model's primary key, or why it is not read. */
export type PlanAppBindingKey = string | null | { unread: string }

export interface PlanAppModelDetail {
  className: string
  module: PlanAppScope
  /** App-relative, POSIX separators, as every `file` here: what `plan:verify` fingerprints. */
  file: string
  /** The table identifier the class binds, when the parser could read it. */
  table?: string
  relationships: ModelRelationship[]
  fillable: string[] | 'unreadable' | null
}

export interface PlanAppActionDetail {
  /** `ClassName.action`. */
  key: string
  module: PlanAppScope
  /** The controller's file. */
  file: string
  /** Inertia page ids the body returns. */
  pages: string[]
  /** `this.<member>(` calls in the body, comments and strings excluded. */
  calls: string[]
  /** Abilities passed to `this.authorize()` / `this.can()` as a string literal. */
  abilities: string[]
  /** Identifiers the body mentions, comments and strings excluded: a mention, not a use. */
  identifiers: string[]
  /** Schemas handed to `this.validateBody/Query/Params(`, which is a use; a member chain as written (`schemas.post`). */
  validates: string[]
}

export interface PlanAppPageDetail {
  id: string
  /** Absent when the page has no component file. */
  file?: string
  props: PagePropKeys
}

export interface PlanAppValidatorDetail {
  /** The exported schema symbol, which is how a plan names a validator. */
  name: string
  file: string
  module: PlanAppScope
  /** Why the file would not import, which leaves the symbol unmatchable against a route contract. */
  unimported?: string
  /** The export's input fields, read off the imported object; unreadable for anything but an object schema. */
  fields: PlanAppSchemaFields
}

/** A class a plan names and a directory scan discovers, for the kinds with no other reader. */
export type PlanAppClassDetail = SourceClassIdentity

/** A routes file and what it names, for the note on an element nothing wired. */
export interface PlanAppRouteFile {
  file: string
  /** Identifiers outside the import and re-export statements: a mention, not a use. */
  identifiers: string[]
}

/** A policy class and its abilities, or why they could not be read. */
export interface PlanAppPolicyDetail extends PlanAppClassDetail {
  abilities: PlanAppPolicyAbilities | PlanAppUnreadable
}

export type PlanAppSideEffectKind = SideEffectKind

/** A side-effect class and where the application's source uses it (`event-flow.ts`). */
export interface PlanAppSideEffectDetail extends PlanAppClassDetail {
  /** App files that dispatch, register or send it: a use, which is what `wired` rests on. */
  usedIn: string[]
  /** App files that may use it in a way the scan cannot confirm: a listener in an `on()` handler whose event is no class. */
  unprovenIn: string[]
  /** App files naming it outside imports and types without a use, for the note on one nothing wires. */
  mentionedIn: string[]
}

export interface PlanAppMounts {
  entry: PlanAppMount
  modules: Record<string, PlanAppMount>
  /**
   * Part of what `wired` rests on: the entry `createApp()` is read from, and per module its
   * descriptor, which names the registrar the CLI loads though no verdict here reads it.
   */
  files: { entry: string[]; descriptors: Record<string, string> }
}

/** One list of `createApp()`: the files its default imports name, app-relative without extension. */
export interface PlanAppEntryList {
  files: string[]
  /** An entry that is no default import of a file, which may register anything. */
  untraced: boolean
}

export interface PlanAppEntryLists {
  /** The entry `createApp()` is read from, app-relative. */
  file: string
  /** `undefined` where the option is not an array literal. */
  providers: PlanAppEntryList | undefined
  config: PlanAppEntryList | undefined
}

export interface PlanAppDetail {
  routes: PlanAppRouteDetail[] | PlanAppUnreadable
  /** Set when a module's routes did not load, which leaves `routes` a lower bound. */
  routesIncomplete?: string
  mounts: PlanAppMounts
  tables: SourcedSchemaTable[] | PlanAppUnreadable
  models: PlanAppModelDetail[] | PlanAppUnreadable
  /** Files under a models directory that yielded no model class, app-relative. */
  unparsedModelFiles: string[]
  actions: PlanAppActionDetail[] | PlanAppUnreadable
  controllers: PlanAppClassDetail[] | PlanAppUnreadable
  /** Controller class names two files declare: a route names a class, never a file. */
  controllerCollisions: string[]
  pages: PlanAppPageDetail[] | PlanAppUnreadable
  validators: PlanAppValidatorDetail[] | PlanAppUnreadable
  resources: PlanAppClassDetail[] | PlanAppUnreadable
  /** What `guren codegen` reads each resource's payload as, for a planned resource's fields. */
  resourcePayloads: PlanAppResourcePayload[] | PlanAppUnreadable
  policies: PlanAppPolicyDetail[] | PlanAppUnreadable
  routeFiles: PlanAppRouteFile[]
  sideEffects: Record<PlanAppSideEffectKind, PlanAppSideEffectDetail[] | PlanAppUnreadable>
  /** Provider classes under `app/Providers/`; absent where a caller built the detail without them. */
  providers?: PlanAppClassDetail[] | PlanAppUnreadable
  /** Config definitions under `config/`, as provider classes are read. */
  config?: PlanAppClassDetail[] | PlanAppUnreadable
  /** The keys the project root's `config/env.ts` declares, each with what its builder chain means (RFC 0040 §5). */
  env?: EnvDeclaration[] | PlanAppUnreadable
  /** The entries of the project root's `config/navigation.ts` (RFC 0040 §5), for what a planned entry shows. */
  navigation?: NavigationFileEntry[] | PlanAppUnreadable
  /** What the application entry's `providers` and `config` lists register (RFC 0040 §5): what a provider or config is wired by. */
  entryLists?: PlanAppEntryLists | PlanAppUnreadable
  /** Per kind, why an absent use proves nothing: a source file that did not parse, a scan that failed, `AutoDiscovery`. */
  sideEffectUsesUnread?: Partial<Record<PlanAppSideEffectKind, string>>
  /** Every site with the class member holding it, from the same pass as `sideEffects` (RFC 0044 §1); absent where a caller built the detail without it. */
  eventFlow?: EventFlow | PlanAppUnreadable
  /** The application's console commands with what `src/console.ts` registers (RFC 0046 §3); absent where a caller built the detail without them. */
  consoleCommands?: AppConsoleCommands | PlanAppUnreadable
}

/** What `loadPlanAppState()` already holds when it asks for the detail. */
export interface PlanAppDetailInput {
  root: string
  /** The entry routes file that was loaded, app-relative; `undefined` when the app has none. */
  routesFile: string | undefined
  routes: ContextRoute[] | PlanAppUnreadable
  /** The definitions `routes` was rendered from, in the same order, for the live contract schemas. */
  definitions: RouteDefinition[] | undefined
  /** `Router.registeredBindingLookups()` in the same order; `undefined` when the server has no such method. */
  bindingLookups?: ReadonlyArray<Record<string, RouterBindingLookup>>
  /** Which registrars called `router.bind()` on each parameter: `null` for the entry's, else the module directory. */
  bindingBinders?: ReadonlyMap<string, ReadonlySet<string | null>>
  provenance: Array<string | null>
  moduleWarnings: string[]
  controllers: ControllerMethodScan | PlanAppUnreadable
  pages: string[] | PlanAppUnreadable
  /** Shared file selection; only detailed status reads Props. */
  pageReading?: Promise<PageSourceReading[]>
  models: PlanAppUnreadable | undefined
  /** Shared with Impact when both views are requested in one Plan reading. */
  modelReading?: Promise<ModelSourceReading>
  /** {@link readValidatorExports} as the §2 checks read it, so both judge one reading. */
  validators: PlanAppValidatorExports[] | PlanAppUnreadable
  /** `readAppConsoleCommands()` as the §2 checks read it. */
  consoleCommands?: AppConsoleCommands | PlanAppUnreadable
}

const IDENTIFIER_PATTERN = /[A-Za-z_$][\w$]*/g
const MEMBER_CALL_PATTERN = /\bthis\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/g

/** A validator file is imported like the schema, so it gets the schema reader's budget. */
const VALIDATOR_IMPORT_TIMEOUT_MS = 5000

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function unique(values: Iterable<string>): string[] {
  return [...new Set(values)]
}

export async function loadPlanAppDetail(input: PlanAppDetailInput): Promise<PlanAppDetail> {
  const { root } = input
  const cache = new ParseCache()

  const [tables, models, pages, validatorRead, resources, resourcePayloads, policies, routeFiles, sideEffects, mounts, providers, config, entryLists, env, navigation] = await Promise.all([
    tableDetail(root),
    modelDetail(root, input.models, input.modelReading),
    pageDetail(root, input.pages, input.pageReading),
    validatorDetail(input.validators, contractSchemaObjects(input.definitions)),
    classDetail(root, discoverResourceFiles),
    readResourcePayloads(root),
    policyDetail(root, cache),
    routeFileDetail(root, cache, input.routesFile),
    sideEffectDetail(root, cache),
    mountDetail(root, cache, input),
    classDetail(root, (appRoot) => discoverEntryFiles(appRoot, PROVIDERS_DIR)),
    classDetail(root, (appRoot) => discoverEntryFiles(appRoot, CONFIG_DIR)),
    entryListDetail(root, cache),
    readEnvDeclarations(root),
    readNavigationEntries(root),
  ])

  return {
    routes: routeDetail(input, validatorRead.symbols),
    ...(input.moduleWarnings.length > 0 ? { routesIncomplete: input.moduleWarnings.join(' ') } : {}),
    mounts,
    tables,
    ...models,
    ...actionDetail(root, input.controllers),
    pages,
    validators: validatorRead.validators,
    resources,
    resourcePayloads,
    policies,
    routeFiles,
    ...sideEffects,
    providers,
    config,
    entryLists,
    env,
    navigation,
    ...(input.consoleCommands === undefined ? {} : { consoleCommands: input.consoleCommands }),
  }
}

/** The files the entry's `createApp()` lists register, or why it could not be read. */
async function entryListDetail(root: string, cache: ParseCache): Promise<PlanAppEntryLists | PlanAppUnreadable> {
  const entryPath = await resolveAppEntry(root)
  if (entryPath === null) return { unreadable: 'the application has no src/app.ts or app.ts to read createApp() from' }
  const parsed = await cache.get(resolve(root, entryPath))
  const lists = parsed ? createAppListedFiles(parsed.ast.program, root, resolve(root, entryPath)) : null
  if (!lists) return { unreadable: `${entryPath} does not call createApp() with an object literal that spells its keys` }
  const relativeList = (list: { files: string[]; untraced: boolean } | undefined): PlanAppEntryList | undefined =>
    list && { files: list.files.map((file) => toPosixRelative(root, file)), untraced: list.untraced }
  return { file: entryPath, providers: relativeList(lists.providers), config: relativeList(lists.config) }
}

/** The live contract schemas of every registered route, whatever a plan calls them. */
function contractSchemaObjects(definitions: RouteDefinition[] | undefined): Set<object> {
  const objects = new Set<object>()
  for (const definition of definitions ?? []) {
    for (const key of CONTRACT_SEGMENTS) {
      const schema = definition.schemas?.[key]
      if (schema !== null && typeof schema === 'object') objects.add(schema)
    }
  }
  return objects
}

const NO_BINDING_LOOKUPS = 'the installed @guren/server has no Router.registeredBindingLookups(), so a lookup column is not read: upgrade @guren/core'

/**
 * Each path parameter's lookup column, as a request runs it: only a controller action resolves bindings, and only for a
 * parameter its path declares. A custom resolver is a function this does not read; a parameter bound at both levels runs
 * both lookups; and a router-level binding a module sets, or one two registrars set, serves every route through one map,
 * so which wins depends on the modules `createApp()` lists and their order, which this reading does not follow.
 */
function bindingKeys(
  route: ContextRoute,
  lookups: Record<string, RouterBindingLookup> | undefined,
  binders: ReadonlyMap<string, ReadonlySet<string | null>> | undefined,
  scope: string | null,
): Record<string, PlanAppBindingKey> {
  const keys: Record<string, PlanAppBindingKey> = Object.create(null)
  if (!route.controller) return keys
  for (const parameter of extractPathParamNames(route.path)) {
    if (lookups === undefined) {
      keys[parameter] = { unread: NO_BINDING_LOOKUPS }
      continue
    }
    if (!Object.hasOwn(lookups, parameter)) continue
    const lookup = lookups[parameter]!
    const routerLevel = 'model' in lookup || 'resolver' in lookup ? lookup : lookup.router
    const registrars = binders?.get(parameter)
    if (routerLevel && registrars && !(registrars.size === 1 && (registrars.has(null) || registrars.has(scope)))) {
      keys[parameter] = { unread: `router.bind() sets the parameter in ${describeBinders(registrars)}, and one binding serves every route, so which one a request runs depends on the modules createApp() lists and their order` }
    } else if ('resolver' in lookup) keys[parameter] = { unread: 'the parameter is bound to a custom resolver, whose lookup is not read' }
    else if (lookup.router) keys[parameter] = { unread: 'the parameter is bound at both the route and the router level, and both lookups run' }
    else keys[parameter] = lookup.key ?? null
  }
  return keys
}

function describeBinders(registrars: ReadonlySet<string | null>): string {
  return [...registrars].map((registrar) => (registrar === null ? 'the entry registrar' : `modules/${registrar}`)).join(' and ')
}

function routeDetail(input: PlanAppDetailInput, symbols: SchemaSymbols): PlanAppDetail['routes'] {
  const routes = input.routes
  if (!Array.isArray(routes)) return routes
  return routes.map((route, index) => {
    const shadowed = shadowing(input, routes, index)
    return {
      name: route.name,
      method: route.method,
      path: route.path,
      ...(route.controller ? { action: `${route.controller.name}.${route.controller.action}` } : {}),
      middleware: route.middleware ?? [],
      hasInlineMiddleware: route.hasInlineMiddleware === true,
      bindings: route.bindings ?? {},
      bindingKeys: bindingKeys(route, input.bindingLookups === undefined ? undefined : input.bindingLookups[index] ?? {}, input.bindingBinders, input.provenance[index] ?? null),
      ...(route.agent ? { agent: { toolName: route.agent.toolName, readOnly: route.agent.readOnlyHint } } : {}),
      ...(route.prototype ? { prototype: true as const } : {}),
      module: input.provenance[index] ?? null,
      ...(input.provenance[index] == null && input.routesFile !== undefined ? { file: input.routesFile } : {}),
      contractSchemas: contractSymbols(input.definitions?.[index], symbols),
      ...(shadowed ? { shadowed } : {}),
    }
  })
}

/**
 * Hono hands a request to the first registered route that matches it, in the order
 * {@link registeredBefore} reads: two modules' routes are compared both ways and never
 * settled. The routes a provider registers are not in the definitions.
 */
function shadowing(input: PlanAppDetailInput, routes: ContextRoute[], index: number): Exclude<PlanAppMount, 'mounted'> | undefined {
  const route = routes[index]!
  const scope = input.provenance[index] ?? null
  const later = { index, module: scope }
  const routeMethod = route.method.toUpperCase()
  const self = `${routeMethod} ${route.path}`
  const site = (candidate: ContextRoute, otherScope: string | null): string =>
    `${candidate.method.toUpperCase()} ${candidate.path}${routeLabel(candidate)}, registered by ${otherScope === null ? (input.routesFile ?? 'the entry registrar') : `modules/${otherScope}`}`
  let uncertain: string | undefined
  // A later definite shadow outranks an earlier uncertain one, so the scan does not stop at the first.
  for (let other = 0; other < routes.length; other += 1) {
    const candidate = routes[other]!
    if (!answersMethod(candidate.method, routeMethod)) continue
    const otherScope = input.provenance[other] ?? null
    const before = registeredBefore({ index: other, module: otherScope }, later)
    if (before === false) continue
    const acrossModules = before === undefined
    const covers = routePathCovers(candidate.path, route.path)
    if (covers === 'none') continue
    if (covers === 'match' && !acrossModules) {
      return { unconfirmed: `${self} is shadowed and never reached: ${site(candidate, otherScope)}, comes first and answers every request its path matches` }
    }
    uncertain ??= acrossModules
      ? `${self} may be shadowed by ${site(candidate, otherScope)}: two modules register in createApp({ modules }) order, which this does not read`
      : `${self} may be shadowed by ${site(candidate, otherScope)}, which comes first: whether it answers every request this path matches could not be judged`
  }
  if (uncertain !== undefined) return { unconfirmed: uncertain }
  if (scope !== null && input.moduleWarnings.length > 0) {
    return { unconfirmed: `${self} may be shadowed: a module's routes did not load, and one registered before it may answer its requests (${input.moduleWarnings.join(' ')})` }
  }
  return undefined
}

function routeLabel(route: ContextRoute): string {
  const parts: string[] = []
  if (route.name) parts.push(`"${route.name}"`)
  if (route.controller) parts.push(`${route.controller.name}.${route.controller.action}`)
  return parts.length > 0 ? ` (${parts.join(', ')})` : ''
}

function contractSymbols(definition: RouteDefinition | undefined, symbols: SchemaSymbols): string[] {
  const schemas = definition?.schemas
  if (!schemas) return []
  return unique(
    CONTRACT_SEGMENTS.flatMap((key) => {
      const schema = schemas[key]
      return schema !== null && typeof schema === 'object' ? (symbols.get(schema) ?? []) : []
    }),
  )
}

/**
 * `readSchemaTables()` never throws and reports a schema that would not import per file,
 * its tables falling back to the static reading. No table from a schema that exists is
 * the one case left unreadable, as in the static section.
 */
async function tableDetail(root: string): Promise<PlanAppDetail['tables']> {
  try {
    const read = await readSchemaTables(root)
    const silent = read.files.find(
      (file) => file.status === 'unreadable' && !read.tables.some((table) => table.module === file.module),
    )
    if (silent?.status === 'unreadable') return { unreadable: silent.reason }
    return read.tables
  } catch (error) {
    return { unreadable: reasonOf(error) }
  }
}

async function modelDetail(
  root: string,
  unreadable: PlanAppUnreadable | undefined,
  shared?: Promise<ModelSourceReading>,
): Promise<Pick<PlanAppDetail, 'models' | 'unparsedModelFiles'>> {
  if (unreadable) return { models: unreadable, unparsedModelFiles: [] }
  const reading = await (shared ?? readModelSources(root))
  if (reading.unreadable !== undefined) return { models: { unreadable: reading.unreadable }, unparsedModelFiles: [] }
  return {
    models: reading.models.map(({ info, module, relPath }) => ({
      className: info.className,
      module,
      file: relPath,
      table: info.tableName,
      relationships: info.relationships,
      fillable: info.fillable,
    })),
    unparsedModelFiles: reading.unparsedFiles,
  }
}

/** One reading of every action body, which `plan:status` and Impact both take. */
export function describeActions(root: string, controllers: ControllerMethodScan): PlanAppActionDetail[] {
  return [...controllers.methods].map(([key, info]): PlanAppActionDetail => {
    // A page id and an ability are string contents, which only the raw body holds; the
    // blanked body, offsets preserved, says whether a match there is code or a comment.
    const isCode = (index: number): boolean => info.body.startsWith('this', index)
    return {
      key,
      module: moduleNameFor(root, resolve(root, info.filePath)),
      file: toPosixRelative(root, resolve(root, info.filePath)),
      pages: extractInertiaPageRefs(info.rawBody, isCode).map((ref) => ref.id),
      calls: unique([...info.body.matchAll(MEMBER_CALL_PATTERN)].map((match) => match[1]!)),
      abilities: unique(literalAbilities(info.body, info.rawBody)),
      identifiers: unique(info.body.match(IDENTIFIER_PATTERN) ?? []),
      validates: unique([...info.body.matchAll(VALIDATE_CALL_PATTERN)].map((match) => match[1]!.replace(/\s+/g, ''))),
    }
  })
}

function actionDetail(
  root: string,
  controllers: ControllerMethodScan | PlanAppUnreadable,
): Pick<PlanAppDetail, 'actions' | 'controllers' | 'controllerCollisions'> {
  if (!('methods' in controllers)) return { actions: controllers, controllers, controllerCollisions: [] }
  return {
    actions: describeActions(root, controllers),
    controllers: [...controllers.classFiles].map(([className, relPath]) => ({
      className,
      module: moduleNameFor(root, resolve(root, relPath)),
      file: toPosixRelative(root, resolve(root, relPath)),
    })),
    controllerCollisions: unique(controllers.collisions.map((collision) => collision.className)),
  }
}

/** Classes a directory scan discovers, each tagged with the app root it came from. */
export async function classDetail(
  root: string,
  discover: (appRoot: string) => Promise<string[]>,
): Promise<PlanAppClassDetail[] | PlanAppUnreadable> {
  const discovered = await discoverSectionFiles(root, discover).catch((): string[] => [])
  if (isUnreadable(discovered)) return discovered
  return sourceClassIdentities(root, discovered)
}

async function pageDetail(
  root: string,
  pages: string[] | PlanAppUnreadable,
  shared?: Promise<PageSourceReading[]>,
): Promise<PlanAppDetail['pages']> {
  if (!Array.isArray(pages)) return pages
  const reading = await (shared ?? readPageSources(root, pages))
  return Promise.all(reading.map(async ({ id, file }) => ({
    id,
    ...(file === undefined ? {} : { file }),
    props: file === undefined ? { status: 'unreadable' as const, reason: 'the page has no component file' } :
      await describeInertiaPageFilePropKeys(root, file),
  })))
}

/**
 * Names a module exports, or `null` when an export form hides some. `'this file'` drops
 * a name re-exported from elsewhere: the symbol is declared in that other file, and the
 * app root it sits in is that file's, not this one's. The runtime export list holds both,
 * which is why {@link registrarExport} asks for `'anywhere'`.
 */
export function exportedNames(ast: File, declaredIn: 'anywhere' | 'this file'): string[] | null {
  const names: string[] = []
  for (const node of ast.program.body) {
    if (node.type === 'ExportAllDeclaration') return null
    if (node.type === 'ExportDefaultDeclaration') names.push('default')
    if (node.type !== 'ExportNamedDeclaration') continue
    if (!(node.source && declaredIn === 'this file')) {
      for (const specifier of node.specifiers) {
        if (specifier.type === 'ExportSpecifier') names.push(specifierName(specifier.exported))
      }
    }
    const declaration = node.declaration
    if (declaration?.type === 'FunctionDeclaration' && declaration.id) names.push(declaration.id.name)
    const variables = topLevelDeclaration(node as Statement)
    for (const declarator of variables?.declarations ?? []) {
      if (declarator.id.type === 'Identifier') names.push(declarator.id.name)
    }
  }
  return names
}

/** Every exported object of the validator files, to the names it is exported under. */
type SchemaSymbols = Map<object, string[]>

interface ValidatorRead {
  validators: PlanAppDetail['validators']
  symbols: SchemaSymbols
}

/** One validator file's exported schema symbols, read without importing it. */
export interface PlanAppValidatorExports {
  filePath: string
  /** App-relative, POSIX separators. */
  file: string
  module: PlanAppScope
  names: string[]
}

/**
 * The exported schema symbols of every validator file, by AST: the names a plan gives its
 * validators. The §2 checks read these, and {@link validatorDetail} imports the same files
 * for their fields, so the two cannot disagree about which validators exist. Barrels are
 * excluded as for models: a re-export belongs to the file that declares it.
 */
export async function readValidatorExports(
  root: string,
  cache: ParseCache,
  /** The project root's files only, so a module file that will not read cannot refuse it. */
  rootOnly = false,
  /** Called per file whose exports will not read, which is then skipped rather than failing the whole reading. */
  onUnreadFile?: (file: string) => void,
): Promise<PlanAppValidatorExports[] | PlanAppUnreadable> {
  const discovered = await discoverSectionFiles(root, discoverValidatorFiles)
  if (isUnreadable(discovered)) return discovered
  const files = excludeBarrelFiles(discovered)
    .map((filePath) => {
      const file = toPosixRelative(root, filePath)
      return { filePath, file, module: moduleNameFromRelPath(file) }
    })
    .filter(({ module }) => !rootOnly || module === null)
  const parsed = await Promise.all(files.map(({ filePath }) => cache.get(filePath)))
  const read: PlanAppValidatorExports[] = []
  for (const [index, entry] of files.entries()) {
    const ast = parsed[index]?.ast
    const names = ast ? exportedNames(ast, 'this file') : null
    // One unread file makes every absent name unprovable, as with the controller scan.
    if (names === null && onUnreadFile) { onUnreadFile(entry.file); continue }
    if (names === null) return { unreadable: `${entry.file} could not be read for its exported schemas` }
    read.push({ ...entry, names: names.filter((name) => name !== 'default') })
  }
  return read
}

/**
 * Validators by exported symbol, with the fields each holds and the identity of the
 * objects, which answers "is this the schema a route registered". Both need the file
 * imported; one that would not import leaves its own symbols unmatchable and their
 * fields unread, never the section unreadable.
 */
async function validatorDetail(exports: PlanAppValidatorExports[] | PlanAppUnreadable, contracts: Set<object>): Promise<ValidatorRead> {
  const symbols: SchemaSymbols = new Map()
  if (!Array.isArray(exports)) return { validators: exports, symbols }
  const validators: PlanAppValidatorDetail[] = []
  for (const { filePath, file, module, names } of exports) {
    const imported = await importValidatorFile(filePath)
    if (typeof imported === 'string') {
      const fields = { unreadable: `${file} would not import (${imported})` }
      validators.push(...names.map((name) => ({ name, file, module, unimported: imported, fields })))
      continue
    }
    for (const [name, value] of Object.entries(imported)) {
      if (value === null || typeof value !== 'object' || !contracts.has(value)) continue
      symbols.set(value, [...(symbols.get(value) ?? []), name])
    }
    validators.push(...names.map((name) => ({ name, file, module, fields: readSchemaFields(name, imported[name]) })))
  }
  return { validators, symbols }
}

/** One validator file's exports, or why it would not import. */
async function importValidatorFile(filePath: string): Promise<Record<string, unknown> | string> {
  try {
    return await withImportTimeout(import(pathToFileURL(filePath).href) as Promise<Record<string, unknown>>, VALIDATOR_IMPORT_TIMEOUT_MS)
  } catch (error) {
    return reasonOf(error)
  }
}

/**
 * Identifiers outside the import and re-export statements, the split `routes-check.ts`
 * makes for the same reason: a leftover import naming a symbol is not a use of it.
 */
function statementIdentifiers(source: string, ast: File): string[] {
  const scrubbed = blankCommentsAndStrings(source, ast)
  const statements = ast.program.body.filter(
    (node) =>
      node.type !== 'ImportDeclaration'
      && node.type !== 'ExportAllDeclaration'
      && !(node.type === 'ExportNamedDeclaration' && node.source),
  )
  return unique(statements.flatMap((node) => scrubbed.slice(node.start ?? 0, node.end ?? 0).match(IDENTIFIER_PATTERN) ?? []))
}

/**
 * Every routes file of the application: the project's, each module's `routes/` directory
 * and each module's single-file `routes.ts` entry, which `discoverModuleRoutesFiles`
 * drops and `make:module` scaffolds — the set `discoverRoutePathFiles` reads for the
 * same reason.
 */
async function routeFileDetail(root: string, cache: ParseCache, routesFile: string | undefined): Promise<PlanAppRouteFile[]> {
  // Only mentions and fingerprints read these, so an unreadable directory narrows them
  // rather than failing `plan:status`, which exits 0 whatever it finds.
  const [moduleRoutes, projectFiles, moduleNames] = await Promise.all([
    discoverSectionFiles(root, discoverModuleRoutesFiles),
    discoverSectionFiles(root, discoverRoutesFiles),
    listModuleNames(root).catch((): string[] => []),
  ])
  const moduleEntries = await Promise.all(
    moduleNames.map((name) => moduleRoutesEntryFile(resolve(root, 'modules', name))),
  )
  const files = unique([
    ...(routesFile === undefined ? [] : [routesFile]),
    ...(isUnreadable(projectFiles) ? [] : projectFiles).map((file) => toPosixRelative(root, file)),
    ...(isUnreadable(moduleRoutes) ? [] : moduleRoutes).flatMap((module) => module.files.map((file) => toPosixRelative(root, file))),
    ...moduleEntries.flatMap((entry) => (entry === null ? [] : [toPosixRelative(root, entry)])),
  ])

  const details: PlanAppRouteFile[] = []
  for (const file of files) {
    const parsed = await cache.get(resolve(root, file))
    if (!parsed) continue
    details.push({ file, identifiers: statementIdentifiers(parsed.source, parsed.ast) })
  }
  return details
}

async function policyDetail(root: string, cache: ParseCache): Promise<PlanAppDetail['policies']> {
  const policies = await classDetail(root, discoverPolicyFiles)
  if (isUnreadable(policies)) return policies
  return Promise.all(
    policies.map(async (policy) => {
      const parsed = await cache.get(resolve(root, policy.file))
      return { ...policy, abilities: parsed ? readPolicyAbilities(parsed.ast, policy.className) : { unreadable: `${policy.file} could not be parsed` } }
    }),
  )
}

async function sideEffectDetail(root: string, cache: ParseCache): Promise<Pick<PlanAppDetail, 'sideEffects' | 'sideEffectUsesUnread' | 'eventFlow'>> {
  const kinds = Object.keys(SIDE_EFFECT_DIRS) as PlanAppSideEffectKind[]
  const classes = await Promise.all(kinds.map(async (kind) => [kind, await classDetail(root, (appRoot) => discoverSideEffectFiles(appRoot, kind))] as const))
  const targets = classes.flatMap(([kind, entries]) => (isUnreadable(entries) ? [] : entries.map((entry) => ({ ...entry, kind }))))
  const scanned = await scanEventFlow(root, cache, targets).catch((error: unknown) => ({ unreadable: reasonOf(error) }))
  const read = 'unreadable' in scanned ? scanned : scanned.uses
  const uses = 'unreadable' in read ? undefined : read.byFile
  const sideEffects = Object.fromEntries(
    classes.map(([kind, entries]) => [
      kind,
      isUnreadable(entries) ? entries : entries.map((entry) => ({ ...entry, usedIn: [], unprovenIn: [], mentionedIn: [], ...uses?.get(entry.file) })),
    ]),
  ) as PlanAppDetail['sideEffects']
  return { sideEffects, ...unreadUses(kinds, read), eventFlow: 'unreadable' in scanned ? scanned : scanned.flow }
}

function unreadUses(kinds: PlanAppSideEffectKind[], read: SideEffectUses | PlanAppUnreadable): Pick<PlanAppDetail, 'sideEffectUsesUnread'> {
  const everyKind = (reason: string) => ({ sideEffectUsesUnread: Object.fromEntries(kinds.map((kind) => [kind, reason])) })
  if ('unreadable' in read) return everyKind(read.unreadable)
  if (read.unparsed.length > 0) return everyKind(`${read.unparsed.join(', ')} could not be parsed`)
  const discovers = read.discoversListeners[0]
  return discovers ? { sideEffectUsesUnread: { listener: `${discovers} constructs AutoDiscovery, which finds listeners by directory rather than by name` } } : {}
}

/** The export `resolveRegistrar()` would pick from a routes file, by the loader's own order. */
function registrarExport(ast: File): string | null {
  const names = exportedNames(ast, 'anywhere')
  if (names === null) return null
  return (
    REGISTRAR_EXPORT_NAMES.find((name) => names.includes(name))
    ?? names.find((name) => REGISTRAR_PATTERN.test(name))
    ?? null
  )
}

/**
 * Whether `createApp()` is handed what the CLI loaded. The route graph comes from
 * executing the entry registrar and from a directory scan of `modules/`, neither of
 * which asks the application; this reads the entry's `routes` and `modules` options.
 */
async function mountDetail(root: string, cache: ParseCache, input: PlanAppDetailInput): Promise<PlanAppMounts> {
  const modules = unique(input.provenance.filter((name): name is string => name !== null))
  const [entryPath, descriptors] = await Promise.all([
    resolveAppEntry(root),
    Promise.all(modules.map((name) => findModuleDescriptor(root, resolve(root, 'modules', name)))),
  ])
  const files: PlanAppMounts['files'] = {
    entry: entryPath === null ? [] : [entryPath],
    descriptors: Object.fromEntries(modules.flatMap((name, index) => (descriptors[index] ? [[name, descriptors[index]]] : []))),
  }
  const all = (mount: PlanAppMount): PlanAppMounts => ({
    entry: mount,
    modules: Object.fromEntries(modules.map((name) => [name, mount])),
    files,
  })

  if (entryPath === null) return all({ unconfirmed: 'the application has no src/app.ts or app.ts to read createApp() from' })
  const parsed = await cache.get(resolve(root, entryPath))
  const options = parsed ? createAppOptions(parsed.ast.program) : null
  if (!parsed || !options) return all({ unconfirmed: `${entryPath} does not call createApp() with an object literal` })

  const imports = importsByLocal(parsed.ast.program.body)
  const optionsHideKeys = hidesKeys(options)
  const routesMethod = options.properties.some((property) => property.type === 'ObjectMethod' && memberKeyName(property) === 'routes')
  const mountState = (name: string) => moduleMountState(options, parsed.ast.program, root, resolve(root, entryPath), resolve(root, 'modules', name))
  const importedFile = (node: Node | null | undefined): { base: string; imported: string } | null => {
    const value = node ? unwrapTypeAssertion(node) : undefined
    const entry = value?.type === 'Identifier' ? imports.get(value.name) : undefined
    const base = entry ? specifierBase(root, resolve(root, entryPath), entry.source) : null
    return entry && base !== null ? { base: withoutExtension(base), imported: entry.imported || 'default' } : null
  }

  return {
    entry: await entryMount(),
    modules: Object.fromEntries(modules.map((name) => [name, moduleMount(name)])),
    files,
  }

  async function entryMount(): Promise<PlanAppMount> {
    if (input.routesFile === undefined) return { unconfirmed: 'the application has no routes entry file' }
    const declared = propertyValue(options, 'routes')
    if (declared === undefined) {
      if (routesMethod) {
        return { unconfirmed: `createApp({ routes }) in ${entryPath} is not a registrar imported from a file` }
      }
      return { unconfirmed: optionsHideKeys ? `createApp() in ${entryPath} spreads its options or computes a key, which may carry routes` : `createApp() in ${entryPath} passes no routes` }
    }
    const imported = importedFile(declared)
    if (!imported) return { unconfirmed: `createApp({ routes }) in ${entryPath} is not a registrar imported from a file` }
    if (imported.base !== withoutExtension(resolve(root, input.routesFile))) {
      return { unconfirmed: `createApp({ routes }) in ${entryPath} imports ${relative(root, imported.base)}, not ${input.routesFile}` }
    }
    const routesAst = await cache.get(resolve(root, input.routesFile))
    const loaded = routesAst ? registrarExport(routesAst.ast) : null
    if (loaded !== imported.imported) {
      return { unconfirmed: `createApp({ routes }) takes "${imported.imported}" from ${input.routesFile}, and the CLI loaded ${loaded ? `"${loaded}"` : 'a registrar it could not name'}` }
    }
    return 'mounted'
  }

  function moduleMount(name: string): PlanAppMount {
    switch (mountState(name)) {
      case 'mounted': return 'mounted'
      case 'no-modules': return { unconfirmed: `createApp() in ${entryPath} lists no modules` }
      case 'not-array': return { unconfirmed: `createApp({ modules }) in ${entryPath} is not an array literal` }
      case 'untraceable': return { unconfirmed: `createApp({ modules }) in ${entryPath} holds an entry this cannot trace to a file` }
      case 'unlisted': return { unconfirmed: `createApp({ modules }) in ${entryPath} does not list modules/${name}` }
    }
  }
}
