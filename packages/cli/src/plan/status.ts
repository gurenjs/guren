/**
 * The status of a plan against the code (RFC 0030 §6), as one pure function of the plan
 * and the application state. It reads no file and runs nothing: `verified` and `waived`
 * belong to `plan:verify` and `plan:waive`, which upgrade a result from here.
 * A planned property is compared only as finely as its reader reads it. One with no
 * reader is `unknown`, which never counts towards `present` and never satisfies a `drop`.
 */

import { CONTRACT_SEGMENTS } from '../contract-segments'
import { ENV_SCHEMA_FILE } from '../app-env'
import { CONFIG_DIR, PROVIDERS_DIR, ROUTES_DIR } from '../discovery'
import { planEnvEntry, plannedEnvSignature } from '../env-declarations'
import { envEntrySchemaSource } from '../plugin-env'
import type { SchemaColumnDefault, SchemaConstraint } from '../schema-parser'
import type { RuntimeSchemaColumn, SourcedSchemaTable } from '../schema-runtime'
import type {
  PlanAppActionDetail,
  PlanAppClassDetail,
  PlanAppDetail,
  PlanAppEntryLists,
  PlanAppMount,
  PlanAppMounts,
  PlanAppPolicyDetail,
  PlanAppRouteDetail,
  PlanAppSideEffectDetail,
  PlanAppValidatorDetail,
} from './app-detail'
import { isUnreadable, scopeName, type PlanAppNames, type PlanAppState, type PlanAppUnreadable } from './app-state'
import { sameReading } from './approvals'
import { resourceFieldProperties, validatorFieldProperties } from './field-status'
import { differ, existenceMatch, match, unknown, type PlanPropertyStatus, type PlanPropertyVerdict } from './property-status'
import { behaviourCanReach } from './reach'
import { readTriggers, type TriggerReading } from './trigger-status'
import { registeredFor, type FlowClass } from '../event-flow-match'
import {
  listPlanAlterIds,
  type PlanAction,
  type PlanChange,
  type PlanColumn,
  type PlanCommand,
  type PlanConfig,
  type PlanController,
  type PlanDraft,
  type PlanEnv,
  type PlanElementSection,
  type PlanModel,
  type PlanNavigation,
  type PlanPolicy,
  type PlanProvider,
  type PlanResource,
  type PlanRoute,
  type PlanSideEffect,
  type PlanView,
} from './schema'
import { NAVIGATION_CONFIG_FILE, type NavigationFileEntry } from '../navigation-file'
import { CONSOLE_ENTRY, unnamedCommandReason } from '../console-commands'
import { commandClassFile } from '../console-name'
import { consoleCommandTargets, navigationRouteName } from './app-targets'
import { readPlanConsoleCommand } from './console-command'
import { derivePlanTasks, planLaterRelationships, type PlanLaterRelationship, type PlanTaskDerivation } from './tasks'

/**
 * Every state of RFC 0030 §6. `plan:status` sets the ones in {@link PlanStatusState}; the overlay
 * sets `verified`, `drifted` and `accepted` (its step verified it and no behaviour can reach it,
 * which the approval accepted), and the decision log `waived`.
 */
export type PlanElementState = 'planned' | 'present' | 'wired' | 'verified' | 'accepted' | 'drifted' | 'unjudged' | 'blocked' | 'waived'

export type PlanStatusState = Exclude<PlanElementState, 'verified' | 'accepted' | 'waived'>

export const PLAN_ELEMENT_STATES = ['planned', 'present', 'wired', 'verified', 'accepted', 'drifted', 'unjudged', 'blocked', 'waived'] as const satisfies readonly PlanElementState[]

/** Whether the element leaves nothing for `plan:close` to refuse (RFC 0030 §7); an `existing` one is no part of completion. */
export function closesPlan(element: Pick<PlanElementStatus<PlanElementState>, 'change' | 'state'>): boolean {
  return element.change === 'existing' || element.state === 'verified' || element.state === 'accepted' || element.state === 'waived'
}

export type { PlanPropertyStatus, PlanPropertyVerdict } from './property-status'

/**
 * How one planned property of an `alter` read when the plan was approved (RFC 0030 §6), kept
 * on the approval beside the plan. A match counts only against a reading that was not one.
 */
export interface PlanPropertyReading {
  element: string
  /** The element's name in code then, so a revision that retargets the id finds no reading. */
  label: string
  property: string
  planned?: string
  verdict: PlanPropertyVerdict
}

/** `S` widens to {@link PlanElementState} for the result `plan:verify` layers on this one. */
export interface PlanElementStatus<S extends PlanElementState = PlanStatusState> {
  id: string
  section: PlanElementSection
  change: PlanChange['kind']
  /** The name the element has in code, e.g. `Comment`, `comments.postId`, `comments.store`. */
  label: string
  state: S
  /** Why, on `blocked` and `unjudged`. */
  reason?: string
  properties: PlanPropertyStatus[]
  notes: string[]
  /**
   * The state this element completes at before verification (RFC 0030 §6, Completion):
   * `wired` for a kind with a mount point, `present` for the rest and for a `drop`.
   */
  completesAt: 'present' | 'wired'
  /** App-relative files the readers found the element in, and those its `wired` rests on; what `plan:verify` fingerprints. Empty until it exists. */
  files: string[]
  /** Set by the verification overlay when a verified step did not lift the element: why, and the note that says so. */
  hold?: { kind: PlanVerificationHold; note: string }
}

/**
 * Why a verified step did not lift its element: it is below its completion state, nothing of it
 * was fingerprinted, a fingerprinted file changed (`expired`), or no verified behaviour reaches it.
 */
export type PlanVerificationHold = 'incomplete' | 'unfingerprinted' | 'expired' | 'unreached'

export interface PlanStatusSummary {
  /** Elements the plan changes, per state. `existing` elements are counted apart. */
  states: Record<PlanElementState, number>
  /** `unread` holds the ones whose section could not be read, which are neither found nor missing. */
  existing: { found: number; missing: string[]; unread: string[] }
  properties: Record<PlanPropertyVerdict, number>
  /** Planned, not checkable: the `unknown` properties of each element, by id. */
  notCheckable: Array<{ id: string; properties: string[] }>
}

export interface PlanStatus<S extends PlanElementState = PlanStatusState> {
  elements: PlanElementStatus<S>[]
  summary: PlanStatusSummary
}

/** Sections `plan:status` judges. Flows, tasks, behaviours and questions describe work, not code. */
export const PLAN_STATUS_SECTIONS = [
  'models',
  'columns',
  'validators',
  'controllers',
  'actions',
  'routes',
  'views',
  'resources',
  'policies',
  'sideEffects',
  'providers',
  'config',
  'env',
  'navigation',
  'commands',
] as const satisfies readonly PlanElementSection[]

type Existence = 'yes' | 'no' | { unknown: string }

interface Judgement {
  id: string
  section: PlanElementSection
  change: PlanChange
  label: string
  exists: Existence
  /** `rename` only: whether the previous name is still in the code. */
  previous?: Existence
  /** Compared only once the element exists. */
  properties?: () => PlanPropertyStatus[]
  /**
   * Absent for a kind with no mount point. `verdict` is asked only of an element that is `present`;
   * `files`, what the verdict rests on, joins the element's own so a change that unwires it expires its record.
   */
  mount?: { verdict: () => PlanAppMount; files: () => string[] }
  /** Asked only once the element exists. */
  files?: () => string[]
  /** No reader exists for this kind of element at all. */
  unjudged?: string
  /** An `alter` whose properties are what wires it: one no property could settle is held on its mount, never `unjudged`. */
  confirmsByMount?: true
  notes?: string[]
}

/**
 * Whether `plan:verify` may lift this element to `verified`: it is at the state its kind
 * completes at, or has no static signal and is verified on its behaviours alone (RFC 0030
 * §6, Completion). An `existing` element is never part of completion.
 */
export function awaitsVerification(element: PlanElementStatus<PlanElementState>): boolean {
  if (element.change === 'existing') return false
  return element.state === 'unjudged' || element.state === element.completesAt
}

/** What a route's `action` property reads while the route is registered on its prototype fixture (RFC 0040 §5). */
export const PROTOTYPE_HANDLER = 'the prototype handler'

/** An element a step creates for a later one to complete (RFC 0040 §5, a step's `creates`) is done there once it exists. */
export function createdByStep(element: PlanElementStatus<PlanElementState>): boolean {
  if (element.change === 'existing') return false
  return element.state === 'unjudged' || element.state === 'present' || element.state === 'wired'
}

/** The column `findOrFail()` looks a record up by when a binding names none (orm `Model.findOrFail`). */
const DEFAULT_LOOKUP_KEY = 'id'

function compare(property: string, planned: string, actual: string | undefined, whyUnknown: string): PlanPropertyStatus {
  if (actual === undefined) return unknown(property, planned, whyUnknown)
  return actual === planned ? match(property, planned) : differ(property, planned, actual)
}

/**
 * What an `alter`'s properties count as once set against their readings at approval, pushing onto
 * `notes` the readings a re-approval could still record in time; the identity when taking them.
 */
type AlterCredit = (judgement: Judgement, properties: PlanPropertyStatus[], notes: string[]) => PlanPropertyStatus[]

const AS_READ: AlterCredit = (_, properties) => properties

/** A match set aside by {@link creditAlter}, so `conclude` can say why nothing shows the change. */
const SET_ASIDE = new WeakMap<PlanPropertyStatus, 'held' | 'unrecorded'>()

/**
 * An alter's target existed before the plan, so a planned property it already held says nothing
 * about the change. A match counts only against a reading at approval that was a `differ` or an
 * `unknown`; any other match reads `unknown`. A difference stays one, however it read then.
 * `readings` is `undefined` where no approval stands, which the approval gate reports instead.
 */
function creditAlter(readings: readonly PlanPropertyReading[] | undefined): AlterCredit {
  return (judgement, properties, notes) => {
    const readingFor = (property: PlanPropertyStatus) => readings?.find((entry) => sameReading(entry, readingOf(judgement, property)))
    // Only a difference is worth recording late: a match read now would be recorded as one that already held.
    const unread = readings ? properties.filter((property) => property.verdict === 'differ' && !readingFor(property)).map((property) => property.property) : []
    if (unread.length > 0) {
      notes.push(`The approval recorded no reading of ${unread.join(', ')}: run guren plan:approve on the plan before changing ${unread.length === 1 ? 'it' : 'them'}, since a match with no reading from before the work does not count.`)
    }
    return properties.map((property) => {
      if (property.verdict !== 'match') return property
      const reading = readingFor(property)
      if (reading && reading.verdict !== 'match') return property
      return setAside(property, reading ? 'held' : 'unrecorded')
    })
  }
}

