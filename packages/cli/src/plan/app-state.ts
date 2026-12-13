/**
 * The application state the plan reference checks (RFC 0030 §2) read, through the
 * scanners the other commands already use.
 *
 * Every section is a list **or** the reason it could not be read. Some readers
 * answer `[]` both for "this app has none" and for a directory that would not open,
 * and the two point opposite ways here: an empty list clears every `add` of a
 * collision *and* fails every `existing` target. The loader decides which it is; a
 * section it cannot decide reports `unreadable`, which no check passes or fails.
 */

import { readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  CONFIG_DIR,
  discoverEntryFiles,
  PROVIDERS_DIR,
  discoverPolicyFiles,
  discoverResourceFiles,
  isDefinitelyAbsent,
  listAppRoots,
  VALIDATORS_DIR,
  type AppRoot,
} from '../discovery'
import type { ControllerMethodScan } from '../controller-methods'
import { readControllerGraph } from '../application-graph-controllers'
import { readValidatorGraph } from '../application-graph-validators'
import { planControllerSections } from './graph-controllers'
import { planModelSection, planPageSection } from './graph-models-pages'
import { readModelGraph } from '../application-graph-models'
import { readModelSources } from '../model-source-reading'
import { readPageGraph } from '../application-graph-pages'
import { readPageSources, type PageSourceReading } from '../page-source-reading'
import { parseSchemaTables, schemaPathFor, type SchemaDialect } from '../schema-parser'
import { isConfirmedApiOnlyApp } from '../app-surface'
import { readRoutesFileGraph } from '../application-graph-routes'
import { loadPlanAppDetail, type PlanAppDetail, type PlanAppValidatorExports } from './app-detail'
import { discoverSectionFiles } from './discovery'
import type { PlanImpactSources } from './impact'
import { loadPlanImpactSources } from './impact-sources'
import { ParseCache } from '../parse-cache'
import { readSourceClassIdentities } from '../source-class-identities'
import { isUnreadable, type PlanAppUnreadable } from './unreadable'
import { schemaColumnLiteral, type SeedLiteral } from './seed-literals'
import { readModelCreateOptions, type ModelCreateOptions } from './model-create-options'
import { readEnvDeclarations } from '../env-declarations'
import { readNavigationEntries } from '../navigation-file'
import { readAppConsoleCommands, unnamedCommandReason, type AppConsoleCommands } from '../console-commands'
import { CHECK_INTROSPECT_TIMEOUT_MS, introspectApp } from '../introspect'
import { readManifestSection } from '../manifest-section'

const CONTROLLERS_DIR = 'app/Http/Controllers'

export { isUnreadable, type PlanAppUnreadable }

/**
 * The app root something sits in: a module name, or `null` for the project root. A plan
 * element names the same thing with its optional `module`, and comparing the two is
 * what keeps a same-named element in another root from satisfying it.
 */
export type PlanAppScope = string | null

/** How a message names an app root. */
export function scopeName(module: PlanAppScope | undefined): string {
  return module ? `modules/${module}` : 'the project root'
}

export interface PlanAppName {
  name: string
  module: PlanAppScope
  /** A console command only: the app-relative file declaring it, which tells the plan's own class from another of its name. */
  file?: string
}

export type PlanAppNames = PlanAppName[] | PlanAppUnreadable

/** The names alone, for a reader that judges a section without its app roots. */
export function appNames(section: ReadonlyArray<PlanAppName>): string[] {
  return section.map((entry) => entry.name)
}

