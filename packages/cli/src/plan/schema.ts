/**
 * The implementation plan document (RFC 0030 §1). One Zod schema is both the JSON
 * Schema a producer is held to and the validator for whatever comes back.
 * Objects are strict and values are never open records: a structured-output
 * producer needs `additionalProperties: false` throughout, which is why free-form
 * values travel as JSON text (`PlanJsonValue`).
 */

import { z } from 'zod'

import type { GurenPluginEnvType } from '../plugin-env'
import { PLAN_VERSION, SUPPORTED_PLAN_VERSIONS, VERSIONED_CONTENT, type VersionedPlanContent } from './version'

export { PLAN_VERSION, SUPPORTED_PLAN_VERSIONS }

export const NonEmptySchema = z.string().min(1)

// BCP 47 in its common shape (`en`, `ja`, `pt-BR`, `zh-Hant-TW`); the page puts it on `<html lang>`.
export const LocaleSchema = z.string().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/)

export const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_.:-]*$/

// `constructor` and `toString` match the pattern, and any consumer that keys a plain
// object by id reads the inherited function back instead of `undefined`.
export const IdSchema = z
  .string()
  .regex(ID_PATTERN)
  .refine((id) => !(id in Object.prototype), { message: 'must not name an Object.prototype member' })

/**
 * `rename.from` is the previous value of the element's primary name: a model's class
 * `name`, a column's property `name`, a route's `name`. A table renamed under an
 * unchanged class says so with `PlanModel.tableRenamedFrom`.
 */
const ChangeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('existing') }),
  z.strictObject({ kind: z.literal('add') }),
  z.strictObject({ kind: z.literal('alter') }),
  z.strictObject({ kind: z.literal('rename'), from: NonEmptySchema }),
  z.strictObject({ kind: z.literal('drop'), reason: NonEmptySchema }),
])

/** An entry of a list in `createApp()` is added or named as already there; changing or removing one stays a person's. */
const EntryChangeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('existing') }),
  z.strictObject({ kind: z.literal('add') }),
])

const DataMigrationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('none'), reason: NonEmptySchema }),
  z.strictObject({ kind: z.literal('backfill'), description: NonEmptySchema }),
  z.strictObject({ kind: z.literal('manual'), description: NonEmptySchema }),
])

/** A named value whose content is JSON text, e.g. `{ name: 'published', json: 'true' }`. */
const PlanJsonValueSchema = z.strictObject({
  name: NonEmptySchema,
  json: z.string().refine(isJsonText, { message: 'must be valid JSON text' }),
})

export const PLAN_COLUMN_TYPES = [
  'string',
  'text',
  'integer',
  'number',
  'decimal',
  'boolean',
  'date',
  'datetime',
  'json',
  'uuid',
] as const

export const PlanColumnSchema = z.strictObject({
  id: IdSchema,
  /** The model property. `columnName` is the SQL name where the two differ. */
  name: NonEmptySchema,
  columnName: NonEmptySchema.optional(),
  change: ChangeSchema,
  type: z.enum(PLAN_COLUMN_TYPES),
  /** `decimal` only. */
  precision: z.number().int().positive().optional(),
  scale: z.number().int().nonnegative().optional(),
  /** `datetime` only; Postgres stores the two as different column types. */
  withTimezone: z.boolean().optional(),
  nullable: z.boolean(),
  unique: z.boolean(),
  index: z.boolean(),
  primaryKey: z.boolean().optional(),
  /** The default as the schema would write it, as text: `false`, `'draft'`, `now()`. */
  default: z.string().optional(),
  references: z
    .strictObject({
      model: IdSchema,
      column: NonEmptySchema,
      onDelete: z.enum(['cascade', 'restrict', 'set null', 'no action']).optional(),
    })
    .optional(),
  dataMigration: DataMigrationSchema.optional(),
})

const PlanRelationshipSchema = z.strictObject({
  name: NonEmptySchema,
  type: z.enum(['hasOne', 'hasMany', 'belongsTo', 'belongsToMany']),
  target: IdSchema,
})

