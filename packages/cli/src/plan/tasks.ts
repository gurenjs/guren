/**
 * Task derivation (RFC 0030 §5): which tasks and steps a plan yields, as a pure
 * function of the plan. It scaffolds nothing and runs nothing; verify commands are names.
 * An element is owned by exactly one step, the one whose verification completes it.
 * Owner: the one task intent covering it, else the models it references, else what
 * uses it, else its name. No evidence is Foundation, with a note.
 * Derived ids contain `/`, which no plan id can, so the two never collide.
 * Under `screens: 'first'` (RFC 0040 §5) the screens task also creates an added page or route (`creates`).
 * No recursion over the plan and no array spread into a call, as in `flow.ts`.
 */

import { describeMethod } from '../http-methods'
import { collectionName, collectionSlug } from '../inflect'
import { consoleCommandTargets } from './app-targets'
import { listPlanReferences, type PlanReference, type PlanReferenceField } from './references'
import { planRelationshipKeys } from './relationship-keys'
import { listPlanElements, type PlanChange, type PlanDraft, type PlanElementSection, type PlanModel, type PlanSideEffect } from './schema'
import { screensWritesWith, type PlanScreensWrites } from './screens-writes'
import { seededModels } from './seed-rows'

export type PlanStepKind = 'commands' | 'scaffold' | 'tests' | 'data' | 'http' | 'pages'

/** A verify command by name. `plan:verify` owns what each one spawns; a plan string never does (§8). */
export const PLAN_VERIFY_COMMANDS = ['codegen', 'typecheck', 'db:migrate', 'check', 'build:prototype', 'tests', 'tests:fail'] as const

export type PlanVerifyCommand = (typeof PLAN_VERIFY_COMMANDS)[number]

/**
 * Every list opens with `codegen`: typecheck, check and the tests read `.guren/*.gen.ts`,
 * which a fresh clone lacks, and a step verified on its own must not fail for that.
 * `tests` is in no list: `stepsOf()` adds it to the step the behaviours are judged at.
 * `http` lists no `typecheck`: `stepsOf()` adds it to a task's last `http` step, since
 * parts are packed in document order and an earlier one may import what a later one writes.
 */
export const PLAN_STEP_VERIFY: Record<PlanStepKind, readonly PlanVerifyCommand[]> = {
  commands: ['codegen', 'typecheck'],
  scaffold: ['codegen', 'typecheck'],
  tests: ['codegen', 'tests:fail'],
  data: ['codegen', 'db:migrate', 'typecheck'],
  http: ['codegen', 'check'],
  pages: ['codegen', 'typecheck', 'check'],
}

export const DEFAULT_SPLIT_THRESHOLD = 5

export const FOUNDATION_TASK_ID = 'task/foundation'

export const SCREENS_TASK_ID = 'task/screens'

/** What a task is named after. The words are the page's, in its locale. */
export type PlanTaskTitle =
  | { kind: 'foundation' }
  | { kind: 'screens' }
  | { kind: 'entity'; model: string; name: string }
  | { kind: 'story'; intent: string; name: string }
  | { kind: 'cross'; models: string[] }

export interface PlanDerivedStep {
  id: string
  kind: PlanStepKind
  /** The elements this step completes. Empty for `scaffold` and `tests`, which complete on their commands. */
  elementIds: string[]
  /** `scaffold` only: the added elements a scaffold writes the first version of; `planScaffoldCoverage()` in `scaffold.ts` says which of them `plan:scaffold` writes today. */
  generates: string[]
  /** On a `scaffold` step adding several models: the task's own, which its validator and routes files are named after. */
  model?: string
  /**
   * The screens task's `pages` step only (RFC 0040 §5): added pages and routes it creates, done there once present.
   * Another step completes each, so this step's record never lifts one.
   */
  creates?: string[]
  /** On `tests`, which writes their skeletons, and on the step that must see them pass. */
  acceptanceIds: string[]
  verify: PlanVerifyCommand[]
  /** Present when the step kind was split; `index` starts at 1. */
  part?: { index: number; of: number }
}

export interface PlanDerivedTask {
  id: string
  title: PlanTaskTitle
  /** The model's `tasks[]` entries this task answers. */
  intentIds: string[]
  dependsOn: string[]
  /** In order: a step depends on the ones before it. */
  steps: PlanDerivedStep[]
}

export type PlanTaskNoteKind =
  | 'intent-story'
  | 'intent-empty'
  | 'element-unassigned'
  | 'foundation-reference'
  | 'action-route-split'
  | 'command-reads-unstated'
  | 'command-model-unwaited'
  | 'seed-model-unwaited'
  | 'expected-model-unwaited'
  | 'dependency-cycle'
  | 'hint-unreadable'
  | 'hint-contradiction'

export interface PlanTaskNote {
  kind: PlanTaskNoteKind
  message: string
  /** Plan ids, derived task ids, or for a hint its text. */
  ids: string[]
  /** On a note about a command's or a seeded behaviour's task: the derived tasks it does not wait for. */
  unwaited?: string[]
}

export interface PlanTaskDerivation {
  tasks: PlanDerivedTask[]
  notes: PlanTaskNote[]
}

/** Every step id in task order: what `plan:verify` runs when no `--step` narrows it. */
export function planStepIds(derivation: PlanTaskDerivation): string[] {
  return derivation.tasks.flatMap((task) => task.steps.map((step) => step.id))
}

/** A task as the plan commands and the docs viewer name it. */
export function describePlanTask(title: PlanTaskTitle): string {
  switch (title.kind) {
    case 'foundation':
      return 'foundation'
    case 'screens':
      return 'screens'
    case 'entity':
      return `entity ${title.name}`
    case 'story':
      return `story ${title.name}`
    case 'cross':
      return `cross-entity ${title.models.join(', ')}`
  }
}

/** Every step in task order, with its task: the walk `plan:next` and the whole-plan verify share. */
export function listPlanSteps(derivation: PlanTaskDerivation): Array<{ task: PlanDerivedTask; step: PlanDerivedStep }> {
  return derivation.tasks.flatMap((task) => task.steps.map((step) => ({ task, step })))
}

export function findPlanStep(derivation: PlanTaskDerivation, stepId: string): { task: PlanDerivedTask; step: PlanDerivedStep } | undefined {
  for (const task of derivation.tasks) {
    const step = task.steps.find((candidate) => candidate.id === stepId)
    if (step) return { task, step }
  }
  return undefined
}

/** Child id → parent id: a column's model, an action's controller, the pairs a task places together. */
export function planElementParents(plan: PlanDraft): Map<string, string> {
  const parents = new Map<string, string>()
  for (const model of plan.models) for (const column of model.columns) parents.set(column.id, model.id)
  for (const controller of plan.controllers) for (const action of controller.actions) parents.set(action.id, controller.id)
  return parents
}

export interface PlanLaterRelationship {
  /** The model declaring the relationship. */
  model: PlanModel
  relationship: PlanModel['relationships'][number]
  /** The model whose step completes the relationship: its target, or a `belongsToMany`'s pivot. */
  judgedWith: PlanModel
  /** The step owning `judgedWith`. */
  stepId: string
}

/**
 * The models a relationship waits for: its target while the target's class does not exist yet, and
 * the model holding its keys while the plan adds them. None when the plan states no keys for it or
 * it names a dropped model, which keeps it on the declaring model, as the scaffold omits it.
 */
function relationshipNeeds(plan: PlanDraft, model: PlanModel, relationship: PlanModel['relationships'][number], target: PlanModel): PlanModel[] {
  const keys = planRelationshipKeys(plan, model, relationship, target)
  if (typeof keys === 'string' || target.change.kind === 'drop') return []
  const pending = (of: PlanModel) => of.change.kind === 'add' || of.change.kind === 'rename'
  const needs = pending(target) ? [target] : []
  if (keys.type === 'belongsTo') return needs
  if (keys.type !== 'belongsToMany') return keys.key.change.kind === 'existing' ? needs : [...needs, target]
  if (keys.pivot.change.kind === 'drop') return []
  const addsKey = keys.own.change.kind !== 'existing' || keys.other.change.kind !== 'existing'
  return pending(keys.pivot) || addsKey ? [...needs, keys.pivot] : needs
}

/**
 * The relationships a later task completes (RFC 0030 §5, Order): relationships order nothing, so a
 * parent's `hasMany` may name a child, or a pivot's keys, that its own step cannot see yet. Each
 * completes at the step owning the latest model it waits for, in the declaring model's file.
 * Task order is the derivation's.
 */
export function planLaterRelationships(plan: PlanDraft, derivation: PlanTaskDerivation): PlanLaterRelationship[] {
  const taskOf = new Map<string, { index: number; stepId: string }>()
  derivation.tasks.forEach((task, index) => {
    for (const step of task.steps) for (const id of step.elementIds) taskOf.set(id, { index, stepId: step.id })
  })
  const modelById = new Map(plan.models.map((model) => [model.id, model]))
  const later: PlanLaterRelationship[] = []
  for (const model of plan.models) {
    const own = model.change.kind === 'drop' ? undefined : taskOf.get(model.id)
    if (!own) continue
    for (const relationship of model.relationships) {
      const target = modelById.get(relationship.target)
      if (!target) continue
      let latest: { judgedWith: PlanModel; index: number; stepId: string } | undefined
      for (const needed of relationshipNeeds(plan, model, relationship, target)) {
        const theirs = taskOf.get(needed.id)
        if (theirs && theirs.index > (latest?.index ?? own.index)) latest = { judgedWith: needed, ...theirs }
      }
      if (latest) later.push({ model, relationship, judgedWith: latest.judgedWith, stepId: latest.stepId })
    }
  }
  return later
}