export interface PlanAppTable {
  /** Exported table identifier in `db/schema.ts`. */
  identifier: string
  /** The app root whose `db/schema.ts` declares it. */
  module: PlanAppScope
  /** The SQL table name, when the declaration states one. */
  tableName?: string
  /** Model property names, a lower bound for {@link COLUMNS_ARE_A_LOWER_BOUND}. */
  columns: string[]
  /** Columns a row cannot be inserted without: `NOT NULL`, no default the schema states, not a generated integer key. */
  required?: string[]
  /** Set when a column went unreported or its options were not read, so an absent name is unconfirmed. */
  opaqueColumns?: true
  /** The factory's dialect. */
  dialect?: SchemaDialect
  /** The literal each column whose builder and mode read takes, by property name (`schemaColumnLiteral()`), which a seeded value is written as. */
  literals?: Record<string, SeedLiteral>
  /** Columns a value may leave null: no `NOT NULL`, not a key, written by a builder the file imports. */
  nullable?: string[]
  /** The primary key's columns, by property name, when the file states it readably. */
  primaryKey?: string[]
  /** Each other set of columns two rows may not share, by property name: a `.unique()` column, an unconditional `unique`/`uniqueIndex`; a lower bound. */
  unique?: string[][]
}

/** The table `name` means in one app root: a plan names a table by identifier or SQL name alike. */
export function findTable(tables: ReadonlyArray<PlanAppTable>, name: string, module: PlanAppScope): PlanAppTable | undefined {
  return tables.find((table) => table.module === module && declaresTable(table, name))
}

export function declaresTable(table: PlanAppTable, name: string): boolean {
  return table.identifier === name || table.tableName === name
}

/**
 * Why a name absent from {@link PlanAppTable.columns} is unconfirmed rather than
 * missing. Stated once: the checks quote it, and the reason is the parser's.
 */
export const COLUMNS_ARE_A_LOWER_BOUND =
  "The schema parser reports a table's columns as a lower bound: a spread column goes unreported."

/** Why a validator name absent from the section is unconfirmed rather than missing, stated once as above. */
export const VALIDATORS_ARE_A_LOWER_BOUND =
  `Validators are read from what the files under ${VALIDATORS_DIR}/ declare and export; a schema declared or re-exported elsewhere is not seen.`

export interface PlanAppRoute {
  name?: string
  method: string
  path: string
  /** The aliases and groups the registered route names (`RouteDefinition.middlewareNames`); absent where no route was read. */
  middleware?: string[]
  /** A route-local middleware with no name, which may guard the route unseen. */
  hasInlineMiddleware?: boolean
  /** A middleware on its chain, group-scoped ones included, declares required authentication. */
  authenticationRequired?: boolean
}

export interface PlanAppState {
  /** Model class names. */
  models: PlanAppNames
  /** Controller class names, as declared rather than as their files are named. */
  controllers: PlanAppNames
  /** `ClassName.action` for every action a controller declares. */
  actions: PlanAppNames
  resources: PlanAppNames
  policies: PlanAppNames
  /** Provider classes, by the file `app/Providers/<className>.ts` that holds each. */
  providers: PlanAppNames
  /** Config definitions, by the file `config/<name>.ts` that holds each. */
  config: PlanAppNames
  /** The keys the project root's `config/env.ts` declares, read from source. */
  env: PlanAppNames
  /** The routes the project root's `config/navigation.ts` has an entry for, read from source (RFC 0040 §5). */
  navigation: PlanAppNames
  /**
   * Inertia page ids, e.g. `posts/Show`. Every page sits in the project's own
   * `resources/js/pages`, a module's under its name, so the id carries the scope and
   * the entry's own root is `null` throughout.
   */
  pages: PlanAppNames
  /** Exported schema symbols of the validator files, which is how a plan names a validator. */
  validators: PlanAppNames
  /**
   * The names the application's own console commands register (RFC 0046 §3), one entry per declaration
   * with its file: a kernel holds one command per name whichever root declares it. Unreadable while one cannot be read.
   */
  consoleCommands: PlanAppNames
  /** The declarations that did read, on which a collision is certain even while the section is not. */
  knownConsoleCommands: PlanAppName[]
  /** Whether `src/console.ts` exists, which is where a generated command is registered. */
  consoleEntry: AppConsoleCommands['entry']
  routes: PlanAppRoute[] | PlanAppUnreadable
  /** Why a module's routes were left out of `routes`, so a name absent from it is unconfirmed. */
  routesSkipped?: string[]
  tables: PlanAppTable[] | PlanAppUnreadable
  /** Each root model's create options by class name (`readModelCreateOptions()`), which a seeded row's insert is written against. */
  modelCreate?: Record<string, ModelCreateOptions>
  /**
   * The models the application signs in with, from the introspected manifest's user providers, read
   * only under `{ auth: true }`. Absent when it did not read, a provider is custom, or none is registered.
   */
  authModels?: string[]
  /**
   * From `isConfirmedApiOnlyApp()`, which answers positive evidence only: `false`
   * is "not established", never "this app renders pages".
   */
  apiOnly: boolean
  /** What `plan:status` compares against; present only when the loader was asked for it. */
  detail?: PlanAppDetail
  /** What Impact reads (RFC 0030 §2); present only when the loader was asked for it. */
  impact?: PlanImpactSources
}