export const PlanModelSchema = z.strictObject({
  id: IdSchema,
  change: ChangeSchema,
  name: NonEmptySchema,
  table: NonEmptySchema,
  tableRenamedFrom: NonEmptySchema.optional(),
  module: NonEmptySchema.optional(),
  /** On an `existing` or `alter` model, only the columns the plan touches or references. */
  columns: z.array(PlanColumnSchema),
  /** Constraints spanning columns; a single-column one is the column's own `unique` / `index`. */
  indexes: z
    .array(z.strictObject({ columns: z.array(NonEmptySchema).min(2), unique: z.boolean() }))
    .default([]),
  relationships: z.array(PlanRelationshipSchema),
  fillable: z.array(z.string()),
  dataMigration: DataMigrationSchema.optional(),
})

export const PlanValidatorSchema = z.strictObject({
  id: IdSchema,
  change: ChangeSchema,
  name: NonEmptySchema,
  module: NonEmptySchema.optional(),
  fields: z.array(
    z.strictObject({
      name: NonEmptySchema,
      /** The validated value's type, not what the client sends: a coerced or piped field is its result. */
      type: z.enum(PLAN_COLUMN_TYPES),
      /** Whether a client must send a non-null value: `.optional()`, `.nullish()`, `.nullable()`, `.default()`, `.prefault()`, `.catch()` and a `z.coerce.*` that accepts `null` make it `false`. */
      required: z.boolean(),
      /** Prose; `plan:status` compares only `min <n>`, `max <n>`, `email`, `url` and `uuid`. */
      rules: z.array(z.string()),
    }),
  ),
})

const PlanResponseSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('inertia'), view: IdSchema }),
  z.strictObject({ kind: z.literal('redirect'), to: NonEmptySchema }),
  z.strictObject({ kind: z.literal('resource'), resource: IdSchema }),
  z.strictObject({ kind: z.literal('json'), description: NonEmptySchema }),
  z.strictObject({ kind: z.literal('empty') }),
])

export const PlanActionSchema = z.strictObject({
  id: IdSchema,
  change: ChangeSchema,
  name: NonEmptySchema,
  params: IdSchema.optional(),
  query: IdSchema.optional(),
  body: IdSchema.optional(),
  /** The action reads no request body, so a body-carrying method needs no body validator. `true` or absent, so a plan without it hashes as before. */
  noBody: z.literal(true).optional(),
  authorization: z.strictObject({
    middleware: z.array(z.string()),
    policy: z.strictObject({ id: IdSchema, ability: NonEmptySchema }).optional(),
    /** Every signed-in user may: the policy, where there is one, denies none of them, so there is no forbidden case. */
    anyUser: z.literal(true).optional(),
  }),
  response: PlanResponseSchema,
  rules: z.array(z.string()),
})

export const PlanControllerSchema = z.strictObject({
  id: IdSchema,
  change: ChangeSchema,
  className: NonEmptySchema,
  module: NonEmptySchema.optional(),
  actions: z.array(PlanActionSchema),
})

export const PLAN_HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'QUERY'] as const

export const PlanRouteSchema = z.strictObject({
  id: IdSchema,
  change: ChangeSchema,
  method: z.enum(PLAN_HTTP_METHODS),
  path: z.string().startsWith('/'),
  name: NonEmptySchema,
  action: IdSchema,
  middleware: z.array(z.string()),
  /** `key` is the lookup column; absent means the primary key. */
  bind: z.array(z.strictObject({ param: NonEmptySchema, model: IdSchema, key: NonEmptySchema.optional() })),
  agent: z.strictObject({ toolName: NonEmptySchema, readOnly: z.boolean() }).optional(),
})

export const PlanViewSchema = z.strictObject({
  id: IdSchema,
  change: ChangeSchema,
  page: NonEmptySchema,
  module: NonEmptySchema.optional(),
  purpose: NonEmptySchema,
  props: z.array(
    z.strictObject({ name: NonEmptySchema, type: NonEmptySchema, resource: IdSchema.optional() }),
  ),
  form: z
    .strictObject({
      validator: IdSchema,
      submitsTo: IdSchema,
      fields: z.array(
        z.strictObject({
          field: NonEmptySchema,
          label: NonEmptySchema,
          input: z.enum(['text', 'textarea', 'number', 'checkbox', 'select', 'date', 'datetime', 'file', 'hidden']),
        }),
      ),
    })
    .optional(),
  actions: z.array(z.strictObject({ label: NonEmptySchema, route: IdSchema })),
  states: z.strictObject({
    empty: z.string().optional(),
    error: z.string().optional(),
    loading: z.string().optional(),
  }),
})