export interface DerivePlanTasksOptions {
  /** `PlanAppState.apiOnly`: whether such an app gets a scaffold step is open (§5), so no slice is scaffolded. */
  apiOnly?: boolean
  /** Files a step may touch before it is split. */
  splitThreshold?: number
}

type ChangeKind = PlanChange['kind']

const STEP_ORDER = ['commands', 'data', 'http', 'pages'] as const
type WorkStep = (typeof STEP_ORDER)[number]

/**
 * Which step completes an element of each section, and whether a scaffold (`plan:scaffold`, RFC
 * 0030 §5) writes its first version. Total over the sections, so a new one fails
 * the type check here until it is given a step or a reason to have none.
 */
export const PLAN_SECTION_STEP: Record<PlanElementSection, { step: WorkStep; scaffoldable: boolean } | null> = {
  models: { step: 'data', scaffoldable: true },
  columns: { step: 'data', scaffoldable: true },
  validators: { step: 'http', scaffoldable: true },
  controllers: { step: 'http', scaffoldable: true },
  actions: { step: 'http', scaffoldable: true },
  routes: { step: 'http', scaffoldable: true },
  resources: { step: 'http', scaffoldable: true },
  policies: { step: 'http', scaffoldable: true },
  sideEffects: { step: 'http', scaffoldable: true },
  // A scaffold step writes a policy's provider, an element of `policies`. The task's commands run first, so `plan:scaffold --entries` writes what they left of these from the http step.
  providers: { step: 'http', scaffoldable: false },
  config: { step: 'http', scaffoldable: false },
  env: { step: 'http', scaffoldable: false },
  // An entry links a page, so it is done with the page its route renders; nothing writes one.
  navigation: { step: 'pages', scaffoldable: false },
  // Pages are not emitted (Part 3 D4): a page written with the plan's props would match by construction.
  views: { step: 'pages', scaffoldable: false },
  commands: { step: 'commands', scaffoldable: false },
  // A flow describes the elements above and is no file of its own.
  flows: null,
  // A question is settled by a revision before approval, never by a step.
  questions: null,
  // An intent is what tasks are derived from.
  tasks: null,
  // A behaviour travels as `acceptanceIds`; its test belongs to the `tests` step.
  acceptance: null,
}

interface WorkElement {
  id: string
  section: PlanElementSection
  step: WorkStep
  change: ChangeKind
  /** Elements sharing a file share a key: a column its model's, an action its controller's, routes one registrar. */
  file: string
  scaffoldable: boolean
  /** Pages only: the directory a split keeps together. */
  group?: string
}

interface TaskDraft {
  id: string
  title: PlanTaskTitle
  order: number
  intentIds: string[]
  elements: WorkElement[]
  acceptanceIds: string[]
  /** The screens task's only: what it creates for other tasks to complete. */
  creates: string[]
  dependsOn: Set<string>
}

// Routes share one registrar per slice. The `/` keeps the key apart from every element id.
const ROUTES_FILE = '/routes'

const entityTaskId = (modelId: string): string => `task/entity/${modelId}`
const storyTaskId = (intentId: string): string => `task/story/${intentId}`
const crossTaskId = (modelIds: readonly string[]): string => `task/cross/${modelIds.join('+')}`

/** The derived task an intent's behaviours are judged in: the slice of the model it names, else a story task of its own. */
function intentTaskId(plan: Pick<PlanDraft, 'models'>, intent: Pick<PlanDraft['tasks'][number], 'id' | 'entity'>): string {
  const model = modelNamed(plan.models, intent.entity)
  return model ? entityTaskId(model.id) : storyTaskId(intent.id)
}

/**
 * Command id → the derived tasks whose behaviours run it (RFC 0046 §3), in document order. A command
 * one task runs is that task's work; one two tasks run has no one place, which the §2 checks refuse.
 */
export function planCommandTasks(plan: Pick<PlanDraft, 'models' | 'tasks'>): Map<string, string[]> {
  const tasks = new Map<string, string[]>()
  for (const intent of plan.tasks) {
    const taskId = intentTaskId(plan, intent)
    for (const { command } of intent.acceptance) {
      if (command !== undefined && !tasks.get(command)?.includes(taskId)) push(tasks, command, taskId)
    }
  }
  return tasks
}

/**
 * Command id → the derived task that generates it in place of Foundation (RFC 0046 §3): the one task whose
 * behaviours run it, for a call whose console name reads in the project root (`consoleCommandTargets()`).
 */
export function planCommandPlacements(plan: Pick<PlanDraft, 'models' | 'tasks' | 'commands'>): Map<string, string> {
  const runners = planCommandTasks(plan)
  return new Map(
    consoleCommandTargets(plan).flatMap(({ id }): Array<[string, string]> => {
      const tasks = runners.get(id) ?? []
      return tasks.length === 1 ? [[id, tasks[0]]] : []
    }),
  )
}

function distinct<T>(values: Iterable<T | undefined>): T[] {
  const seen = new Set<T>()
  for (const value of values) {
    if (value !== undefined) seen.add(value)
  }
  return [...seen]
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const bucket = map.get(key)
  if (bucket) bucket.push(value)
  else map.set(key, [value])
}

/** The model a name spells out: by class, then by id, then by table. An intent's `entity` and a hint both name one this way. */
export function modelNamed(models: readonly PlanModel[], name: string): PlanModel | undefined {
  return (
    models.find((model) => model.name === name) ??
    models.find((model) => model.id === name) ??
    models.find((model) => model.table === name)
  )
}

/** Lower-cased collection spelling → the models it may mean, in document order. */
function collectionSpellings(models: readonly PlanModel[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const model of models) {
    for (const spelling of distinct([collectionSlug(model.name), collectionName(model.name), model.table])) {
      push(out, spelling.toLowerCase(), model.id)
    }
  }
  return out
}

/**
 * The model an element is named after: `CommentController` starts with `Comment`, the
 * route `comments.store` and the page `comments/Index` start with its collection. The
 * longest class name wins, so `PostCommentPolicy` is `PostComment`'s where both exist.
 */
function modelNamedBy(
  models: readonly PlanModel[],
  spellings: ReadonlyMap<string, string[]>,
  names: { className?: string; collection?: string },
): string | undefined {
  let best: PlanModel | undefined
  const className = names.className
  if (className !== undefined) {
    for (const model of models) {
      if (!className.startsWith(model.name)) continue
      // `Postcard` and `Post2Controller` are not `Post`'s: the name must end where the next word starts.
      if (/^[a-z0-9]/u.test(className.slice(model.name.length))) continue
      if (!best || model.name.length > best.name.length) best = model
    }
  }
  if (best || names.collection === undefined) return best?.id
  const candidates = spellings.get(names.collection.toLowerCase()) ?? []
  return candidates.find((id) => models.some((model) => model.id === id))
}

/**
 * Which references order the work, in the order an element reads them. `false` orders
 * nothing: a `hasMany` mirrors the foreign key pointing back and would close a cycle
 * with it, and a question, a task's `covers`, a behaviour and a flow step name elements
 * rather than needing their work done first. Total, so a new reference is a decision here.
 */
const REFERENCE_ORDERS_WORK: Record<PlanReferenceField, boolean> = {
  'column.references': true,
  'resource.model': true,
  'policy.model': true,
  'navigation.policy': true,
  'action.body': true,
  'action.params': true,
  'action.query': true,
  'action.policy': true,
  'action.view': true,
  'action.resource': true,
  'route.action': true,
  'route.bind': true,
  'view.propResource': true,
  'view.formValidator': true,
  'view.formSubmitsTo': true,
  'view.actionRoute': true,
  'model.relationship': false,
  'question.affects': false,
  'flow.node': false,
  'task.covers': false,
  'acceptance.route': false,
  'acceptance.command': false,
  'acceptance.inertia': false,
  'acceptance.sideEffects': false,
  // Only a command behaviour waits for the models it seeds (RFC 0048 §4), which the pass after the route waits gives.
  'acceptance.seed': false,
  // Its direction depends on the side effect's kind; the ordering loop below gives it.
  'sideEffect.triggeredBy': true,
}

const ORDERING_FIELDS = Object.entries(REFERENCE_ORDERS_WORK)
  .filter(([, orders]) => orders)
  .map(([field]) => field as PlanReferenceField)