function setAside(property: PlanPropertyStatus, why: 'held' | 'unrecorded'): PlanPropertyStatus {
  const status: PlanPropertyStatus = {
    property: property.property,
    verdict: 'unknown',
    ...(property.planned !== undefined ? { planned: property.planned } : {}),
    reason:
      why === 'held'
        ? `it already read ${property.actual ?? property.planned} when the plan was approved, so it says nothing about the change`
        : 'no reading of it was recorded when the plan was approved, so this match cannot be told from one that already held',
  }
  SET_ASIDE.set(status, why)
  return status
}

function readingOf(element: { id: string; label: string }, property: PlanPropertyStatus): PlanPropertyReading {
  return {
    element: element.id,
    label: element.label,
    property: property.property,
    ...(property.planned !== undefined ? { planned: property.planned } : {}),
    verdict: property.verdict,
  }
}

/** `reachable`: whether a behaviour could reach the element (`behaviourCanReach()`), or only its step's run under an approval's acceptance, or a waiver, lifts it. */
function unreadableAlterReason(properties: PlanPropertyStatus[], reachable: boolean): string {
  const setAside = properties.flatMap((property) => SET_ASIDE.get(property) ?? [])
  const lift = reachable
    ? 'verify the change through a behaviour that reaches it'
    : "let its step's verified run complete it, which approving the plan accepts since no behaviour can reach it, or waive it"
  if (setAside.includes('unrecorded')) {
    return `The approval recorded no reading of the planned properties that match, so none can be told from one that already held, and a reading taken now would find them held: ${lift}.`
  }
  if (setAside.length > 0) {
    return `Every planned property that matches already held when the plan was approved, so none shows the change: state the change in a property the application did not hold, or ${lift}.`
  }
  // No property read the change (none planned, or each `unknown` with its own reason), so the acceptance path is all there is to name.
  return reachable ? 'No planned property of this change has a reader.' : `No planned property of this change has a reader: ${lift}.`
}

function conclude(judgement: Judgement, credit: AlterCredit, reachable: ReadonlySet<string>): PlanElementStatus {
  const { id, section, change, label, exists } = judgement
  const base = {
    id,
    section,
    change: change.kind,
    label,
    completesAt: change.kind !== 'drop' && judgement.mount ? ('wired' as const) : ('present' as const),
    files: exists === 'yes' ? withWiring(judgement.files?.() ?? [], judgement.mount?.files) : [],
  }
  const notes = [...(judgement.notes ?? [])]
  const done = (state: PlanStatusState, extra: Partial<PlanElementStatus> = {}): PlanElementStatus => ({
    ...base,
    state,
    properties: [],
    notes,
    ...extra,
  })

  if (judgement.unjudged) return done('unjudged', { reason: judgement.unjudged })
  if (typeof exists === 'object') return done('blocked', { reason: exists.unknown })

  if (change.kind === 'drop') return done(exists === 'yes' ? 'planned' : 'present')
  if (change.kind === 'existing') {
    if (exists === 'no') notes.push('The plan references this as existing, and it was not found.')
    return done(exists === 'yes' ? 'present' : 'planned')
  }

  if (exists === 'no') {
    if (change.kind === 'alter') notes.push('The element this alters was not found.')
    if (change.kind === 'rename' && judgement.previous === 'no') notes.push(`Neither "${change.from}" nor the new name was found.`)
    return done('planned')
  }

  const read = judgement.properties?.() ?? []
  const properties = change.kind === 'alter' ? credit(judgement, read, notes) : read
  if (change.kind === 'rename') {
    const previous = judgement.previous ?? { unknown: 'the previous name has no reader' }
    properties.unshift(
      typeof previous === 'object'
        ? unknown('previous name removed', change.from, previous.unknown)
        : previous === 'no'
          ? match('previous name removed', change.from, 'absent')
          : differ('previous name removed', change.from, 'still present'),
    )
  }

  const readable = properties.filter((property) => property.verdict !== 'unknown')
  const differing = readable.filter((property) => property.verdict === 'differ')
  const result = (state: PlanStatusState, extra: Partial<PlanElementStatus> = {}): PlanElementStatus =>
    done(state, { properties, ...extra })

  // An entry the definition is not wired for shows nothing, whatever its properties read (RFC 0040 §5).
  if (section === 'navigation' && judgement.mount && change.kind === 'alter' && readable.length === 0) {
    const mount = judgement.mount.verdict()
    if (mount !== 'mounted') {
      notes.push(`Not confirmed as wired: ${mount.unconfirmed}.`)
      return result('present')
    }
  }
  // A trigger the reader could not settle cannot complete an alter wired by its triggers.
  if (change.kind === 'alter' && readable.length === 0 && judgement.confirmsByMount && judgement.mount && properties.some((property) => property.verdict === 'unknown' && !SET_ASIDE.has(property))) {
    const mount = judgement.mount.verdict()
    if (mount !== 'mounted') {
      notes.push(`Not confirmed as wired: ${mount.unconfirmed}.`)
      return result('present')
    }
  }
  // An alter's target existed before the plan, so its existence says nothing about the change.
  if (change.kind === 'alter' && readable.length === 0) return result('unjudged', { reason: unreadableAlterReason(properties, reachable.has(id)) })
  // A mount is a reading of the element itself; with none, existence would complete what the plan stated and nothing read.
  if (properties.length > 0 && readable.length === 0 && !judgement.mount) {
    return result('unjudged', { reason: 'No planned property of this element could be read, and its existence says nothing about them.' })
  }
  if (change.kind === 'alter' && differing.length > 0 && differing.length === readable.length) return result('planned')
  const withheld = differing.filter((property) => WITHHOLDS_MOUNT.has(property))
  if (differing.length > withheld.length) return result('drifted')

  if (withheld.length > 0) {
    notes.push(`Not wired: ${withheld.map((property) => WITHHELD_NOTE.get(property) ?? unusedValidator(property)).join('; ')}.`)
    return result('present')
  }
  if (!judgement.mount) return result('present')
  const mount = judgement.mount.verdict()
  if (mount === 'mounted') return result('wired')
  notes.push(`Not confirmed as wired: ${mount.unconfirmed}.`)
  return result('present')
}

/** How a kind of element is named in a message. Both forms are spelled: deriving one gives "policie". */
interface PlanNoun {
  plural: string
  singular: string
}

const NOUNS = {
  models: { plural: 'models', singular: 'model' },
  controllers: { plural: 'controllers', singular: 'controller' },
  actions: { plural: 'controller actions', singular: 'controller' },
  validators: { plural: 'validators', singular: 'validator' },
  resources: { plural: 'resources', singular: 'resource' },
  policies: { plural: 'policies', singular: 'policy' },
  providers: { plural: 'providers', singular: 'provider' },
  config: { plural: 'config definitions', singular: 'config definition' },
  env: { plural: 'environment keys', singular: 'environment key' },
  navigation: { plural: 'navigation entries', singular: 'navigation entry' },
} as const satisfies Record<string, PlanNoun>

function inSection(section: PlanAppNames, name: string, plural: string): Existence {
  if (isUnreadable(section)) return { unknown: `the application's ${plural} could not be read (${section.unreadable})` }
  return section.some((entry) => entry.name === name) ? 'yes' : 'no'
}

/**
 * Whether the application holds this name, in the app root the plan puts it in:
 * `modules/<name>`, or the project root when the plan states none. `entries` is what
 * the detail scan found under that name, `undefined` meaning no reader says where any
 * of it came from — which is unknown whichever root the plan names, since a match
 * either way would be a guess.
 */
function existsInScope<T extends { module: string | null }>(
  names: PlanAppNames,
  name: string,
  noun: PlanNoun,
  declared: string | undefined,
  entries: T[] | PlanAppUnreadable | undefined,
  matches: (entry: T) => boolean,
): Existence {
  const found = inSection(names, name, noun.plural)
  if (found !== 'yes') return found
  if (entries === undefined || isUnreadable(entries)) return { unknown: `nothing reads which app root each ${noun.singular} sits in` }
  return entries.some((entry) => matches(entry) && entry.module === (declared ?? null)) ? 'yes' : 'no'
}

/** The discovered class matching a name in the plan's app root. */
function findClass<T extends { className: string; module: string | null }>(classes: ReadonlyArray<T> | undefined, name: string, module: string | undefined): T | undefined {
  return classes?.find((entry) => entry.className === name && entry.module === (module ?? null))
}

const NO_MOUNT_FILES: PlanAppMounts['files'] = { entry: [], descriptors: {} }

function unique(values: Iterable<string>): string[] {
  return [...new Set(values)]
}

/** An element no reader found a file of stays unfingerprinted: wiring alone never lifts one. */
function withWiring(own: string[], wiring: (() => string[]) | undefined): string[] {
  return own.length === 0 || !wiring ? own : unique([...own, ...wiring()])
}

/** The file of the discovered class matching a name in the plan's app root, as a list for `files`. */
function classFiles(
  classes: ReadonlyArray<{ className: string; module: string | null; file: string }> | undefined,
  name: string,
  module: string | undefined,
): string[] {
  const found = findClass(classes, name, module)
  return found ? [found.file] : []
}

/**
 * Why a table name the plan's own app root does not declare is no answer either way:
 * every root's schema is re-exported from one `db/schema.ts`, so the table another root
 * declares may well be this one.
 */
function tableElsewhere(name: string, module: string | undefined): string {
  return `no table named "${name}" is declared in ${scopeName(module)}, and another app root declares one`
}

function tableUnread(table: SourcedSchemaTable | PlanAppUnreadable | undefined): table is PlanAppUnreadable {
  return table !== undefined && 'unreadable' in table
}

function previousOf(change: PlanChange, lookup: (name: string) => Existence): Existence | undefined {
  return change.kind === 'rename' ? lookup(change.from) : undefined
}

/** A `differ` that holds its element at `present` instead of drifting it: a use the code does not make yet. */
const WITHHOLDS_MOUNT = new WeakSet<PlanPropertyStatus>()
/** What the "Not wired" note says of a withheld property; a validator's is {@link unusedValidator}'s. */
const WITHHELD_NOTE = new WeakMap<PlanPropertyStatus, string>()