export const PlanResourceSchema = z.strictObject({
  id: IdSchema,
  change: ChangeSchema,
  name: NonEmptySchema,
  module: NonEmptySchema.optional(),
  model: IdSchema,
  fields: z.array(z.strictObject({ name: NonEmptySchema, type: NonEmptySchema })),
})

export const PlanPolicySchema = z.strictObject({
  id: IdSchema,
  change: ChangeSchema,
  name: NonEmptySchema,
  module: NonEmptySchema.optional(),
  model: IdSchema,
  abilities: z.array(z.strictObject({ name: NonEmptySchema, rule: NonEmptySchema })),
})

export const PlanSideEffectSchema = z.strictObject({
  id: IdSchema,
  change: ChangeSchema,
  kind: z.enum(['job', 'event', 'listener', 'mail', 'notification']),
  name: NonEmptySchema,
  module: NonEmptySchema.optional(),
  trigger: NonEmptySchema,
  /**
   * The elements that cause it, by id (RFC 0044 §4): for an event the actions, jobs and listeners
   * emitting it, for a listener its one event, for the rest what dispatches or sends it. Beside the
   * prose `trigger`, which keeps the conditions an id cannot. Absent, never empty, so a plan without
   * it keeps its hash.
   */
  triggeredBy: z.array(IdSchema).min(1).optional(),
  description: NonEmptySchema,
})

/** A file's stem and the binding it is imported under, which is spliced into its path: no separator, no extension. */
const EntryNameSchema = z.string().regex(/^[A-Za-z_$][\w$]*$/u, { message: 'must be an identifier, the stem of its file' })

/** A provider class at `app/Providers/<className>.ts`, a default export, in the `providers` of `createApp()` (RFC 0040 §5). */
export const PlanProviderSchema = z.strictObject({
  id: IdSchema,
  change: EntryChangeSchema,
  className: EntryNameSchema,
  purpose: NonEmptySchema,
})

/** A config definition `config/<name>.ts` default-exports, bound as `name` in the `config` of `createApp()` (RFC 0040 §5). */
export const PlanConfigSchema = z.strictObject({
  id: IdSchema,
  change: EntryChangeSchema,
  name: EntryNameSchema,
})

/** The `Env` builders a planned key may name: the ones `guren plugin` declares a manifest's key with. */
export const PLAN_ENV_TYPES = ['string', 'url', 'number', 'port', 'boolean', 'enum'] as const satisfies readonly GurenPluginEnvType[]

/**
 * A key of `defineEnv({ … })` in `config/env.ts` (RFC 0040 §5), stated as `guren plugin` states a manifest's key:
 * the declaration it means is the one `envEntrySchemaSource()` writes for it, `description` its `.describe()`.
 */
export const PlanEnvSchema = z.strictObject({
  id: IdSchema,
  change: EntryChangeSchema,
  // `defineEnv()`'s own pattern (ENV_KEY_PATTERN in packages/server/src/config/env.ts); keep the two alike.
  key: z.string().regex(/^[A-Z_][A-Z0-9_]*$/u, { message: 'must be an environment variable name (A-Z, 0-9 and _)' }),
  type: z.enum(PLAN_ENV_TYPES).optional(),
  choices: z.array(NonEmptySchema).optional(),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  required: z.boolean().optional(),
  secret: z.boolean().optional(),
  description: NonEmptySchema.optional(),
})

/** An entry is known by its route, so it is never renamed: a new route is a drop and an add. */
const NavigationChangeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('existing') }),
  z.strictObject({ kind: z.literal('add') }),
  z.strictObject({ kind: z.literal('alter') }),
  z.strictObject({ kind: z.literal('drop'), reason: NonEmptySchema }),
])

export const PLAN_NAVIGATION_AUTH = ['any', 'required', 'guest'] as const

/**
 * An entry of `config/navigation.ts` (RFC 0040 §5), one per route: `route` is the id of a route the plan
 * declares or the name of one the application has. `can` names a policy element and one of its abilities.
 */
export const PlanNavigationSchema = z.strictObject({
  id: IdSchema,
  change: NavigationChangeSchema,
  route: NonEmptySchema,
  label: NonEmptySchema.optional(),
  auth: z.enum(PLAN_NAVIGATION_AUTH).optional(),
  // A list rather than a record, since a structured-output producer needs every object closed; the values are the ones `readNavigationFile()` reads.
  where: z.array(z.strictObject({ field: NonEmptySchema, value: z.union([z.string(), z.number(), z.boolean(), z.null()]) })).optional(),
  can: z.strictObject({ ability: NonEmptySchema, policy: IdSchema }).optional(),
})