export function derivePlanTasks(plan: PlanDraft, options: DerivePlanTasksOptions = {}): PlanTaskDerivation {
  const threshold = splitThreshold(options.splitThreshold)
  const notes: PlanTaskNote[] = []
  const drafts = new Map<string, TaskDraft>()
  const modelById = new Map(plan.models.map((model) => [model.id, model]))
  const spellings = collectionSpellings(plan.models)

  const draft = (id: string, title: PlanTaskTitle): TaskDraft => {
    let found = drafts.get(id)
    if (!found) {
      found = { id, title, order: drafts.size, intentIds: [], elements: [], acceptanceIds: [], creates: [], dependsOn: new Set() }
      drafts.set(id, found)
    }
    return found
  }
  const entityDraft = (modelId: string): TaskDraft => {
    const model = modelById.get(modelId) as PlanModel
    return draft(entityTaskId(modelId), { kind: 'entity', model: modelId, name: model.name })
  }
  const crossDraft = (modelIds: readonly string[]): TaskDraft => {
    const sorted = [...modelIds].sort()
    return draft(crossTaskId(sorted), { kind: 'cross', models: sorted })
  }

  // Declared first, so document order among tasks is: Foundation, the models' slices, then the rest.
  const foundation = draft(FOUNDATION_TASK_ID, { kind: 'foundation' })
  const screens = plan.screens === 'first' ? draft(SCREENS_TASK_ID, { kind: 'screens' }) : undefined
  for (const model of plan.models) entityDraft(model.id)

  const actionsById = new Map(plan.controllers.flatMap((controller) => controller.actions.map((action) => [action.id, action] as const)))
  const created = screens ? screenElements(plan, actionsById) : undefined

  /** Element id → the tasks of the intents covering it. */
  const coveredBy = new Map<string, Set<TaskDraft>>()
  const intentTask = new Map<string, TaskDraft>()
  for (const intent of plan.tasks) {
    const model = modelNamed(plan.models, intent.entity)
    const task = model
      ? entityDraft(model.id)
      : draft(intentTaskId(plan, intent), { kind: 'story', intent: intent.id, name: intent.entity })
    intentTask.set(intent.id, task)
    task.intentIds.push(intent.id)
    for (const behaviour of intent.acceptance) {
      // A behaviour the route's guard or contract answers holds once the screens task registers the route.
      if (screens && created?.guarded.has(behaviour.id)) screens.acceptanceIds.push(behaviour.id)
      else task.acceptanceIds.push(behaviour.id)
    }
    for (const covered of intent.covers) {
      const bucket = coveredBy.get(covered)
      if (bucket) bucket.add(task)
      else coveredBy.set(covered, new Set([task]))
    }
  }

  /** Element id → its task, for every element including `existing` ones: a changed action follows an existing controller. */
  const owner = new Map<string, TaskDraft>()
  const hasWork = new Set<string>()
  /** Element id → the element it shares a fate with: an action its controller. */
  const follows = new Map<string, string>()

  const place = (
    task: TaskDraft,
    section: PlanElementSection,
    element: { id: string; change?: PlanChange },
    where: { file?: string; group?: string; step?: WorkStep } = {},
  ): void => {
    const row = PLAN_SECTION_STEP[section]
    owner.set(element.id, task)
    // A command has no `change`: naming it is asking for it to be run.
    const change = element.change?.kind ?? 'add'
    if (row === null || change === 'existing') return
    hasWork.add(element.id)
    task.elements.push({ id: element.id, section, ...row, ...(where.step ? { step: where.step } : {}), change, file: where.file ?? element.id, group: where.group })
  }

  const coveredOnce = (id: string): TaskDraft | undefined => {
    const tasks = coveredBy.get(id)
    return tasks?.size === 1 ? tasks.values().next().value : undefined
  }

  const unassigned: string[] = []
  const decide = (
    element: { id: string; change: PlanChange },
    evidence: { models?: string[]; users?: TaskDraft[]; className?: string; collection?: string; wiredThroughUsers?: boolean },
  ): TaskDraft => {
    const covered = coveredOnce(element.id)
    if (covered) return covered

    const models = distinct(evidence.models ?? []).filter((modelId) => modelById.has(modelId))
    if (models.length === 1) return entityDraft(models[0])
    if (models.length > 1) {
      const candidates = models.map((modelId) => modelById.get(modelId) as PlanModel)
      const named = modelNamedBy(candidates, spellings, evidence)
      return named !== undefined ? entityDraft(named) : crossDraft(models)
    }

    const users = distinct(evidence.users ?? [])
    if (users.length === 1) return users[0]
    // A validator or page completes at `wired`, through a mounted action using it: in Foundation, its step
    // could verify only by mounting a later task's route. The first user mounts one, and the others wait for it.
    if (users.length > 1) return evidence.wiredThroughUsers === true ? users[0] : foundation

    const named = modelNamedBy(plan.models, spellings, evidence)
    if (named !== undefined) return entityDraft(named)

    // An `existing` element is nobody's work, so where it lands is nobody's question.
    if (element.change.kind !== 'existing') unassigned.push(element.id)
    return foundation
  }

  const resourceModel = new Map(plan.resources.map((resource) => [resource.id, resource.model]))
  const policyModel = new Map(plan.policies.map((policy) => [policy.id, policy.model]))
  const viewModels = new Map(
    plan.views.map((view) => [view.id, distinct(view.props.map((prop) => resourceModel.get(prop.resource ?? '')))]),
  )

  // A command behaviours run lands with them, so their task has a step between the failing test and the
  // passing one (RFC 0046 §3). Any other stays in Foundation, where every task waits for it.
  const placements = planCommandPlacements(plan)
  for (const command of plan.commands) place(drafts.get(placements.get(command.id) ?? '') ?? foundation, 'commands', command)

  for (const model of plan.models) {
    // An altered table one other slice covers is that slice's edit (the `hasMany` a new child needs);
    // a table that is added, renamed or dropped anchors its own slice, since foreign-key order hangs on it.
    const covered = coveredOnce(model.id)
    const movable = model.change.kind === 'alter' || model.change.kind === 'existing'
    const task = movable && covered ? covered : entityDraft(model.id)
    place(task, 'models', model)
    for (const column of model.columns) place(task, 'columns', column, { file: model.id })
  }

  for (const resource of plan.resources) {
    place(decide(resource, { models: [resource.model], className: resource.name }), 'resources', resource)
  }
  for (const policy of plan.policies) {
    place(decide(policy, { models: [policy.model], className: policy.name }), 'policies', policy)
  }

  /** View id → the tasks of the controllers rendering it, filled as controllers are placed. */
  const renderedBy = new Map<string, TaskDraft[]>()
  const validatorUsers = new Map<string, TaskDraft[]>()
  const uses = (validator: string | undefined, task: TaskDraft): void => {
    if (validator !== undefined) push(validatorUsers, validator, task)
  }

  /** Action id → the one task covering every covered route to it, which routes are not placed yet to say. */
  const routeCoverage = new Map<string, Set<TaskDraft | undefined>>()
  for (const route of plan.routes) {
    if (!coveredBy.has(route.id)) continue
    const bucket = routeCoverage.get(route.action)
    if (bucket) bucket.add(coveredOnce(route.id))
    else routeCoverage.set(route.action, new Set([coveredOnce(route.id)]))
  }
  // An action completes at `wired`, which its route's mount and contract decide. Placed with an
  // uncovered controller, it would land in an earlier step than its route and make that step do
  // the route's work, which then passes the task's behaviours before its `tests` step sees them fail.
  const actionTask = (id: string): TaskDraft | undefined => {
    const covered = coveredOnce(id)
    if (covered) return covered
    const routes = routeCoverage.get(id)
    return routes?.size === 1 ? routes.values().next().value : undefined
  }

  for (const controller of plan.controllers) {
    const models: Array<string | undefined> = []
    const users: TaskDraft[] = []
    for (const action of controller.actions) {
      models.push(policyModel.get(action.authorization.policy?.id ?? ''))
      if (action.response.kind === 'resource') models.push(resourceModel.get(action.response.resource))
      if (action.response.kind === 'inertia') {
        for (const modelId of viewModels.get(action.response.view) ?? []) models.push(modelId)
      }
      const placed = actionTask(action.id)
      if (placed) users.push(placed)
    }
    // A controller whose every changed action one task took is that task's file, whatever its models say.
    const changed = controller.actions.filter((action) => action.change.kind !== 'existing').map((action) => actionTask(action.id))
    const settled = changed.length > 0 && changed.every((placed) => placed !== undefined && placed === changed[0]) ? changed[0] : undefined
    const task = coveredOnce(controller.id) ?? settled ?? decide(controller, { models: distinct(models), users, className: controller.className })
    place(task, 'controllers', controller)
    for (const action of controller.actions) {
      const own = actionTask(action.id) ?? task
      place(own, 'actions', action, { file: controller.id })
      if (own === task) follows.set(action.id, controller.id)
      uses(action.body, own)
      uses(action.params, own)
      uses(action.query, own)
      if (action.response.kind === 'inertia') push(renderedBy, action.response.view, own)
    }
  }

  const controllerOfAction = planElementParents(plan)
  for (const route of plan.routes) {
    const dispatchesTo = owner.get(route.action)
    // A nested route binds its parent's model too, so binds speak only when the action is not in the plan.
    const task = decide(route, {
      models: dispatchesTo ? [] : route.bind.map((bind) => bind.model),
      users: dispatchesTo ? [dispatchesTo] : [],
      collection: route.name.split('.')[0],
    })
    // A route to an action of the same task splits with the action's controller: the action completes only once a route mounts it.
    const file = dispatchesTo === task && hasWork.has(route.action) ? controllerOfAction.get(route.action) : undefined
    place(task, 'routes', route, { file: file ?? ROUTES_FILE })
  }

  for (const view of plan.views) {
    const group = view.page.split('/')[0]
    // The screens task writes the page; the action that renders it completes it, at `wired`, so its task owns it.
    const renderer = created?.views.has(view.id) ? renderedBy.get(view.id)?.[0] : undefined
    const task = renderer ?? decide(view, { models: viewModels.get(view.id), users: renderedBy.get(view.id), collection: group, wiredThroughUsers: true })
    if (created?.views.has(view.id)) place(task, 'views', view, { step: 'http' })
    else place(task, 'views', view, { group })
    uses(view.form?.validator, task)
  }

  for (const validator of plan.validators) {
    // A screens route's contract holds it, so it is wired from the commit that registers the route.
    if (screens && created?.validators.has(validator.id)) place(screens, 'validators', validator)
    else place(decide(validator, { users: validatorUsers.get(validator.id), className: validator.name, wiredThroughUsers: true }), 'validators', validator)
  }
  // RFC 0044 §4: a triggered side effect is placed after what it names, in document order where that is free.
  const triggered = plan.sideEffects.filter((effect) => effect.triggeredBy !== undefined)
  for (const effect of plan.sideEffects) {
    if (!triggered.includes(effect)) place(decide(effect, { className: effect.name }), 'sideEffects', effect)
  }
  const placeTriggered = (effect: PlanSideEffect): void => {
    const before = unassigned.length
    const decided = decide(effect, { className: effect.name })
    const triggers = effect.triggeredBy ?? []
    // A module's side effect stays where its name puts it: a root slice's scaffold writes the project root only.
    let moved: TaskDraft | undefined
    if (effect.module === undefined && effect.kind === 'listener') {
      // Foundation waits for nothing, so a listener there would be scaffolded before the event it imports.
      if (decided === foundation) moved = triggers.map((id) => owner.get(id)).find((task) => task !== undefined && task !== foundation)
    } else if (effect.module === undefined && coveredOnce(effect.id) === undefined) {
      // Its `wired` rests on the trigger's call, which a task waiting for this one would write only after it stalled.
      moved = triggers.filter((id) => hasWork.has(id)).map((id) => owner.get(id)).find((task) => task !== undefined)
    }
    if (moved) unassigned.length = before
    place(moved ?? decided, 'sideEffects', effect)
  }
  let pending = triggered
  while (pending.length > 0) {
    const ready = pending.filter((effect) => (effect.triggeredBy ?? []).every((id) => owner.has(id) || !pending.some((other) => other.id === id)))
    if (ready.length === 0) break
    for (const effect of ready) placeTriggered(effect)
    pending = pending.filter((effect) => !ready.includes(effect))
  }
  // Triggers that name each other in a cycle: each is placed as if its triggers had not been placed yet.
  for (const effect of pending) placeTriggered(effect)
  // An app-wide registration belongs to Foundation unless an intent covers it: that is no placement to ask about.
  for (const provider of plan.providers ?? []) place(coveredOnce(provider.id) ?? foundation, 'providers', provider)
  for (const entry of plan.config ?? []) place(coveredOnce(entry.id) ?? foundation, 'config', entry)
  for (const entry of plan.env ?? []) place(coveredOnce(entry.id) ?? foundation, 'env', entry)
  // RFC 0040 §5: an entry belongs to the task of the view its route renders; an application route's is Foundation's.
  for (const entry of plan.navigation ?? []) {
    const route = plan.routes.find((candidate) => candidate.id === entry.route)
    const response = route ? actionsById.get(route.action)?.response : undefined
    const linked = response?.kind === 'inertia' ? owner.get(response.view) : route ? owner.get(route.id) : undefined
    const file = { file: 'config/navigation.ts' }
    if (screens && created?.navigation.has(entry.id)) place(screens, 'navigation', entry, file)
    // Its `can` imports a model and names an ability no task has written when the screens are built.
    else if (screens && entry.can && entry.change.kind === 'add') {
      place(coveredOnce(entry.id) ?? owner.get(entry.can.policy) ?? linked ?? foundation, 'navigation', entry, { ...file, step: 'http' })
    } else place(coveredOnce(entry.id) ?? linked ?? foundation, 'navigation', entry, file)
  }

  /** Element id → the elements whose work it needs done first. An `existing` target is already there. */
  const needs = new Map<string, string[]>()
  const reads = (from: string, target: string | undefined): void => {
    if (target !== undefined && hasWork.has(target)) push(needs, from, target)
  }

  const byField = new Map<PlanReferenceField, PlanReference[]>()
  for (const reference of listPlanReferences(plan)) push(byField, reference.field, reference)
  const columnById = new Map(plan.models.flatMap((model) => model.columns.map((column) => [column.id, column] as const)))

  const effectKind = new Map(plan.sideEffects.map((effect) => [effect.id, effect.kind]))
  // A trigger's two ends are actions and side effects, so only theirs are asked.
  const droppedEnds = new Set([...plan.sideEffects, ...plan.controllers.flatMap((controller) => controller.actions)].filter((element) => element.change.kind === 'drop').map((element) => element.id))
  for (const field of ORDERING_FIELDS) {
    for (const reference of byField.get(field) ?? []) {
      // A listener imports its event, so it waits for it; what emits, dispatches or sends a class imports it, so it waits for the class.
      if (field === 'sideEffect.triggeredBy') {
        const [importer, imported] = effectKind.get(reference.from.id) === 'listener' ? [reference.from.id, reference.to] : [reference.to, reference.from.id]
        // A class is removed after what imports it, the reverse of how it is added, as a dropped table's foreign key is.
        if (droppedEnds.has(importer) || droppedEnds.has(imported)) reads(imported, importer)
        else reads(importer, imported)
        continue
      }
      if (field !== 'column.references') {
        reads(reference.from.id, reference.to)
        continue
      }
      // Tables are dropped child first, the reverse of how they are created.
      if (modelById.get(reference.to)?.change.kind === 'drop') reads(reference.to, reference.from.id)
      else if (columnById.get(reference.from.id)?.change.kind !== 'drop') reads(reference.from.id, reference.to)
    }
  }
  // A link waits for the route it links, which may sit in another task than the page it renders.
  for (const entry of plan.navigation ?? []) {
    if (entry.change.kind !== 'drop') reads(entry.id, plan.routes.find((route) => route.id === entry.route)?.id)
  }
  // An action an intent took from its controller is written into the controller's file, so it waits for the class; a dropped one goes first.
  for (const controller of plan.controllers) {
    for (const action of controller.actions) {
      if (controller.change.kind === 'drop') reads(controller.id, action.id)
      else reads(action.id, controller.id)
    }
  }

  /**
   * Foundation waits for nothing, so nothing in it may need another task's work. A unit
   * (an element and what shares its fate) joins the slice it needs, or the cross-entity
   * task of those slices, read through Foundation as a whole: needing a neighbour that
   * needs a slice is needing that slice, so placement does not follow scan order.
   * A story task is no slice to join, and the note below is the edge ordering then drops.
   */
  const units = new Map<string, WorkElement[]>()
  for (const element of foundation.elements) push(units, follows.get(element.id) ?? element.id, element)
  const unitOf = new Map<string, string>()
  for (const [head, unit] of units) {
    for (const element of unit) unitOf.set(element.id, head)
  }

  /** Unit head → the models of the slices it needs, which travel; a task that names none is no destination. */
  const slices = new Map<string, Set<string>>()
  /** Unit head → the Foundation units it reads, its own when the target is nobody's unit. */
  const neighbours = new Map<string, Set<string>>()
  for (const [head, unit] of units) {
    const models = new Set<string>()
    const read = new Set<string>()
    for (const element of unit) {
      for (const target of needs.get(element.id) ?? []) {
        const title = owner.get(target)?.title
        if (title === undefined || title.kind === 'foundation') read.add(unitOf.get(target) ?? head)
        else if (title.kind === 'entity') models.add(title.model)
        else if (title.kind === 'cross') for (const modelId of title.models) models.add(modelId)
      }
    }
    slices.set(head, models)
    neighbours.set(head, read)
  }
  // Each round adds a model to some unit or ends the loop, and the models are finite.
  for (let grew = true; grew; ) {
    grew = false
    for (const [head, read] of neighbours) {
      const models = slices.get(head) as Set<string>
      for (const neighbour of read) {
        for (const modelId of slices.get(neighbour) as Set<string>) {
          if (models.has(modelId)) continue
          models.add(modelId)
          grew = true
        }
      }
    }
  }

  for (const [head, unit] of units) {
    const models = [...(slices.get(head) as Set<string>)]
    if (models.length === 0) continue
    const to = models.length === 1 ? entityDraft(models[0]) : crossDraft(models)
    for (const element of unit) {
      to.elements.push(element)
      owner.set(element.id, to)
    }
  }
  foundation.elements = foundation.elements.filter((element) => owner.get(element.id) === foundation)
  if (screens && created) {
    uncreateFoundationWork(plan, created, { screens, foundation, owner, intentTask, actionsById })
    for (const id of [...created.views, ...created.routes]) screens.creates.push(id)
  }

  // A seed is the one place a plan says what a command reads (RFC 0048 §4). A route behaviour adds no wait: its task follows its route's.
  const editsModel = (modelId: string): boolean => hasWork.has(modelId) || (modelById.get(modelId)?.columns.some((column) => hasWork.has(column.id)) ?? false)
  const routeIds = new Set(plan.routes.map((route) => route.id))
  /** Each slice emptied into its parent's, by id. */
  const joined = new Map<string, TaskDraft>()
  /** Every wait the plan states, as `[waiting, waited for]`, read from where each element is placed now. Foundation and the screens task wait for none of these. */
  const statedWaits = (): Array<[TaskDraft, TaskDraft]> => {
    const waits: Array<[TaskDraft, TaskDraft]> = []
    const wait = (from: TaskDraft | undefined, on: TaskDraft | undefined): void => {
      if (from && on && from !== on && from !== foundation && from !== screens) waits.push([from, on])
    }
    for (const [from, targets] of needs) for (const target of targets) wait(owner.get(from), owner.get(target))
    for (const intent of plan.tasks) {
      for (const behaviour of intent.acceptance) {
        const { route } = behaviour
        if (!created?.guarded.has(behaviour.id) && route !== undefined && routeIds.has(route) && hasWork.has(route)) wait(intentTask.get(intent.id), owner.get(route))
        if (behaviour.command === undefined) continue
        for (const modelId of seededModels(behaviour)) if (editsModel(modelId)) wait(intentTask.get(intent.id), owner.get(modelId))
      }
    }
    // An intent naming a model is the plan's one way to say what its command reads, so the task waits for that model's edit wherever it landed.
    for (const taskId of new Set(placements.values())) {
      const task = drafts.get(taskId)
      if (task?.title.kind === 'entity') wait(task, owner.get(task.title.model))
    }
    // A cross-entity task waits for every slice it reads, whether or not the element it reads changes.
    for (const task of drafts.values()) {
      if (task.title.kind !== 'cross') continue
      for (const modelId of task.title.models) wait(task, joined.get(entityTaskId(modelId)) ?? drafts.get(entityTaskId(modelId)))
    }
    return waits
  }
  const joinOrder = joinChildSlices(plan, { drafts, owner, intentTask, joined, statedWaits })

  for (const [head, unit] of units) {
    if ((slices.get(head) as Set<string>).size > 0) continue
    const targets = distinct(unit.flatMap((element) => needs.get(element.id) ?? [])).filter(
      (target) => owner.get(target) !== foundation,
    )
    if (targets.length === 0) continue
    notes.push({
      kind: 'foundation-reference',
      message: `"${head}" carries Foundation work that needs ${targets.map((id) => `"${id}"`).join(', ')}, which a story task owns. Foundation waits for nothing, so that order is not kept. Cover "${head}" from one task to place it.`,
      ids: [head, ...targets],
    })
  }

  // Any one mounted route completes an action, so only an action with no live route in its own task depends on another task's mount.
  const liveRoutes = new Map<string, Array<(typeof plan.routes)[number]>>()
  for (const route of plan.routes) if (route.change.kind !== 'drop') push(liveRoutes, route.action, route)
  const dropped = new Set(plan.controllers.flatMap((controller) => controller.actions.filter((action) => action.change.kind === 'drop').map((action) => action.id)))
  for (const [actionId, routes] of liveRoutes) {
    const actionOwner = owner.get(actionId)
    if (!hasWork.has(actionId) || dropped.has(actionId) || routes.some((route) => owner.get(route.id) === actionOwner)) continue
    const elsewhere = routes.filter((route) => hasWork.has(route.id)).map((route) => route.id)
    if (elsewhere.length === 0) continue
    notes.push({
      kind: 'action-route-split',
      message: `"${actionId}" is owned by "${actionOwner?.id}", and every route to it by other tasks (${elsewhere.map((id) => `"${id}"`).join(', ')}). An action completes only once a route mounts it, so its step cannot complete without that task's work, and a behaviour on the route may pass before its tests step. Cover the action with one of its routes.`,
      ids: [actionId, ...elsewhere],
    })
  }

  for (const id of unassigned) {
    if (owner.get(id) !== foundation) continue
    notes.push({
      kind: 'element-unassigned',
      message: `"${id}" is covered by no single task, references no model and is named after none, so it is Foundation work. Cover it from one task to place it.`,
      ids: [id],
    })
  }

  const live = (task: TaskDraft | undefined): task is TaskDraft =>
    task !== undefined && (task.elements.length > 0 || task.acceptanceIds.length > 0 || task.creates.length > 0)

  for (const intent of plan.tasks) {
    const task = intentTask.get(intent.id) as TaskDraft
    if (!live(task)) {
      notes.push({
        kind: 'intent-empty',
        message: `Task "${intent.id}" brings no work of its own and states no behaviour, so no derived task answers it.`,
        ids: [intent.id],
      })
    } else if (task.title.kind === 'story') {
      notes.push({
        kind: 'intent-story',
        message: `Task "${intent.id}" names "${intent.entity}", which is no model of the plan. It is derived as a task of its own, after every task it reads.`,
        ids: [intent.id],
      })
    }
  }

  // Foundation waits for nothing: the edges this drops out of it are the notes above. The screens task waits for
  // Foundation alone, since every other task comes after it.
  const depend = (task: TaskDraft | undefined, on: TaskDraft | undefined): void => {
    if (task === screens && on !== foundation) return
    if (live(task) && live(on) && task !== on && task !== foundation) task.dependsOn.add(on.id)
  }

  for (const [from, on] of statedWaits()) depend(from, on)

  const tasks = [...drafts.values()].filter(live)
  for (const task of tasks) {
    depend(task, foundation)
    depend(task, screens)
  }

  breakCycles(tasks, notes)
  commandWaits(tasks, foundation, placements, owner, seededCommands(plan), notes)
  // A behaviour the screens task holds runs its test there, before every slice.
  const testTask = (intent: string, behaviour: string): TaskDraft | undefined => (screens && created?.guarded.has(behaviour) ? screens : intentTask.get(intent))
  const ordered = order(tasks, hintEdges(plan, tasks, intentTask, joined, notes))
  const position = new Map(ordered.map((task, index) => [task.id, index]))
  rowWaits(plan, tasks, testTask, owner, editsModel, position, notes)
  const documentOrder = new Map(listPlanElements(plan).map((ref, index) => [ref.id, index]))
  for (const task of tasks) {
    task.elements.sort((a, b) => (documentOrder.get(a.id) as number) - (documentOrder.get(b.id) as number))
    // A joined child's table references its parent's, so it comes after it: the `data` step may split between the two.
    const data = task.elements.filter((element) => element.step === 'data').sort((a, b) => (joinOrder.get(a.file) ?? 0) - (joinOrder.get(b.file) ?? 0))
    task.elements = task.elements.map((element) => (element.step === 'data' ? (data.shift() as WorkElement) : element))
    task.creates.sort((a, b) => (documentOrder.get(a) as number) - (documentOrder.get(b) as number))
  }

  const screensFiles = screens ? screensFilesOf(plan, screens, (id) => owner.get(id), modelById) : new Map<string, ScreensFileKinds>()
  return {
    tasks: ordered.map((task) => ({
      id: task.id,
      title: task.title,
      intentIds: task.intentIds,
      dependsOn: [...task.dependsOn].sort((a, b) => (position.get(a) as number) - (position.get(b) as number)),
      steps: stepsOf(task, threshold, options.apiOnly === true, modelById, screensFiles),
    })),
    notes,
  }
}