/**
 * Builds {@link PlanAppState} from a project directory: the only filesystem-facing
 * half of the checks. Each scanner is called directly rather than through
 * `generateContext()`, which walks the controller tree a second time and Babel-parses
 * every console command for sections no check here reads.
 */
export async function loadPlanAppState(
  cwd: string,
  /**
   * `detail` also imports `db/schema.ts` (RFC 0030 §6), which `plan:render` has no reason to
   * run; `impact` adds the static readers Impact needs and imports nothing.
   */
  options: { routesFile?: string; detail?: boolean; impact?: boolean; auth?: boolean } = {},
): Promise<PlanAppState> {
  const root = resolve(cwd)
  // An unreadable `modules/` still leaves the project root to probe; the sections report the directory.
  const roots = await listAppRoots(root).catch((): AppRoot[] => [{ module: null, dir: root }])

  // One cache keeps the shared graph readers and Impact scans on the same source readings.
  const cache = new ParseCache()
  const [apiOnly, models, resources, policies, providers, config, env, navigation, pages, validators, routes, controllers, tables, consoleReading, modelCreate, authModels] = await Promise.all([
    isConfirmedApiOnlyApp(root).catch(() => false),
    modelSection(root, cache),
    classSection(root, discoverResourceFiles),
    classSection(root, discoverPolicyFiles),
    classSection(root, (appRoot) => discoverEntryFiles(appRoot, PROVIDERS_DIR)),
    classSection(root, (appRoot) => discoverEntryFiles(appRoot, CONFIG_DIR)),
    envSection(root),
    navigationSection(root),
    pageSection(root, cache),
    validatorSections(root, roots, cache),
    readRoutesFileGraph(root, options.routesFile),
    controllerSections(root, cache),
    tableSection(root, roots),
    discoverSectionFiles(root, (appRoot) => readAppConsoleCommands(appRoot, cache)),
    readModelCreateOptions(root, cache).catch(() => undefined),
    options.auth ? readAuthModels(root) : undefined,
  ])

  const state: PlanAppState = {
    models,
    controllers: controllers.classes,
    actions: controllers.actions,
    resources,
    policies,
    providers,
    config,
    env,
    navigation,
    pages,
    validators: validators.names,
    consoleCommands: consoleCommandSection(consoleReading),
    knownConsoleCommands: knownConsoleCommands(consoleReading),
    consoleEntry: 'unreadable' in consoleReading ? 'unparsed' : consoleReading.entry,
    ...(routes.moduleWarnings.length > 0 ? { routesSkipped: routes.moduleWarnings } : {}),
    routes: isUnreadable(routes.routes)
      ? routes.routes
      : routes.entries.map(({ node, route }) => ({
          name: route.name,
          method: node.route.method.toUpperCase(),
          path: node.route.path,
          middleware: route.middlewareNames ?? [],
          hasInlineMiddleware: route.hasInlineMiddleware === true,
          authenticationRequired: route.capabilities?.authentication?.mode === 'required',
        })),
    tables,
    ...(modelCreate === undefined ? {} : { modelCreate }),
    ...(authModels === undefined ? {} : { authModels }),
    apiOnly,
  }
  const modelReading = options.impact || (options.detail && !isUnreadable(models)) ? readModelSources(root) : undefined
  let pageReading: Promise<PageSourceReading[]> | undefined
  if (options.impact) {
    // Noted after the discoverers' reasons, so the section root's own failure is the one reported.
    const [controllersDir, testsDir] = await Promise.all([probeDirectory(roots, CONTROLLERS_DIR), probeDirectory(roots, 'tests')])
    pageReading = isUnreadable(pages) ? undefined : readPageSources(root, appNames(pages))
    state.impact = await loadPlanImpactSources({
      root,
      cache,
      modelReading,
      pageReading,
      routes: routes.routes,
      definitions: routes.definitions,
      provenance: routes.provenance,
      moduleWarnings: routes.moduleWarnings,
      controllers: controllersDir ? { unreadable: controllersDir } : controllers.scan,
      sections: { models, resources, policies, pages, ...(testsDir ? { tests: { unreadable: testsDir } } : {}) },
    })
  }
  if (!options.detail) return state

  const detail = await loadPlanAppDetail({
    root,
    routesFile: routes.file,
    routes: routes.routes,
    definitions: routes.definitions,
    ...(routes.bindingLookups ? { bindingLookups: routes.bindingLookups } : {}),
    ...(routes.bindingBinders ? { bindingBinders: routes.bindingBinders } : {}),
    provenance: routes.provenance,
    moduleWarnings: routes.moduleWarnings,
    controllers: controllers.scan,
    pages: isUnreadable(pages) ? pages : appNames(pages),
    models: isUnreadable(models) ? models : undefined,
    modelReading,
    pageReading,
    validators: validators.exports,
    consoleCommands: consoleReading,
  })
  return { ...state, detail }
}