export const PLAN_FLOW_NODE_KINDS = ['actor', 'page', 'route', 'action', 'job', 'event', 'store', 'external', 'decision'] as const

/**
 * A step in a flow. `element` points at the plan element the step is, which is what
 * makes a flow part of the document rather than a picture beside it: the page links
 * the node to that element's card, and §2 checks the id resolves.
 */
const PlanFlowNodeSchema = z.strictObject({
  id: IdSchema,
  label: NonEmptySchema,
  kind: z.enum(PLAN_FLOW_NODE_KINDS),
  element: IdSchema.optional(),
})

const PlanFlowEdgeSchema = z.strictObject({
  from: IdSchema,
  to: IdSchema,
  label: z.string().optional(),
  /** `async` is a step the caller does not wait for: a queued job, an event. */
  kind: z.enum(['sync', 'async']).default('sync'),
})

/**
 * A flow the plan describes, as a graph rather than as diagram source. Guren draws it,
 * so a plan cannot carry markup or a layout, and one flow renders the same everywhere
 * (RFC 0030 §3: no Mermaid, and no CDN).
 */
export const PlanFlowSchema = z.strictObject({
  id: IdSchema,
  change: ChangeSchema,
  title: NonEmptySchema,
  description: z.string().optional(),
  nodes: z.array(PlanFlowNodeSchema).min(1),
  edges: z.array(PlanFlowEdgeSchema),
})

export const PlanCommandSchema = z.strictObject({
  id: IdSchema,
  command: NonEmptySchema,
  reason: NonEmptySchema,
})

/** Where the rows of `expect.order` and `expect.rows` are read: a command's lines, a page's prop, or a JSON body (RFC 0046 §3). */
export const PlanRowsSourceSchema = z.union([
  z.strictObject({ prop: NonEmptySchema }),
  z.strictObject({ json: z.string() }),
  z.strictObject({
    lines: z.strictObject({ separator: z.enum(['tab', 'comma', 'space']), fields: z.array(NonEmptySchema).min(1) }),
  }),
])

export const PlanOrderSchema = z.strictObject({
  rows: PlanRowsSourceSchema,
  by: z
    .array(z.strictObject({ key: NonEmptySchema, direction: z.enum(['asc', 'desc']), as: z.literal('number').optional() }))
    .min(1),
})

export const PlanExpectedRowsSchema = z.strictObject({
  rows: PlanRowsSourceSchema,
  has: z.array(PlanJsonValueSchema).min(1).optional(),
  missing: z.array(PlanJsonValueSchema).min(1).optional(),
})

/** A seeded row's name: the scaffold binds a `const` to it, so it is an identifier. */
const SeedNameSchema = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
  .refine((name) => !(name in Object.prototype), { message: 'must not name an Object.prototype member' })

/**
 * A row the behaviour's test inserts before its request, in the listed order (RFC 0048 §1): a model of
 * the plan, its attributes by the plan's column names, and attributes set to a column of an earlier row.
 */
export const PlanSeedRowSchema = z.strictObject({
  as: SeedNameSchema,
  model: IdSchema,
  values: z.array(PlanJsonValueSchema).min(1).optional(),
  refs: z.array(z.strictObject({ name: NonEmptySchema, row: SeedNameSchema, column: NonEmptySchema.optional() })).min(1).optional(),
})

export const ACCEPTANCE_KINDS = [
  'success',
  'validation',
  'unauthenticated',
  'forbidden',
  'not-found',
  'state',
] as const