/**
 * What the task of a command does not wait for, once the edges are final. No plan element says what a
 * command reads, so a story task waits only for what its other work reads; a slice waits for the task
 * that edits its model, unless the two depend on each other and that edge was the one dropped.
 */
function commandWaits(
  tasks: readonly TaskDraft[],
  foundation: TaskDraft,
  placements: ReadonlyMap<string, string>,
  owner: ReadonlyMap<string, TaskDraft>,
  seeded: ReadonlySet<string>,
  notes: PlanTaskNote[],
): void {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const quoted = (ids: readonly string[]): string => ids.map((id) => `"${id}"`).join(', ')
  for (const task of tasks) {
    const placed = [...placements].filter(([, taskId]) => taskId === task.id).map(([commandId]) => commandId)
    if (placed.length === 0) continue
    const waited = waitedFor(byId, task.id)
    if (task.title.kind === 'entity') {
      const edits = owner.get(task.title.model)
      if (!edits || !byId.has(edits.id) || waited.has(edits.id)) continue
      notes.push({
        kind: 'command-model-unwaited',
        message: `"${task.id}" runs ${quoted(placed)} and names the model "${task.title.model}", which "${edits.id}" edits, but the two tasks depend on each other and "${task.id}" comes first in the plan, so it does not wait for that edit. State the behaviours of the command in a task that does not come before the edit.`,
        ids: [task.id, ...placed],
        unwaited: [edits.id],
      })
      continue
    }
    // A command every behaviour of which seeds its rows has said what it reads, and waits for those models' edits.
    const commands = placed.filter((id) => !seeded.has(id))
    if (task.title.kind !== 'story' || commands.length === 0) continue
    const others = tasks.filter((other) => other !== foundation && other.elements.length > 0 && !waited.has(other.id)).map((other) => other.id)
    if (others.length === 0) continue
    notes.push({
      kind: 'command-reads-unstated',
      message: `"${task.id}" runs ${quoted(commands)}, and a plan cannot say what a command reads, so the task does not wait for ${quoted(others)}. If a command reads a model one of them builds, name that model as the entity of the task stating its behaviours, which makes that task wait for the model's edit.`,
      ids: [task.id, ...commands],
      unwaited: others,
    })
  }
}