/**
 * The reason a section's directory would not open, probed per app root. A directory
 * beneath it that will not open is the discoverer's to report (`discoverSectionFiles()`).
 */
async function probeDirectory(roots: ReadonlyArray<AppRoot>, relativeDir: string): Promise<string | undefined> {
  const failures = await Promise.all(
    roots.map(async (root) => {
      if (await isDefinitelyAbsent(root.dir, relativeDir)) return undefined
      try {
        await readdir(resolve(root.dir, relativeDir))
        return undefined
      } catch (error) {
        return `${relativeDir} would not open (${error instanceof Error ? error.message : String(error)})`
      }
    }),
  )
  return failures.find((failure) => failure !== undefined)
}

/** The models the app has, by class name and module: what `board:status` and the docs graph judge a model link by. */
export async function modelSection(cwd: string, cache: ParseCache): Promise<PlanAppNames> {
  const reading = await discoverSectionFiles(cwd, (root) => readModelGraph(root, cache))
  if ('unreadable' in reading) return reading
  return planModelSection(reading)
}

/** Code-unit order, which is what `sort()` gives bare names. */
function byName(a: PlanAppName, b: PlanAppName): number {
  if (a.name === b.name) return 0
  return a.name < b.name ? -1 : 1
}

/** A signature the reader found and cannot name may register any name, so one leaves the whole section unread. */
export function consoleCommandSection(reading: AppConsoleCommands | PlanAppUnreadable): PlanAppNames {
  if ('unreadable' in reading) return reading
  const [unparsed] = reading.unparsed
  if (unparsed !== undefined) return { unreadable: `${unparsed} does not parse` }
  const unnamed = reading.commands.find((command) => command.name === undefined)
  if (unnamed) return { unreadable: unnamedCommandReason(unnamed) }
  return knownConsoleCommands(reading)
}