export const AcceptanceSchema = z.strictObject({
  id: IdSchema,
  description: NonEmptySchema,
  kind: z.enum(ACCEPTANCE_KINDS),
  actor: NonEmptySchema,
  /** Exactly one of `route` and `command`, held on the plan: `revision.ts` omits from this object, and zod refuses `.omit()` on a refined one. */
  route: IdSchema.optional(),
  /** The `commands` element whose `make:command` call writes the console command this behaviour runs (RFC 0046 §3). */
  command: IdSchema.optional(),
  given: z.array(z.string()),
  /** Absent, never empty: a behaviour that seeds nothing must hash as one without the field (RFC 0048 §1). */
  seed: z.array(PlanSeedRowSchema).min(1).optional(),
  /**
   * The behaviour holds before the plan's work (a guest is already sent to sign in), so its test
   * guards it: `tests:fail` asks no failing run of it, and `tests` still needs it to pass. Absent,
   * never `false`: an unmarked behaviour must hash as one without the field (`plan-identity.test.ts`).
   */
  alreadyHolds: z.literal(true).optional(),
  input: z.array(PlanJsonValueSchema).optional(),
  expect: z.strictObject({
    status: z.number().int().min(100).max(599).optional(),
    redirect: z.string().optional(),
    inertia: IdSchema.optional(),
    errors: z.array(z.string()).optional(),
    database: z
      .array(
        z.strictObject({
          table: NonEmptySchema,
          has: z.array(PlanJsonValueSchema).optional(),
          missing: z.array(PlanJsonValueSchema).optional(),
        }),
      )
      .optional(),
    /**
     * The side effects the request causes (RFC 0044 §4): an event, job, mail or notification, at
     * least once, or exactly `times` (`0` asserts it did not happen). A listener is never one: under
     * a faked event manager it does not run.
     */
    sideEffects: z.array(z.strictObject({ element: IdSchema, times: z.number().int().min(0).optional() })).min(1).optional(),
    /** What the command exits with; only beside `command`. */
    exitCode: z.number().int().min(0).max(255).optional(),
    /** The order of the rows a response or a command's output holds, as `assertOrdered()` of `@guren/testing` takes it (RFC 0046 §2). */
    order: PlanOrderSchema.optional(),
    /**
     * Rows a response or a command's output includes or leaves out, as `assertRows()` of
     * `@guren/testing` takes them (RFC 0047 §2): one row each, by names and JSON values.
     */
    rows: z.array(PlanExpectedRowsSchema).min(1).optional(),
  }),
})

export const PlanTaskIntentSchema = z.strictObject({
  id: IdSchema,
  entity: NonEmptySchema,
  summary: NonEmptySchema,
  covers: z.array(IdSchema),
  acceptance: z.array(AcceptanceSchema),
})

export const PlanQuestionSchema = z.strictObject({
  id: IdSchema,
  question: NonEmptySchema,
  options: z.array(z.strictObject({ label: NonEmptySchema, consequence: NonEmptySchema })).min(2),
  assumed: NonEmptySchema,
  affects: z.array(IdSchema),
})

function absentWhenEmpty<T>(items: T[] | undefined): T[] | undefined {
  return items !== undefined && items.length > 0 ? items : undefined
}

// Sections default to [], so parsing normalizes an omitted section and an empty one to the same plan.
const draftShape = {
  planVersion: z.literal(SUPPORTED_PLAN_VERSIONS as [number, ...number[]]),
  title: NonEmptySchema,
  summary: NonEmptySchema,
  scope: z.strictObject({ goals: z.array(z.string()), nonGoals: z.array(z.string()) }),
  assumptions: z.array(z.string()).default([]),
  questions: z.array(PlanQuestionSchema).default([]),
  models: z.array(PlanModelSchema).default([]),
  validators: z.array(PlanValidatorSchema).default([]),
  controllers: z.array(PlanControllerSchema).default([]),
  routes: z.array(PlanRouteSchema).default([]),
  views: z.array(PlanViewSchema).default([]),
  resources: z.array(PlanResourceSchema).default([]),
  policies: z.array(PlanPolicySchema).default([]),
  sideEffects: z.array(PlanSideEffectSchema).default([]),
  // Absent when empty, not defaulted: a default would add `[]` to every version 1 plan and rename each one its hash names.
  providers: z.array(PlanProviderSchema).optional().transform(absentWhenEmpty),
  config: z.array(PlanConfigSchema).optional().transform(absentWhenEmpty),
  env: z.array(PlanEnvSchema).optional().transform(absentWhenEmpty),
  navigation: z.array(PlanNavigationSchema).optional().transform(absentWhenEmpty),
  flows: z.array(PlanFlowSchema).default([]),
  /** RFC 0040 §5: the screens the plan adds are built on prototype fixtures in one task ahead of every entity's. */
  screens: z.literal('first').optional(),
  locale: LocaleSchema,
  commands: z.array(PlanCommandSchema).default([]),
  tasks: z.array(PlanTaskIntentSchema).default([]),
  hints: z.array(z.string()).default([]),
}