/** Every task `from` waits for, itself included, through `dependsOn`. */
function waitedFor(byId: ReadonlyMap<string, TaskDraft>, from: string): Set<string> {
  const waited = new Set<string>()
  const visit = (id: string): void => {
    if (waited.has(id)) return
    waited.add(id)
    for (const on of byId.get(id)?.dependsOn ?? []) visit(on)
  }
  visit(from)
  return waited
}

/** The commands whose every behaviour seeds rows, so that the plan says what they read (RFC 0048 §4). */
function seededCommands(plan: Pick<PlanDraft, 'tasks'>): Set<string> {
  const unseeded = new Set<string>()
  const seeded = new Set<string>()
  for (const behaviour of plan.tasks.flatMap((task) => task.acceptance)) {
    if (behaviour.command === undefined) continue
    ;(behaviour.seed === undefined ? unseeded : seeded).add(behaviour.command)
  }
  return new Set([...seeded].filter((id) => !unseeded.has(id)))
}

/** The models whose tables a behaviour's `expect.database` reads, each once. A dropped model's table is not one a row lands in. */
function expectedModels(plan: Pick<PlanDraft, 'models'>, behaviour: PlanDraft['tasks'][number]['acceptance'][number]): string[] {
  const tables = new Set((behaviour.expect.database ?? []).map((row) => row.table))
  return plan.models.filter((model) => model.change.kind !== 'drop' && tables.has(model.table)).map((model) => model.id)
}