function withholding(property: PlanPropertyStatus, note?: string): PlanPropertyStatus {
  WITHHOLDS_MOUNT.add(property)
  if (note !== undefined) WITHHELD_NOTE.set(property, note)
  return property
}

const NO_VALIDATE_CALL = 'no validate call'

function unusedValidator(property: PlanPropertyStatus): string {
  const head = `${property.property} ${property.planned} is not used`
  if (property.actual === NO_VALIDATE_CALL) return `${head} (the body calls no validate method, and no route contract holds it)`
  // The scan names a member chain as written, never the export it evaluates to.
  const chain = property.actual?.split(', ').find((name) => name.includes('.'))
  if (chain) return `${head} (the body validates with ${property.actual}; ${chain} cannot be read as an export, so validate with ${property.planned} by name or hold it in the route contract)`
  return `${head} (the body validates with ${property.actual})`
}

/**
 * Whether a registered route to an action holds `symbol` as a contract schema. Any segment
 * counts: `contractSchemas` does not say which, so a `query` contract satisfies a planned `body`.
 */
function contractHolds(route: PlanAppRouteDetail, symbol: string): boolean {
  return route.contractSchemas.includes(symbol)
}

const NO_DETAIL: PlanAppUnreadable = { unreadable: 'the application state was loaded without detail' }

/**
 * `readings` are what the approval of the plan's current hash recorded: `[]` for an approval that
 * recorded none, absent where none stands. A match with no reading never counts towards an
 * `alter`'s completion.
 */
export function judgePlan(plan: PlanDraft, app: PlanAppState, readings?: readonly PlanPropertyReading[], derivation?: PlanTaskDerivation): PlanStatus {
  return judgeWith(plan, app, creditAlter(readings), derivation)
}

/**
 * How every planned property of the plan's `alter`s reads now, which `plan:approve` records. An
 * element whose properties were never compared (not found, blocked, no reader) records nothing,
 * and so does a state loaded without detail: a blind `unknown` would later credit any match.
 */
export function readAlterProperties(plan: PlanDraft, app: PlanAppState): PlanPropertyReading[] {
  if (!app.detail) return []
  return judgeWith(plan, app, AS_READ)
    .elements.filter((element) => element.change === 'alter')
    .flatMap((element) => element.properties.map((property) => readingOf(element, property)))
}

/** Whether the plan alters anything: its properties are read through the detail, which imports db/schema.ts and the validators. */
export function planHasAlter(plan: PlanDraft): boolean {
  return listPlanAlterIds(plan).length > 0
}

/** `derivation` orders the relationships a later task completes; the caller's, where it has one. */
function judgeWith(plan: PlanDraft, app: PlanAppState, credit: AlterCredit, derivation = derivePlanTasks(plan)): PlanStatus {
  const context = new StatusContext(plan, app, credit, planLaterRelationships(plan, derivation))
  const elements: PlanElementStatus[] = [
    ...plan.models.flatMap((model) => [context.model(model), ...model.columns.map((column) => context.column(model, column))]),
    ...plan.validators.map((validator) => context.validator(validator)),
    ...plan.controllers.flatMap((controller) => [
      context.controller(controller),
      ...controller.actions.map((action) => context.action(controller, action)),
    ]),
    ...plan.routes.map((route) => context.route(route)),
    ...plan.views.map((view) => context.view(view)),
    ...plan.resources.map((resource) => context.resource(resource)),
    ...plan.policies.map((policy) => context.policy(policy)),
    ...plan.sideEffects.map((effect) => context.sideEffect(effect)),
    ...(plan.providers ?? []).map((provider) => context.provider(provider)),
    ...(plan.config ?? []).map((entry) => context.config(entry)),
    ...(plan.env ?? []).map((entry) => context.env(entry)),
    ...(plan.navigation ?? []).map((entry) => context.navigation(entry)),
    ...plan.commands.map((command) => context.command(command)),
  ]
  return { elements, summary: summarize(elements) }
}

export function summarize(elements: ReadonlyArray<PlanElementStatus<PlanElementState>>): PlanStatusSummary {
  const states = Object.fromEntries(PLAN_ELEMENT_STATES.map((state) => [state, 0])) as Record<PlanElementState, number>
  const properties: Record<PlanPropertyVerdict, number> = { match: 0, differ: 0, unknown: 0 }
  const existing = { found: 0, missing: [] as string[], unread: [] as string[] }
  const notCheckable: PlanStatusSummary['notCheckable'] = []

  for (const element of elements) {
    if (element.change === 'existing') {
      if (element.state === 'planned') existing.missing.push(element.id)
      else if (element.state === 'present') existing.found += 1
      else existing.unread.push(element.id)
      continue
    }
    states[element.state] += 1
    for (const property of element.properties) properties[property.verdict] += 1
    const unknowns = element.properties.filter((property) => property.verdict === 'unknown').map((property) => property.property)
    if (unknowns.length > 0) notCheckable.push({ id: element.id, properties: unknowns })
  }
  return { states, existing, properties, notCheckable }
}

const TEXTUAL = ['text', 'varchar', 'char', 'tinytext', 'mediumtext', 'longtext']
const INTEGRAL = ['integer', 'int', 'serial', 'bigint', 'bigserial', 'smallint', 'smallserial', 'mediumint', 'tinyint']

/**
 * The drizzle builders each abstract column type projects onto, and the ones that may
 * carry it under a `mode` option no reader reports (SQLite keeps booleans, dates and
 * JSON in `integer` and `text`). An ambiguous builder is `unknown`, never a match.
 */
const COLUMN_TYPE_BUILDERS: Record<PlanColumn['type'], { accepts: string[]; ambiguous: string[] }> = {
  string: { accepts: TEXTUAL, ambiguous: [] },
  text: { accepts: TEXTUAL, ambiguous: [] },
  integer: { accepts: INTEGRAL, ambiguous: [] },
  number: { accepts: ['real', 'double', 'doublePrecision', 'float', ...INTEGRAL], ambiguous: ['numeric', 'decimal'] },
  decimal: { accepts: ['numeric', 'decimal'], ambiguous: [] },
  boolean: { accepts: ['boolean'], ambiguous: ['integer', 'int', 'tinyint'] },
  date: { accepts: ['date'], ambiguous: ['integer', 'text', 'timestamp', 'datetime'] },
  datetime: { accepts: ['timestamp', 'datetime'], ambiguous: ['integer', 'text'] },
  json: { accepts: ['json', 'jsonb'], ambiguous: ['text'] },
  uuid: { accepts: ['uuid'], ambiguous: [...TEXTUAL, 'binary'] },
}

/** `timestamp with time zone` → `timestamp`, `double precision` → `double`, `numeric(10, 2)` → `numeric`. */
function builderOf(column: RuntimeSchemaColumn): string | undefined {
  if (column.type && !column.opaqueBuilder) return column.type
  return column.sqlType?.toLowerCase().match(/^[a-z]+/)?.[0]
}

function defaultText(value: SchemaColumnDefault): string | undefined {
  if (value.kind === 'now') return 'now()'
  return 'text' in value ? value.text : undefined
}