/** The content a plan's version cannot hold, since a CLI that reads only that version refuses it (`VERSIONED_CONTENT`). */
function holdsSectionsOfItsVersion(plan: VersionedPlanContent & { planVersion: number }, context: z.core.$RefinementCtx): void {
  for (const rule of VERSIONED_CONTENT) {
    if (plan.planVersion >= rule.version) continue
    for (const key of rule.holds(plan)) context.addIssue({ code: 'custom', path: [key], message: `needs planVersion ${rule.version}` })
  }
}

type TargetedBehaviours = { tasks: ReadonlyArray<{ acceptance: ReadonlyArray<{ route?: string; command?: string }> }> }

/** A behaviour runs one thing: the route it requests or the console command it runs (RFC 0046 §3). */
function behavioursNameOneTarget(plan: TargetedBehaviours, context: z.core.$RefinementCtx): void {
  plan.tasks.forEach((task, taskIndex) => {
    task.acceptance.forEach((behaviour, index) => {
      if ((behaviour.route === undefined) !== (behaviour.command === undefined)) return
      const message = behaviour.route === undefined ? 'needs a route or a command' : 'names a route and a command; a behaviour runs one of them'
      context.addIssue({ code: 'custom', path: ['tasks', taskIndex, 'acceptance', index], message })
    })
  })
}

function refinePlan(plan: VersionedPlanContent & { planVersion: number } & TargetedBehaviours, context: z.core.$RefinementCtx): void {
  holdsSectionsOfItsVersion(plan, context)
  behavioursNameOneTarget(plan, context)
}

/** What a producer emits. `baseline` is absent: Guren stamps it, a model never does. */
export const PlanDraftSchema = z.strictObject(draftShape).superRefine(refinePlan)

export const PlanBaselineSchema = z.strictObject({
  rev: NonEmptySchema,
  contextHash: z.record(z.string(), z.string()),
})

/**
 * Context stamps a revision of a proposed plan took for the elements it added or renamed (RFC 0040 §5),
 * beside the baseline it carries unchanged; `judgeFreshness()` reads one ahead of the baseline's entry.
 */
export const PlanStampsSchema = z.record(z.string(), z.string())

export const PlanSchema = z.strictObject({ ...draftShape, baseline: PlanBaselineSchema, stamps: PlanStampsSchema.optional() }).superRefine(refinePlan)

export type PlanDraft = z.infer<typeof PlanDraftSchema>
export type Plan = z.infer<typeof PlanSchema>
export type PlanChange = z.infer<typeof ChangeSchema>
export type PlanModel = z.infer<typeof PlanModelSchema>
export type PlanColumn = z.infer<typeof PlanColumnSchema>
export type PlanValidator = z.infer<typeof PlanValidatorSchema>
export type PlanController = z.infer<typeof PlanControllerSchema>
export type PlanAction = z.infer<typeof PlanActionSchema>
export type PlanRoute = z.infer<typeof PlanRouteSchema>
export type PlanView = z.infer<typeof PlanViewSchema>
export type PlanResource = z.infer<typeof PlanResourceSchema>
export type PlanPolicy = z.infer<typeof PlanPolicySchema>
export type PlanSideEffect = z.infer<typeof PlanSideEffectSchema>
export type PlanProvider = z.infer<typeof PlanProviderSchema>
export type PlanConfig = z.infer<typeof PlanConfigSchema>
export type PlanEnv = z.infer<typeof PlanEnvSchema>
export type PlanNavigation = z.infer<typeof PlanNavigationSchema>
export type PlanFlow = z.infer<typeof PlanFlowSchema>
export type PlanFlowNode = z.infer<typeof PlanFlowNodeSchema>
export type PlanFlowEdge = z.infer<typeof PlanFlowEdgeSchema>
export type PlanCommand = z.infer<typeof PlanCommandSchema>
export type PlanTaskIntent = z.infer<typeof PlanTaskIntentSchema>
export type PlanAcceptance = z.infer<typeof AcceptanceSchema>
export type PlanOrder = z.infer<typeof PlanOrderSchema>
export type PlanRowsSource = z.infer<typeof PlanRowsSourceSchema>
export type PlanExpectedRows = z.infer<typeof PlanExpectedRowsSchema>
export type PlanSeedRow = z.infer<typeof PlanSeedRowSchema>
export type PlanQuestion = z.infer<typeof PlanQuestionSchema>
export type PlanJsonValue = z.infer<typeof PlanJsonValueSchema>