/**
 * A behaviour whose test runs in a task that does not wait for the task editing a model whose rows it seeds
 * (RFC 0048 §4, Open Question 5) or reads back: a route behaviour, which adds no wait since more waits widen
 * the room for cycles, or a command behaviour whose wait a dependency cycle dropped. Read from the final edges.
 */
function rowWaits(
  plan: Pick<PlanDraft, 'models' | 'tasks'>,
  tasks: readonly TaskDraft[],
  testTask: (intent: string, behaviour: string) => TaskDraft | undefined,
  owner: ReadonlyMap<string, TaskDraft>,
  editsModel: (modelId: string) => boolean,
  position: ReadonlyMap<string, number>,
  notes: PlanTaskNote[],
): void {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const quoted = (ids: readonly string[]): string => ids.map((id) => `"${id}"`).join(', ')
  for (const intent of plan.tasks) {
    for (const behaviour of intent.acceptance) {
      const task = testTask(intent.id, behaviour.id)
      if (task === undefined || !byId.has(task.id)) continue
      const waited = waitedFor(byId, task.id)
      const unwaitedOf = (modelIds: readonly string[]): string[] =>
        modelIds.filter((modelId) => {
          const edits = owner.get(modelId)
          return editsModel(modelId) && edits !== undefined && byId.has(edits.id) && !waited.has(edits.id)
        })
      const editors = (modelIds: readonly string[]): string[] => [...new Set(modelIds.map((modelId) => (owner.get(modelId) as TaskDraft).id))]
      const that = (modelIds: readonly string[]): string => (modelIds.length === 1 ? 'that model' : 'those models')
      const seeded = unwaitedOf(seededModels(behaviour))
      if (seeded.length > 0) {
        const unwaited = editors(seeded)
        notes.push({
          kind: 'seed-model-unwaited',
          message: `"${task.id}" states "${behaviour.id}", which seeds rows of ${quoted(seeded)}, and does not wait for ${quoted(unwaited)}, which edits ${that(seeded)}, so its test may run before the table has what the seed sets. State the behaviour in a task that comes after that edit.`,
          ids: [task.id, behaviour.id, ...seeded],
          unwaited,
        })
      }
      // One finding per behaviour and model: a row it both seeds and reads back is the seed's.
      // Work that comes first anyway, by a hint or the plan's order, is done by the time the step is judged.
      const comesLater = (modelId: string): boolean => (position.get((owner.get(modelId) as TaskDraft).id) as number) > (position.get(task.id) as number)
      const expected = unwaitedOf(expectedModels(plan, behaviour)).filter((modelId) => !seeded.includes(modelId) && comesLater(modelId))
      if (expected.length > 0) {
        const unwaited = editors(expected)
        notes.push({
          kind: 'expected-model-unwaited',
          message: `"${task.id}" states "${behaviour.id}", which checks rows of ${quoted(expected)}, and does not wait for ${quoted(unwaited)}, which edits ${that(expected)}, so its step cannot pass until that work is done by hand. State the behaviour in a task that comes after that edit.`,
          ids: [task.id, behaviour.id, ...expected],
          unwaited,
        })
      }
    }
  }
}

function splitThreshold(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_SPLIT_THRESHOLD
  return Math.max(1, Math.floor(value))
}

/**
 * Makes `dependsOn` acyclic, which `plan:next` needs to ever return a task inside a
 * cycle. From the first stuck task in document order, following first unmet
 * dependencies must revisit a task; that loop's first member in document order loses
 * its edge into the loop. Mutual foreign keys are the case: one of them is a later migration.
 */
function breakCycles(tasks: readonly TaskDraft[], notes: PlanTaskNote[]): void {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const done = new Set<string>()
  const unmet = (task: TaskDraft): TaskDraft | undefined => {
    let first: TaskDraft | undefined
    for (const id of task.dependsOn) {
      const dependency = byId.get(id) as TaskDraft
      if (!done.has(id) && (!first || dependency.order < first.order)) first = dependency
    }
    return first
  }

  while (done.size < tasks.length) {
    const ready = tasks.find((task) => !done.has(task.id) && !unmet(task))
    if (ready) {
      done.add(ready.id)
      continue
    }

    const path: TaskDraft[] = []
    let at = tasks.find((task) => !done.has(task.id)) as TaskDraft
    while (!path.includes(at)) {
      path.push(at)
      at = unmet(at) as TaskDraft
    }
    const loop = path.slice(path.indexOf(at))
    const first = loop.reduce((a, b) => (b.order < a.order ? b : a))
    const dropped = loop[(loop.indexOf(first) + 1) % loop.length]
    first.dependsOn.delete(dropped.id)
    notes.push({
      kind: 'dependency-cycle',
      message: `${loop.map((task) => `"${task.id}"`).join(', ')} depend on each other. "${first.id}" comes first in the plan, so it no longer waits for "${dropped.id}"; what it needs from there is left to the later task.`,
      ids: loop.map((task) => task.id),
    })
  }
}

const HINT_PATTERN = /^\s*(\S+)\s+(before|after)\s+(\S+)\s*$/iu

export interface PlanHint {
  left: string
  relation: 'before' | 'after'
  right: string
}

/**
 * A hint is `<task> before <task>` or `<task> after <task>`, a task being a derived task
 * id, a `tasks[]` id, a model id, a model class or a table. Anything else orders nothing.
 */
export function parsePlanHint(hint: string): PlanHint | undefined {
  const match = HINT_PATTERN.exec(hint)
  if (!match) return undefined
  return { left: match[1], relation: match[2].toLowerCase() as PlanHint['relation'], right: match[3] }
}

/**
 * Each accepted hint is an ordering edge and never a dependency. One that a dependency,
 * or an earlier hint, already answers the other way is reported and dropped.
 */
function hintEdges(
  plan: PlanDraft,
  tasks: readonly TaskDraft[],
  intentTask: ReadonlyMap<string, TaskDraft>,
  joined: ReadonlyMap<string, TaskDraft>,
  notes: PlanTaskNote[],
): Map<string, Set<string>> {
  const live = new Set(tasks.map((task) => task.id))
  const after = new Map(tasks.map((task) => [task.id, new Set(task.dependsOn)]))

  const resolve = (name: string): string | undefined => {
    const model = modelNamed(plan.models, name)
    const named = live.has(name) || joined.has(name) ? name : (intentTask.get(name)?.id ?? (model ? entityTaskId(model.id) : undefined))
    const id = named === undefined ? undefined : (joined.get(named)?.id ?? named)
    return id !== undefined && live.has(id) ? id : undefined
  }
  /** Whether `from` already has to come after `target`, by any chain of edges. */
  const waitsFor = (from: string, target: string): boolean => {
    const seen = new Set([from])
    const stack = [from]
    while (stack.length > 0) {
      const at = stack.pop() as string
      if (at === target) return true
      for (const next of after.get(at) as Set<string>) {
        if (!seen.has(next)) {
          seen.add(next)
          stack.push(next)
        }
      }
    }
    return false
  }

  for (const hint of plan.hints) {
    const parsed = parsePlanHint(hint)
    const left = parsed ? resolve(parsed.left) : undefined
    const right = parsed ? resolve(parsed.right) : undefined
    if (!parsed || left === undefined || right === undefined || left === right) {
      notes.push({
        kind: 'hint-unreadable',
        message: `The hint "${hint}" is not "<task> before <task>" or "<task> after <task>" between two derived tasks, so it orders nothing.`,
        ids: [hint],
      })
      continue
    }
    const [first, second] = parsed.relation === 'before' ? [left, right] : [right, left]
    if (waitsFor(first, second)) {
      notes.push({
        kind: 'hint-contradiction',
        message: `The hint "${hint}" puts "${first}" before "${second}", but "${first}" has to come after it. The hint is ignored.`,
        ids: [hint, first, second],
      })
      continue
    }
    ;(after.get(second) as Set<string>).add(first)
  }
  return after
}

/** Topological order over an acyclic `after`, the earliest task in document order first among the ready ones. */
function order(tasks: readonly TaskDraft[], after: ReadonlyMap<string, Set<string>>): TaskDraft[] {
  const out: TaskDraft[] = []
  const done = new Set<string>()
  while (out.length < tasks.length) {
    const next = tasks.find((task) => {
      if (done.has(task.id)) return false
      for (const id of after.get(task.id) as Set<string>) {
        if (!done.has(id)) return false
      }
      return true
    }) as TaskDraft
    done.add(next.id)
    out.push(next)
  }
  return out
}