export function knownConsoleCommands(reading: AppConsoleCommands | PlanAppUnreadable): PlanAppName[] {
  if ('unreadable' in reading) return []
  return reading.commands
    .flatMap((command) => (command.name === undefined ? [] : [{ name: command.name, module: command.module, file: command.file }]))
    .sort((a, b) => byName(a, b) || (a.file === b.file ? 0 : a.file < b.file ? -1 : 1))
}

/** The project root's `config/env.ts`: the keys of a module are its own, and the application entry reads the root's. */
async function envSection(root: string): Promise<PlanAppNames> {
  const declarations = await readEnvDeclarations(root)
  return isUnreadable(declarations) ? declarations : declarations.map(({ key }) => ({ name: key, module: null })).sort(byName)
}

/** The project root's `config/navigation.ts`, which `createApp({ config })` binds: an app has one navigation. */
async function navigationSection(root: string): Promise<PlanAppNames> {
  const entries = await readNavigationEntries(root)
  return isUnreadable(entries) ? entries : entries.map(({ route }) => ({ name: route, module: null })).sort(byName)
}

/** A section named after the class each discovered file declares, as `guren context` names them. */
async function classSection(
  cwd: string,
  discover: (appRoot: string) => Promise<string[]>,
): Promise<PlanAppNames> {
  const identities = await discoverSectionFiles(cwd, (root) => readSourceClassIdentities(root, discover))
  if (isUnreadable(identities)) return identities
  return identities.map(({ className, module }) => ({ name: className, module }))
    .sort(byName)
}

/** The names the §2 checks judge, and the reading `plan:status`'s detail imports the same files from. */
async function validatorSections(
  cwd: string,
  roots: ReadonlyArray<AppRoot>,
  cache: ParseCache,
): Promise<{ names: PlanAppNames; exports: PlanAppValidatorExports[] | PlanAppUnreadable }> {
  const [probe, reading] = await Promise.all([probeDirectory(roots, VALIDATORS_DIR), readValidatorGraph(cwd, cache)])
  const { exports, nodes } = reading
  if (probe) return { names: { unreadable: probe }, exports }
  if (isUnreadable(exports)) return { names: exports, exports }
  return { names: nodes.map(({ label, module }) => ({ name: label, module })).sort(byName), exports }
}

async function pageSection(cwd: string, cache: ParseCache): Promise<PlanAppNames> {
  const reading = await discoverSectionFiles(cwd, (root) => readPageGraph(root, cache))
  if ('unreadable' in reading) return reading
  return planPageSection(reading)
}

/**
 * Controller classes and their actions from the one controller scan, which reports
 * the files it could not read. A partial scan makes both sections unreadable: a
 * class missing because its file did not parse is indistinguishable from one the
 * app does not have.
 */
async function controllerSections(
  cwd: string,
  cache: ParseCache,
): Promise<{ classes: PlanAppNames; actions: PlanAppNames; scan: ControllerMethodScan | PlanAppUnreadable }> {
  try {
    return planControllerSections(await readControllerGraph(cwd, cache))
  } catch (error) {
    const unreadable = { unreadable: error instanceof Error ? error.message : String(error) }
    return { classes: unreadable, actions: unreadable, scan: unreadable }
  }
}

/** The tables section alone, as `loadPlanAppState()` reads it: what the tests scaffold reads a seed's required attributes from. */
export async function readPlanTables(cwd: string): Promise<PlanAppState['tables']> {
  const root = resolve(cwd)
  const roots = await listAppRoots(root).catch((): AppRoot[] => [{ module: null, dir: root }])
  return tableSection(root, roots)
}

/**
 * `parseSchemaTables()` reports a missing file and an unparsable one the same way,
 * so a root whose `db/schema.ts` is present and contributed no table reads as
 * unreadable — per root, since one readable root would otherwise make a module's
 * unread schema look like a module with no tables.
 */
