/**
 * `guren plan:scaffold` (RFC 0030 §5, Part 3 items 6 and 7a), for the step `plan:next` marked in an
 * approved plan: a scaffold step's files from `plan/scaffold.ts`, with each policy provider
 * registered in `createApp()`; a tests step's skeletons from `plan/scaffold-tests.ts`; and with
 * `--mount`, from the http step, a call to the scaffolded routes file. Every refusal is decided
 * before the first write, so a refused run leaves the application as it was, and a re-run is refused
 * on the targets it already wrote. It runs no codegen and no migration: those are `plan:verify`'s.
 */

import { readFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import type { File, Node } from '@babel/types'

import { composeEnvDeclarations, ENV_EXAMPLE_FILE, ENV_SCHEMA_FILE, envExampleEntries } from './app-env'
import { createAppListedFiles } from './app-entry'
import { isConfirmedApiOnlyApp } from './app-surface'
import { envKeyAdditions, importsFrameworkEnv } from './change/app-env'
import { CliError } from './cli-error'
import {
  classNameFromPath,
  CONFIG_DIR,
  discoverControllerFiles,
  discoverPolicyFiles,
  discoverResourceFiles,
  discoverSideEffectFiles,
  discoverTestFiles,
  excludeBarrelFiles,
  moduleNameFor,
  readIfExists,
  SIDE_EFFECT_DIRS,
  toPosixRelative,
  type SideEffectKind,
} from './discovery'
import { readBracketedTokenFiles } from './docs-acceptance'
import { DIALECT_BARRELS } from './drizzle-specifiers'
import { planEnvEntry, readEnvDeclarations } from './env-declarations'
import { providerTemplate } from './make-provider'
import { discoverModelClasses } from './model-parser'
import { parseSourceFile, ParseCache } from './parse-cache'
import { appendTableToSchema, detectSchemaDialect, ensureNamedImports } from './patch-helpers'
import { refuseSharedPlanSlug } from './plan-check'
import { readPlanFile } from './plan-render'
import { exportedNames, readValidatorExports } from './plan/app-detail'
import { readPlanTables } from './plan/app-state'
import { requirePlanApproval, requirePlanWork, requireScreensTaskWhileProposed, type PlanProposedStanding } from './plan/approvals'
import { writeFileAtomic } from './plan/beside'
import { entityDocPath } from './plan/close-docs'
import { EXPECTABLE_SIDE_EFFECTS } from './plan/expected-side-effects'
import {
  emitPlanScaffold,
  emitScreensScaffold,
  plannedProviderFilePath,
  planScaffoldEntries,
  planScaffoldEntriesCommandLine,
  planScaffoldFilePaths,
  planScaffoldMountCommandLine,
  planScaffoldMounts,
  planScreensFilePaths,
  promotedScreensRoutes,
  screensRoutesSource,
  type PlanScaffoldMount,
  type PlanScaffoldOutput,
  type PlanScreensOutput,
  TWIN_EXTENSIONS,
} from './plan/scaffold'
import { scaffoldRoutesFile } from './plan/scaffold-controller'
import { validatorFilePath } from './plan/scaffold-http'
import { emitPlanTests, planTestsFilePath, planTestsFilePathNumbered, uniqueLabel, type PlanTestsOutput } from './plan/scaffold-tests'
import type { Plan, PlanDraft, PlanEnv, PlanProvider } from './plan/schema'
import { readModelCreateOptions } from './plan/model-create-options'
import { seedModelFacts } from './plan/seed-attributes'
import { planSlug, readPlanState } from './plan/state'
import { composeScreensFixture, fixtureStateKeys, PROTOTYPE_UNWRITTEN_FILE, PROTOTYPE_UNWRITTEN_SOURCE, readRouteManifest, screensDataTypeFile, screensDataTypeName, stateKey } from './plan/screens-fixture'
import { mergeExportsSource, mergeRoutesSource, mergeTypeMembers, registeredRouteNames, typeMembers } from './plan/scaffold-additions'
import { derivePlanTasks, findPlanStep, listPlanSteps, planLaterRelationships, planScreensWrites, type PlanDerivedStep, type PlanDerivedTask, type PlanTaskDerivation } from './plan/tasks'
import { isUnreadable } from './plan/unreadable'
import { composeAppProviderRegistration, resolveAppEntry } from './provider-registrar'
import { composeRouteRegistrarCall, resolveRoutesEntry } from './route-registrar'
import { isRoutesFileMounted } from './routes-check'
import { CONSOLE_ENTRY } from './console-commands'
import { appendEnvEntries } from './plugin-manifest'
import { PROTOTYPE_FIXTURE_FILE, PROTOTYPE_OPTION_PATTERN } from './prototype-check'
import { quoteString } from './schema-columns'
import { parseSchemaTables, schemaPathFor } from './schema-parser'
import { importSpecifier, isBindingName, pathExists, writeScaffoldFiles } from './utils'

export const PLAN_SCAFFOLD_REPORT_VERSION = 1

interface PlanScaffoldReportBase extends Pick<PlanScaffoldOutput, 'emitted' | 'unwritten'> {
  reportVersion: typeof PLAN_SCAFFOLD_REPORT_VERSION
  plan: { file: string; title: string; hash: string }
  step: string
  /** The files created, relative to the application root with POSIX separators. */
  created: string[]
}

/** A tests step writes one test file and nothing else: `emitted` holds its behaviours, `unwritten` the expectations left to write. */
export interface PlanScaffoldTestsReport extends PlanScaffoldReportBase, Pick<PlanTestsOutput, 'mayPassNow' | 'fixedUnique'> {
  kind: 'tests'
  /** The step's behaviours a test file carried already, left as they are: a revision's additions are written beside them. */
  carried: string[]
}

export interface PlanScaffoldStepReport extends PlanScaffoldReportBase, Pick<PlanScaffoldOutput, 'left'> {
  kind: 'scaffold'
  /**
   * Relationships left out of the models. `judgedAt` is the later step whose work the relationship waits
   * on, which judges it (RFC 0030 §5, Order); without it, plan:status reads the model as drifted until it is added.
   */
  omitted: Array<PlanScaffoldOutput['omitted'][number] & { judgedAt?: string }>
  /** The schema file the tables were appended to, and their exports. */
  appended: { file: string; tables: string[] }
  /** The app entry the policy providers were registered in; `file` is null when there was none to register. */
  registered: { file: string | null; providers: string[] }
  /** The routes file written unmounted, and the http step that mounts it with `--mount`; null when the step writes none. */
  unmounted: { file: string; registrar: string; step: string } | null
}

/** The screens task's `pages` step (RFC 0040 §5): each entity's routes file on the `prototype` handler, mounted, and the validators it names. */
export interface PlanScaffoldScreensReport extends PlanScaffoldReportBase {
  kind: 'screens'
  left: PlanScreensOutput['left']
  /** The entry registrar now calling each routes file first; `entry` is null when no routes file was written. */
  mounted: { entry: string | null; registrars: string[] }
  /** The fixture once the seed and an entry per registered route are in it; null when it was left alone. */
  fixture: string | null
  /** Data type files already on disk exporting the type, left as they are. */
  kept: string[]
  /** Files a run wrote before that this one added routes, validators or data type fields to. */
  edited: string[]
}

export type PlanScaffoldReport = PlanScaffoldStepReport | PlanScaffoldTestsReport | PlanScaffoldScreensReport

export interface PlanScaffoldFileOptions {
  appRoot: string
  step: string
  cwd?: string
}

/** How a refusal of each form ends, and what the approval gate says of an unapproved plan. */
interface Outcome {
  refused: string
  approval: string
}

const SCAFFOLD: Outcome = { refused: 'Nothing was scaffolded.', approval: 'nothing is scaffolded from it' }
const MOUNT: Outcome = { refused: 'Nothing was mounted.', approval: 'nothing is mounted from it' }
const ENTRIES: Outcome = { refused: 'Nothing was written.', approval: 'nothing is written from it' }

function refuse(lines: string[], outcome: Outcome = SCAFFOLD): never {
  throw new CliError(`${lines.join('\n')}\n${outcome.refused}`)
}

function refuseMount(lines: string[]): never {
  refuse(lines, MOUNT)
}

async function approvedPlan(planPath: string, options: PlanScaffoldFileOptions, outcome: Outcome): Promise<{ path: string; plan: Plan; hash: string }> {
  const { path, plan, hash } = await workedPlan(planPath, options, outcome, requirePlanApproval)
  return { path, plan, hash }
}

/** As {@link approvedPlan}, and a proposed screens-first plan too, whose steps outside the screens task the caller refuses (RFC 0040 §5). */
async function workedPlan(
  planPath: string,
  options: PlanScaffoldFileOptions,
  outcome: Outcome,
  gate: (path: string, plan: Plan | PlanDraft, consequence: string) => Promise<{ state: 'approved' | 'proposed'; hash: string } | undefined> = requirePlanWork,
): Promise<{ path: string; plan: Plan; hash: string; proposed?: PlanProposedStanding }> {
  const { path, plan } = await readPlanFile(planPath, options.cwd)
  const approval = await gate(path, plan, outcome.approval)
  if (!approval) {
    refuse([`${basename(path)} is a draft: plan:scaffold writes code from an approved plan only. Run guren plan:approve ${planPath} first.`], outcome)
  }
  await refuseSharedPlanSlug(options.appRoot, path, outcome.approval)
  return { path, plan: plan as Plan, hash: approval.hash, ...(approval.state === 'proposed' ? { proposed: approval as PlanProposedStanding } : {}) }
}

/** Derivation gives an API-only application no scaffold step, and so nothing to mount. */
const API_ONLY = 'This application is API-only, so its plans have no scaffold step: plan:scaffold writes a model for an application that renders Inertia pages.'

async function isApiOnly(root: string): Promise<boolean> {
  return isConfirmedApiOnlyApp(root).catch(() => false)
}

/** One step is one commit, measured from where plan:next marked it (plan/work.ts), and plan:next accepts a dirty tree only as the marked step's own work. */
async function requireMark(root: string, path: string, planPath: string, stepId: string, outcome: Outcome): Promise<void> {
  const active = (await readPlanState(root, planSlug(path))).state?.active
  if (active?.step === stepId) return
  refuse([
    `${stepId} is not the step plan:next marked${active ? ` (it marked ${active.step})` : ''}. Run guren plan:next ${planPath} first:`,
    '  it marks the step, so what plan:scaffold writes counts as that step’s work.',
  ], outcome)
}

/** Where to go instead of a step that is no scaffold step: its `--mount` form, the task's own scaffold step, or the plan's. */
function scaffoldStepHint(plan: Plan, derivation: PlanTaskDerivation, planPath: string, stepId: string, found: ReturnType<typeof findPlanStep>): string {
  if (planScaffoldMounts(plan, derivation).some((mount) => mount.httpStep === stepId)) {
    return `To mount the routes its scaffold step wrote, run ${planScaffoldMountCommandLine(planPath, stepId)}.`
  }
  const owned = found ? planScaffoldEntries(plan, found.step) : undefined
  if (owned && owned.providers.length + owned.env.length > 0) {
    return `To write the providers and env keys it owns, run ${planScaffoldEntriesCommandLine(planPath, stepId)}.`
  }
  const own = found?.task.steps.find((step) => step.kind === 'scaffold')
  if (own) return `The scaffold step of ${found?.task.id} is ${own.id}.`
  const scaffoldSteps = listPlanSteps(derivation).filter(({ step }) => step.kind === 'scaffold').map(({ step }) => step.id)
  return scaffoldSteps.length > 0 ? `Its scaffold steps: ${scaffoldSteps.join(', ')}.` : 'The plan has no scaffold step.'
}

/** Every refusal of a step at once, before any write. */
function refuseStep(stepId: string, refusals: readonly string[], hint: string): void {
  if (refusals.length === 0) return
  refuse([`plan:scaffold cannot write ${stepId}:`, ...refusals.map((line) => `  ${line}`), hint])
}

/** `<kind>:<Class>` → the app-relative file a test imports an expected side effect from (RFC 0044 §4). */
async function rootSideEffectFiles(root: string): Promise<Record<string, string>> {
  const found = await Promise.all([...EXPECTABLE_SIDE_EFFECTS].map(async (kind) => (await exportingClassFiles(root, kind)).map((file) => [`${kind}:${classNameFromPath(file)}`, file] as const)))
  return Object.fromEntries(found.flat())
}

/** The root's model classes, and the app-relative file each is declared in, which the emitted files import. */
async function rootModelFiles(root: string, cache: ParseCache): Promise<Record<string, string>> {
  const models = (await discoverModelClasses(root, cache)).filter((model) => model.module === null)
  return Object.fromEntries(models.map((model) => [model.className, toPosixRelative(root, model.filePath)]))
}

async function filesOnDisk(root: string, paths: readonly string[]): Promise<string[]> {
  const exists = await Promise.all(paths.map((path) => pathExists(resolve(root, path))))
  return paths.filter((_, index) => exists[index])
}

/** The root entity documents that exist, which a `@docs` tag may name without failing `guren check`. */
async function existingEntityDocs(root: string, plan: Plan): Promise<string[]> {
  return filesOnDisk(root, plan.models.filter((model) => !model.module).map(entityDocPath))
}

/** The test files carrying each of the step's acceptance ids: plan:verify selects a behaviour's file by its id. */
async function carriedAcceptanceIds(root: string, step: PlanDerivedStep): Promise<Map<string, string[]>> {
  return readBracketedTokenFiles(root, await discoverTestFiles(root), (token) => step.acceptanceIds.includes(token))
}

export interface PlanScaffoldTargets {
  /** What plan:scaffold refuses on: the files it would write, and for a tests step the test files carrying its ids. */
  existing: string[]
  /** What it would write and nothing holds yet: a scaffold step's files, a tests step's ids no test file carries. */
  missing: string[]
}

/**
 * A scaffold, tests or screens pages step's targets on disk, by the checks plan:scaffold refuses on, which is why
 * plan:next names no plan:scaffold once one exists. Reads no application: the plan names the files.
 */
export async function planScaffoldTargets(root: string, path: string, plan: PlanDraft, task: PlanDerivedTask, step: PlanDerivedStep): Promise<PlanScaffoldTargets> {
  if (step.kind === 'scaffold') {
    const files = planScaffoldFilePaths(plan, step)
    const existing = await filesOnDisk(root, files)
    return { existing, missing: files.filter((file) => !existing.includes(file)) }
  }
  if (step.kind === 'pages' && task.title.kind === 'screens') {
    const writes = planScreensWrites(plan, derivePlanTasks(plan))
    const files = writes ? planScreensFilePaths(writes) : []
    const existing = await filesOnDisk(root, files)
    if (!writes || existing.length === 0) return { existing, missing: files.filter((file) => !existing.includes(file)) }
    return { existing, missing: await screensMissing(root, writes) }
  }
  if (step.kind !== 'tests') return { existing: [], missing: [] }
  const carried = await carriedAcceptanceIds(root, step)
  const existing = [...new Set([...(await filesOnDisk(root, [planTestsFilePath(planSlug(path), task)])), ...[...carried.values()].flat()])]
  return { existing, missing: step.acceptanceIds.filter((id) => !carried.has(id)) }
}

export async function planScaffoldFile(planPath: string, options: PlanScaffoldFileOptions): Promise<PlanScaffoldReport> {
  const { path, plan, hash, proposed } = await workedPlan(planPath, options, SCAFFOLD)
  const root = options.appRoot

  const derivation = derivePlanTasks(plan)
  const found = findPlanStep(derivation, options.step)
  if (found) requireScreensTaskWhileProposed(path, proposed, found.task, found.step.id, SCAFFOLD.approval)
  if (found?.step.kind === 'tests') {
    await requireMark(root, path, planPath, found.step.id, SCAFFOLD)
    return planScaffoldTests({ root, path, plan, hash }, derivation, found)
  }
  if (await isApiOnly(root)) refuse([API_ONLY])
  if (found?.step.kind === 'pages' && found.task.title.kind === 'screens') {
    await requireMark(root, path, planPath, found.step.id, SCAFFOLD)
    return planScaffoldScreens({ root, path, plan, hash }, derivation)
  }
  if (!found || found.step.kind !== 'scaffold') {
    refuse([`${options.step} is ${found ? `a ${found.step.kind} step` : 'no step of the plan'}, and plan:scaffold writes a scaffold, tests or screens pages step only. ${scaffoldStepHint(plan, derivation, planPath, options.step, found)}`])
  }
  const { step } = found
  await requireMark(root, path, planPath, step.id, SCAFFOLD)

  const schemaPath = schemaPathFor(null)
  const schema = await readIfExists(root, schemaPath)
  if (schema === null) refuse([`plan:scaffold appends tables to ${schemaPath}, which this application does not have.`])
  const dialect = detectSchemaDialect(schema)
  const tables = await parseSchemaTables(root)
  const cache = new ParseCache()
  const modelFiles = await rootModelFiles(root, cache)
  const validators = await rootValidatorExports(root, cache)
  if ('unreadable' in validators) refuse([`plan:scaffold cannot tell which schemas the validator files already export: ${validators.unreadable}.`])

  const output = emitPlanScaffold(plan, step, {
    dialect,
    tables: tables.map((table) => ({
      identifier: table.identifier,
      ...(table.tableName !== undefined ? { tableName: table.tableName } : {}),
      module: table.module,
      columns: table.columns.map((column) => column.name),
      ...(table.opaqueColumns ? { opaqueColumns: true } : {}),
    })),
    models: Object.keys(modelFiles),
    validators: Object.keys(validators.files),
    resources: await rootClassNames(root, discoverResourceFiles),
    policies: await rootClassNames(root, discoverPolicyFiles),
    controllers: await rootClassNames(root, discoverControllerFiles),
    sideEffects: Object.fromEntries(
      await Promise.all((Object.keys(SIDE_EFFECT_DIRS) as SideEffectKind[]).map(async (kind) => [kind, await rootClassNames(root, (appRoot) => discoverSideEffectFiles(appRoot, kind))] as const)),
    ),
    eventFiles: await exportingClassFiles(root, 'event'),
    modelFiles,
    validatorFiles: validators.files,
    docs: await existingEntityDocs(root, plan),
  })
  const inTheWay = (await filesOnDisk(root, output.files.map((file) => file.path))).map((file) => `${file} already exists.`)
  const registration = await registerProviders(root, output.providers)
  refuseStep(step.id, [...output.refusals, ...inTheWay, ...registration.refusals], 'If this step was scaffolded before, it has nothing left to write: run guren plan:verify for it.')

  let content = ensureNamedImports(schema, DIALECT_BARRELS[dialect], [...new Set(output.tables.flatMap((table) => table.imports))])
  for (const table of output.tables) content = appendTableToSchema(content, table.identifier, table.block).source

  // The schema first: the model files import its exports; the entry last, since it imports the
  // providers. A failure after the first write names what is on disk, since the refusal a re-run
  // gives would read as a finished step.
  const written: string[] = []
  const created: string[] = []
  let writing: string | undefined
  try {
    if (output.tables.length > 0) {
      writing = schemaPath
      await writeFileAtomic(resolve(root, schemaPath), content)
      written.push(schemaPath)
    }
    for (const file of output.files) {
      writing = file.path
      for (const path of await writeScaffoldFiles([{ path: file.path, contents: file.contents }], { cwd: root })) {
        const relative = toPosixRelative(root, path)
        written.push(relative)
        created.push(relative)
      }
    }
    if (registration.entry !== null) {
      writing = registration.entry
      await writeFileAtomic(resolve(root, registration.entry), registration.content)
      written.push(registration.entry)
    }
  } catch (error) {
    if (written.length === 0) throw error
    const failing = failedWrite(writing, written, registration, output.providers)
    throw new CliError(
      `plan:scaffold stopped part way through ${step.id}: ${error instanceof Error ? error.message : String(error)}\n`
        + `Already written: ${written.join(', ')}.${failing} The step is half scaffolded, and running plan:scaffold again refuses on these files.\n`
        + 'Fix the cause, restore them (git checkout / git clean on those paths), and run plan:scaffold again.',
    )
  }

  return {
    reportVersion: PLAN_SCAFFOLD_REPORT_VERSION,
    plan: { file: basename(path), title: plan.title, hash },
    step: step.id,
    kind: 'scaffold',
    created,
    appended: { file: schemaPath, tables: output.tables.map((table) => table.identifier) },
    registered: { file: registration.entry, providers: output.providers },
    unmounted: unmountedRoutes(plan, derivation, step.id, created),
    emitted: output.emitted,
    left: output.left,
    omitted: judgedLater(plan, derivation, output.omitted),
    unwritten: output.unwritten,
  }
}

/**
 * A `tests` step: one file of `TestApp` tests, a behaviour each, for the ids no test file carries yet (a revision may
 * add behaviours to a step scaffolded before), since plan:verify needs each behaviour in one file. Written to the
 * task's file, or once that exists to the first free `<task>-<n>.test.ts`. Refused before the write when every id
 * is carried, or when no app entry default-exports the application.
 */
async function planScaffoldTests(
  approved: { root: string; path: string; plan: Plan; hash: string },
  derivation: PlanTaskDerivation,
  found: NonNullable<ReturnType<typeof findPlanStep>>,
): Promise<PlanScaffoldTestsReport> {
  const { root, path, plan, hash } = approved
  const { task } = found
  const refusals: string[] = []
  const slug = planSlug(path)
  const carried = await carriedAcceptanceIds(root, found.step)
  const step = { ...found.step, acceptanceIds: found.step.acceptanceIds.filter((id) => !carried.has(id)) }
  if (step.acceptanceIds.length === 0) {
    refuseStep(step.id, [`Every behaviour of ${step.id} is carried by a test file already: ${[...new Set([...carried.values()].flat())].join(', ')}.`], 'Write its tests there and run guren plan:verify for it.')
  }
  const file = await freeTestsFile(root, slug, task)
  const entry = await resolveAppEntry(root)
  if (entry === null) refusals.push('The tests boot the application its entry exports, and this application has neither src/app.ts nor app.ts.')
  else {
    const source = await readIfExists(root, entry)
    const ast = source === null ? null : parseSourceFile(source, entry)
    if (!ast) refusals.push(`The tests boot the application ${entry} exports by default, and ${entry} does not parse.`)
    else if (!(exportedNames(ast, 'anywhere') ?? []).includes('default')) refusals.push(`The tests boot the application ${entry} exports by default, and ${entry} has no default export.`)
  }

  const runsCommand = plan.tasks.some((intent) => intent.acceptance.some((behaviour) => behaviour.command !== undefined && step.acceptanceIds.includes(behaviour.id)))
  const consoleEntry = runsCommand ? await consoleKernelEntry(root) : undefined
  const seeds = plan.tasks.some((intent) => intent.acceptance.some((behaviour) => behaviour.seed !== undefined && step.acceptanceIds.includes(behaviour.id)))
  const output = emitPlanTests(plan, derivation, task, step, { slug, planFile: basename(path), path: file }, {
    entry: entry ?? 'src/app.ts',
    modelFiles: await rootModelFiles(root, new ParseCache()),
    sideEffectFiles: await rootSideEffectFiles(root),
    ...(consoleEntry === undefined ? {} : { consoleEntry }),
    ...(seeds ? { seedModels: seedModelFacts(plan, await readPlanTables(root), await readModelCreateOptions(root, new ParseCache())) } : {}),
  })
  refusals.push(...output.refusals)
  refuseStep(step.id, refusals, 'If this step was scaffolded before, write its tests there and run guren plan:verify for it.')

  const created = (await writeScaffoldFiles([{ path: output.file.path, contents: output.file.contents }], { cwd: root })).map((file) => toPosixRelative(root, file))
  return {
    reportVersion: PLAN_SCAFFOLD_REPORT_VERSION,
    plan: { file: basename(path), title: plan.title, hash },
    step: step.id,
    kind: 'tests',
    created,
    emitted: output.file.elements,
    unwritten: output.unwritten,
    mayPassNow: output.mayPassNow,
    fixedUnique: output.fixedUnique,
    carried: [...carried.keys()],
  }
}

/** The task's test file, else the first `<task>-<n>.test.ts` from 2 that nothing holds yet. */
async function freeTestsFile(root: string, slug: string, task: PlanDerivedTask): Promise<string> {
  for (let n = 1; ; n += 1) {
    const file = planTestsFilePathNumbered(slug, task, n)
    if (!(await pathExists(resolve(root, file)))) return file
  }
}

/**
 * The screens task's `pages` step: what `emitScreensScaffold()` composes, refused before any write without the
 * prototype setup the fixture handler needs, then the validator files, the routes files, and the entry registrar
 * calling each routes file first, written atomically last. Over files a run wrote before (a revision added to the
 * step), only what they lack is written: each route its routes file registers no route of that name for, each
 * validator its file does not export, each data type field, placed by reading the file, and the fixture entries.
 */
async function planScaffoldScreens(approved: { root: string; path: string; plan: Plan; hash: string }, derivation: PlanTaskDerivation): Promise<PlanScaffoldScreensReport> {
  const { root, path, plan, hash } = approved
  const planned = planScreensWrites(plan, derivation)
  if (!planned) refuse(['The plan has no screens task.'])
  const { step } = planned
  const refusals: string[] = []
  const cache = new ParseCache()
  const validators = await rootValidatorExports(root, cache)
  if ('unreadable' in validators) refuse([`plan:scaffold cannot tell which schemas the validator files already export: ${validators.unreadable}.`])
  const additions = await screensAdditions(root, planned, validators.files)
  const writes = additions.writes
  const output = emitScreensScaffold(plan, writes, {
    validators: Object.keys(validators.files),
    validatorFiles: validators.files,
    modelFiles: await rootModelFiles(root, cache),
    docs: await existingEntityDocs(root, plan),
  })
  const unwritten = [...output.unwritten]
  const left = [...output.left]
  const fixture = await readIfExists(root, PROTOTYPE_FIXTURE_FILE)
  const fixtureState = fixture === null ? new Set<string>() : fixtureStateKeys(fixture)
  // A data type file already there (make:feature --prototype writes the same one) is kept when it exports the type, and given the fields it lacks.
  const dataTypes = new Map(writes.dataTypes.map((type) => [screensDataTypeFile(type).path, type]))
  const kept: string[] = []
  const edits: Array<{ path: string; contents: string }> = []
  const unmerged = new Set<string>()
  const present = new Set<string>()
  for (const file of output.files) {
    const existing = await readIfExists(root, file.path)
    if (existing === null) continue
    present.add(file.path)
    const type = dataTypes.get(file.path)
    if (type !== undefined) {
      const name = screensDataTypeName(type)
      if (!new RegExp(`export (?:interface|type) ${name}\\b`, 'u').test(existing)) {
        refusals.push(`${file.path} already exists without exporting ${name}.`)
        continue
      }
      const merged = mergeTypeMembers(existing, file.contents, file.path, name)
      if ('reason' in merged) unwritten.push({ element: type.resource.id, detail: `type ${name}`, reason: `${merged.reason}, so its fields are left to write by hand` })
      if (!('content' in merged) || !merged.added || merged.added.length === 0) {
        kept.push(file.path)
        continue
      }
      edits.push({ path: file.path, contents: merged.content })
      if (fixtureState.has(stateKey(type))) {
        unwritten.push({ element: type.resource.id, detail: `seed ${stateKey(type)}`, reason: `the rows were written before ${merged.added.join(', ')} joined ${name}: give a value to each seed row and to each row a fixture entry adds` })
      }
      continue
    }
    const files = writes.files.find((candidate) => scaffoldRoutesFile(candidate.model).path === file.path)
    const merged = files
      ? mergeRoutesSource(existing, file.contents, file.path, scaffoldRoutesFile(files.model).registrar, additions.order.get(file.path) ?? [])
      : mergeExportsSource(existing, file.contents, file.path)
    if ('content' in merged) {
      edits.push({ path: file.path, contents: merged.content })
      continue
    }
    for (const id of file.elements) {
      unmerged.add(id)
      left.push({ id, section: files ? 'routes' : 'validators', reason: `${merged.reason}, so plan:scaffold leaves it to write by hand` })
    }
  }
  refusals.push(...output.refusals)
  const toWrite = output.files.filter((file) => !present.has(file.path))
  // A route left unwritten gets no fixture entry, which would answer a route nothing registers.
  const fixtureWrites = { ...writes, files: writes.files.map((files) => ({ ...files, routes: files.routes.filter((route) => !unmerged.has(route.id)) })) }

  let entry: string | null = null
  let entryContent: string | undefined
  let fixtureContent: string | undefined
  let helper = false
  if (fixture !== null && (fixtureWrites.files.some((files) => files.routes.length > 0) || writes.dataTypes.length > 0)) {
    const manifest = readRouteManifest((await readIfExists(root, '.guren/routes.gen.ts')) ?? '')
    const edit = composeScreensFixture(plan, fixtureWrites, fixture, manifest, { keepState: additions.previous.length > 0 })
    refusals.push(...edit.refusals.map((refusal) => `${PROTOTYPE_FIXTURE_FILE}: ${refusal}`))
    unwritten.push(...edit.unwritten)
    if (edit.content !== fixture) fixtureContent = edit.content
    if (edit.usesUnwritten) {
      const existing = await readIfExists(root, PROTOTYPE_UNWRITTEN_FILE)
      if (existing === null) helper = true
      else if (!/export function unwritten\(/u.test(existing)) refusals.push(`${PROTOTYPE_UNWRITTEN_FILE} exists without the unwritten() the fixture entries call.`)
    }
  }
  // A routes file a run wrote before was mounted by it; only a file this run creates is mounted.
  const mounts = output.mounts.filter((mount) => toWrite.some((file) => file.path === mount.path))
  if (mounts.length > 0) {
    if (fixture === null) refusals.push(`The routes answer from the fixture module ${PROTOTYPE_FIXTURE_FILE}, which this application does not have. Run bunx guren add prototype first.`)
    const appEntry = await resolveAppEntry(root)
    const app = appEntry === null ? null : await readIfExists(root, appEntry)
    if (app === null || !PROTOTYPE_OPTION_PATTERN.test(app)) refusals.push(`${appEntry ?? 'The app entry'} passes no \`prototype\` loader to createApp(), so the boot fails on the first fixture route. Run bunx guren add prototype first.`)
    entry = await resolveRoutesEntry(root)
    if (entry === null) refusals.push('This application has no routes entry (routes/web.ts) to mount the routes files from.')
    else {
      entryContent = await readFile(resolve(root, entry), 'utf8')
      const entryAst = parseSourceFile(entryContent, entry)
      // Each call is composed in first, so the last composed runs first: in reverse, the entry calls them in plan order.
      for (const mount of [...mounts].reverse()) {
        if (entryAst && topLevelBindings(entryAst).has(mount.registrar)) {
          refusals.push(`${entry} already declares or imports ${mount.registrar}, so the call plan:scaffold adds would not reach ${mount.path}.`)
          continue
        }
        const composed = composeRouteRegistrarCall(entryContent, entry, mount.registrar, `import { ${mount.registrar} } from '${importSpecifier(entry, mount.path)}'`)
        if (composed.content === undefined) refusals.push(`${mount.registrar} cannot be called from ${entry}: ${composed.reason}.`)
        else entryContent = composed.content
      }
    }
  }
  if (refusals.length === 0 && toWrite.length === 0 && edits.length === 0 && fixtureContent === undefined && entryContent === undefined) {
    refusals.push('Every route, validator, data type field and fixture entry it writes is on disk already.')
  }
  refuseStep(step.id, refusals, 'If this step was scaffolded before, it has nothing left to write: run guren plan:verify for it.')

  const written: string[] = []
  const edited: string[] = []
  let writing: string | undefined
  try {
    for (const file of [...toWrite, ...(helper ? [{ path: PROTOTYPE_UNWRITTEN_FILE, contents: PROTOTYPE_UNWRITTEN_SOURCE }] : [])]) {
      writing = file.path
      for (const created of await writeScaffoldFiles([{ path: file.path, contents: file.contents }], { cwd: root })) written.push(toPosixRelative(root, created))
    }
    for (const edit of edits) {
      writing = edit.path
      await writeFileAtomic(resolve(root, edit.path), edit.contents)
      edited.push(edit.path)
    }
    if (fixtureContent !== undefined) {
      writing = PROTOTYPE_FIXTURE_FILE
      await writeFileAtomic(resolve(root, PROTOTYPE_FIXTURE_FILE), fixtureContent)
      edited.push(PROTOTYPE_FIXTURE_FILE)
    }
    if (entry !== null && entryContent !== undefined) {
      writing = entry
      await writeFileAtomic(resolve(root, entry), entryContent)
    }
  } catch (error) {
    if (written.length === 0 && edited.length === 0) throw error
    const failing = writing === entry ? ` ${entry} was left unchanged, so the routes files are not mounted.`
      : writing === PROTOTYPE_FIXTURE_FILE ? ` ${PROTOTYPE_FIXTURE_FILE} was left unchanged, and ${entry ?? 'the entry'} too.`
        : writing && !written.includes(writing) && !edited.includes(writing) ? ` ${writing} failed and may exist, part written.` : ''
    throw new CliError(
      `plan:scaffold stopped part way through ${step.id}: ${error instanceof Error ? error.message : String(error)}\n`
        + `Already written: ${[...written, ...edited].join(', ')}.${failing} The step is half scaffolded, and running plan:scaffold again refuses on these files.\n`
        + 'Fix the cause, restore them (git checkout / git clean on those paths), and run plan:scaffold again.',
    )
  }

  return {
    reportVersion: PLAN_SCAFFOLD_REPORT_VERSION,
    plan: { file: basename(path), title: plan.title, hash },
    step: step.id,
    kind: 'screens',
    created: written,
    edited: edited.filter((file) => file !== PROTOTYPE_FIXTURE_FILE),
    emitted: output.emitted.filter((id) => !unmerged.has(id)),
    left,
    unwritten,
    mounted: { entry, registrars: mounts.map((mount) => mount.registrar) },
    fixture: fixtureContent === undefined ? null : PROTOTYPE_FIXTURE_FILE,
    kept,
  }
}

/**
 * What a screens pages step a run scaffolded before still lacks, as plan:scaffold would write it: the routes and
 * validators its files do not hold, each data type field its type does not declare, and each file not there yet.
 */
async function screensMissing(root: string, planned: NonNullable<ReturnType<typeof planScreensWrites>>): Promise<string[]> {
  const validators = await rootValidatorExports(root, new ParseCache())
  if ('unreadable' in validators) return []
  const { writes } = await screensAdditions(root, planned, validators.files)
  const missing = writes.files.flatMap((files) => [...files.routes.map((route) => route.id), ...files.validators.map((validator) => validator.id)])
  for (const type of writes.dataTypes) {
    const file = screensDataTypeFile(type)
    const source = await readIfExists(root, file.path)
    const name = screensDataTypeName(type)
    const declared = source === null ? undefined : typeMembers(source, file.path, name)
    if (source === null) missing.push(file.path)
    else if (declared) missing.push(...type.resource.fields.filter((field) => !declared.has(field.name)).map((field) => `${name}.${field.name}`))
  }
  return missing
}

/**
 * The screens writes less what the files a run wrote before hold: a route its routes file registers by name, a
 * validator its own file exports. `previous` names those files, and `order` the routes of each in plan order,
 * which places an added route before the first one the plan lists after it.
 */
async function screensAdditions(root: string, planned: NonNullable<ReturnType<typeof planScreensWrites>>, validatorFiles: Record<string, string>): Promise<{ writes: NonNullable<ReturnType<typeof planScreensWrites>>; previous: string[]; order: Map<string, string[]> }> {
  const previous = await filesOnDisk(root, planScreensFilePaths(planned))
  const order = new Map<string, string[]>()
  const left = [...planned.left]
  const files = await Promise.all(planned.files.map(async (files) => {
    const routesPath = scaffoldRoutesFile(files.model).path
    order.set(routesPath, files.routes.flatMap((route) => (route.name ? [route.name] : [])))
    let routes = files.routes
    const source = await readIfExists(root, routesPath)
    if (source !== null) {
      const names = registeredRouteNames(source, routesPath)
      if (names === undefined) {
        left.push(...routes.map((route) => ({ id: route.id, section: 'routes' as const, reason: `${routesPath} does not parse, so plan:scaffold cannot tell whether it registers the route` })))
        routes = []
      } else routes = routes.filter((route) => !(route.name ? names.has(route.name) : source.includes(quoteString(route.path))))
    }
    const own = validatorFilePath(files.model)
    return { ...files, routes, validators: files.validators.filter((validator) => validatorFiles[validator.name] !== own) }
  }))
  return { writes: { ...planned, files, left }, previous, order }
}

/**
 * A routes file the screens task wrote that an http step promotes: its routes there, the file once every route names
 * its action, and what the step writes by hand into the files the screens task took from the entity's scaffold.
 */
export interface PlanScreensPromotion {
  file: string
  routes: string[]
  /** The file once every route is promoted; absent when the file on disk differs from the one the screens task writes. */
  promoted?: string
  byHand: string[]
}

/** For an http step of an entity whose routes file the screens scaffold wrote, while that file is on disk: what `plan:next` shows. */
export async function planScreensPromotion(root: string, plan: PlanDraft, derivation: PlanTaskDerivation, step: PlanDerivedStep): Promise<PlanScreensPromotion | undefined> {
  if (step.kind !== 'http') return undefined
  const title = derivation.tasks.find((task) => task.steps.some((candidate) => candidate.id === step.id))?.title
  const files = title?.kind === 'entity' ? planScreensWrites(plan, derivation)?.files.find((candidate) => candidate.model.id === title.model) : undefined
  if (!files || files.routes.length === 0) return undefined
  const file = scaffoldRoutesFile(files.model).path
  const onDisk = await readIfExists(root, file)
  if (onDisk === null) return undefined
  const cache = new ParseCache()
  const validators = await rootValidatorExports(root, cache)
  // The tag as the screens task wrote it, whatever entity documents exist now: the change lane compares the comments.
  const doc = entityDocPath(files.model)
  const symbols = {
    modelFiles: await rootModelFiles(root, cache),
    validatorFiles: 'unreadable' in validators ? {} : validators.files,
    docs: onDisk.includes(`@docs ${doc}`) ? [doc] : [],
  }
  // An edited file (a middleware written by hand) would lose the edit to a regenerated one, so only the file as written is shown promoted.
  const promoted = onDisk === screensRoutesSource(plan, files, symbols) ? promotedScreensRoutes(plan, files, symbols) : undefined
  const owned = new Set(step.elementIds)
  const screensRoutes = new Set(files.routes.map((route) => route.id))
  const byHand = [
    ...plan.routes.filter((route) => owned.has(route.id) && route.change.kind === 'add' && !screensRoutes.has(route.id)),
    ...(files.validators.length > 0 ? plan.validators.filter((validator) => owned.has(validator.id) && validator.change.kind === 'add') : []),
  ].map((element) => element.id)
  const routes = files.routes.map((route) => route.id).filter((id) => owned.has(id))
  return routes.length + byHand.length > 0 ? { file, routes, promoted, byHand } : undefined
}

function formatPlanScreensScaffold(report: PlanScaffoldScreensReport, planArgument: string): string {
  const lines = [`${report.plan.title} (${report.plan.file}): scaffolded ${report.step}`, '']
  if (report.created.length > 0) lines.push('Created:', ...report.created.map((file) => `  ${file}`))
  if (report.edited.length > 0) lines.push('Added to, after what a run wrote before:', ...report.edited.map((file) => `  ${file}`))
  if (report.kept.length > 0) lines.push('Kept, since it already exports its data type:', ...report.kept.map((file) => `  ${file}`))
  if (report.mounted.entry !== null) lines.push(`${report.mounted.entry} now calls ${report.mounted.registrars.map((name) => `${name}()`).join(', ')} first, so the routes answer from their fixtures.`)
  if (report.fixture !== null) lines.push(`${report.fixture} now answers each route registered here, and seeds each page data type its state lacked.`)
  if (report.emitted.length > 0) lines.push('', `Elements written: ${report.emitted.join(', ')}`)
  if (report.left.length > 0) {
    lines.push('', 'Not written by plan:scaffold, to write in this step by hand:')
    lines.push(...report.left.map((element) => `  ${element.id} (${element.section}): ${element.reason}`))
  }
  if (report.unwritten.length > 0) {
    lines.push('', 'Written as a stub or not at all:')
    lines.push(...report.unwritten.map((entry) => `  ${entry.element} ${entry.detail}: ${entry.reason}`))
  }
  lines.push('', 'Write the pages, typing a prop of a resource with its data type under resources/js/types/, and what the fixture entries leave to unwritten(), then:', `  bunx guren plan:verify ${planArgument} --step ${report.step}, and commit once it is verified.`)
  return lines.join('\n')
}

/**
 * `src/console.ts` when it exports a value named `kernel`, as the templates do: what a command behaviour's
 * test imports (RFC 0046 §4). A type-only export would hand `console()` nothing; a file it cannot read is none.
 */
export async function consoleKernelEntry(root: string): Promise<string | undefined> {
  const source = await readIfExists(root, CONSOLE_ENTRY).catch(() => null)
  const ast = source === null ? null : parseSourceFile(source, CONSOLE_ENTRY)
  return ast !== null && exportsValue(ast, 'kernel') ? CONSOLE_ENTRY : undefined
}

/** Whether the module exports a value under `name`: a declaration, or a specifier no `type` marks whose local binding is no type. */
function exportsValue(ast: File, name: string): boolean {
  const types = new Set<string>()
  for (const node of ast.program.body) {
    if (node.type === 'ImportDeclaration') {
      for (const specifier of node.specifiers) {
        if (node.importKind === 'type' || (specifier.type === 'ImportSpecifier' && specifier.importKind === 'type')) types.add(specifier.local.name)
      }
    }
    if (node.type === 'TSTypeAliasDeclaration' || node.type === 'TSInterfaceDeclaration') types.add(node.id.name)
  }
  return ast.program.body.some((node) => {
    if (node.type !== 'ExportNamedDeclaration' || node.exportKind === 'type') return false
    const declaration = node.declaration
    if (declaration?.type === 'VariableDeclaration' && !declaration.declare) return declaration.declarations.some((declarator) => declarator.id.type === 'Identifier' && declarator.id.name === name)
    if ((declaration?.type === 'FunctionDeclaration' || declaration?.type === 'ClassDeclaration') && !declaration.declare) return declaration.id?.name === name
    return node.specifiers.some((specifier) => specifier.type === 'ExportSpecifier' && specifier.exportKind !== 'type' && specifierName(specifier.exported) === name && (node.source !== null && node.source !== undefined || !types.has(specifier.local.name)))
  })
}

function specifierName(node: { type: string; name?: string; value?: string }): string {
  return node.type === 'Identifier' ? (node.name ?? '') : (node.value ?? '')
}

/** What the write that threw left behind, for the partial-write message. */
function failedWrite(writing: string | undefined, written: readonly string[], registration: ProviderRegistration, providers: readonly string[]): string {
  if (!writing || written.includes(writing)) return ''
  // The entry is written atomically, so a failure leaves it as it was.
  if (writing === registration.entry) {
    return ` ${writing} was left unchanged, so ${providers.join(', ')} ${providers.length === 1 ? 'is' : 'are'} not registered.`
  }
  // A `wx` write that fails after opening leaves the file behind, possibly empty.
  return ` ${writing} failed and may exist, part written.`
}

/**
 * The names the root's validator files export, with the file each is in: a planned validator must
 * not take one (`plan:status` finds a validator by its name), and a controller imports one from there.
 */
async function rootValidatorExports(root: string, cache: ParseCache): Promise<{ files: Record<string, string> } | { unreadable: string }> {
  const exports = await readValidatorExports(root, cache, true)
  if (isUnreadable(exports)) return exports
  const files: Record<string, string> = {}
  for (const { file, names } of exports) for (const name of names) files[name] ??= file
  return { files }
}

async function rootClassNames(root: string, discover: (appRoot: string) => Promise<string[]>): Promise<string[]> {
  const files = excludeBarrelFiles(await discover(root))
  return files.filter((file) => moduleNameFor(root, file) === null).map(classNameFromPath)
}

/** The root's files of `kind` that export, by name, the class their file name gives: what an import of the class can name. */
async function exportingClassFiles(root: string, kind: SideEffectKind): Promise<string[]> {
  const files = excludeBarrelFiles(await discoverSideEffectFiles(root, kind)).filter((file) => moduleNameFor(root, file) === null)
  const exporting = await Promise.all(files.map(async (file) => {
    const relative = toPosixRelative(root, file)
    const source = await readIfExists(root, relative)
    const ast = source === null ? null : parseSourceFile(source, relative)
    // An `export *` gives no list of names, so it confirms nothing.
    return ast !== null && (exportedNames(ast, 'anywhere') ?? []).includes(classNameFromPath(file)) ? relative : undefined
  }))
  return exporting.filter((file): file is string => file !== undefined)
}

/**
 * `wireAppProvider()`'s patch of the app entry, composed here before any write: that function
 * writes as it goes and only warns on a failure, where a policy nothing registers would read
 * as scaffolded while the gate denies every ability for want of it.
 */
type ProviderRegistration = { entry: null; refusals: string[] } | { entry: string; content: string; refusals: string[] }

async function registerProviders(root: string, providers: readonly string[]): Promise<ProviderRegistration> {
  if (providers.length === 0) return { entry: null, refusals: [] }
  const entry = await resolveAppEntry(root)
  if (entry === null) return { entry, refusals: [`${providers.join(', ')} would be registered in createApp(), and this application has neither src/app.ts nor app.ts.`] }
  let content = await readFile(resolve(root, entry), 'utf8')
  const refusals: string[] = []
  for (const provider of providers) {
    const { wiring, content: patched } = composeAppProviderRegistration(content, entry, provider)
    if (!wiring.registered) refusals.push(`${provider} cannot be registered in ${entry}: ${wiring.entry.reason}.`)
    else if (!wiring.entry.modified) refusals.push(`${entry} already registers ${provider}.`)
    content = patched ?? content
  }
  return { entry, content, refusals }
}

function formatPlanTestsScaffold(report: PlanScaffoldTestsReport, planArgument: string): string {
  const lines = [`${report.plan.title} (${report.plan.file}): scaffolded ${report.step}`, '', 'Created:', ...report.created.map((file) => `  ${file}`)]
  lines.push('', `One test per behaviour: ${report.emitted.map((id) => `[${id}]`).join(', ')}`)
  if (report.carried.length > 0) lines.push(`Already carried by a test file and left as they are: ${report.carried.map((id) => `[${id}]`).join(', ')}`)
  lines.push(
    'Each test fails at given() until the setup it names is written: the records, the actor, each path parameter no seeded row gives.',
    'Replace every given() call; keep each title’s id and the request, which is how plan:verify finds the behaviour and its route.',
  )
  if (report.mayPassNow.length > 0) {
    lines.push('', `On a route that answers already (it exists, or an earlier task mounts it), with nothing to set up (choosing the actor on a public route is no setup), so the test may pass now and plan:verify refuse the step: ${report.mayPassNow.join(', ')}.`)
    lines.push('  Make each fail before its implementation: set up what the behaviour changes, or assert what the route does not do yet. One on a route an earlier task adds belongs to that task; one that guards what an existing route does today takes "alreadyHolds": true in the plan, through plan:revise and a new approval.')
  }
  if (report.fixedUnique.length > 0) {
    lines.push('', 'Seeded rows with fixed values in columns two rows may not share; a row an earlier case or run left with the same values fails the insert:')
    lines.push(...report.fixedUnique.map((entry) => `  ${entry.element} ${entry.row}: ${uniqueLabel(entry.model, entry.attributes)}`))
    lines.push('  Reset the test database before each case, or delete those rows in a hook of your own; resetDatabase() drops every table, so point the tests at a database of their own first.')
  }
  if (report.unwritten.length > 0) {
    lines.push('', 'Expectations written as an unwritten() call, to write as assertions:')
    lines.push(...report.unwritten.map((entry) => `  ${entry.element} ${entry.detail}: ${entry.reason}`))
  }
  lines.push('', `Next: bunx guren plan:verify ${planArgument} --step ${report.step}, and commit once it is verified.`)
  return lines.join('\n')
}

export function formatPlanScaffold(report: PlanScaffoldReport, planArgument: string): string {
  if (report.kind === 'tests') return formatPlanTestsScaffold(report, planArgument)
  if (report.kind === 'screens') return formatPlanScreensScaffold(report, planArgument)
  const lines = [`${report.plan.title} (${report.plan.file}): scaffolded ${report.step}`, '']
  if (report.created.length > 0) lines.push('Created:', ...report.created.map((file) => `  ${file}`))
  if (report.appended.tables.length > 0) lines.push(`Appended to ${report.appended.file}: ${report.appended.tables.join(', ')}`)
  if (report.registered.providers.length > 0) lines.push(`Registered in ${report.registered.file}: ${report.registered.providers.join(', ')}`)
  if (report.emitted.length > 0) lines.push('', `Elements written: ${report.emitted.join(', ')}`)
  if (report.left.length > 0) {
    lines.push('', 'Not written by plan:scaffold; the http step writes these by hand:')
    lines.push(...report.left.map((element) => `  ${element.id} (${element.section})${element.reason ? `: ${element.reason}` : ''}`))
  }
  if (report.unwritten.length > 0) {
    lines.push('', 'Written as a stub or not at all, to finish in the http step:')
    lines.push(...report.unwritten.map((entry) => `  ${entry.element} ${entry.detail}: ${entry.reason}`))
  }
  if (report.omitted.length > 0) {
    lines.push('', 'Relationships left out of the model, to add once what they need exists:')
    lines.push(
      ...report.omitted.map(
        (entry) =>
          `  ${entry.model} ${entry.relationship}: ${entry.reason}; ${entry.judgedAt ? `add it in ${entry.judgedAt}, which judges it` : 'plan:status reads the model as drifted until it is added'}`,
      ),
    )
  }
  if (report.unmounted) {
    const { file, step } = report.unmounted
    lines.push('', `${file} is not mounted, so its routes answer nothing until the http step ${step} runs ${planScaffoldMountCommandLine(planArgument, step)}.`)
  }
  lines.push('', `No codegen or migration was run. Next: bunx guren plan:verify ${planArgument} --step ${report.step}, and commit once it is verified.`)
  return lines.join('\n')
}

/** A provider, env key or config entry the step owns that `--entries` leaves, with why. */
export interface PlanScaffoldEntryLeft {
  id: string
  section: 'providers' | 'env' | 'config'
  reason: string
}

/** What `--entries` writes for an http step against the application as it reads now, and what it leaves. */
export interface PlanScaffoldEntriesWork {
  providers: PlanProvider[]
  env: PlanEnv[]
  left: PlanScaffoldEntryLeft[]
  /** The edits that write them, composed against the application as it reads now. */
  composed: { files: Array<{ path: string; contents: string }>; env: EnvComposition; entry: { file: string; content: string } | null }
}

type EnvComposition = { file: string; content: string; keys: string[]; example: { file: string; content: string; keys: string[] } } | null

/**
 * What `--entries` writes for an http step, composed in full, so plan:next names the command only for what it can
 * write. A provider whose file exists, or a key `config/env.ts` declares, was written by the task's commands or by hand
 * and is left as it is: `plan:status` compares it with the plan. A provider or key the composition cannot write as
 * `plan:status` and the lane read it back is left to write by hand. A config definition depends on its key, so none is written.
 */
export async function planScaffoldEntriesWork(root: string, plan: PlanDraft, step: PlanDerivedStep): Promise<PlanScaffoldEntriesWork> {
  const owned = planScaffoldEntries(plan, step)
  const left: PlanScaffoldEntryLeft[] = []
  const leave = (id: string, section: PlanScaffoldEntryLeft['section'], reason: string): void => {
    left.push({ id, section, reason })
  }

  const candidates: PlanProvider[] = []
  for (const provider of owned.providers) {
    const stem = plannedProviderFilePath(provider).replace(/\.ts$/u, '')
    const present = await filesOnDisk(root, TWIN_EXTENSIONS.map((extension) => `${stem}${extension}`))
    if (present.length > 0) leave(provider.id, 'providers', `${present.join(', ')} exists, written by a command or by hand, so it is left as it is`)
    else if (!isBindingName(provider.className)) leave(provider.id, 'providers', `${provider.className} cannot name a class: rename it through plan:revise`)
    // One file holds both on a case-insensitive filesystem, so the second write would fail after the first.
    else if (owned.providers.some((other) => other !== provider && other.className.toLowerCase() === provider.className.toLowerCase())) {
      leave(provider.id, 'providers', `another provider of the step differs from ${provider.className} only by case, which one file holds on a case-insensitive filesystem: write them by hand`)
    } else candidates.push(provider)
  }
  const { providers, entry } = await composeEntryRegistrations(root, candidates, leave)

  const env: PlanEnv[] = []
  if (owned.env.length > 0) {
    const absent = !(await pathExists(resolve(root, ENV_SCHEMA_FILE)))
    const declarations = absent ? { unreadable: `${ENV_SCHEMA_FILE} does not exist` } : await readEnvDeclarations(root)
    for (const entry of owned.env) {
      if (isUnreadable(declarations)) {
        leave(entry.id, 'env', `${declarations.unreadable}, so plan:scaffold cannot add ${entry.key} to its defineEnv() literal: declare it there by hand`)
      } else if (declarations.some((declaration) => declaration.key === entry.key)) {
        leave(entry.id, 'env', `${ENV_SCHEMA_FILE} declares ${entry.key} already; plan:status compares that declaration with the plan`)
      } else {
        env.push(entry)
      }
    }
  }
  const composedEnv = await composeStepEnv(root, env)
  if (typeof composedEnv === 'string') for (const entry of env.splice(0)) leave(entry.id, 'env', composedEnv)

  for (const entry of owned.config) {
    leave(
      entry.id,
      'config',
      `a config definition is written for its key, which plan:scaffold has no form for: the command installing it (add queue, add storage and the like) writes ${CONFIG_DIR}/${entry.name}.ts and registers it`,
    )
  }
  const files = providers.map((provider) => ({ path: plannedProviderFilePath(provider), contents: providerTemplate(provider.className) }))
  return { providers, env, left, composed: { files, env: typeof composedEnv === 'string' ? null : composedEnv, entry } }
}

/**
 * Each provider registered in the app entry, composed one at a time and held to the reader `plan:status` judges `wired`
 * by (`createAppListedFiles()`): a list written under another key spelling, or a second list, would read as unregistered.
 */
async function composeEntryRegistrations(
  root: string,
  candidates: readonly PlanProvider[],
  leave: (id: string, section: 'providers', reason: string) => void,
): Promise<{ providers: PlanProvider[]; entry: { file: string; content: string } | null }> {
  if (candidates.length === 0) return { providers: [], entry: null }
  const file = await resolveAppEntry(root)
  if (file === null) {
    for (const provider of candidates) leave(provider.id, 'providers', 'this application has neither src/app.ts nor app.ts to register it in: write and register it by hand')
    return { providers: [], entry: null }
  }
  let content = await readFile(resolve(root, file), 'utf8')
  const providers: PlanProvider[] = []
  for (const provider of candidates) {
    const { wiring, content: patched } = composeAppProviderRegistration(content, file, provider.className)
    const why = !wiring.registered ? wiring.entry.reason : !wiring.entry.modified ? `${file} already registers ${provider.className}` : undefined
    const ast = patched === undefined ? null : parseSourceFile(patched, file)
    const lists = ast ? createAppListedFiles(ast.program, root, resolve(root, file)) : null
    const read = lists?.providers?.files.includes(resolve(root, plannedProviderFilePath(provider).replace(/\.ts$/u, ''))) === true
    if (why !== undefined || patched === undefined || !read) {
      leave(provider.id, 'providers', `${why ?? `${file} would not read as registering it once written`}: write and register it by hand`)
      continue
    }
    content = patched
    providers.push(provider)
  }
  return { providers, entry: providers.length > 0 ? { file, content } : null }
}

export interface PlanScaffoldEntriesReport {
  reportVersion: typeof PLAN_SCAFFOLD_REPORT_VERSION
  plan: { file: string; title: string; hash: string }
  step: string
  /** The provider files created, relative to the application root with POSIX separators. */
  created: string[]
  /** The keys added to `config/env.ts`'s `defineEnv()` literal, and to `.env.example`; null when the step adds none. */
  declared: { file: string; keys: string[]; example: { file: string; keys: string[] } } | null
  /** The app entry the providers were registered in; `file` is null when there was none to register. */
  registered: { file: string | null; providers: string[] }
  left: PlanScaffoldEntryLeft[]
}

/** The step's keys declared as `guren plugin` declares a manifest's, or why the lane would not read the file as those keys and nothing else. */
async function composeStepEnv(root: string, env: readonly PlanEnv[]): Promise<EnvComposition | string> {
  if (env.length === 0) return null
  const content = await readIfExists(root, ENV_SCHEMA_FILE)
  if (content === null) return `${ENV_SCHEMA_FILE} does not exist: declare it there by hand`
  const composed = composeEnvDeclarations(content, env.map(planEnvEntry))
  const added = typeof composed === 'string' ? undefined : envKeyAdditions(content, composed.content, ENV_SCHEMA_FILE)
  const planned = env.map((entry) => entry.key)
  if (typeof composed === 'string' || added === undefined || added.join('\n') !== planned.join('\n') || !importsFrameworkEnv(composed.content, ENV_SCHEMA_FILE)) {
    return `plan:scaffold cannot add ${planned.join(', ')} to the defineEnv() literal of ${ENV_SCHEMA_FILE} alone${typeof composed === 'string' ? ` (${composed})` : ''}: declare it there by hand`
  }
  const vars = Object.fromEntries(
    env.map((entry) => [entry.key, { defaultValue: entry.default, choices: entry.choices, isSecret: entry.secret === true, description: entry.description }]),
  )
  const example = appendEnvEntries((await readIfExists(root, ENV_EXAMPLE_FILE)) ?? '', envExampleEntries(vars))
  return { file: ENV_SCHEMA_FILE, content: composed.content, keys: planned, example: { file: ENV_EXAMPLE_FILE, content: example.content, keys: example.added } }
}

/**
 * `plan:scaffold --entries` from the http step owning the plan's added providers and env keys (RFC 0040 §5): by then
 * the task's commands have run, so it writes only what is still missing. A provider is the `make:provider` shell,
 * registered in `createApp()`; a key is declared in `config/env.ts` and listed in `.env.example`. Everything is composed
 * before the first write, and a run with nothing left to write is refused, which is also what refuses a re-run.
 */
export async function planScaffoldEntriesFile(planPath: string, options: PlanScaffoldFileOptions): Promise<PlanScaffoldEntriesReport> {
  const { path, plan, hash } = await approvedPlan(planPath, options, ENTRIES)
  const root = options.appRoot
  const derivation = derivePlanTasks(plan)
  const found = findPlanStep(derivation, options.step)
  const owned = found ? planScaffoldEntries(plan, found.step) : undefined
  if (!found || !owned || owned.providers.length + owned.env.length + owned.config.length === 0) {
    refuse([`${options.step} is ${found ? `a ${found.step.kind} step that owns no added provider, env key or config entry` : 'no step of the plan'}: ${describeEntrySteps(plan, derivation)}`], ENTRIES)
  }
  await requireMark(root, path, planPath, options.step, ENTRIES)

  const work = await planScaffoldEntriesWork(root, plan, found.step)
  if (work.providers.length === 0 && work.env.length === 0) {
    refuse([`Nothing left to write for ${found.step.id}:`, ...work.left.map((entry) => `  ${entry.id}: ${entry.reason}.`)], ENTRIES)
  }
  const { files, env, entry } = work.composed
  const registration: ProviderRegistration = entry === null ? { entry: null, refusals: [] } : { entry: entry.file, content: entry.content, refusals: [] }

  // The providers first and the entry last, since it imports them.
  const written: string[] = []
  const created: string[] = []
  let writing: string | undefined
  try {
    for (const file of files) {
      writing = file.path
      for (const createdPath of await writeScaffoldFiles([file], { cwd: root })) {
        const relative = toPosixRelative(root, createdPath)
        written.push(relative)
        created.push(relative)
      }
    }
    if (env) {
      writing = env.file
      await writeFileAtomic(resolve(root, env.file), env.content)
      written.push(env.file)
      if (env.example.keys.length > 0) {
        writing = env.example.file
        await writeFileAtomic(resolve(root, env.example.file), env.example.content)
        written.push(env.example.file)
      }
    }
    if (registration.entry !== null) {
      writing = registration.entry
      await writeFileAtomic(resolve(root, registration.entry), registration.content)
      written.push(registration.entry)
    }
  } catch (error) {
    if (written.length === 0) throw error
    throw new CliError(
      `plan:scaffold stopped part way through the entries of ${found.step.id}: ${error instanceof Error ? error.message : String(error)}\n`
        + `Already written: ${written.join(', ')}.${entriesFailedWrite(writing, written, registration, files)}\n`
        + 'Fix the cause, restore them (git checkout / git clean on those paths), and run plan:scaffold --entries again.',
    )
  }

  return {
    reportVersion: PLAN_SCAFFOLD_REPORT_VERSION,
    plan: { file: basename(path), title: plan.title, hash },
    step: found.step.id,
    created,
    declared: env ? { file: env.file, keys: env.keys, example: { file: env.example.file, keys: env.example.keys } } : null,
    registered: { file: registration.entry, providers: work.providers.map((provider) => provider.className) },
    left: work.left,
  }
}

/** What the write that threw left behind: a provider is written with `wx`, the env files and the entry atomically. */
function entriesFailedWrite(writing: string | undefined, written: readonly string[], registration: ProviderRegistration, files: ReadonlyArray<{ path: string }>): string {
  if (!writing || written.includes(writing)) return ''
  if (files.some((file) => file.path === writing)) {
    return ` ${writing} may be left behind, possibly empty: delete it, since a re-run leaves a provider file that exists unregistered.`
  }
  if (writing === registration.entry) return failedWrite(writing, written, registration, files.map((file) => basename(file.path, '.ts')))
  return ` ${writing} was left unchanged.`
}

function describeEntrySteps(plan: PlanDraft, derivation: PlanTaskDerivation): string {
  const steps = listPlanSteps(derivation).filter(({ step }) => {
    const owned = planScaffoldEntries(plan, step)
    return owned.providers.length + owned.env.length + owned.config.length > 0
  })
  if (steps.length === 0) return 'the plan adds no provider, env key or config entry.'
  return `--entries runs from the http step owning them: ${steps.map(({ step }) => step.id).join(', ')}.`
}

export function formatPlanScaffoldEntries(report: PlanScaffoldEntriesReport, planArgument: string): string {
  const lines = [`${report.plan.title} (${report.plan.file}): wrote the entries of ${report.step}`, '']
  if (report.created.length > 0) lines.push('Created:', ...report.created.map((file) => `  ${file}`))
  if (report.registered.providers.length > 0) lines.push(`Registered in ${report.registered.file}: ${report.registered.providers.join(', ')}`)
  if (report.declared) {
    lines.push(`Declared in ${report.declared.file}: ${report.declared.keys.join(', ')}`)
    if (report.declared.example.keys.length > 0) lines.push(`Listed in ${report.declared.example.file}: ${report.declared.example.keys.join(', ')}`)
  }
  if (report.left.length > 0) {
    lines.push('', 'Left as they are:')
    lines.push(...report.left.map((entry) => `  ${entry.id} (${entry.section}): ${entry.reason}`))
  }
  if (report.registered.providers.length > 0) {
    lines.push('', 'Each provider is an empty shell that plan:status already reads as wired: write its register() and boot().')
  }
  lines.push('', `Next: finish the step, then bunx guren plan:verify ${planArgument} --step ${report.step}, and commit once it is verified.`)
  return lines.join('\n')
}

export interface PlanScaffoldMountReport {
  reportVersion: typeof PLAN_SCAFFOLD_REPORT_VERSION
  plan: { file: string; title: string; hash: string }
  step: string
  /** The routes file the scaffold step wrote, the registrar it exports, and the entry registrar that now calls it first. */
  mounted: { file: string; registrar: string; entry: string }
}

/**
 * `plan:scaffold --mount` from the http step (D3): one `wireRouteRegistrar()` call, composed as
 * `composeRouteRegistrarCall()` so every refusal comes first, and the entry written atomically.
 * Mounted is `guren check`'s own reach from the entry, so a file another routes file calls is refused.
 */
export async function planScaffoldMountFile(planPath: string, options: PlanScaffoldFileOptions): Promise<PlanScaffoldMountReport> {
  const { path, plan, hash } = await approvedPlan(planPath, options, MOUNT)
  const root = options.appRoot
  if (await isApiOnly(root)) refuseMount([API_ONLY])
  const derivation = derivePlanTasks(plan)
  const found = findPlanStep(derivation, options.step)
  const mounts = planScaffoldMounts(plan, derivation)
  const mount = mounts.find((candidate) => candidate.httpStep === options.step)
  if (!found || !mount) {
    refuseMount([`${options.step} is ${found ? `a ${found.step.kind} step` : 'no step of the plan'} that mounts no routes file: ${describeMounts(mounts)}`])
  }
  await requireMark(root, path, planPath, options.step, MOUNT)

  const content = await readIfExists(root, mount.path)
  if (content === null) {
    refuseMount([`Nothing to mount: ${mount.path} does not exist. plan:scaffold ${planPath} --step ${mount.scaffoldStep} writes it.`])
  }
  const parsed = parseSourceFile(content, mount.path)
  const exported = parsed ? exportedNames(parsed, 'anywhere') : null
  if (!exported?.includes(mount.registrar)) {
    refuseMount([`${mount.path} ${parsed ? `no longer exports ${mount.registrar}` : 'does not parse'}, which --mount calls. Restore it (git checkout ${mount.path}) or mount it by hand.`])
  }
  const entry = await resolveRoutesEntry(root)
  if (entry === null) refuseMount([`This application has no routes entry (routes/web.ts) to call ${mount.registrar} from.`])

  if (await isRoutesFileMounted(root, mount.path)) refuseMount([`${mount.path} is already mounted: ${entry} reaches ${mount.registrar}.`])
  const entryContent = await readFile(resolve(root, entry), 'utf8')
  const entryAst = parseSourceFile(entryContent, entry)
  if (entryAst && topLevelBindings(entryAst).has(mount.registrar)) {
    refuseMount([`${entry} already declares or imports ${mount.registrar}, so the call --mount adds would not reach ${mount.path}. Mount it by hand under an alias.`])
  }
  const composed = composeRouteRegistrarCall(entryContent, entry, mount.registrar, `import { ${mount.registrar} } from '${importSpecifier(entry, mount.path)}'`)
  if (composed.content === undefined) refuseMount([`${mount.registrar} cannot be called from ${entry}: ${composed.reason}.`])

  await writeFileAtomic(resolve(root, entry), composed.content)
  return {
    reportVersion: PLAN_SCAFFOLD_REPORT_VERSION,
    plan: { file: basename(path), title: plan.title, hash },
    step: options.step,
    mounted: { file: mount.path, registrar: mount.registrar, entry },
  }
}

/** Names a module's top-level scope binds: an import, a function, a class or a variable of the same name shadows the one `--mount` imports. */
function topLevelBindings(ast: File): Set<string> {
  const names = new Set<string>()
  for (const node of ast.program.body) {
    const declaration = node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration' ? node.declaration : node
    if (declaration?.type === 'ImportDeclaration') for (const specifier of declaration.specifiers) names.add(specifier.local.name)
    else if ((declaration?.type === 'FunctionDeclaration' || declaration?.type === 'ClassDeclaration') && declaration.id) names.add(declaration.id.name)
    else if (declaration?.type === 'VariableDeclaration') {
      for (const declarator of declaration.declarations) addPatternNames(declarator.id, names)
    }
  }
  return names
}

/** The names a declaration's pattern binds, destructured ones included. */
function addPatternNames(pattern: Node | null, names: Set<string>): void {
  if (pattern?.type === 'Identifier') names.add(pattern.name)
  else if (pattern?.type === 'AssignmentPattern') addPatternNames(pattern.left, names)
  else if (pattern?.type === 'RestElement') addPatternNames(pattern.argument, names)
  else if (pattern?.type === 'ArrayPattern') for (const element of pattern.elements) addPatternNames(element, names)
  else if (pattern?.type === 'ObjectPattern') {
    for (const property of pattern.properties) addPatternNames(property.type === 'RestElement' ? property : property.value, names)
  }
}

function judgedLater(plan: Plan, derivation: PlanTaskDerivation, omitted: PlanScaffoldOutput['omitted']): PlanScaffoldStepReport['omitted'] {
  const later = planLaterRelationships(plan, derivation)
  return omitted.map((entry) => {
    const found = later.find((candidate) => candidate.model.id === entry.model && candidate.relationship.name === entry.relationship)
    return found ? { ...entry, judgedAt: found.stepId } : entry
  })
}

function unmountedRoutes(plan: Plan, derivation: PlanTaskDerivation, stepId: string, created: readonly string[]): PlanScaffoldStepReport['unmounted'] {
  const mount = planScaffoldMounts(plan, derivation).find((candidate) => candidate.scaffoldStep === stepId)
  return mount && created.includes(mount.path) ? { file: mount.path, registrar: mount.registrar, step: mount.httpStep } : null
}

function describeMounts(mounts: readonly PlanScaffoldMount[]): string {
  if (mounts.length === 0) return 'the plan’s scaffold steps write no routes file.'
  return `--mount runs from the http step holding a scaffolded routes file: ${mounts.map((mount) => `${mount.httpStep} (${mount.path})`).join(', ')}.`
}

export function formatPlanScaffoldMount(report: PlanScaffoldMountReport, planArgument: string): string {
  const { file, registrar, entry } = report.mounted
  return [
    `${report.plan.title} (${report.plan.file}): mounted ${file} for ${report.step}`,
    '',
    `${entry} now calls ${registrar}() first, so its routes are registered.`,
    'The controller actions still answer 501: write their bodies and responses, then run',
    `  bunx guren plan:verify ${planArgument} --step ${report.step}, and commit once it is verified.`,
  ].join('\n')
}