function stepsOf(
  task: TaskDraft,
  threshold: number,
  apiOnly: boolean,
  modelById: ReadonlyMap<string, PlanModel>,
  screensFiles: ReadonlyMap<string, ScreensFileKinds>,
): PlanDerivedStep[] {
  const steps: PlanDerivedStep[] = []
  const step = (kind: PlanStepKind, fields: Partial<PlanDerivedStep> = {}): PlanDerivedStep => ({
    id: `${task.id}/${kind}`,
    kind,
    elementIds: [],
    generates: [],
    acceptanceIds: [],
    verify: [...PLAN_STEP_VERIFY[kind]],
    ...fields,
  })
  if (task.title.kind === 'screens') return screensSteps(task, step)

  // The scaffold writes a new entity's first version and never an existing one's, so only a slice that adds its own model is scaffolded.
  const model = task.title.kind === 'entity' ? modelById.get(task.title.model) : undefined
  const scaffolded = !apiOnly && model?.change.kind === 'add' && task.elements.some((element) => element.id === model.id)
  if (scaffolded) {
    // The screens task wrote the entity's routes or validator file already, and the scaffold refuses a file that exists.
    const claimed = screensFiles.get(model.id)
    const generates = task.elements.filter(
      (element) => element.scaffoldable && element.change === 'add' && !(claimed?.routes && element.section === 'routes') && !(claimed?.validators && element.section === 'validators'),
    )
    const models = generates.filter((element) => element.section === 'models')
    steps.push(step('scaffold', { generates: generates.map((element) => element.id), ...(models.length > 1 ? { model: model.id } : {}) }))
  }
  if (task.acceptanceIds.length > 0) {
    // Failing first detects a test emptied to pass, which needs an implementation still to come.
    // With none, what the tests exercise is done by the tasks waited for, so they must pass.
    const verify: PlanVerifyCommand[] = task.elements.length > 0 ? [...PLAN_STEP_VERIFY.tests] : ['codegen', 'tests']
    steps.push(step('tests', { acceptanceIds: [...task.acceptanceIds], verify }))
  }

  for (const kind of STEP_ORDER) {
    const parts = split(
      task.elements.filter((element) => element.step === kind),
      threshold,
    )
    parts.forEach((elements, index) => {
      const part = parts.length > 1 ? { index: index + 1, of: parts.length } : undefined
      steps.push(
        step(kind, {
          id: part ? `${task.id}/${kind}/${part.index}` : `${task.id}/${kind}`,
          elementIds: elements.map((element) => element.id),
          ...(part ? { part } : {}),
        }),
      )
    })
  }

  const lastHttp = steps.filter((candidate) => candidate.kind === 'http').at(-1)
  lastHttp?.verify.splice(1, 0, 'typecheck')

  // The behaviours are judged where the routes are finished: the last `http` step, or the task's last work step without one.
  let verifies: PlanDerivedStep | undefined
  for (const candidate of steps) {
    if (candidate.kind === 'http' || verifies?.kind !== 'http') verifies = candidate
  }
  if (verifies && verifies.kind !== 'tests' && task.acceptanceIds.length > 0) {
    verifies.acceptanceIds = [...task.acceptanceIds]
    // Only here: a step without behaviours has no test to select, and `bun test` with no file runs the whole suite.
    if (!verifies.verify.includes('tests')) verifies.verify.push('tests')
  }
  return steps
}

/** Which of an entity's files the screens task writes: its routes file, its validator file. */
interface ScreensFileKinds {
  routes: boolean
  validators: boolean
}

function screensFilesOf(
  plan: PlanDraft,
  screens: TaskDraft,
  owner: (id: string) => TaskDraft | undefined,
  modelById: ReadonlyMap<string, PlanModel>,
): Map<string, ScreensFileKinds> {
  const routeModel = (id: string): PlanModel | undefined => {
    const title = owner(id)?.title
    return title?.kind === 'entity' ? modelById.get(title.model) : undefined
  }
  const validators = new Set(screens.elements.filter((element) => element.section === 'validators').map((element) => element.id))
  const { files } = screensWritesWith(plan, new Set(screens.creates), validators, routeModel)
  return new Map(files.map((file) => [file.model.id, { routes: file.routes.length > 0, validators: file.validators.length > 0 }]))
}

/** What the screens task's `pages` step writes, read from a derivation: `undefined` for a plan without screens first. */
export function planScreensWrites(plan: PlanDraft, derivation: PlanTaskDerivation): (PlanScreensWrites & { step: PlanDerivedStep }) | undefined {
  const step = derivation.tasks.find((task) => task.title.kind === 'screens')?.steps.find((candidate) => candidate.kind === 'pages')
  if (!step) return undefined
  const modelById = new Map(plan.models.map((model) => [model.id, model]))
  const routeModel = (id: string): PlanModel | undefined => {
    const title = derivation.tasks.find((task) => task.steps.some((candidate) => candidate.elementIds.includes(id)))?.title
    return title?.kind === 'entity' ? modelById.get(title.model) : undefined
  }
  const validatorIds = new Set(plan.validators.map((validator) => validator.id).filter((id) => step.elementIds.includes(id)))
  return { step, ...screensWritesWith(plan, new Set(step.creates ?? []), validatorIds, routeModel) }
}

/**
 * Packs elements into parts of at most `threshold` files, in document order. Elements
 * of one file never part, and a screen group moves to the next part whole rather than
 * straddle two, unless it is wider than a part by itself.
 */
function split(elements: readonly WorkElement[], threshold: number): WorkElement[][] {
  /** Screen group → file → its elements, both in the order first seen. */
  const groups = new Map<string, Map<string, WorkElement[]>>()
  for (const element of elements) {
    const key = element.group ?? ''
    let files = groups.get(key)
    if (!files) {
      files = new Map()
      groups.set(key, files)
    }
    push(files, element.file, element)
  }

  const parts: WorkElement[][] = []
  let current: WorkElement[] = []
  let used = 0
  const close = (): void => {
    if (current.length > 0) parts.push(current)
    current = []
    used = 0
  }

  for (const files of groups.values()) {
    if (used > 0 && used + files.size > threshold) close()
    for (const file of files.values()) {
      if (used === threshold) close()
      for (const element of file) current.push(element)
      used += 1
    }
  }
  close()
  // A file gathers elements from across the document (a route its controller's), so a part lists them back in document order.
  const position = new Map(elements.map((element, index) => [element, index]))
  for (const part of parts) part.sort((a, b) => (position.get(a) as number) - (position.get(b) as number))
  return parts
}

/** What screens first builds ahead of every entity (RFC 0040 §5): only elements the plan adds. */
interface ScreenElements {
  views: Set<string>
  /** Routes a fixture can answer: their action renders a view or redirects. A JSON route stays in its task. */
  routes: Set<string>
  /** Added validators a created route's contract or a created page's form names. */
  validators: Set<string>
  /** Added entries with no `can`, linking a route the screens task registers or one the application has. */
  navigation: Set<string>
  /**
   * Behaviours on a created route that its middleware or contract answers with no action behind it: a guest sent
   * away by `auth`, or errors from the request's own schema, with no row or side effect expected.
   */
  guarded: Set<string>
}

function screenElements(plan: PlanDraft, actionsById: ReadonlyMap<string, PlanDraft['controllers'][number]['actions'][number]>): ScreenElements {
  const views = new Set(plan.views.filter((view) => view.change.kind === 'add').map((view) => view.id))
  const routes = new Set<string>()
  const named = new Set<string | undefined>()
  for (const route of plan.routes) {
    const action = actionsById.get(route.action)
    if (route.change.kind !== 'add' || (action?.response.kind !== 'inertia' && action?.response.kind !== 'redirect')) continue
    routes.add(route.id)
    named.add(action.body).add(action.params).add(action.query)
  }
  for (const view of plan.views) if (views.has(view.id) && view.form && routes.has(view.form.submitsTo)) named.add(view.form.validator)
  const validators = new Set(plan.validators.filter((validator) => validator.change.kind === 'add' && named.has(validator.id)).map((validator) => validator.id))
  // A route the plan does not touch is live already, whether the entry names it or gives its `existing` element.
  const planRoutes = new Map(plan.routes.map((route) => [route.id, route.change.kind]))
  const linkable = (route: string): boolean => routes.has(route) || (planRoutes.get(route) ?? 'existing') === 'existing'
  const navigation = new Set(
    (plan.navigation ?? [])
      .filter((entry) => entry.change.kind === 'add' && !entry.can && linkable(entry.route))
      .map((entry) => entry.id),
  )
  const guarded = new Set<string>()
  const routeById = new Map(plan.routes.map((route) => [route.id, route]))
  for (const behaviour of plan.tasks.flatMap((intent) => intent.acceptance)) {
    const route = behaviour.route === undefined || !routes.has(behaviour.route) ? undefined : routeById.get(behaviour.route)
    const action = route ? actionsById.get(route.action) : undefined
    if (!route || !action) continue
    const schema = describeMethod(route.method).bodyCarrying ? action.body : action.query
    const { errors, database, sideEffects } = behaviour.expect
    const refused = behaviour.kind === 'validation' && schema !== undefined && (errors?.length ?? 0) > 0 && database === undefined && sideEffects === undefined
    if ((behaviour.kind === 'unauthenticated' && route.middleware.includes('auth')) || refused) guarded.add(behaviour.id)
  }
  return { views, routes, validators, navigation, guarded }
}