async function tableSection(cwd: string, roots: ReadonlyArray<AppRoot>): Promise<PlanAppState['tables']> {
  let parsed: Awaited<ReturnType<typeof parseSchemaTables>>
  try {
    parsed = await parseSchemaTables(cwd, { insertValues: true })
  } catch (error) {
    return { unreadable: error instanceof Error ? error.message : String(error) }
  }

  for (const root of roots) {
    if (await isDefinitelyAbsent(root.dir, 'db/schema.ts')) continue
    if (parsed.some((table) => table.module === root.module)) continue
    return { unreadable: `${schemaPathFor(root.module)} declared no table this parser could read` }
  }

  return parsed.map((table) => {
    // Only a spread or computed key hides a column's name; builder options never set nullability or a default.
    const opaque = table.opaqueColumns === true
    const keys = new Set([
      ...table.columns.filter((column) => column.primaryKey).map((column) => column.name),
      ...table.constraints.filter((constraint) => constraint.kind === 'primaryKey').flatMap((constraint) => constraint.columns),
    ])
    // SQLite's sole integer primary key is the rowid; elsewhere an integer key needs serial, identity or auto-increment, which insertValue marks.
    const rowid = table.dialect === 'sqlite' && keys.size === 1 ? table.columns.find((column) => keys.has(column.name) && ['integer', 'int'].includes(column.builder ?? column.type ?? ''))?.name : undefined
    const required = table.columns
      .filter((column) => (column.notNull || keys.has(column.name)) && column.default === undefined && column.runtimeDefault === undefined && !column.insertValue)
      .filter((column) => !column.opaqueBuilder && column.name !== rowid)
      .map((column) => column.name)
    const nullable = table.columns.filter((column) => !column.notNull && !keys.has(column.name) && !column.opaqueBuilder).map((column) => column.name)
    const literals = Object.fromEntries(table.columns.flatMap((column) => {
      const literal = schemaColumnLiteral(table.dialect, column)
      return literal === undefined ? [] : [[column.name, literal] as const]
    }))
    const keyConstraint = table.constraints.find((constraint) => constraint.kind === 'primaryKey' && constraint.opaqueColumns !== true && constraint.columns.length > 0)
    const primaryKey = keyConstraint?.columns ?? table.columns.filter((column) => column.primaryKey).map((column) => column.name)
    // A partial index constrains only the rows its predicate matches, which a seeded row may not.
    const unique = [
      ...table.columns.filter((column) => column.unique).map((column) => [column.name]),
      ...table.constraints
        .filter((constraint) => (constraint.kind === 'unique' || constraint.kind === 'uniqueIndex') && constraint.opaqueColumns !== true && constraint.partial !== true && constraint.columns.length > 0)
        .map((constraint) => constraint.columns),
    ]
    return {
      identifier: table.identifier,
      tableName: table.tableName,
      module: table.module,
      columns: table.columns.map((column) => column.name),
      ...(required.length > 0 ? { required } : {}),
      ...(opaque ? { opaqueColumns: true as const } : {}),
      dialect: table.dialect,
      literals,
      ...(nullable.length > 0 ? { nullable } : {}),
      ...(primaryKey.length > 0 ? { primaryKey } : {}),
      ...(unique.length > 0 ? { unique } : {}),
    }
  })
}

/** The user providers' models, only when every registered provider is a model provider (RFC 0048 Open Question 4). */
async function readAuthModels(root: string): Promise<string[] | undefined> {
  const introspection = await introspectApp(root, { timeoutMs: CHECK_INTROSPECT_TIMEOUT_MS }).catch(() => undefined)
  if (introspection?.status !== 'ok') return undefined
  const section = readManifestSection(introspection.manifest, 'auth')
  if (section.status !== 'described') return undefined
  const providers = Object.values(section.value?.providers ?? {})
  if (providers.length === 0 || providers.some((provider) => provider.kind !== 'model' || provider.model === undefined)) return undefined
  return [...new Set(providers.map((provider) => provider.model as string))]
}