/** The JSON Schema a producer is held to. Draft-07 is what structured outputs validate with. */
export function planDraftJsonSchema(): Record<string, unknown> {
  // `input`: a producer may omit a defaulted section. `.refine()` checks have no JSON Schema form and are enforced on parse only.
  return z.toJSONSchema(PlanDraftSchema, { target: 'draft-7', io: 'input' }) as Record<string, unknown>
}

/** {@link planDraftJsonSchema} with each subschema used twice or more under `definitions`, as the prompt prints it. */
export function planDraftPromptSchema(): Record<string, unknown> {
  return z.toJSONSchema(PlanDraftSchema, { target: 'draft-7', io: 'input', reused: 'ref' }) as Record<string, unknown>
}

export type PlanElementSection =
  | 'models'
  | 'columns'
  | 'validators'
  | 'controllers'
  | 'actions'
  | 'routes'
  | 'views'
  | 'resources'
  | 'policies'
  | 'sideEffects'
  | 'providers'
  | 'config'
  | 'env'
  | 'navigation'
  | 'flows'
  | 'commands'
  | 'tasks'
  | 'acceptance'
  | 'questions'

export interface PlanElementRef {
  id: string
  section: PlanElementSection
}

export interface PlanElementEntry extends PlanElementRef {
  /** The element itself, for a reader that goes on to read its own fields. */
  element: Record<string, unknown>
}

/**
 * Every id a plan declares, in document order. Ids share one namespace: a
 * revision addresses an element by id alone, so a route and a view may not
 * both be `comments`.
 */
export function listPlanElements(plan: PlanDraft): PlanElementRef[] {
  return listPlanElementEntries(plan).map(({ id, section }) => ({ id, section }))
}

/** {@link listPlanElements} with each element beside its reference. */
export function listPlanElementEntries(plan: PlanDraft): PlanElementEntry[] {
  const refs: PlanElementEntry[] = []
  const push = (section: PlanElementSection, items: ReadonlyArray<Record<string, unknown> & { id: string }>): void => {
    for (const item of items) refs.push({ id: item.id, section, element: item })
  }

  push('questions', plan.questions)
  for (const model of plan.models) {
    push('models', [model])
    push('columns', model.columns)
  }
  push('validators', plan.validators)
  for (const controller of plan.controllers) {
    push('controllers', [controller])
    push('actions', controller.actions)
  }
  push('routes', plan.routes)
  push('views', plan.views)
  push('resources', plan.resources)
  push('policies', plan.policies)
  push('sideEffects', plan.sideEffects)
  push('providers', plan.providers ?? [])
  push('config', plan.config ?? [])
  push('env', plan.env ?? [])
  push('navigation', plan.navigation ?? [])
  push('flows', plan.flows)
  push('commands', plan.commands)
  for (const task of plan.tasks) {
    push('tasks', [task])
    push('acceptance', task.acceptance)
  }
  return refs
}

/** In document order. */
export function listPlanAlterIds(plan: PlanDraft): string[] {
  return listPlanElementEntries(plan)
    .filter(({ element }) => (element as { change?: PlanChange }).change?.kind === 'alter')
    .map(({ id }) => id)
}

export function findDuplicatePlanIds(plan: PlanDraft): string[] {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const { id } of listPlanElements(plan)) {
    if (seen.has(id)) duplicates.add(id)
    seen.add(id)
  }
  return [...duplicates].sort()
}

function isJsonText(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** Whether a document is a full `Plan` rather than a draft. The CLI picks its schema by it. */
export function hasBaseline(document: unknown): document is Plan {
  return typeof document === 'object' && document !== null && 'baseline' in document
}

/** A document carrying a `baseline` is held to `PlanSchema`, so a malformed baseline is reported rather than dropped. */
export function planSchemaFor(document: unknown): typeof PlanSchema | typeof PlanDraftSchema {
  return hasBaseline(document) ? PlanSchema : PlanDraftSchema
}

/** A draft's, and a plan's with none, are `{}`. */
export function planStamps(plan: PlanDraft | Plan): Record<string, string> {
  return hasBaseline(plan) ? (plan.stamps ?? {}) : {}
}

/** A draft's is `null`, which canonicalizes where `undefined` would throw. */
export function planBaseline(plan: PlanDraft | Plan): Plan['baseline'] | null {
  return hasBaseline(plan) ? plan.baseline : null
}