function normalizeDefault(text: string): string {
  const bare = text.trim().replace(/^(['"`])(.*)\1$/s, '$2').replace(/\s+/g, '').toLowerCase()
  return bare === 'current_timestamp' || bare === 'current_timestamp()' ? 'now()' : bare
}

function sameColumns(constraint: SchemaConstraint, columns: ReadonlyArray<string>): boolean {
  return !constraint.opaqueColumns && constraint.columns.length === columns.length && columns.every((column, index) => constraint.columns[index] === column)
}

/** Whether a table carries an index over exactly `columns`; `undefined` when its constraints are not all visible. */
function hasIndex(table: SourcedSchemaTable, columns: ReadonlyArray<string>, kinds: ReadonlyArray<SchemaConstraint['kind']>): boolean | undefined {
  if (table.constraints.some((constraint) => kinds.includes(constraint.kind) && sameColumns(constraint, columns))) return true
  const hidden = table.opaqueConstraints || table.constraints.some((constraint) => kinds.includes(constraint.kind) && constraint.opaqueColumns)
  return hidden ? undefined : false
}

/** A `where` as one comparable text, its fields in code-unit order; an empty one still hides the entry from a guest. */
function whereKey(where: Record<string, unknown> | undefined): string {
  if (where === undefined) return 'none'
  return JSON.stringify(Object.keys(where).sort().map((field) => [field, where[field]]))
}

const CONSTRAINTS_HIDDEN = "the table's constraints are built where the static reader cannot follow"

class StatusContext {
  private readonly detail: PlanAppDetail | undefined
  private readonly modelsById: Map<string, PlanModel>
  private readonly actionKeys: Map<string, string>
  private readonly viewsById: Map<string, PlanView>
  private readonly namesById: Map<string, string>
  private readonly reachable: ReadonlySet<string>
  /** The commands a behaviour runs whose call reads, in the project root: the ones a reader can find. */
  private readonly runByBehaviour: ReadonlySet<string>
  /** Relationships a later task completes, by the relationship, then by the id of the model they are judged with. */
  private readonly deferred: Map<PlanModel['relationships'][number], PlanLaterRelationship>
  private readonly inbound = new Map<string, PlanLaterRelationship[]>()

  constructor(
    private readonly plan: PlanDraft,
    private readonly app: PlanAppState,
    private readonly credit: AlterCredit,
    later: readonly PlanLaterRelationship[],
  ) {
    this.reachable = behaviourCanReach(plan)
    this.runByBehaviour = new Set(consoleCommandTargets(plan).map((target) => target.id))
    this.detail = app.detail
    this.modelsById = new Map(plan.models.map((model) => [model.id, model]))
    this.actionKeys = new Map(
      plan.controllers.flatMap((controller) => controller.actions.map((action) => [action.id, `${controller.className}.${action.name}`] as const)),
    )
    this.viewsById = new Map(plan.views.map((view) => [view.id, view]))
    this.namesById = new Map([...plan.validators, ...plan.resources, ...plan.policies].map((element) => [element.id, element.name]))
    this.deferred = new Map(later.map((entry) => [entry.relationship, entry]))
    for (const entry of later) {
      const bucket = this.inbound.get(entry.judgedWith.id)
      if (bucket) bucket.push(entry)
      else this.inbound.set(entry.judgedWith.id, [entry])
    }
  }

  private conclude(judgement: Judgement): PlanElementStatus {
    return conclude(judgement, this.credit, this.reachable)
  }

  /**
   * A command a behaviour runs is found by the class its `make:command` call writes (RFC 0046 §3):
   * present once that class registers the planned name, wired once `src/console.ts` registers the
   * class. Both files are fingerprinted, or a record would outlive the command's deletion.
   */
  command(command: PlanCommand): PlanElementStatus {
    const base = { id: command.id, section: 'commands' as const, change: { kind: 'add' as const }, label: command.command }
    const call = this.runByBehaviour.has(command.id) ? readPlanConsoleCommand(command.command) : undefined
    if (call === undefined || 'unread' in call) return this.conclude({ ...base, exists: 'no', unjudged: 'Nothing reads whether a command has been run.' })

    const reading = this.detail ? (this.detail.consoleCommands ?? { unreadable: 'the console commands were not read' }) : NO_DETAIL
    if ('unreadable' in reading) return this.conclude({ ...base, exists: { unknown: reading.unreadable } })
    const file = commandClassFile(call.className)
    if (reading.unparsed.includes(file)) return this.conclude({ ...base, exists: { unknown: `${file} does not parse` } })
    const found = reading.commands.find((candidate) => candidate.module === null && candidate.file === file && candidate.className === call.className)
    const unregistered = (): string => {
      if (reading.entry === 'absent') return `the application has no ${CONSOLE_ENTRY}`
      return reading.entry === 'unparsed' ? `${CONSOLE_ENTRY} does not parse` : `${CONSOLE_ENTRY} does not import ${call.className} from ${file} and use it`
    }
    // A signature that is no literal may register any name, the planned one included.
    if (found && found.name === undefined) return this.conclude({ ...base, exists: { unknown: unnamedCommandReason(found) } })
    const registers = found?.name ?? call.name
    return this.conclude({
      ...base,
      exists: found ? 'yes' : 'no',
      // The generator writes the name, so it shows the call was run and nothing of what the command does.
      properties: () => [registers === call.name ? existenceMatch('signature', call.name) : differ('signature', call.name, registers)],
      mount: { verdict: () => (found?.registered === true ? 'mounted' : { unconfirmed: unregistered() }), files: () => (reading.entry === 'absent' ? [] : [CONSOLE_ENTRY]) },
      files: () => [file],
    })
  }

  private section<K extends 'routes' | 'tables' | 'models' | 'actions' | 'controllers' | 'pages' | 'validators'>(key: K): PlanAppDetail[K] | PlanAppUnreadable {
    return this.detail ? this.detail[key] : NO_DETAIL
  }

  /**
   * An element a discovered class satisfies: found by name in the plan's app root, fingerprinted
   * by the class's file. `properties` and `mount` are asked of the class found, as `conclude()` asks.
   */
  private named<T extends PlanAppClassDetail>(
    section: PlanElementSection,
    element: { id: string; change: PlanChange; name: string; module?: string },
    names: PlanAppNames,
    noun: PlanNoun,
    classes: T[] | PlanAppUnreadable | undefined,
    judge: { properties?: (found: T | undefined) => PlanPropertyStatus[]; mount?: { verdict: (found: T) => PlanAppMount; files: (found: T) => string[] }; confirmsByMount?: true },
  ): PlanElementStatus {
    const { properties, mount, confirmsByMount } = judge
    // A scan that could not read the directory is no answer, whatever the section's names say.
    const judged = classes !== undefined && isUnreadable(classes) ? classes : names
    const readable = classes === undefined || isUnreadable(classes) ? undefined : classes
    const find = (name: string): Existence =>
      existsInScope(judged, name, noun, element.module, readable, (entry) => entry.className === name)
    const found = (): T | undefined => findClass(readable, element.name, element.module)
    return this.conclude({
      id: element.id,
      section,
      change: element.change,
      label: element.name,
      exists: find(element.name),
      previous: previousOf(element.change, find),
      properties: properties && (() => properties(found())),
      mount: mount && { verdict: () => mount.verdict(found()!), files: () => mount.files(found()!) },
      files: () => classFiles(readable, element.name, element.module),
      ...(confirmsByMount ? { confirmsByMount } : {}),
    })
  }

  /** A resource's fields are read off the payload `guren codegen` reads. */
  resource(resource: PlanResource): PlanElementStatus {
    const payloads = this.detail?.resourcePayloads ?? NO_DETAIL
    const payload = isUnreadable(payloads)
      ? { unreadable: `the resources could not be read for their payload (${payloads.unreadable})` }
      : (findClass(payloads, resource.name, resource.module)?.payload ?? { unreadable: 'guren codegen does not discover the class as a resource' })
    return this.named('resources', resource, this.app.resources, NOUNS.resources, this.detail?.resources, {
      properties: () => resourceFieldProperties(resource.fields, payload),
    })
  }

  /**
   * The table the model binds, looked up in the app root the plan puts the model in.
   * Another root's may be the same SQL table, which is why that answers nothing rather
   * than matching: judging columns against it is how a model nobody wrote reads as written.
   */
  private tableOf(model: PlanModel): SourcedSchemaTable | undefined | PlanAppUnreadable {
    const tables = this.section('tables')
    if (isUnreadable(tables)) return tables
    const scope = tables.filter((table) => table.module === (model.module ?? null))
    const byName = (within: ReadonlyArray<SourcedSchemaTable>, name: string): SourcedSchemaTable | undefined =>
      within.find((table) => table.tableName === name) ?? within.find((table) => table.tableName === undefined && table.identifier === name)
    const find = (within: ReadonlyArray<SourcedSchemaTable>): SourcedSchemaTable | undefined =>
      byName(within, model.table) ?? (model.tableRenamedFrom ? byName(within, model.tableRenamedFrom) : undefined)

    const found = find(scope)
    if (found || !find(tables)) return found
    return { unreadable: tableElsewhere(model.table, model.module) }
  }

  /** A file named after the class that yielded no model is a class this cannot call absent. */
  private modelExistence(name: string, module: string | undefined): Existence {
    const found = existsInScope(this.app.models, name, NOUNS.models, module, this.section('models'), (entry) => entry.className === name)
    // `no` also covers a class only another app root declares, and an unparsed file
    // carries no root, so such a file makes that answer unknown too.
    const unparsed = this.detail?.unparsedModelFiles.find((file) => file.replace(/^.*\//, '').replace(/\.[^.]+$/, '') === name)
    if (found === 'no' && unparsed) return { unknown: `${unparsed} exists and no model class could be read from it` }
    return found
  }

  model(model: PlanModel): PlanElementStatus {
    const deferred = model.relationships.flatMap((relationship) => this.deferred.get(relationship) ?? [])
    return this.conclude({
      id: model.id,
      section: 'models',
      change: model.change,
      label: model.name,
      exists: this.modelExistence(model.name, model.module),
      previous: previousOf(model.change, (from) => this.modelExistence(from, model.module)),
      properties: () => this.modelProperties(model),
      // The declaring models' files hold the relationships judged here, so a change to one expires the record.
      files: () => {
        const models = this.section('models')
        const classes = isUnreadable(models) ? undefined : models
        const declaring = (this.inbound.get(model.id) ?? []).flatMap((later) => classFiles(classes, later.model.name, later.model.module))
        return unique([...classFiles(classes, model.name, model.module), ...declaring])
      },
      notes: deferred.map(
        (later) => `Relationship ${later.relationship.name} waits on work a later task does: it is judged with ${later.judgedWith.id}, in ${later.stepId}.`,
      ),
    })
  }

  private modelProperties(model: PlanModel): PlanPropertyStatus[] {
    const properties: PlanPropertyStatus[] = []
    const models = this.section('models')
    const tables = this.section('tables')
    const classes = isUnreadable(models) ? undefined : models
    const actual = findClass(classes, model.name, model.module)
    const whyNoModel = isUnreadable(models) ? `the models could not be read (${models.unreadable})` : 'the model class did not parse'

    if (model.change.kind !== 'alter' || model.tableRenamedFrom) {
      const bound = actual?.table && !isUnreadable(tables) ? tables.find((table) => table.identifier === actual.table && table.module === actual.module) : undefined
      const boundName = bound ? (bound.tableName ?? bound.identifier) : undefined
      properties.push(compare('table', model.table, boundName, isUnreadable(tables) ? `the schema could not be read (${tables.unreadable})` : 'the table the class binds was not found in the schema'))
    }
    if (model.tableRenamedFrom && !isUnreadable(tables)) {
      const named = (within: ReadonlyArray<SourcedSchemaTable>): boolean =>
        within.some((table) => (table.tableName ?? table.identifier) === model.tableRenamedFrom)
      const property = 'previous table removed'
      const scope = tables.filter((table) => table.module === (model.module ?? null))
      // Scoped like the table the model binds, and hedged for the same reason.
      if (named(scope)) properties.push(differ(property, model.tableRenamedFrom, 'still present'))
      else if (named(tables)) properties.push(unknown(property, model.tableRenamedFrom, tableElsewhere(model.tableRenamedFrom, model.module)))
      else properties.push(match(property, model.tableRenamedFrom, 'absent'))
    }

    for (const relationship of model.relationships) {
      if (!this.deferred.has(relationship)) properties.push(...this.relationshipProperties(`relationship ${relationship.name}`, relationship, actual, whyNoModel))
    }
    for (const later of this.inbound.get(model.id) ?? []) {
      const declaring = findClass(classes, later.model.name, later.model.module)
      const whyNoDeclaring = classes ? `the model class ${later.model.name} declaring it was not found or did not parse` : whyNoModel
      // A module's model is prefixed, since approval readings are keyed on the property name.
      const owner = later.model.module ? `${later.model.module}/${later.model.name}` : later.model.name
      properties.push(...this.relationshipProperties(`relationship ${owner}.${later.relationship.name}`, later.relationship, declaring, whyNoDeclaring))
    }

    for (const name of model.fillable) {
      const property = `fillable ${name}`
      if (!actual || actual.fillable === 'unreadable') properties.push(unknown(property, 'listed', actual ? 'fillable is not a literal array' : whyNoModel))
      else properties.push(actual.fillable?.includes(name) ? match(property, 'listed') : differ(property, 'listed', 'not listed'))
    }

    const table = this.tableOf(model)
    for (const index of model.indexes) {
      const property = `${index.unique ? 'unique index' : 'index'} (${index.columns.join(', ')})`
      if (!table || tableUnread(table)) {
        properties.push(unknown(property, 'declared', table ? `the table could not be resolved (${table.unreadable})` : 'the table was not found in the schema'))
        continue
      }
      const found = hasIndex(table, index.columns, index.unique ? ['uniqueIndex', 'unique'] : ['index'])
      properties.push(found === undefined ? unknown(property, 'declared', CONSTRAINTS_HIDDEN) : found ? match(property, 'declared') : differ(property, 'declared', 'not declared'))
    }
    return properties
  }

  /**
   * Two properties, under the same keys whatever is read, since an alter's reading at approval is
   * keyed on them: a target written as a lazy import is one the parser cannot name, and that
   * must not hide a relationship whose name and type it did read.
   */
  private relationshipProperties(
    property: string,
    relationship: PlanModel['relationships'][number],
    actual: { relationships: ReadonlyArray<{ name: string; type: string; relatedModel?: string }> } | undefined,
    whyNoModel: string,
  ): PlanPropertyStatus[] {
    const target = this.modelsById.get(relationship.target)?.name ?? relationship.target
    const targetProperty = `${property} target`
    const found = actual?.relationships.find((candidate) => candidate.name === relationship.name)
    if (!actual) return [unknown(property, relationship.type, whyNoModel), unknown(targetProperty, target, whyNoModel)]
    if (!found) return [differ(property, relationship.type, 'not declared'), differ(targetProperty, target, 'not declared')]
    return [
      compare(property, relationship.type, found.type, ''),
      compare(targetProperty, target, found.relatedModel, 'the related model is not written as a class the parser can name'),
    ]
  }

  column(model: PlanModel, column: PlanColumn): PlanElementStatus {
    const table = this.tableOf(model)
    const find = (name: string): Existence => {
      if (tableUnread(table)) return { unknown: `the table could not be resolved (${table.unreadable})` }
      if (!table) return 'no'
      if (table.columns.some((candidate) => candidate.name === name)) return 'yes'
      return table.opaqueColumns ? { unknown: `the columns of "${table.identifier}" hold a spread or a computed key, and the schema did not import (${table.runtimeUnreadable ?? 'no reason given'})` } : 'no'
    }
    return this.conclude({
      id: column.id,
      section: 'columns',
      change: column.change,
      label: `${model.table}.${column.name}`,
      exists: find(column.name),
      previous: previousOf(column.change, find),
      properties: () => this.columnProperties(column, table as SourcedSchemaTable),
      files: () => [(table as SourcedSchemaTable).file],
    })
  }

  private columnProperties(column: PlanColumn, table: SourcedSchemaTable): PlanPropertyStatus[] {
    const actual = table.columns.find((candidate) => candidate.name === column.name)!
    const properties: PlanPropertyStatus[] = []
    // A chain that does not start at a drizzle builder hides its modifiers: false is "not visible".
    const hidden = actual.opaqueBuilder === true
    const BUILDER_HIDDEN = 'the column is built by a helper the static reader cannot follow'
    // `seen` is the modifier as written; `actual` is what the plan's property then reads as.
    const flag = (property: string, planned: boolean, seen: boolean, actual = seen): void => {
      if (!seen && hidden) properties.push(unknown(property, String(planned), BUILDER_HIDDEN))
      else properties.push(compare(property, String(planned), String(actual), ''))
    }

    const builder = builderOf(actual)
    const projection = COLUMN_TYPE_BUILDERS[column.type]
    if (builder === undefined) properties.push(unknown('type', column.type, BUILDER_HIDDEN))
    else if (projection.accepts.includes(builder)) properties.push(match('type', column.type, builder))
    else if (projection.ambiguous.includes(builder)) properties.push(unknown('type', column.type, `"${builder}" may hold a ${column.type} under a mode no reader reports`))
    else properties.push(differ('type', column.type, builder))

    // A table has one primary key, so a column is in it when a readable composite key lists it. pg and MySQL make
    // every key column NOT NULL; SQLite's rowid tables accept NULL there, and drizzle-kit writes only `.notNull()`.
    const inCompositeKey = table.constraints.some((constraint) => constraint.kind === 'primaryKey' && !constraint.opaqueColumns && constraint.columns.includes(column.name))
    const keyHidden = table.opaqueConstraints === true || table.constraints.some((constraint) => constraint.kind === 'primaryKey' && constraint.opaqueColumns)
    const keyForcesNotNull = table.dialect !== 'sqlite'
    const notNull = actual.notNull || actual.primaryKey || (keyForcesNotNull && inCompositeKey)
    if (!notNull && keyForcesNotNull && keyHidden && !hidden) properties.push(unknown('nullable', String(column.nullable), CONSTRAINTS_HIDDEN))
    else flag('nullable', column.nullable, notNull, !notNull)
    if (column.primaryKey !== undefined) {
      const inKey = actual.primaryKey || inCompositeKey
      if (!inKey && keyHidden) properties.push(unknown('primaryKey', String(column.primaryKey), CONSTRAINTS_HIDDEN))
      else flag('primaryKey', column.primaryKey, inKey)
    }

    const uniqueIndex = hasIndex(table, [column.name], ['unique', 'uniqueIndex'])
    if (actual.unique || uniqueIndex === true) properties.push(compare('unique', String(column.unique), 'true', ''))
    else if (hidden || uniqueIndex === undefined) properties.push(unknown('unique', String(column.unique), hidden ? BUILDER_HIDDEN : CONSTRAINTS_HIDDEN))
    else properties.push(compare('unique', String(column.unique), 'false', ''))

    const index = hasIndex(table, [column.name], ['index'])
    properties.push(index === undefined ? unknown('index', String(column.index), CONSTRAINTS_HIDDEN) : compare('index', String(column.index), String(index), ''))

    if (column.columnName !== undefined) {
      properties.push(compare('columnName', column.columnName, actual.columnName, 'the builder is given no name, and the casing drizzle derives one under is not read'))
    }
    if (column.withTimezone !== undefined) {
      const written = actual.withTimezone ?? (table.dialect === 'pg' && builder === 'timestamp' && !actual.opaqueOptions && !hidden ? false : undefined)
      properties.push(compare('withTimezone', String(column.withTimezone), written === undefined ? undefined : String(written), 'the builder options are not visible'))
    }
    if (column.precision !== undefined || column.scale !== undefined) {
      const planned = `${column.precision ?? '?'},${column.scale ?? '?'}`
      const sized = actual.sqlType?.match(/\((\d+)\s*(?:,\s*(\d+))?\)/)
      const found = sized ? `${column.precision === undefined ? '?' : sized[1]},${column.scale === undefined ? '?' : (sized[2] ?? '0')}` : undefined
      properties.push(compare('precision,scale', planned, found, 'precision and scale are read from the runtime SQL type only'))
    }
    if (column.default !== undefined) properties.push(this.defaultProperty(column.default, actual, hidden))
    if (column.references) properties.push(...this.referenceProperties(column, actual, hidden))
    return properties
  }

  private defaultProperty(planned: string, actual: RuntimeSchemaColumn, hidden: boolean): PlanPropertyStatus {
    if (actual.opaqueDefault) return unknown('default', planned, 'the default holds an SQL chunk this reader cannot render')
    if (!actual.default) {
      if (actual.runtimeDefault) return unknown('default', planned, 'the column has a `$defaultFn`, which the database never sees')
      return hidden ? unknown('default', planned, 'the column is built by a helper the static reader cannot follow') : differ('default', planned, 'none')
    }
    const text = defaultText(actual.default)
    if (text === undefined) return unknown('default', planned, 'a random default has no text to compare')
    if (normalizeDefault(text) === normalizeDefault(planned)) return match('default', planned, text)
    // Two SQL expressions may differ as text and agree as SQL; two literals may not.
    return actual.default.kind === 'value' ? differ('default', planned, text) : unknown('default', planned, `the SQL default \`${text}\` is compared as text only`)
  }

  private referenceProperties(column: PlanColumn, actual: RuntimeSchemaColumn, hidden: boolean): PlanPropertyStatus[] {
    const reference = column.references!
    const target = this.modelsById.get(reference.model)
    const targetTable = target ? this.tableOf(target) : undefined
    const planned = `${target?.table ?? reference.model}.${reference.column}`
    const properties: PlanPropertyStatus[] = []
    if (!actual.references) {
      properties.push(hidden ? unknown('references', planned, 'the column is built by a helper the static reader cannot follow') : differ('references', planned, 'none'))
    } else if (!targetTable || tableUnread(targetTable)) {
      properties.push(unknown('references', planned, 'the referenced table was not found in the schema'))
    } else {
      const found = `${actual.references.table === targetTable.identifier ? (target?.table ?? reference.model) : actual.references.table}.${actual.references.column}`
      properties.push(compare('references', planned, found, ''))
    }
    if (reference.onDelete) properties.push(unknown('references.onDelete', reference.onDelete, 'no reader reports a foreign key action'))
    return properties
  }

  validator(validator: PlanDraft['validators'][number]): PlanElementStatus {
    const validators = this.section('validators')
    const find = (name: string): Existence =>
      existsInScope(validators, name, NOUNS.validators, validator.module, validators, (entry) => entry.name === name)
    const found = isUnreadable(validators)
      ? undefined
      : validators.find((entry) => entry.name === validator.name && entry.module === (validator.module ?? null))
    return this.conclude({
      id: validator.id,
      section: 'validators',
      change: validator.change,
      label: validator.name,
      exists: find(validator.name),
      previous: previousOf(validator.change, find),
      properties: () => validatorFieldProperties(validator.fields, found?.fields ?? { unreadable: isUnreadable(validators) ? validators.unreadable : 'the validator was not read' }),
      mount: { verdict: () => this.referenceMount(validator.name, found), files: () => this.referenceWiringFiles(validator.name) },
      files: () => (found ? [found.file] : []),
    })
  }

  private controllerExistence(className: string, module: string | undefined): Existence {
    if (this.detail?.controllerCollisions.includes(className)) {
      return { unknown: `two controller files declare "${className}", and a route names a class, never a file` }
    }
    return existsInScope(this.app.controllers, className, NOUNS.controllers, module, this.section('controllers'), (entry) => entry.className === className)
  }

  controller(controller: PlanController): PlanElementStatus {
    return this.conclude({
      id: controller.id,
      section: 'controllers',
      change: controller.change,
      label: controller.className,
      exists: this.controllerExistence(controller.className, controller.module),
      previous: previousOf(controller.change, (from) => this.controllerExistence(from, controller.module)),
      files: () => this.controllerFiles(controller.className, controller.module),
    })
  }

  private controllerFiles(className: string, module: string | undefined): string[] {
    const controllers = this.section('controllers')
    return classFiles(isUnreadable(controllers) ? undefined : controllers, className, module)
  }

  action(controller: PlanController, action: PlanAction): PlanElementStatus {
    const key = `${controller.className}.${action.name}`
    // An action has no app root of its own: it is declared by its controller's class.
    const find = (name: string): Existence => {
      const owner = this.controllerExistence(controller.className, controller.module)
      if (typeof owner === 'object') return owner
      const actionKey = `${controller.className}.${name}`
      return existsInScope(this.app.actions, actionKey, NOUNS.actions, controller.module, this.section('actions'), (entry) => entry.key === actionKey)
    }
    return this.conclude({
      id: action.id,
      section: 'actions',
      change: action.change,
      label: key,
      exists: find(action.name),
      previous: previousOf(action.change, find),
      properties: () => this.actionProperties(action, key),
      mount: { verdict: () => this.actionMount(key), files: () => this.actionWiringFiles(key) },
      files: () => this.controllerFiles(controller.className, controller.module),
    })
  }

  private actionBody(key: string): PlanAppActionDetail | undefined {
    const actions = this.section('actions')
    return isUnreadable(actions) ? undefined : actions.find((candidate) => candidate.key === key)
  }

  /**
   * A body scan answers "the body mentions it", so a missed mention is `unknown`: a helper may
   * do the work. A validator is read off the call that takes it, so a readable body without one differs.
   */
  private actionProperties(action: PlanAction, key: string): PlanPropertyStatus[] {
    const body = this.actionBody(key)
    const properties: PlanPropertyStatus[] = []
    const NOT_IN_BODY = 'the action body does not mention it, and a helper or the route contract may'
    const mentions = (property: string, id: string): void => {
      const name = this.namesById.get(id) ?? id
      properties.push(body?.identifiers.includes(name) ? match(property, name) : unknown(property, name, NOT_IN_BODY))
    }

    // A mention is not a use, here as for the validator's own mount: a symbol can be
    // named by a leftover import or in a type position, and neither validates anything.
    // A readable body that validates with another schema or none is a `differ` (RFC 0030 §6).
    const contracts = this.routesTo(key)
    for (const field of CONTRACT_SEGMENTS) {
      const id = action[field]
      if (!id) continue
      const property = `${field} validator`
      const name = this.namesById.get(id) ?? id
      if (body?.validates.includes(name)) properties.push(match(property, name))
      else if (!isUnreadable(contracts) && contracts.some((route) => contractHolds(route, name))) properties.push(match(property, name, 'the route contract'))
      else if (body) properties.push(withholding(differ(property, name, body.validates.length > 0 ? body.validates.join(', ') : NO_VALIDATE_CALL)))
      else properties.push(unknown(property, name, 'the action body could not be read'))
    }
    const policy = action.authorization.policy
    if (policy) {
      if (body?.abilities.includes(policy.ability)) properties.push(match('policy ability', policy.ability))
      else if (body && body.abilities.length > 0) properties.push(differ('policy ability', policy.ability, body.abilities.join(', ')))
      else properties.push(unknown('policy ability', policy.ability, 'the action body authorizes no literal ability, and middleware may'))
    }

    const response = action.response
    if (response.kind === 'inertia') {
      const page = this.viewsById.get(response.view)?.page ?? response.view
      if (body?.pages.includes(page)) properties.push(match('response page', page))
      else if (body && body.pages.length > 0) properties.push(differ('response page', page, body.pages.join(', ')))
      else properties.push(unknown('response page', page, 'the action body returns no page this scan can name'))
    } else if (response.kind === 'resource') {
      mentions('response resource', response.resource)
    } else if (response.kind === 'redirect') {
      properties.push(body?.calls.includes('redirect') ? match('response', 'redirect') : unknown('response', 'redirect', 'the action body calls no this.redirect()'))
    }
    return properties
  }

  private routesTo(key: string): PlanAppRouteDetail[] | PlanAppUnreadable {
    const routes = this.section('routes')
    return isUnreadable(routes) ? routes : routes.filter((route) => route.action === key)
  }

  private routeMount(route: PlanAppRouteDetail): PlanAppMount {
    const mounts = this.detail!.mounts
    const mount = route.module === null ? mounts.entry : (mounts.modules[route.module] ?? { unconfirmed: `nothing was read about modules/${route.module}` })
    return mount === 'mounted' ? (route.shadowed ?? mount) : mount
  }

  private actionMount(key: string): PlanAppMount {
    const routes = this.routesTo(key)
    if (isUnreadable(routes)) return { unconfirmed: `the routes could not be read (${routes.unreadable})` }
    if (routes.length === 0) return { unconfirmed: `no registered route dispatches to ${key}` }
    const mounts = routes.map((route) => this.routeMount(route))
    return mounts.includes('mounted') ? 'mounted' : mounts[0]!
  }

  /**
   * Mounted when a mounted action validates with the symbol, or a mounted route's own
   * contract holds it. The contract half is object identity against the registered
   * definitions: a `body` key in an object nobody passes, in a function nobody calls
   * or in a branch nobody reaches registered nothing and is not evidence. Nor is a
   * bare mention, which only explains why this stayed unconfirmed.
   */
  private referenceMount(symbol: string, validator: PlanAppValidatorDetail | undefined): PlanAppMount {
    if (!this.detail) return { unconfirmed: NO_DETAIL.unreadable }
    const reasons: string[] = []

    for (const action of this.validatingWith(symbol)) {
      const mount = this.actionMount(action.key)
      if (mount === 'mounted') return 'mounted'
      reasons.push(`${action.key} validates with it, and ${mount.unconfirmed}`)
    }

    for (const route of this.contractsHolding(symbol)) {
      const mount = this.routeMount(route)
      if (mount === 'mounted') return 'mounted'
      reasons.push(`the contract of ${route.name ?? `${route.method} ${route.path}`} holds it, and ${mount.unconfirmed}`)
    }

    const mentions = [
      ...this.readActions()
        .filter((action) => !action.validates.includes(symbol) && action.identifiers.includes(symbol))
        .map((action) => `${action.key} mentions it without validating with it`),
      ...this.detail.routeFiles
        .filter((file) => file.identifiers.includes(symbol))
        .map((file) => `${file.file} mentions it, and no registered route contract holds it`),
    ]

    if (reasons.length > 0) return { unconfirmed: reasons[0]! }
    if (validator?.unimported) {
      return { unconfirmed: `${validator.file} would not import, so no route contract could be matched to it (${validator.unimported})` }
    }
    return { unconfirmed: mentions[0] ?? 'no route contract holds it and no action body validates with it' }
  }

  route(route: PlanRoute): PlanElementStatus {
    const routes = this.section('routes')
    const find = (name: string): Existence => {
      if (isUnreadable(routes)) return { unknown: `the routes could not be read (${routes.unreadable})` }
      const found = routes.filter((candidate) => candidate.name === name)
      if (found.length > 1) return { unknown: `${found.length} registered routes share the name "${name}"` }
      if (found.length === 1) return 'yes'
      return this.detail?.routesIncomplete ? { unknown: `a module's routes did not load, so an absent route proves nothing (${this.detail.routesIncomplete})` } : 'no'
    }
    const actual = (): PlanAppRouteDetail => (routes as PlanAppRouteDetail[]).find((candidate) => candidate.name === route.name)!
    return this.conclude({
      id: route.id,
      section: 'routes',
      change: route.change,
      label: route.name,
      exists: find(route.name),
      previous: previousOf(route.change, find),
      properties: () => this.routeProperties(route, actual()),
      mount: { verdict: () => this.routeMount(actual()), files: () => this.routeWiringFiles(actual()) },
      files: () => this.routeFiles(actual()),
    })
  }

  /**
   * Every routes file of the route's scope, since nothing says which declared it: for an entry
   * route the entry file and the project's `routes/` files (the scope `routes-check.ts` reads),
   * every routes file of its module for a module's route. The entry file is kept even when it did not parse.
   */
  private routeFiles(route: PlanAppRouteDetail): string[] {
    const files = this.allRouteFiles()
    if (route.module === null) {
      const project = files.filter((file) => file.startsWith(`${ROUTES_DIR}/`))
      return route.file === undefined ? project : unique([route.file, ...project])
    }
    const prefix = `modules/${route.module}/`
    return files.filter((file) => file.startsWith(prefix))
  }

  private allRouteFiles(): string[] {
    return (this.detail?.routeFiles ?? []).map((entry) => entry.file)
  }

  /** The actions that read; none when they did not, which the mount verdicts report on their own. */
  private readActions(): PlanAppActionDetail[] {
    const actions = this.section('actions')
    return isUnreadable(actions) ? [] : actions
  }

  private validatingWith(symbol: string): PlanAppActionDetail[] {
    return this.readActions().filter((action) => action.validates.includes(symbol))
  }

  private contractsHolding(symbol: string): PlanAppRouteDetail[] {
    const routes = this.section('routes')
    return isUnreadable(routes) ? [] : routes.filter((route) => contractHolds(route, symbol))
  }

  private returning(page: string): PlanAppActionDetail[] {
    return this.readActions().filter((action) => action.pages.includes(page))
  }

  /**
   * What a route's `wired` rests on: the files its mount was read from, and the routes files that may
   * declare it or a route registered before it. A module's route takes every routes file, since the
   * entry's and another module's may shadow it; an entry route's register first.
   */
  private routeWiringFiles(route: PlanAppRouteDetail): string[] {
    const { entry, descriptors } = this.detail?.mounts.files ?? NO_MOUNT_FILES
    if (route.module === null) return [...this.routeFiles(route), ...entry]
    const descriptor = descriptors[route.module]
    return [...this.allRouteFiles(), ...entry, ...(descriptor ? [descriptor] : [])]
  }

  /** What an action's `wired` rests on: every route dispatching to it, or every routes file when the routes did not read. */
  private actionWiringFiles(key: string): string[] {
    const routes = this.routesTo(key)
    if (!isUnreadable(routes)) return routes.flatMap((route) => this.routeWiringFiles(route))
    return [...this.allRouteFiles(), ...(this.detail?.mounts.files.entry ?? [])]
  }

  /** An element wired through an action rests on the action's body, in its controller, and on the action's own wiring. */
  private throughActionFiles(action: PlanAppActionDetail): string[] {
    return [action.file, ...this.actionWiringFiles(action.key)]
  }

  private referenceWiringFiles(symbol: string): string[] {
    return [
      ...this.validatingWith(symbol).flatMap((action) => this.throughActionFiles(action)),
      ...this.contractsHolding(symbol).flatMap((route) => this.routeWiringFiles(route)),
    ]
  }

  private viewWiringFiles(page: string): string[] {
    return this.returning(page).flatMap((action) => this.throughActionFiles(action))
  }

  private routeProperties(route: PlanRoute, actual: PlanAppRouteDetail): PlanPropertyStatus[] {
    const action = this.actionKeys.get(route.action) ?? route.action
    // RFC 0040 §5: an added route on its fixture awaits promotion by its http step, which also adds what the
    // fixture's registration leaves out (bindings, `.agent()`), so those differences hold it at `present`.
    const awaitsPromotion = actual.prototype === true && route.change.kind === 'add'
    const promoted = (property: PlanPropertyStatus): PlanPropertyStatus =>
      awaitsPromotion && property.verdict === 'differ' ? withholding(property, `${property.property} is added when the route is promoted from its prototype fixture`) : property
    const properties = [
      compare('method', route.method, actual.method.toUpperCase(), ''),
      compare('path', route.path, actual.path, ''),
      actual.prototype
        ? awaitsPromotion
          ? withholding(differ('action', action, PROTOTYPE_HANDLER), `the route is on its prototype fixture and awaits promotion to ${action}`)
          : differ('action', action, PROTOTYPE_HANDLER)
        : compare('action', action, actual.action, 'the route is served by an inline handler'),
    ]
    for (const name of route.middleware) {
      const property = `middleware ${name}`
      if (actual.middleware.includes(name)) properties.push(match(property, 'applied'))
      else if (actual.hasInlineMiddleware) properties.push(unknown(property, 'applied', 'the route carries an inline middleware, which has no name'))
      else properties.push(differ(property, 'applied', 'not applied'))
    }
    for (const binding of route.bind) {
      const model = this.modelsById.get(binding.model)?.name ?? binding.model
      properties.push(promoted(compare(`bind ${binding.param}`, model, actual.bindings[binding.param] ?? 'not bound', '')))
      const key = this.bindingKey(binding.key, actual, binding.param)
      if (key) properties.push(promoted(key))
    }
    if (route.agent) {
      if (!actual.agent) properties.push(promoted(differ('agent', route.agent.toolName, 'not an agent tool')))
      else {
        properties.push(compare('agent toolName', route.agent.toolName, actual.agent.toolName ?? actual.name, ''))
        properties.push(compare('agent readOnly', String(route.agent.readOnly), actual.agent.readOnly === undefined ? undefined : String(actual.agent.readOnly), 'the route states no readOnlyHint, and the default is derived at runtime'))
      }
    }
    return properties
  }

  /**
   * A binding's lookup column, `id` on either side where no `key` is given (`findOrFail()`'s default). Said for every
   * planned binding, so an `alter` back to the default still has a property to show it; only a detail that read no
   * lookups at all (`bindingKeys` absent) keeps to a planned `key`.
   */
  private bindingKey(planned: string | undefined, actual: PlanAppRouteDetail, param: string): PlanPropertyStatus | undefined {
    const property = `bind ${param} key`
    const want = planned ?? DEFAULT_LOOKUP_KEY
    if (actual.bindingKeys === undefined) return planned === undefined ? undefined : unknown(property, want, 'the lookup column of a binding is not read')
    // With no model bound either, `bind <param>` already says so; a bound name that no lookup runs (an inline handler,
    // a parameter the path does not declare) is a differ of its own.
    if (!Object.hasOwn(actual.bindingKeys, param)) return actual.bindings[param] === undefined ? undefined : differ(property, want, 'not looked up')
    const read = actual.bindingKeys[param]!
    if (read !== null && typeof read === 'object') return unknown(property, want, read.unread)
    return compare(property, want, read ?? DEFAULT_LOOKUP_KEY, '')
  }

  view(view: PlanView): PlanElementStatus {
    // A module's pages are not colocated: they live in the project's own
    // resources/js/pages under the module's name, which the page id then carries.
    // So a page the scan found is positively the project's, and only a plan that
    // names a module without that prefix is one this cannot place.
    const find = (page: string): Existence => {
      const found = inSection(this.app.pages, page, 'pages')
      if (found !== 'yes' || view.module === undefined || page.startsWith(`${view.module}/`)) return found
      return { unknown: `the plan puts the page in modules/${view.module}, and a module's pages are namespaced as "${view.module}/${page}" under the project's own resources/js/pages` }
    }
    return this.conclude({
      id: view.id,
      section: 'views',
      change: view.change,
      label: view.page,
      exists: find(view.page),
      previous: previousOf(view.change, find),
      properties: () => this.viewProperties(view),
      mount: { verdict: () => this.viewMount(view.page), files: () => this.viewWiringFiles(view.page) },
      files: () => {
        const pages = this.section('pages')
        const file = isUnreadable(pages) ? undefined : pages.find((candidate) => candidate.id === view.page)?.file
        return file === undefined ? [] : [file]
      },
    })
  }

  private viewProperties(view: PlanView): PlanPropertyStatus[] {
    const pages = this.section('pages')
    const props = isUnreadable(pages) ? undefined : pages.find((candidate) => candidate.id === view.page)?.props
    const properties = view.props.map((prop): PlanPropertyStatus => {
      const property = `prop ${prop.name}`
      if (props?.status === 'keys') {
        return props.keys.some((key) => key.name === prop.name) ? match(property, 'declared') : differ(property, 'declared', 'not declared')
      }
      const reason = !props ? 'the page could not be read' : props.status === 'unreadable' ? `the page's Props could not be read (${props.reason})` : 'the page declares no Props type'
      return unknown(property, 'declared', reason)
    })
    const NO_READER = 'nothing reads what a page renders'
    if (view.form) properties.push(unknown('form', 'as planned', NO_READER))
    if (view.actions.length > 0) properties.push(unknown('actions', 'as planned', NO_READER))
    if (Object.values(view.states).some((state) => state !== undefined)) properties.push(unknown('states', 'as planned', NO_READER))
    return properties
  }

  private viewMount(page: string): PlanAppMount {
    const actions = this.section('actions')
    if (isUnreadable(actions)) return { unconfirmed: `the controller actions could not be read (${actions.unreadable})` }
    const returning = this.returning(page)
    if (returning.length === 0) return { unconfirmed: 'no controller action returns this page' }
    const mounts = returning.map((action) => this.actionMount(action.key))
    return mounts.includes('mounted') ? 'mounted' : { unconfirmed: `${returning[0]!.key} returns it, and ${(mounts[0] as { unconfirmed: string }).unconfirmed}` }
  }

  policy(policy: PlanPolicy): PlanElementStatus {
    return this.named('policies', policy, this.app.policies, NOUNS.policies, this.detail?.policies, {
      properties: (found) => this.abilityProperties(policy, found),
    })
  }

  /** An ability is a member by name; its `rule` is prose, which no reader compares. */
  private abilityProperties(policy: PlanPolicy, found: PlanAppPolicyDetail | undefined): PlanPropertyStatus[] {
    const read = found?.abilities ?? { unreadable: "nothing read the policy's abilities" }
    return policy.abilities.flatMap(({ name, rule }): PlanPropertyStatus[] => {
      const property = `ability ${name}`
      const ruleUnread = unknown(`${property} rule`, rule, 'a rule is prose, and nothing reads what an ability method decides')
      if ('unreadable' in read) return [unknown(property, 'declared', `the policy's abilities could not be read (${read.unreadable})`), ruleUnread]
      if (read.exposes && !read.exposes.includes(name)) return [differ(property, 'declared', `definePolicy() exposes only ${read.exposes.join(', ')}`), ruleUnread]
      // `make:policy` writes the standard names into every policy, so a name shows nothing of the rule.
      if (read.declared.includes(name)) return [existenceMatch(property, 'declared'), ruleUnread]
      if (read.fields.includes(name)) return [unknown(property, 'declared', 'it is a getter, or a field whose value is not a function literal'), ruleUnread]
      if (read.open) return [unknown(property, 'declared', `the class may declare it elsewhere: ${read.open}`), ruleUnread]
      return [differ(property, 'declared', 'not declared'), ruleUnread]
    })
  }

  /**
   * With `triggeredBy`, each trigger is a property read against the event flow, a missing call
   * withholds the mount rather than drifting the element, and it is wired once every trigger
   * matches (RFC 0044 §4); without, it is wired by any use of the class.
   */
  sideEffect(effect: PlanSideEffect): PlanElementStatus {
    const classes = this.detail?.sideEffects[effect.kind]
    const names: PlanAppNames = !classes ? NO_DETAIL : isUnreadable(classes) ? classes : classes.map((entry) => ({ name: entry.className, module: entry.module }))
    const triggers = readTriggers(this.plan, effect, this.detail ? (this.detail.eventFlow ?? { unreadable: 'the application was read without its event flow' }) : undefined)
    const notes = new Map(triggers?.missing.map(({ property, note }) => [property, note]))
    return this.named('sideEffects', effect, names, { plural: `${effect.kind} classes`, singular: effect.kind }, classes, {
      ...(triggers ? { properties: () => triggers.properties.map((property) => (property.verdict === 'differ' ? withholding(property, notes.get(property)) : property)), confirmsByMount: true as const } : {}),
      // Removing the last use, or a planned trigger's call, is what unwires it, and a use sits in the file that makes it.
      mount: {
        verdict: (found) => {
          if (!triggers) return this.sideEffectMount(effect, found)
          const byTriggers = triggerMount(triggers)
          return byTriggers === 'mounted' && effect.kind === 'listener' ? this.listenerRegistration(effect, found) : byTriggers
        },
        files: (found) => [...new Set([...found.usedIn, ...(triggers?.files ?? [])])].sort(),
      },
    })
  }

  /** Wired once the entry's `createApp()` lists the default export of `app/Providers/<className>`. */
  provider(provider: PlanProvider): PlanElementStatus {
    return this.named('providers', { id: provider.id, change: provider.change, name: provider.className }, this.app.providers, NOUNS.providers, this.detail?.providers, {
      mount: { verdict: () => this.entryMount('providers', `${PROVIDERS_DIR}/${provider.className}`), files: () => this.entryFiles() },
    })
  }

  /** Wired once the entry's `createApp()` lists the default export of `config/<name>`. */
  config(entry: PlanConfig): PlanElementStatus {
    return this.named('config', { id: entry.id, change: entry.change, name: entry.name }, this.app.config, NOUNS.config, this.detail?.config, {
      mount: { verdict: () => this.entryMount('config', `${CONFIG_DIR}/${entry.name}`), files: () => this.entryFiles() },
    })
  }

  /**
   * A key of `config/env.ts`, judged by what its builder chain declares against the one `guren plugin` writes for the
   * plan's statement, `.describe()` aside. Nothing mounts a key: it is read wherever the application reads `env`.
   */
  env(entry: PlanEnv): PlanElementStatus {
    const declarations = this.detail?.env ?? NO_DETAIL
    const classes = isUnreadable(declarations) ? declarations : declarations.map((declaration) => ({ className: declaration.key, module: null, file: ENV_SCHEMA_FILE }))
    // A secret's default is never echoed (RFC 0027 §1); the plan check refuses one, and the display drops it too.
    const planned = envEntrySchemaSource(planEnvEntry(entry.secret === true ? { ...entry, default: undefined } : entry))
    return this.named('env', { id: entry.id, change: entry.change, name: entry.key }, this.app.env, NOUNS.env, classes, {
      properties: () => {
        if (entry.secret === true && entry.default !== undefined) return [unknown('declaration', planned, 'the plan states a default for a secret key, which it never echoes')]
        if (isUnreadable(declarations)) return [unknown('declaration', planned, declarations.unreadable)]
        const found = declarations.find((declaration) => declaration.key === entry.key)
        if (!found) return [unknown('declaration', planned, `${ENV_SCHEMA_FILE} does not declare it`)]
        const expected = plannedEnvSignature(planEnvEntry(entry))
        if (expected === undefined) return [unknown('declaration', planned, 'the plan states a declaration guren plugin would not write')]
        if (found.unverified !== undefined) return [unknown('declaration', planned, found.unverified)]
        if (found.signature === undefined) return [unknown('declaration', planned, `${found.source} holds a builder call no planned key states`)]
        return [found.signature === expected ? match('declaration', planned, found.source) : differ('declaration', planned, found.source)]
      },
    })
  }

  /**
   * An entry of `config/navigation.ts`, found by its route (RFC 0040 §5) and judged by what it shows: the label, who
   * sees it, and the ability and model its `can` asks. Nothing mounts an entry: the file is the config `createApp()` binds.
   */
  navigation(entry: PlanNavigation): PlanElementStatus {
    const entries = this.detail?.navigation ?? NO_DETAIL
    const classes = isUnreadable(entries) ? entries : entries.map((found) => ({ className: found.route, module: null, file: NAVIGATION_CONFIG_FILE }))
    const route = navigationRouteName(this.plan, entry)
    return this.named('navigation', { id: entry.id, change: entry.change, name: route }, this.app.navigation, NOUNS.navigation, classes, {
      properties: () => {
        if (entry.change.kind === 'drop') return []
        const found = isUnreadable(entries) ? undefined : entries.find((candidate) => candidate.route === route)
        const why = isUnreadable(entries) ? entries.unreadable : `${NAVIGATION_CONFIG_FILE} has no entry for ${route}`
        // An added entry is held to its whole audience, an omitted rule being none; an alter to what it states.
        const whole = entry.change.kind === 'add'
        const properties: PlanPropertyStatus[] = []
        if (entry.label !== undefined) properties.push(compare('label', entry.label, found?.label, why))
        if (whole || entry.auth !== undefined) properties.push(compare('auth', entry.auth ?? 'any', found ? (found.auth ?? 'any') : undefined, why))
        if (whole || entry.where !== undefined) {
          const planned = whereKey(entry.where && Object.fromEntries(entry.where.map(({ field, value }) => [field, value])))
          properties.push(compare('where', planned, found ? whereKey(found.where) : undefined, why))
        }
        if (entry.can) properties.push(this.navigationCan(entry.can, found, why))
        else if (whole) properties.push(compare('can', 'none', found ? (found.can ? `${found.can.ability} ${found.can.model.className}` : 'none') : undefined, why))
        return properties
      },
      // Nothing shares the entries until createApp() lists the definition.
      mount: { verdict: () => this.entryMount('config', `${CONFIG_DIR}/navigation`), files: () => this.entryFiles() },
    })
  }

  /** The ability and the model class, the class known by the file its import leads to, as the gate is handed it. */
  /**
   * The ability and the model class, the class known by the file model discovery declares it in, which is what the
   * gate is handed; an import leading elsewhere (a re-export) is unconfirmed. The planned value names the root.
   */
  private navigationCan(can: NonNullable<PlanNavigation['can']>, found: NavigationFileEntry | undefined, why: string): PlanPropertyStatus {
    const policy = this.plan.policies.find((candidate) => candidate.id === can.policy)
    const model = policy ? this.modelsById.get(policy.model) : undefined
    if (!model) return unknown('can', `${can.ability} ?`, 'the policy element names no model of the plan')
    const planned = `${can.ability} ${model.module ? `${model.module}/` : ''}${model.name}`
    if (!found) return unknown('can', planned, why)
    if (!found.can) return differ('can', planned, 'none')
    if (found.can.ability !== can.ability || found.can.model.className !== model.name) return differ('can', planned, `${found.can.ability} ${found.can.model.className}`)
    const imported = found.can.model.module?.replaceAll('\\', '/')
    if (imported === undefined) return unknown('can', planned, `${NAVIGATION_CONFIG_FILE} names ${model.name} with no import of a model file`)
    const models = this.section('models')
    if (isUnreadable(models)) return unknown('can', planned, `the models could not be read (${models.unreadable})`)
    const leadsTo = (file: string): boolean => imported.endsWith(`/${file.replaceAll('\\', '/').replace(/\.[cm]?[jt]sx?$/u, '')}`)
    // The longest file the import leads to, since `modules/blog/app/Models/Post` also ends in `app/Models/Post`.
    const declaring = models
      .filter((candidate) => candidate.className === model.name && leadsTo(candidate.file))
      .sort((a, b) => b.file.length - a.file.length)[0]
    if (declaring?.module === (model.module ?? null)) return match('can', planned)
    if (declaring) return differ('can', planned, `${can.ability} ${declaring.module ? `${declaring.module}/` : ''}${model.name}`)
    return unknown('can', planned, `${NAVIGATION_CONFIG_FILE} imports ${model.name} from a file that declares no such model, such as a re-export`)
  }

  private entryMount(list: 'providers' | 'config', file: string): PlanAppMount {
    const lists: PlanAppEntryLists | PlanAppUnreadable = this.detail?.entryLists ?? NO_DETAIL
    if ('unreadable' in lists) return { unconfirmed: lists.unreadable }
    const entries = lists[list]
    if (!entries) return { unconfirmed: `${lists.file} gives createApp() a ${list} that is not an array literal` }
    if (entries.files.includes(file)) return 'mounted'
    if (entries.untraced) return { unconfirmed: `${lists.file} lists an entry in createApp()'s ${list} that is no default import of a file` }
    return { unconfirmed: `${lists.file} does not list it in createApp()'s ${list}` }
  }

  /** Removing the entry is what unwires it, and the entry sits in the application entry. */
  private entryFiles(): string[] {
    const lists = this.detail?.entryLists
    return lists && !('unreadable' in lists) ? [lists.file] : []
  }

  /**
   * A listener's `static event` pairs it whatever registers it, so a listener whose triggers match is
   * wired only once something registers it for each planned event (`registeredFor()`): an `on()`
   * handler for another event, or a use that may register it, does not settle it.
   */
  private listenerRegistration(effect: PlanSideEffect, found: PlanAppSideEffectDetail): PlanAppMount {
    const flow = this.detail?.eventFlow
    if (flow === undefined || 'unreadable' in flow) return { unconfirmed: 'the event flow was not read' }
    const self: FlowClass = { kind: 'listener', className: effect.name, module: effect.module ?? null }
    const events = (effect.triggeredBy ?? []).flatMap((id) => this.plan.sideEffects.filter((candidate) => candidate.id === id && candidate.kind === 'event'))
    const unregistered = events.find((event) => !registeredFor(flow, self, { kind: 'event', className: event.name, module: event.module ?? null }))
    if (unregistered === undefined) return 'mounted'
    const unread = this.detail?.sideEffectUsesUnread?.listener
    if (unread) return { unconfirmed: `nothing the scan read registers it for ${unregistered.name}, and ${unread}` }
    const unproven = found.unprovenIn[0]
    if (unproven) return { unconfirmed: `${unproven} refers to it in an on() or once() handler whose event is not an event class, which may or may not register it` }
    return { unconfirmed: `nothing registers it for ${unregistered.name}: an events.listen() of it, or an on(${unregistered.name}, …) handler running it` }
  }

  /**
   * Wired when the application's source uses the class: a dispatch, a listener registration, a
   * send. A mention (an import, a type, `registerJob()`, a construction nothing sends) is not one.
   * The site's own reach is not followed: a dispatch in an action no route mounts still counts.
   */
  private sideEffectMount(effect: PlanSideEffect, found: PlanAppSideEffectDetail): PlanAppMount {
    if (found.usedIn.length > 0) return 'mounted'
    const [verb, gerund] = SIDE_EFFECT_USES[effect.kind]
    const unread = this.detail?.sideEffectUsesUnread?.[effect.kind]
    if (unread) return { unconfirmed: `nothing the scan read ${verb} it, and ${unread}` }
    const unproven = found.unprovenIn[0]
    if (unproven) return { unconfirmed: `${unproven} refers to it in an on() or once() handler whose event is not an event class, which may or may not register it` }
    const mention = found.mentionedIn[0]
    return { unconfirmed: `nothing in the application's source ${verb} it${mention ? ` (${mention} names it without ${gerund} it)` : ''}` }
  }
}

/** Wired once every planned trigger matched; a trigger the reader could not settle leaves it unconfirmed. */
function triggerMount(triggers: TriggerReading): PlanAppMount {
  return triggers.missing.length === 0 ? 'mounted' : { unconfirmed: triggers.missing.map(({ note }) => note).join('; ') }
}

/** How a note says what a side effect's use is, per kind. */
const SIDE_EFFECT_USES: Record<PlanSideEffect['kind'], [verb: string, gerund: string]> = {
  job: ['dispatches', 'dispatching'],
  event: ['emits', 'emitting'],
  listener: ['registers', 'registering'],
  mail: ['sends', 'sending'],
  notification: ['sends', 'sending'],
}