/**
 * The screens task's steps: its behaviours fail before the routes are registered, then one `pages` step writes
 * the pages, registers the routes on their fixtures and completes the validators and entries they need.
 */
function screensSteps(task: TaskDraft, step: (kind: PlanStepKind, fields?: Partial<PlanDerivedStep>) => PlanDerivedStep): PlanDerivedStep[] {
  const steps: PlanDerivedStep[] = []
  if (task.acceptanceIds.length > 0) steps.push(step('tests', { acceptanceIds: [...task.acceptanceIds] }))
  const pages = step('pages', { elementIds: task.elements.map((element) => element.id), creates: [...task.creates] })
  // The static build is what a person walks, and needs no database or environment to make.
  pages.verify.push('build:prototype')
  if (task.acceptanceIds.length > 0) {
    pages.acceptanceIds = [...task.acceptanceIds]
    pages.verify.push('tests')
  }
  steps.push(pages)
  return steps
}

/**
 * Foundation comes before the screens task, so it completes nothing the screens task creates: a route Foundation
 * owns, and a page an action of Foundation renders, are built there as without screens first, with the behaviours
 * moved for them and the validators only they name.
 */
function uncreateFoundationWork(
  plan: PlanDraft,
  created: ScreenElements,
  tasks: {
    screens: TaskDraft
    foundation: TaskDraft
    owner: Map<string, TaskDraft>
    intentTask: ReadonlyMap<string, TaskDraft>
    actionsById: ReadonlyMap<string, PlanDraft['controllers'][number]['actions'][number]>
  },
): void {
  const { screens, foundation, owner, intentTask, actionsById } = tasks
  const inFoundation = (id: string): boolean => owner.get(id) === foundation
  const routes = plan.routes.filter((route) => created.routes.has(route.id) && inFoundation(route.id))
  if (routes.length === 0 && ![...created.views].some(inFoundation)) return
  for (const route of routes) created.routes.delete(route.id)
  for (const view of created.views) {
    const rendered = plan.controllers.some((controller) =>
      controller.actions.some((action) => action.response.kind === 'inertia' && action.response.view === view && inFoundation(action.id)),
    )
    if (rendered || inFoundation(view)) created.views.delete(view)
  }

  const kept = new Set<string | undefined>()
  for (const route of plan.routes) {
    const action = created.routes.has(route.id) ? actionsById.get(route.action) : undefined
    if (action) kept.add(action.body).add(action.params).add(action.query)
  }
  for (const view of plan.views) if (created.views.has(view.id) && view.form && created.routes.has(view.form.submitsTo)) kept.add(view.form.validator)
  for (const element of screens.elements) {
    if (element.section !== 'validators' || kept.has(element.id)) continue
    created.validators.delete(element.id)
    foundation.elements.push(element)
    owner.set(element.id, foundation)
  }
  screens.elements = screens.elements.filter((element) => owner.get(element.id) === screens)

  const order = new Map(plan.tasks.flatMap((intent) => intent.acceptance).map((behaviour, index) => [behaviour.id, index]))
  for (const intent of plan.tasks) {
    for (const behaviour of intent.acceptance) {
      if (!created.guarded.has(behaviour.id) || (behaviour.route !== undefined && created.routes.has(behaviour.route))) continue
      created.guarded.delete(behaviour.id)
      const task = intentTask.get(intent.id) as TaskDraft
      task.acceptanceIds.push(behaviour.id)
      task.acceptanceIds.sort((a, b) => (order.get(a) as number) - (order.get(b) as number))
    }
  }
  screens.acceptanceIds = screens.acceptanceIds.filter((id) => created.guarded.has(id))
}

/** The sections a request, a person or a command reaches: a slice holding none of them is only ever read through another's. */
const SURFACE_SECTIONS: ReadonlySet<PlanElementSection> = new Set(['controllers', 'actions', 'routes', 'views', 'commands', 'navigation'])

/**
 * Moves an added model with no surface and no behaviour into the slice of the parent it references, whose actions write
 * its rows: the first whose behaviours seed or check them, else the only added parent, where that has a use for it.
 * Records each emptied task's id in `joined` with the task that took its work, and returns the moved models in the
 * order they joined, counted from 1: a model only joins after every model it references.
 */
function joinChildSlices(
  plan: PlanDraft,
  tasks: { drafts: ReadonlyMap<string, TaskDraft>; owner: Map<string, TaskDraft>; intentTask: Map<string, TaskDraft>; joined: Map<string, TaskDraft>; statedWaits: () => Array<[TaskDraft, TaskDraft]> },
): Map<string, number> {
  const { drafts, owner, intentTask, joined, statedWaits } = tasks
  const modelById = new Map(plan.models.map((model) => [model.id, model]))
  const stated = new Set<TaskDraft>()
  /** Model id → the tasks whose behaviours seed or check its rows. */
  const readers = new Map<string, Set<TaskDraft>>()
  for (const intent of plan.tasks) {
    const task = intentTask.get(intent.id) as TaskDraft
    if (intent.acceptance.length > 0) stated.add(task)
    for (const behaviour of intent.acceptance) {
      for (const modelId of [...seededModels(behaviour), ...expectedModels(plan, behaviour)]) {
        const found = readers.get(modelId)
        if (found) found.add(task)
        else readers.set(modelId, new Set([task]))
      }
    }
  }

  /** The added model a slice is named after, while the slice still owns it. */
  const addedModel = (task: TaskDraft): PlanModel | undefined => {
    const model = task.title.kind === 'entity' ? modelById.get(task.title.model) : undefined
    return model?.change.kind === 'add' && owner.get(model.id) === task ? model : undefined
  }
  const hasSurface = (task: TaskDraft): boolean => stated.has(task) || task.elements.some((element) => SURFACE_SECTIONS.has(element.section))
  const referencedModels = (models: readonly PlanModel[]): PlanModel[] =>
    distinct(models.flatMap((model) => model.columns.map((column) => (column.references ? modelById.get(column.references.model) : undefined))))
  const modelsOf = (task: TaskDraft): PlanModel[] => task.elements.flatMap((element) => (element.section === 'models' ? (modelById.get(element.id) ?? []) : []))

  /** Whether `column` references one `task` adds to a model it does not add, which its `data` step writes after the scaffold. */
  const addsToExisting = (task: TaskDraft, { references }: PlanModel['columns'][number]): boolean => {
    const target = references ? modelById.get(references.model) : undefined
    if (!references || !target || target.change.kind === 'add') return false
    return target.columns.some((column) => column.name === references.column && column.change.kind !== 'existing' && owner.get(column.id) === task)
  }

  const parentOf = (task: TaskDraft): TaskDraft | undefined => {
    const own = addedModel(task)
    if (!own || hasSurface(task)) return undefined
    const models = modelsOf(task)
    const references = referencedModels(models).filter((target) => owner.get(target.id) !== task)
    const parents = distinct(references.map((target) => (target.change.kind === 'add' ? owner.get(target.id) : undefined))).filter((parent) => {
      const target = addedModel(parent)
      // A scaffold step writes one app root, and no column the parent's task adds to a table that exists already.
      if (!target || target.module !== own.module || models.some((model) => model.columns.some((column) => addsToExisting(parent, column)))) return false
      // Tables that reference each other in one file give each a type inferred from the other's (TS7022).
      return !referencedModels(modelsOf(parent)).some((target) => models.includes(target))
    })
    const reading = parents.filter((parent) => models.some((model) => readers.get(model.id)?.has(parent)))
    const candidates = reading.length > 0 ? reading : parents.length === 1 && hasSurface(parents[0]) ? parents : []
    if (candidates.length === 0) return undefined

    const waits = new Map<TaskDraft, Set<TaskDraft>>()
    for (const [from, on] of statedWaits()) {
      const targets = waits.get(from)
      if (targets) targets.add(on)
      else waits.set(from, new Set([on]))
    }
    /** Whether `from` waits for `to` by way of a third task, which joining the two would close into a cycle. */
    const waitsThrough = (from: TaskDraft, to: TaskDraft): boolean => {
      const seen = new Set([from])
      const stack = [...(waits.get(from) ?? [])].filter((next) => next !== to)
      while (stack.length > 0) {
        const at = stack.pop() as TaskDraft
        if (at === to) return true
        if (seen.has(at)) continue
        seen.add(at)
        for (const next of waits.get(at) ?? []) stack.push(next)
      }
      return false
    }
    return candidates.find((parent) => !waitsThrough(task, parent) && !waitsThrough(parent, task))
  }

  const joinOrder = new Map<string, number>()
  // A join may give a grandchild's parent its surface, so each one starts the walk again; every join empties a task.
  for (let moved = true; moved; ) {
    moved = false
    for (const task of drafts.values()) {
      const parent = parentOf(task)
      if (!parent) continue
      for (const model of modelsOf(task)) joinOrder.set(model.id, joinOrder.size + 1)
      for (const element of task.elements) {
        parent.elements.push(element)
        owner.set(element.id, parent)
      }
      task.elements = []
      parent.intentIds.push(...task.intentIds)
      for (const [intentId, holder] of intentTask) if (holder === task) intentTask.set(intentId, parent)
      for (const [id, holder] of joined) if (holder === task) joined.set(id, parent)
      joined.set(task.id, parent)
      moved = true
      break
    }
  }
  return joinOrder
}
