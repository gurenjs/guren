import { describe, expect, test } from 'bun:test'

import type { PlanAppActionDetail, PlanAppDetail, PlanAppRouteDetail } from '../src/plan/app-detail'
import type { PlanAppState } from '../src/plan/app-state'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import {
  awaitsVerification,
  judgePlan,
  readAlterProperties,
  type PlanElementStatus,
  type PlanPropertyReading,
  type PlanPropertyStatus,
  type PlanStatusState,
} from '../src/plan/status'
import type { SourcedSchemaTable } from '../src/schema-runtime'
import { loadCommentsPlan, planAppState, type PlanAppStateInput } from './plan-fixture'

type Change = PlanDraft['routes'][number]['change']
const ADD: Change = { kind: 'add' }
const ALTER: Change = { kind: 'alter' }
const EXISTING: Change = { kind: 'existing' }
const DROP: Change = { kind: 'drop', reason: 'unused' }
const rename = (from: string): Change => ({ kind: 'rename', from })

function plan(sections: Record<string, unknown>): PlanDraft {
  return PlanDraftSchema.parse({
    planVersion: 1,
    title: 'Status fixture',
    summary: 'A plan for the status judge.',
    locale: 'en',
    scope: { goals: [], nonGoals: [] },
    ...sections,
  })
}

const POSTS_TABLE: SourcedSchemaTable = {
  identifier: 'posts',
  tableName: 'posts',
  module: null,
  dialect: 'pg',
  source: 'runtime',
  file: 'db/schema.ts',
  constraints: [{ kind: 'index', columns: ['authorId'] }],
  columns: [
    { name: 'id', columnName: 'id', type: 'serial', sqlType: 'serial', notNull: true, primaryKey: true, unique: false },
    { name: 'title', columnName: 'title', type: 'text', sqlType: 'text', notNull: true, primaryKey: false, unique: false },
    {
      name: 'authorId',
      columnName: 'author_id',
      type: 'integer',
      sqlType: 'integer',
      notNull: true,
      primaryKey: false,
      unique: false,
      references: { table: 'users', column: 'id' },
    },
  ],
}

const USERS_TABLE: SourcedSchemaTable = {
  identifier: 'users',
  tableName: 'users',
  module: null,
  dialect: 'pg',
  source: 'runtime',
  file: 'db/schema.ts',
  constraints: [],
  columns: [{ name: 'id', columnName: 'id', type: 'serial', sqlType: 'serial', notNull: true, primaryKey: true, unique: false }],
}

const NO_FIELDS = { fields: {} }
const UNIMPORTED_FIELDS = { unreadable: 'app/Http/Validators/PostValidator.ts would not import (it threw)' }

const MOUNT_FILES = { entry: ['src/app.ts'], descriptors: {} }

function detail(overrides: Partial<PlanAppDetail> = {}): PlanAppDetail {
  return {
    routes: [
      { name: 'posts.index', method: 'GET', path: '/posts', action: 'PostController.index', middleware: [], hasInlineMiddleware: false, bindings: {}, module: null, file: 'routes/web.ts', contractSchemas: [] },
      { name: 'posts.show', method: 'GET', path: '/posts/:id', action: 'PostController.show', middleware: ['auth'], hasInlineMiddleware: false, bindings: { id: 'Post' }, module: null, file: 'routes/web.ts', contractSchemas: [] },
    ],
    mounts: { entry: 'mounted', modules: {}, files: MOUNT_FILES },
    tables: [POSTS_TABLE, USERS_TABLE],
    models: [
      { className: 'Post', module: null, file: 'app/Models/Post.ts', table: 'posts', relationships: [{ name: 'author', type: 'belongsTo', relatedModel: 'User' }], fillable: ['title'] },
      { className: 'User', module: null, file: 'app/Models/User.ts', table: 'users', relationships: [], fillable: null },
    ],
    unparsedModelFiles: [],
    actions: [
      { key: 'PostController.index', module: null, file: 'app/Http/Controllers/PostController.ts', pages: ['posts/Index'], calls: ['inertia'], abilities: [], identifiers: ['Post', 'pages'], validates: [] },
      { key: 'PostController.show', module: null, file: 'app/Http/Controllers/PostController.ts', pages: ['posts/Show'], calls: ['inertia', 'authorize'], abilities: ['view'], identifiers: ['Post', 'PostResource'], validates: [] },
    ],
    controllers: [{ className: 'PostController', module: null, file: 'app/Http/Controllers/PostController.ts' }],
    controllerCollisions: [],
    pages: [
      { id: 'posts/Index', file: 'resources/js/pages/posts/Index.tsx', props: { status: 'keys', keys: [{ name: 'posts', type: 'Post[]', optional: false }] } },
      { id: 'posts/Show', file: 'resources/js/pages/posts/Show.tsx', props: { status: 'undeclared' } },
    ],
    validators: [{ name: 'PostPayloadSchema', file: 'app/Http/Validators/PostValidator.ts', module: null, fields: NO_FIELDS }],
    resources: [{ className: 'PostResource', module: null, file: 'app/Http/Resources/PostResource.ts' }],
    resourcePayloads: [],
    policies: [{ className: 'PostPolicy', module: null, file: 'app/Policies/PostPolicy.ts', abilities: { unreadable: 'the fixture reads none' } }],
    routeFiles: [{ file: 'routes/web.ts', identifiers: ['PostController', 'PostPayloadSchema'] }],
    sideEffects: { job: [{ className: 'SendDigest', module: null, file: 'app/Jobs/SendDigest.ts', usedIn: [], unprovenIn: [], mentionedIn: [] }], event: [], listener: [], mail: [], notification: [] },
    ...overrides,
  } as PlanAppDetail
}

function app(detailOverrides: Partial<PlanAppDetail> = {}, overrides: PlanAppStateInput = {}): PlanAppState {
  return planAppState({ detail: detail(detailOverrides), ...overrides })
}

function only(status: ReturnType<typeof judgePlan>, id: string): PlanElementStatus {
  const element = status.elements.find((candidate) => candidate.id === id)
  if (!element) throw new Error(`no element ${id}`)
  return element
}

const UNREADABLE = { unreadable: 'the directory would not open' }

function model(change: Change, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'm', change, name: 'Post', table: 'posts', columns: [], relationships: [], fillable: [], ...extra }
}

function column(change: Change, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'c', change, name: 'title', type: 'text', nullable: false, unique: false, index: false, ...extra }
}

function withColumn(columnChange: Change, extra: Record<string, unknown> = {}): PlanDraft {
  return plan({ models: [model(ALTER, { columns: [column(columnChange, extra)] })] })
}

function route(change: Change, extra: Record<string, unknown> = {}): PlanDraft {
  return plan({
    controllers: [controller(EXISTING, [action(EXISTING)])],
    routes: [{ id: 'r', change, method: 'GET', path: '/posts', name: 'posts.index', action: 'a', middleware: [], bind: [], ...extra }],
  })
}

function action(change: Change, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'a', change, name: 'index', authorization: { middleware: [] }, response: { kind: 'empty' }, rules: [], ...extra }
}

function controller(change: Change, actions: Array<Record<string, unknown>> = [], className = 'PostController', extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'ctl', change, className, actions, ...extra }
}

function view(change: Change, extra: Record<string, unknown> = {}): PlanDraft {
  return plan({ views: [{ id: 'v', change, page: 'posts/Index', purpose: 'List posts.', props: [], actions: [], states: {}, ...extra }] })
}

function validator(change: Change, name = 'PostPayloadSchema', extra: Record<string, unknown> = {}): PlanDraft {
  return plan({ validators: [{ id: 'val', change, name, fields: [], ...extra }] })
}

/** A registered route whose contract schema is the object `PostPayloadSchema` is exported as. */
function contractRoute(module: string | null): PlanAppRouteDetail {
  return {
    name: 'posts.store',
    method: 'POST',
    path: '/posts',
    action: 'PostController.store',
    middleware: [],
    hasInlineMiddleware: false,
    bindings: {},
    module,
    contractSchemas: ['PostPayloadSchema'],
  }
}

interface Case {
  name: string
  plan: PlanDraft
  app: PlanAppState
  id: string
  state: PlanStatusState
  /** What the approval recorded; an `alter` counts no match without one. */
  readings?: PlanPropertyReading[]
}

/** A reading at approval of one property of the element `a`/`m`/`v` the cases below judge. */
function reading(element: string, label: string, property: string, planned: string, verdict: PlanPropertyReading['verdict']): PlanPropertyReading {
  return { element, label, property, planned, verdict }
}

const CASES: Case[] = [
  // models
  { name: 'an added model with no class', plan: plan({ models: [model(ADD, { name: 'Comment', table: 'comments' })] }), app: app(), id: 'm', state: 'planned' },
  { name: 'an added model whose class binds the planned table', plan: plan({ models: [model(ADD, { fillable: ['title'] })] }), app: app(), id: 'm', state: 'present' },
  { name: 'an added model whose fillable lacks a planned entry', plan: plan({ models: [model(ADD, { fillable: ['title', 'body'] })] }), app: app(), id: 'm', state: 'drifted' },
  { name: 'an altered model none of whose planned properties is in the code', plan: plan({ models: [model(ALTER, { fillable: ['body'] })] }), app: app(), id: 'm', state: 'planned' },
  { name: 'an altered model that plans nothing a reader reads', plan: plan({ models: [model(ALTER)] }), app: app(), id: 'm', state: 'unjudged' },
  { name: 'a model when the models directory would not open', plan: plan({ models: [model(ADD)] }), app: app({}, { models: UNREADABLE }), id: 'm', state: 'blocked' },
  { name: 'a renamed model whose old class is gone', plan: plan({ models: [model(rename('Article'))] }), app: app(), id: 'm', state: 'present' },
  { name: 'a renamed model whose old class is still there', plan: plan({ models: [model(rename('User'))] }), app: app(), id: 'm', state: 'drifted' },
  { name: 'a renamed model still under its old name', plan: plan({ models: [model(rename('Post'), { name: 'Article' })] }), app: app(), id: 'm', state: 'planned' },
  { name: 'a dropped model that is still there', plan: plan({ models: [model(DROP)] }), app: app(), id: 'm', state: 'planned' },
  { name: 'a dropped model that is gone', plan: plan({ models: [model(DROP, { name: 'Legacy', table: 'legacy' })] }), app: app(), id: 'm', state: 'present' },
  {
    name: 'a dropped model whose file exists and yielded no class',
    plan: plan({ models: [model(DROP, { name: 'Legacy', table: 'legacy' })] }),
    app: app({ unparsedModelFiles: ['app/Models/Legacy.ts'] }),
    id: 'm',
    state: 'blocked',
  },

  // columns
  { name: 'an added column the table lacks', plan: withColumn(ADD, { name: 'body' }), app: app(), id: 'c', state: 'planned' },
  { name: 'an added column that matches', plan: withColumn(ADD), app: app(), id: 'c', state: 'present' },
  { name: 'an added column of another type', plan: withColumn(ADD, { type: 'integer' }), app: app(), id: 'c', state: 'drifted' },
  { name: 'a dropped column that is gone from a table read at runtime', plan: withColumn(DROP, { name: 'subtitle' }), app: app(), id: 'c', state: 'present' },
  {
    name: 'a dropped column absent from a table whose columns hold a spread',
    plan: withColumn(DROP, { name: 'subtitle' }),
    app: app({ tables: [{ ...POSTS_TABLE, source: 'static', opaqueColumns: true, runtimeUnreadable: 'it threw' }, USERS_TABLE] }),
    id: 'c',
    state: 'blocked',
  },
  { name: 'a column when the schema could not be read', plan: withColumn(ADD), app: app({ tables: UNREADABLE }), id: 'c', state: 'blocked' },

  // validators
  { name: 'an added validator nothing exports', plan: validator(ADD, 'CommentSchema'), app: app(), id: 'val', state: 'planned' },
  {
    name: 'a validator a mounted route registered as its contract schema',
    plan: validator(ADD),
    app: app({ routes: [contractRoute(null)] }),
    id: 'val',
    state: 'wired',
  },
  {
    name: 'a validator only a route of an unmounted module registered as its contract schema',
    plan: validator(ADD),
    app: app({
      routes: [contractRoute('billing')],
      mounts: { entry: 'mounted', modules: { billing: { unconfirmed: 'createApp() in src/app.ts lists no modules' } }, files: MOUNT_FILES },
    }),
    id: 'val',
    state: 'present',
  },
  {
    name: 'a validator no registered route contract holds, named in the entry routes file only',
    plan: validator(ADD),
    app: app({ routeFiles: [{ file: 'routes/web.ts', identifiers: ['PostPayloadSchema'] }] }),
    id: 'val',
    state: 'present',
  },
  {
    name: 'a validator whose file would not import, so no contract could be matched to it',
    plan: validator(ADD),
    app: app({
      validators: [{ name: 'PostPayloadSchema', file: 'app/Http/Validators/PostValidator.ts', module: null, unimported: 'it threw', fields: UNIMPORTED_FIELDS }],
    }),
    id: 'val',
    state: 'present',
  },
  {
    name: 'a validator a wired action validates with',
    plan: validator(ADD),
    app: app({
      routeFiles: [],
      actions: [{ key: 'PostController.index', module: null, file: 'app/Http/Controllers/PostController.ts', pages: [], calls: [], abilities: [], identifiers: ['PostPayloadSchema'], validates: ['PostPayloadSchema'] }],
    }),
    id: 'val',
    state: 'wired',
  },
  {
    name: 'a validator a wired action mentions without validating with it',
    plan: validator(ADD),
    app: app({
      routeFiles: [],
      actions: [{ key: 'PostController.index', module: null, file: 'app/Http/Controllers/PostController.ts', pages: [], calls: [], abilities: [], identifiers: ['PostPayloadSchema'], validates: [] }],
    }),
    id: 'val',
    state: 'present',
  },
  { name: 'a validator when a validator file did not parse', plan: validator(ADD), app: app({ validators: UNREADABLE }), id: 'val', state: 'blocked' },
  {
    name: 'a validator the plan puts in a module and only the project root exports',
    plan: validator(ADD, 'PostPayloadSchema', { module: 'billing' }),
    app: app(),
    id: 'val',
    state: 'planned',
  },
  {
    name: 'a validator the plan puts at the project root and only a module exports',
    plan: validator(ADD),
    app: app({ validators: [{ name: 'PostPayloadSchema', file: 'modules/billing/app/Http/Validators/PostValidator.ts', module: 'billing', fields: NO_FIELDS }] }),
    id: 'val',
    state: 'planned',
  },

  // controllers and actions
  { name: 'an added controller with no class', plan: plan({ controllers: [controller(ADD, [], 'CommentController')] }), app: app(), id: 'ctl', state: 'planned' },
  { name: 'an added controller', plan: plan({ controllers: [controller(ADD)] }), app: app(), id: 'ctl', state: 'present' },
  {
    name: 'a controller class two files declare',
    plan: plan({ controllers: [controller(ADD)] }),
    app: app({ controllerCollisions: ['PostController'] }),
    id: 'ctl',
    state: 'blocked',
  },
  { name: 'an added action the class lacks', plan: plan({ controllers: [controller(EXISTING, [action(ADD, { name: 'store' })])] }), app: app(), id: 'a', state: 'planned' },
  { name: 'an added action a mounted route dispatches to', plan: plan({ controllers: [controller(EXISTING, [action(ADD)])] }), app: app(), id: 'a', state: 'wired' },
  {
    name: 'an added action no route dispatches to',
    plan: plan({ controllers: [controller(EXISTING, [action(ADD)])] }),
    app: app({ routes: [] }),
    id: 'a',
    state: 'present',
  },
  {
    name: 'an added action that returns another page',
    plan: plan({
      controllers: [controller(EXISTING, [action(ADD, { response: { kind: 'inertia', view: 'v' } })])],
      views: [{ id: 'v', change: EXISTING, page: 'posts/Archive', purpose: 'x', props: [], actions: [], states: {} }],
    }),
    app: app(),
    id: 'a',
    state: 'drifted',
  },
  { name: 'an altered action that changes business rules only', plan: plan({ controllers: [controller(EXISTING, [action(ALTER, { rules: ['Drafts are hidden.'] })])] }), app: app(), id: 'a', state: 'unjudged' },
  {
    name: 'an altered action whose only planned property is a validator its body mentions without validating with it',
    plan: plan({
      controllers: [controller(EXISTING, [action(ALTER, { body: 'val' })])],
      validators: [{ id: 'val', change: EXISTING, name: 'PostPayloadSchema', fields: [] }],
    }),
    app: app({
      actions: [{ key: 'PostController.index', module: null, file: 'app/Http/Controllers/PostController.ts', pages: [], calls: [], abilities: [], identifiers: ['PostPayloadSchema'], validates: [] }],
    }),
    id: 'a',
    state: 'planned',
  },
  {
    name: 'an added action a mounted route dispatches to, whose body validates with no planned validator',
    plan: plan({
      controllers: [controller(EXISTING, [action(ADD, { body: 'val' })])],
      validators: [{ id: 'val', change: EXISTING, name: 'PostPayloadSchema', fields: [] }],
    }),
    app: app({
      actions: [{ key: 'PostController.index', module: null, file: 'app/Http/Controllers/PostController.ts', pages: [], calls: [], abilities: [], identifiers: ['PostPayloadSchema'], validates: [] }],
    }),
    id: 'a',
    state: 'present',
  },
  {
    name: 'an added action whose body validates with another schema and returns another page',
    plan: plan({
      controllers: [controller(EXISTING, [action(ADD, { body: 'val', response: { kind: 'inertia', view: 'v' } })])],
      validators: [{ id: 'val', change: EXISTING, name: 'PostPayloadSchema', fields: [] }],
      views: [{ id: 'v', change: EXISTING, page: 'posts/Archive', purpose: 'x', props: [], actions: [], states: {} }],
    }),
    app: app({
      actions: [{ key: 'PostController.index', module: null, file: 'app/Http/Controllers/PostController.ts', pages: ['posts/Index'], calls: [], abilities: [], identifiers: [], validates: ['OtherSchema'] }],
    }),
    id: 'a',
    state: 'drifted',
  },
  {
    name: 'an added action validated by its route contract rather than its body',
    plan: plan({
      controllers: [controller(EXISTING, [action(ADD, { name: 'store', body: 'val' })])],
      validators: [{ id: 'val', change: EXISTING, name: 'PostPayloadSchema', fields: [] }],
    }),
    app: app({
      routes: [contractRoute(null)],
      actions: [{ key: 'PostController.store', module: null, file: 'app/Http/Controllers/PostController.ts', pages: [], calls: [], abilities: [], identifiers: [], validates: [] }],
    }, { actions: ['PostController.store'] }),
    id: 'a',
    state: 'wired',
  },

  {
    name: 'an altered action whose planned validator its body validates with, and did not at approval',
    plan: plan({
      controllers: [controller(EXISTING, [action(ALTER, { body: 'val' })])],
      validators: [{ id: 'val', change: EXISTING, name: 'PostPayloadSchema', fields: [] }],
    }),
    app: app({
      actions: [{ key: 'PostController.index', module: null, file: 'app/Http/Controllers/PostController.ts', pages: [], calls: [], abilities: [], identifiers: [], validates: ['PostPayloadSchema'] }],
    }),
    id: 'a',
    state: 'wired',
    readings: [reading('a', 'PostController.index', 'body validator', 'PostPayloadSchema', 'differ')],
  },
  {
    name: 'an altered action whose planned validator its body validates with, with no reading from approval',
    plan: plan({
      controllers: [controller(EXISTING, [action(ALTER, { body: 'val' })])],
      validators: [{ id: 'val', change: EXISTING, name: 'PostPayloadSchema', fields: [] }],
    }),
    app: app({
      actions: [{ key: 'PostController.index', module: null, file: 'app/Http/Controllers/PostController.ts', pages: [], calls: [], abilities: [], identifiers: [], validates: ['PostPayloadSchema'] }],
    }),
    id: 'a',
    state: 'unjudged',
  },
  {
    name: 'an action of a class two files declare',
    plan: plan({ controllers: [controller(EXISTING, [action(ADD)])] }),
    app: app({ controllerCollisions: ['PostController'] }),
    id: 'a',
    state: 'blocked',
  },

  // routes
  { name: 'an added route nothing registers', plan: route(ADD, { name: 'posts.archive', path: '/archive' }), app: app(), id: 'r', state: 'planned' },
  { name: 'an added route the entry registrar declares and createApp() mounts', plan: route(ADD), app: app(), id: 'r', state: 'wired' },
  {
    name: 'an added route whose registrar createApp() is not seen to take',
    plan: route(ADD),
    app: app({ mounts: { entry: { unconfirmed: 'createApp() passes no routes' }, modules: {}, files: MOUNT_FILES } }),
    id: 'r',
    state: 'present',
  },
  { name: 'an added route registered under another method', plan: route(ADD, { method: 'POST' }), app: app(), id: 'r', state: 'drifted' },
  { name: 'a route when the routes file threw', plan: route(ADD), app: app({ routes: UNREADABLE }), id: 'r', state: 'blocked' },
  {
    name: 'a dropped route that is absent while a module failed to load',
    plan: route(DROP, { name: 'posts.legacy' }),
    app: app({ routesIncomplete: 'modules/billing did not import' }),
    id: 'r',
    state: 'blocked',
  },
  { name: 'a dropped route that is absent', plan: route(DROP, { name: 'posts.legacy' }), app: app(), id: 'r', state: 'present' },

  // views
  { name: 'an added page with no component', plan: view(ADD, { page: 'posts/Archive' }), app: app(), id: 'v', state: 'planned' },
  { name: 'an added page a wired action returns', plan: view(ADD, { props: [{ name: 'posts', type: 'Post[]' }] }), app: app(), id: 'v', state: 'wired' },
  { name: 'an added page no action returns', plan: view(ADD), app: app({ actions: [] }), id: 'v', state: 'present' },
  { name: 'an added page missing a planned prop', plan: view(ADD, { props: [{ name: 'filters', type: 'Filters' }] }), app: app(), id: 'v', state: 'drifted' },
  { name: 'an altered page that changes only what it renders', plan: view(ALTER, { states: { empty: 'No posts.' } }), app: app(), id: 'v', state: 'unjudged' },
  { name: 'a page when the pages directory would not open', plan: view(ADD), app: app({}, { pages: UNREADABLE }), id: 'v', state: 'blocked' },
  { name: 'a page the plan puts in a module whose name the page id does not carry', plan: view(ADD, { module: 'billing' }), app: app(), id: 'v', state: 'blocked' },
  {
    name: "a page the plan puts in a module and names under that module's own prefix",
    plan: view(ADD, { page: 'billing/posts/Index', module: 'billing' }),
    app: app({}, { pages: ['billing/posts/Index'] }),
    id: 'v',
    state: 'present',
  },

  // resources, policies, side effects, commands
  { name: 'an added resource with no file', plan: plan({ resources: [{ id: 'res', change: ADD, name: 'CommentResource', model: 'm', fields: [] }] }), app: app(), id: 'res', state: 'planned' },
  { name: 'an added resource', plan: plan({ resources: [{ id: 'res', change: ADD, name: 'PostResource', model: 'm', fields: [] }] }), app: app(), id: 'res', state: 'present' },
  { name: 'an added policy', plan: plan({ policies: [{ id: 'pol', change: ADD, name: 'PostPolicy', model: 'm', abilities: [] }] }), app: app(), id: 'pol', state: 'present' },
  {
    name: 'an added resource whose payload guren codegen does not read',
    plan: plan({ resources: [{ id: 'res', change: ADD, name: 'PostResource', model: 'm', fields: [{ name: 'id', type: 'number' }] }] }),
    app: app(),
    id: 'res',
    state: 'unjudged',
  },
  {
    name: 'an added policy whose planned abilities nothing reads',
    plan: plan({ policies: [{ id: 'pol', change: ADD, name: 'PostPolicy', model: 'm', abilities: [{ name: 'delete', rule: 'owner' }] }] }),
    app: app(),
    id: 'pol',
    state: 'unjudged',
  },
  {
    name: 'an added model whose one planned property could not be read',
    plan: plan({ models: [model(ADD)] }),
    app: app({ tables: UNREADABLE }),
    id: 'm',
    state: 'unjudged',
  },
  {
    name: 'an added validator whose planned fields cannot be read, on its mount',
    plan: validator(ADD, 'PostPayloadSchema', { fields: [{ name: 'body', type: 'text', required: true, rules: [] }] }),
    app: app({ routes: [contractRoute(null)], validators: [{ name: 'PostPayloadSchema', file: 'app/Http/Validators/PostValidator.ts', module: null, fields: { unreadable: 'PostPayloadSchema is not a zod schema' } }] }),
    id: 'val',
    state: 'wired',
  },
  { name: 'a policy when the directory would not open', plan: plan({ policies: [{ id: 'pol', change: ADD, name: 'PostPolicy', model: 'm', abilities: [] }] }), app: app({}, { policies: UNREADABLE }), id: 'pol', state: 'blocked' },
  { name: 'an added job', plan: plan({ sideEffects: [{ id: 'job', change: ADD, kind: 'job', name: 'SendDigest', trigger: 't', description: 'd' }] }), app: app(), id: 'job', state: 'present' },
  { name: 'an added job with no file', plan: plan({ sideEffects: [{ id: 'job', change: ADD, kind: 'job', name: 'Reindex', trigger: 't', description: 'd' }] }), app: app(), id: 'job', state: 'planned' },
  { name: 'an added mail class with no file', plan: plan({ sideEffects: [{ id: 'mail', change: ADD, kind: 'mail', name: 'Welcome', trigger: 't', description: 'd' }] }), app: app(), id: 'mail', state: 'planned' },
  { name: 'a command', plan: plan({ commands: [{ id: 'cmd', command: 'guren add attachments', reason: 'covers' }] }), app: app(), id: 'cmd', state: 'unjudged' },

  // the app root each element sits in, both ways round
  { name: 'a model the plan puts in a module and only the project root declares', plan: plan({ models: [model(ADD, { module: 'billing' })] }), app: app(), id: 'm', state: 'planned' },
  {
    name: 'a model the plan puts at the project root and only a module declares',
    plan: plan({ models: [model(ADD)] }),
    app: app({ models: [{ className: 'Post', module: 'billing', file: 'modules/billing/app/Models/Post.ts', table: 'posts', relationships: [], fillable: ['title'] }] }),
    id: 'm',
    state: 'planned',
  },
  { name: 'a controller the plan puts in a module and only the project root declares', plan: plan({ controllers: [controller(ADD, [], 'PostController', { module: 'billing' })] }), app: app(), id: 'ctl', state: 'planned' },
  {
    name: 'a controller the plan puts at the project root and only a module declares',
    plan: plan({ controllers: [controller(ADD)] }),
    app: app({ controllers: [{ className: 'PostController', module: 'billing', file: 'modules/billing/app/Http/Controllers/PostController.ts' }] }),
    id: 'ctl',
    state: 'planned',
  },
  {
    name: "an action whose controller the plan puts in a module the class is not in",
    plan: plan({ controllers: [controller(EXISTING, [action(ADD)], 'PostController', { module: 'billing' })] }),
    id: 'a',
    app: app(),
    state: 'planned',
  },
  { name: 'a resource the plan puts in a module and only the project root declares', plan: plan({ resources: [{ id: 'res', change: ADD, name: 'PostResource', model: 'm', fields: [], module: 'billing' }] }), app: app(), id: 'res', state: 'planned' },
  {
    name: 'a policy the plan puts at the project root and only a module declares',
    plan: plan({ policies: [{ id: 'pol', change: ADD, name: 'PostPolicy', model: 'm', abilities: [] }] }),
    app: app({ policies: [{ className: 'PostPolicy', module: 'billing', file: 'modules/billing/app/Policies/PostPolicy.ts', abilities: { declared: [], fields: [] } }] }),
    id: 'pol',
    state: 'planned',
  },
  { name: 'a job the plan puts in a module and only the project root declares', plan: plan({ sideEffects: [{ id: 'job', change: ADD, kind: 'job', name: 'SendDigest', trigger: 't', description: 'd', module: 'billing' }] }), app: app(), id: 'job', state: 'planned' },
  {
    name: 'a job the plan puts at the project root and only a module declares',
    plan: plan({ sideEffects: [{ id: 'job', change: ADD, kind: 'job', name: 'SendDigest', trigger: 't', description: 'd' }] }),
    app: app({ sideEffects: { job: [{ className: 'SendDigest', module: 'billing', file: 'modules/billing/app/Jobs/SendDigest.ts', usedIn: [], unprovenIn: [], mentionedIn: [] }], event: [], listener: [], mail: [], notification: [] } }),
    id: 'job',
    state: 'planned',
  },
  { name: 'a model when nothing says which app root each class came from', plan: plan({ models: [model(ADD)] }), app: planAppState(), id: 'm', state: 'blocked' },
]

describe('judgePlan', () => {
  test.each(CASES)('should judge $name as $state', ({ plan: document, app: state, id, state: expected, readings }) => {
    expect(only(judgePlan(document, state, readings), id).state).toBe(expected)
  })

  describe('unknown properties', () => {
    const HIDDEN_TABLE: SourcedSchemaTable = {
      ...POSTS_TABLE,
      source: 'static',
      opaqueConstraints: true,
      constraints: [],
      columns: [{ name: 'title', notNull: false, primaryKey: false, unique: false, opaqueBuilder: true }],
    }

    test('should not read a property no reader can see as a match or a difference', () => {
      const status = judgePlan(withColumn(ADD, { unique: true, index: true, default: "'x'" }), app({ tables: [HIDDEN_TABLE, USERS_TABLE] }))

      const verdicts = Object.fromEntries(only(status, 'c').properties.map((property) => [property.property, property.verdict]))
      expect(verdicts).toEqual({ type: 'unknown', nullable: 'unknown', unique: 'unknown', index: 'unknown', default: 'unknown' })
    })

    test('should read a planned validator a readable body does not validate with as a difference that withholds the mount', () => {
      const document = plan({
        controllers: [controller(EXISTING, [action(ADD, { body: 'val' })])],
        validators: [{ id: 'val', change: EXISTING, name: 'PostPayloadSchema', fields: [] }],
      })
      const scanned = (validates: string[]) =>
        app({ actions: [{ key: 'PostController.index', module: null, file: 'app/Http/Controllers/PostController.ts', pages: [], calls: [], abilities: [], identifiers: ['PostPayloadSchema'], validates }] })

      const none = only(judgePlan(document, scanned([])), 'a')
      expect(none.properties).toEqual([{ property: 'body validator', verdict: 'differ', planned: 'PostPayloadSchema', actual: 'no validate call' }])
      expect(none).toMatchObject({ state: 'present', notes: ['Not wired: body validator PostPayloadSchema is not used (the body calls no validate method, and no route contract holds it).'] })
      expect(only(judgePlan(document, scanned(['OtherSchema'])), 'a').properties[0]).toMatchObject({ verdict: 'differ', actual: 'OtherSchema' })
      expect(only(judgePlan(document, scanned(['schemas.post'])), 'a').notes).toEqual([
        'Not wired: body validator PostPayloadSchema is not used (the body validates with schemas.post; schemas.post cannot be read as an export, so validate with PostPayloadSchema by name or hold it in the route contract).',
      ])
    })

    test('should leave an added element with planned properties and no mount unjudged when none of them can be read', () => {
      const document = plan({ resources: [{ id: 'res', change: ADD, name: 'PostResource', model: 'm', fields: [{ name: 'id', type: 'number' }] }] })

      expect(only(judgePlan(document, app()), 'res')).toMatchObject({ state: 'unjudged', reason: expect.stringContaining('could be read') })
    })

    test('should list them per element as planned, not checkable', () => {
      const status = judgePlan(withColumn(ADD, { unique: true, index: true }), app({ tables: [HIDDEN_TABLE, USERS_TABLE] }))

      expect(status.summary.notCheckable).toEqual([{ id: 'c', properties: ['type', 'nullable', 'unique', 'index'] }])
      expect(status.summary.properties).toEqual({ match: 0, differ: 0, unknown: 4 })
    })

    test('should leave an altered element whose every planned property is unknown unjudged, never present', () => {
      const status = judgePlan(withColumn(ALTER, { unique: true }), app({ tables: [HIDDEN_TABLE, USERS_TABLE] }))

      expect(only(status, 'c')).toMatchObject({ state: 'unjudged', reason: expect.stringContaining('reader') })
    })

    test('should keep an unknown beside a difference from hiding the difference', () => {
      const table = { ...HIDDEN_TABLE, columns: [{ ...HIDDEN_TABLE.columns[0]!, type: 'integer', opaqueBuilder: undefined }] }

      expect(only(judgePlan(withColumn(ADD), app({ tables: [table, USERS_TABLE] })), 'c').state).toBe('drifted')
    })

    test('should call an ambiguous builder unknown rather than a match', () => {
      const table: SourcedSchemaTable = { ...POSTS_TABLE, dialect: 'sqlite', columns: [{ ...POSTS_TABLE.columns[1]!, name: 'published', type: 'integer', sqlType: 'integer' }] }
      const status = judgePlan(withColumn(ADD, { name: 'published', type: 'boolean' }), app({ tables: [table, USERS_TABLE] }))

      expect(only(status, 'c').properties.find((property) => property.property === 'type')).toMatchObject({ verdict: 'unknown' })
    })

    test('should report every comparison as unknown when the state was loaded without detail', () => {
      const status = judgePlan(route(ADD), planAppState())

      expect(only(status, 'r')).toMatchObject({ state: 'blocked', reason: expect.stringContaining('without detail') })
    })
  })

  describe('an alter against how it read at approval', () => {
    /** `PostController.show` altered to also load comments; its planned page is the one it rendered before the plan. */
    const showAlter = plan({
      controllers: [controller(EXISTING, [action(ALTER, { name: 'show', response: { kind: 'inertia', view: 'v' } })])],
      views: [{ id: 'v', change: EXISTING, page: 'posts/Show', purpose: 'x', props: [], actions: [], states: {} }],
    })
    const RESPONSE_HELD = reading('a', 'PostController.show', 'response page', 'posts/Show', 'match')

    test('should not complete an alter whose only readable property already held at approval', () => {
      const element = only(judgePlan(showAlter, app(), [RESPONSE_HELD]), 'a')

      expect(element.state).toBe('unjudged')
      expect(element.reason).toContain('already held when the plan was approved')
      expect(element.properties).toEqual([
        {
          property: 'response page',
          verdict: 'unknown',
          planned: 'posts/Show',
          reason: 'it already read posts/Show when the plan was approved, so it says nothing about the change',
        },
      ])
    })

    test('should complete an alter whose property differed at approval and matches now', () => {
      const moved = only(judgePlan(showAlter, app(), [{ ...RESPONSE_HELD, verdict: 'differ' }]), 'a')

      expect(moved.state).toBe('wired')
      expect(moved.properties[0]).toMatchObject({ verdict: 'match', actual: 'posts/Show' })
    })

    test('should count a property unknown at approval that matches now', () => {
      expect(only(judgePlan(showAlter, app(), [{ ...RESPONSE_HELD, verdict: 'unknown' }]), 'a').state).toBe('wired')
    })

    test('should fail closed on a match with no reading, without naming plan:approve, which would record it as held', () => {
      for (const readings of [undefined, [], [{ ...RESPONSE_HELD, label: 'PostController.index' }], [{ ...RESPONSE_HELD, planned: 'posts/Index' }]]) {
        const element = only(judgePlan(showAlter, app(), readings), 'a')

        expect(element.state).toBe('unjudged')
        expect(element.reason).toContain('a reading taken now would find them held')
        expect(element.reason).not.toContain('plan:approve')
        expect(element.properties[0]).toMatchObject({ verdict: 'unknown', reason: expect.stringContaining('no reading of it was recorded') })
      }
    })

    test('should keep a property that held at approval and differs now a difference', () => {
      const moved = app({
        actions: [{ key: 'PostController.show', module: null, file: 'app/Http/Controllers/PostController.ts', pages: ['posts/Other'], calls: ['inertia'], abilities: [], identifiers: [], validates: [] }],
      })

      expect(only(judgePlan(showAlter, moved, [RESPONSE_HELD]), 'a').properties[0]).toMatchObject({ verdict: 'differ', actual: 'posts/Other' })
    })

    test('should read a page alter restating a declared prop beside a new one as planned, not drifted', () => {
      const document = view(ALTER, { props: [{ name: 'posts', type: 'Post[]' }, { name: 'total', type: 'number' }] })
      const readings = readAlterProperties(document, app())

      expect(readings).toEqual([
        reading('v', 'posts/Index', 'prop posts', 'declared', 'match'),
        reading('v', 'posts/Index', 'prop total', 'declared', 'differ'),
      ])
      expect(only(judgePlan(document, app(), readings), 'v').state).toBe('planned')

      const keys = [{ name: 'posts', type: 'Post[]', optional: false }, { name: 'total', type: 'number', optional: false }]
      const built = app({ pages: [{ id: 'posts/Index', file: 'resources/js/pages/posts/Index.tsx', props: { status: 'keys', keys } }] })
      expect(only(judgePlan(document, built, readings), 'v').state).toBe('wired')
    })

    test('should read no property of an alter it could not compare, nor of any other change', () => {
      const document = plan({
        controllers: [controller(EXISTING, [action(ALTER, { name: 'show' }), action(ADD, { id: 'b', name: 'store', response: { kind: 'inertia', view: 'v' } })], 'PostController')],
        views: [{ id: 'v', change: EXISTING, page: 'posts/Show', purpose: 'x', props: [], actions: [], states: {} }],
      })

      expect(readAlterProperties(document, app())).toEqual([])
      expect(readAlterProperties(showAlter, planAppState())).toEqual([])
      // Without detail a page's props read `unknown`, and a blind reading would later credit any match.
      expect(readAlterProperties(view(ALTER, { props: [{ name: 'posts', type: 'Post[]' }] }), planAppState())).toEqual([])
    })

    test('should credit a relationship an alter adds against the reading taken before it was declared', () => {
      const document = plan({
        models: [
          model(ALTER, { relationships: [{ name: 'author', type: 'belongsTo', target: 'u' }, { name: 'comments', type: 'hasMany', target: 'u' }] }),
          { id: 'u', change: EXISTING, name: 'User', table: 'users', columns: [], relationships: [], fillable: [] },
        ],
      })
      const readings = readAlterProperties(document, app())
      const relationships = [
        { name: 'author', type: 'belongsTo' as const, relatedModel: 'User' },
        { name: 'comments', type: 'hasMany' as const, relatedModel: 'User' },
      ]
      const built = app({
        models: [
          { className: 'Post', module: null, file: 'app/Models/Post.ts', table: 'posts', relationships, fillable: ['title'] },
          { className: 'User', module: null, file: 'app/Models/User.ts', table: 'users', relationships: [], fillable: null },
        ],
      })

      expect(readings.filter((entry) => entry.property.startsWith('relationship comments'))).toEqual([
        reading('m', 'Post', 'relationship comments', 'hasMany', 'differ'),
        reading('m', 'Post', 'relationship comments target', 'User', 'differ'),
      ])
      const element = only(judgePlan(document, built, readings), 'm')
      expect(element.state).toBe('present')
      expect(element.properties.filter((property) => property.property.startsWith('relationship comments')).map((property) => property.verdict)).toEqual(['match', 'match'])
    })

    test('should send an alter no behaviour can reach to its step under the approval, or a waiver, and a reachable one to a behaviour, when no match counts', () => {
      const columnAlter = withColumn(ALTER)
      const column = only(judgePlan(columnAlter, app(), []), 'c')
      const action = only(judgePlan(showAlter, app(), []), 'a')

      expect(column.state).toBe('unjudged')
      expect(column.reason).toEndWith("let its step's verified run complete it, which approving the plan accepts since no behaviour can reach it, or waive it.")
      expect(action.reason).toEndWith('verify the change through a behaviour that reaches it.')
      const held = only(judgePlan(columnAlter, app(), readAlterProperties(columnAlter, app())), 'c')
      expect(held.reason).toEndWith("state the change in a property the application did not hold, or let its step's verified run complete it, which approving the plan accepts since no behaviour can reach it, or waive it.")
    })

    test('should name plan:approve where a planned property still differs and the approval holds no reading of it', () => {
      const document = view(ALTER, { props: [{ name: 'posts', type: 'Post[]' }, { name: 'total', type: 'number' }] })
      const lacking = only(judgePlan(document, app(), []), 'v')
      const recorded = only(judgePlan(document, app(), readAlterProperties(document, app())), 'v')

      expect(lacking.state).toBe('planned')
      expect(lacking.notes).toEqual([expect.stringMatching(/^The approval recorded no reading of prop total: run guren plan:approve on the plan before changing/u)])
      expect(recorded.notes).toEqual([])
      // Nothing approved yet: every alter lacks every reading, and the approval gate already says so.
      expect(only(judgePlan(document, app()), 'v').notes).toEqual([])
    })
  })

  describe('the app root a lookup is scoped to', () => {
    /** A model renamed from `legacy_posts`, in `module` and judged against `tables`. */
    function previousTable(tables: SourcedSchemaTable[], module?: string): PlanPropertyStatus | undefined {
      const document = plan({ models: [model(ALTER, { tableRenamedFrom: 'legacy_posts', ...(module ? { module } : {}) })] })
      // The class has to exist in that root, or the element is `planned` and no property is judged.
      const classes = [{ className: 'Post', module: module ?? null, file: 'app/Models/Post.ts', table: 'posts', relationships: [], fillable: ['title'] }]
      // Read at approval while the old table was still there, so an absence now is the change.
      const readings = [reading('m', 'Post', 'previous table removed', 'legacy_posts', 'differ')]
      const element = only(judgePlan(document, app({ tables, models: classes }), readings), 'm')
      return element.properties.find((property) => property.property === 'previous table removed')
    }

    test('should call the table a model was renamed from absent when no app root declares it', () => {
      expect(previousTable([POSTS_TABLE, USERS_TABLE])).toMatchObject({ verdict: 'match', actual: 'absent' })
    })

    test('should not call it absent when another app root declares the name it was renamed from', () => {
      const billing = { ...POSTS_TABLE, identifier: 'legacyPosts', tableName: 'legacy_posts', module: 'billing' }

      expect(previousTable([POSTS_TABLE, USERS_TABLE, billing])).toMatchObject({
        verdict: 'unknown',
        reason: 'no table named "legacy_posts" is declared in the project root, and another app root declares one',
      })
    })

    test('should call it still present when the model’s own app root declares it', () => {
      const billing = { ...POSTS_TABLE, identifier: 'legacyPosts', tableName: 'legacy_posts', module: 'billing' }

      expect(previousTable([POSTS_TABLE, USERS_TABLE, billing], 'billing')).toMatchObject({
        verdict: 'differ',
        actual: 'still present',
      })
    })

    test('should name a policy in the singular it is written with, never one derived from "policies"', () => {
      const document = plan({ policies: [{ id: 'pol', change: ADD, name: 'PostPolicy', model: 'm', abilities: [{ name: 'view', rule: 'anyone' }] }] })

      const reasons = only(judgePlan(document, app()), 'pol').properties.map((property) => property.reason)
      const scoped = only(judgePlan(document, planAppState({ policies: ['PostPolicy'] })), 'pol').reason

      expect(reasons).toEqual(["the policy's abilities could not be read (the fixture reads none)", 'a rule is prose, and nothing reads what an ability method decides'])
      expect(scoped).toBe('nothing reads which app root each policy sits in')
    })
  })

  describe('a validator’s evidence of mounting', () => {
    test('should say a file would not import rather than that no contract holds the symbol', () => {
      const unimported = app({ validators: [{ name: 'PostPayloadSchema', file: 'app/Http/Validators/PostValidator.ts', module: null, unimported: 'it threw', fields: UNIMPORTED_FIELDS }] })

      expect(only(judgePlan(validator(ADD), unimported), 'val').notes).toEqual([
        'Not confirmed as wired: app/Http/Validators/PostValidator.ts would not import, so no route contract could be matched to it (it threw).',
      ])
    })

    test('should name the route whose contract holds it when that route is not mounted', () => {
      const unmounted = app({
        routes: [contractRoute('billing')],
        mounts: { entry: 'mounted', modules: { billing: { unconfirmed: 'createApp() in src/app.ts lists no modules' } }, files: MOUNT_FILES },
      })

      expect(only(judgePlan(validator(ADD), unmounted), 'val').notes).toEqual([
        'Not confirmed as wired: the contract of posts.store holds it, and createApp() in src/app.ts lists no modules.',
      ])
    })
  })

  describe('column properties', () => {
    test('should compare a foreign key by the table the planned model names', () => {
      const document = plan({
        models: [
          model(ALTER, { columns: [column(ADD, { name: 'authorId', columnName: 'author_id', type: 'integer', index: true, references: { model: 'u', column: 'id', onDelete: 'cascade' } })] }),
          { id: 'u', change: EXISTING, name: 'User', table: 'users', columns: [], relationships: [], fillable: [] },
        ],
      })

      const element = only(judgePlan(document, app()), 'c')

      expect(element.state).toBe('present')
      expect(element.properties.find((property) => property.property === 'references')).toMatchObject({ verdict: 'match', actual: 'users.id' })
      expect(element.properties.find((property) => property.property === 'references.onDelete')).toMatchObject({ verdict: 'unknown' })
    })

    test('should read a primary key as not nullable, which the static reader never states', () => {
      const element = only(judgePlan(withColumn(ADD, { name: 'id', type: 'integer', primaryKey: true }), app()), 'c')

      expect(element.state).toBe('present')
    })

    test.each([
      [['id', 'title'], 'match'],
      [['id', 'authorId'], 'differ'],
    ] as const)('should read a column in the composite primary key %j by membership, as %s', (columns, verdict) => {
      const table = { ...POSTS_TABLE, constraints: [{ kind: 'primaryKey', columns: [...columns] }] } as SourcedSchemaTable

      const element = only(judgePlan(withColumn(ADD, { primaryKey: true }), app({ tables: [table, USERS_TABLE] })), 'c')

      expect(element.properties.find((property) => property.property === 'primaryKey')?.verdict).toBe(verdict)
    })

    test.each([
      ['a primary key over columns it cannot name', { constraints: [{ kind: 'primaryKey', columns: [], opaqueColumns: true }] }],
      ['constraints built where it cannot follow', { constraints: [], opaqueConstraints: true }],
    ] satisfies Array<[string, Partial<SourcedSchemaTable>]>)('should read a primary key as unknown, not absent, on a table with %s', (_, hidden) => {
      const table: SourcedSchemaTable = { ...POSTS_TABLE, ...hidden }

      const element = only(judgePlan(withColumn(ADD, { primaryKey: true }), app({ tables: [table, USERS_TABLE] })), 'c')

      expect(element.properties.find((property) => property.property === 'primaryKey')).toMatchObject({ verdict: 'unknown', reason: expect.stringContaining('constraints') })
    })

    test.each([
      ['pg', 'match'],
      ['mysql', 'match'],
      // SQLite's rowid tables take NULL in a composite key column that declares no `.notNull()`.
      ['sqlite', 'differ'],
    ] as const)('should read a %s column in a composite primary key, declared without .notNull(), as nullable: false %s', (dialect, verdict) => {
      const columns = POSTS_TABLE.columns.map((column) => (column.name === 'title' ? { ...column, notNull: false } : column))
      const table: SourcedSchemaTable = { ...POSTS_TABLE, dialect, columns, constraints: [{ kind: 'primaryKey', columns: ['id', 'title'] }] }

      const element = only(judgePlan(withColumn(ADD, { primaryKey: true, nullable: false }), app({ tables: [table, USERS_TABLE] })), 'c')

      expect(element.properties.find((property) => property.property === 'nullable')?.verdict).toBe(verdict)
    })

    test.each([
      ['pg', 'unknown'],
      ['sqlite', 'differ'],
    ] as const)('should read nullable on a %s table whose constraints are hidden, with no .notNull(), as %s', (dialect, verdict) => {
      const columns = POSTS_TABLE.columns.map((column) => (column.name === 'title' ? { ...column, notNull: false } : column))
      const table: SourcedSchemaTable = { ...POSTS_TABLE, dialect, columns, constraints: [], opaqueConstraints: true }

      const element = only(judgePlan(withColumn(ADD, { nullable: false }), app({ tables: [table, USERS_TABLE] })), 'c')

      expect(element.properties.find((property) => property.property === 'nullable')?.verdict).toBe(verdict)
      if (verdict === 'unknown') expect(element.properties.find((property) => property.property === 'nullable')?.reason).toContain('constraints')
    })

    test.each([
      ['now()', { kind: 'now' }, 'match'],
      ["'draft'", { kind: 'value', text: '"draft"' }, 'match'],
      ["'draft'", { kind: 'value', text: "'live'" }, 'differ'],
      ['CURRENT_TIMESTAMP', { kind: 'sql', text: 'now()' }, 'match'],
      ['gen_random_uuid()', { kind: 'sql', text: 'uuid_generate_v4()' }, 'unknown'],
    ] as const)('should compare the planned default %s with %j as %s', (planned, actual, verdict) => {
      const table = { ...POSTS_TABLE, columns: [{ ...POSTS_TABLE.columns[1]!, default: actual }] } as SourcedSchemaTable

      const element = only(judgePlan(withColumn(ADD, { default: planned }), app({ tables: [table, USERS_TABLE] })), 'c')

      expect(element.properties.find((property) => property.property === 'default')?.verdict).toBe(verdict)
    })
  })

  describe('routes', () => {
    test('should require the module that declared a route to be one createApp() lists', () => {
      const routes = [{ name: 'invoices.index', method: 'GET', path: '/billing/invoices', action: 'InvoiceController.index', middleware: [], hasInlineMiddleware: false, bindings: {}, module: 'billing', contractSchemas: [] }]
      const document = plan({
        controllers: [controller(EXISTING, [action(EXISTING)], 'InvoiceController')],
        routes: [{ id: 'r', change: ADD, method: 'GET', path: '/billing/invoices', name: 'invoices.index', action: 'a', middleware: [], bind: [] }],
      })
      const mounted = app({ routes, mounts: { entry: 'mounted', modules: { billing: 'mounted' }, files: MOUNT_FILES } })
      const unlisted = app({ routes, mounts: { entry: 'mounted', modules: { billing: { unconfirmed: 'createApp({ modules }) does not list modules/billing' } }, files: MOUNT_FILES } })

      expect(only(judgePlan(document, mounted), 'r').state).toBe('wired')
      expect(only(judgePlan(document, unlisted), 'r')).toMatchObject({ state: 'present', notes: [expect.stringContaining('modules/billing')] })
    })

    test('should call a planned middleware unknown when the route carries an inline one', () => {
      const routes = [{ name: 'posts.index', method: 'GET', path: '/posts', action: 'PostController.index', middleware: [], hasInlineMiddleware: true, bindings: {}, module: null, contractSchemas: [] }]

      const element = only(judgePlan(route(ADD, { middleware: ['auth'] }), app({ routes })), 'r')

      expect(element.properties.find((property) => property.property === 'middleware auth')).toMatchObject({ verdict: 'unknown' })
    })

    describe('a binding\'s lookup column', () => {
      const bound = (key?: string): PlanDraft => plan({
        models: [model(EXISTING)],
        controllers: [controller(EXISTING, [action(EXISTING, { name: 'show' })])],
        routes: [{ id: 'r', change: ADD, method: 'GET', path: '/posts/:id', name: 'posts.show', action: 'a', middleware: [], bind: [{ param: 'id', model: 'm', ...(key ? { key } : {}) }] }],
      })
      const registered = (bindingKeys?: PlanAppRouteDetail['bindingKeys'], bindings: Record<string, string> = { id: 'Post' }): PlanAppState => app({
        routes: [{ name: 'posts.show', method: 'GET', path: '/posts/:id', action: 'PostController.show', middleware: [], hasInlineMiddleware: false, bindings, module: null, contractSchemas: [], ...(bindingKeys ? { bindingKeys } : {}) }],
      })
      const keyOf = (document: PlanDraft, state: PlanAppState) =>
        only(judgePlan(document, state), 'r').properties.find((property) => property.property === 'bind id key')

      test.each([
        { name: 'the planned column', key: 'slug', read: 'slug', verdict: 'match' },
        { name: 'another column', key: 'slug', read: 'uuid', verdict: 'differ' },
        { name: 'findOrFail()\'s default where the plan states a column', key: 'slug', read: null, verdict: 'differ' },
        { name: 'a column where the plan states none', key: undefined, read: 'slug', verdict: 'differ' },
        { name: 'findOrFail()\'s default where the plan states none', key: undefined, read: null, verdict: 'match' },
        { name: 'findOrFail()\'s default where the plan states id', key: 'id', read: null, verdict: 'match' },
        { name: 'id where the plan states none', key: undefined, read: 'id', verdict: 'match' },
      ] as const)('should judge a route looking the parameter up by $name', ({ key, read, verdict }) => {
        expect(keyOf(bound(key), registered({ id: read }))).toMatchObject({ verdict })
      })

      test('should call the column unknown, with the reason, where the router does not say it', () => {
        const unread = { unread: 'the parameter is bound to a custom resolver, whose lookup is not read' }

        expect(keyOf(bound('slug'), registered({ id: unread }))).toMatchObject({ verdict: 'unknown', reason: unread.unread })
        expect(keyOf(bound(), registered({ id: unread }))).toMatchObject({ verdict: 'unknown', reason: unread.unread })
        expect(keyOf(bound('slug'), registered())).toMatchObject({ verdict: 'unknown' })
        expect(keyOf(bound(), registered())).toBeUndefined()
      })

      test('should differ on a bound model no lookup runs, and leave an absent binding to bind <param>', () => {
        expect(keyOf(bound(), registered({}))).toMatchObject({ verdict: 'differ', actual: 'not looked up' })
        expect(keyOf(bound('slug'), registered({}, {}))).toBeUndefined()
      })
    })

    test('should block on two registered routes sharing the planned name', () => {
      const duplicate = { name: 'posts.index', method: 'GET', path: '/p', action: 'PostController.index', middleware: [], hasInlineMiddleware: false, bindings: {}, module: null, contractSchemas: [] }

      expect(only(judgePlan(route(ADD), app({ routes: [duplicate, duplicate] })), 'r').state).toBe('blocked')
    })

    describe('a route still on its prototype fixture (RFC 0040 §5)', () => {
      const onFixture = [{ name: 'posts.index', method: 'GET', path: '/posts', middleware: [], hasInlineMiddleware: false, bindings: {}, module: null, contractSchemas: [], prototype: true as const }]

      test('should hold an added route at present, awaiting promotion to its planned action', () => {
        const status = only(judgePlan(route(ADD), app({ routes: onFixture })), 'r')

        expect(status.state).toBe('present')
        expect(status.properties.find((property) => property.property === 'action')).toMatchObject({ verdict: 'differ', actual: 'the prototype handler' })
        expect(status.notes.join(' ')).toContain('awaits promotion to PostController.index')
      })

      test('should hold the binding and agent tool the promotion adds at present too', () => {
        const planned = plan({
          models: [model(EXISTING)],
          controllers: [controller(EXISTING, [action(EXISTING)])],
          routes: [{ id: 'r', change: ADD, method: 'GET', path: '/posts/:post', name: 'posts.index', action: 'a', middleware: [], bind: [{ param: 'post', model: 'm' }], agent: { toolName: 'posts_show', readOnly: true } }],
        })
        const routes = [{ ...onFixture[0], path: '/posts/:post' }]

        expect(only(judgePlan(planned, app({ routes })), 'r').state).toBe('present')
      })

      test('should drift an altered route on its fixture, which screens first never puts there', () => {
        expect(only(judgePlan(route(ALTER, { method: 'GET' }), app({ routes: onFixture })), 'r').state).not.toBe('present')
      })
    })
  })

  describe('summary', () => {
    test('should count existing elements apart and name the missing ones', () => {
      const document = plan({
        models: [model(EXISTING), { ...model(EXISTING, { name: 'Ghost', table: 'ghosts' }), id: 'ghost' }, { ...model(ADD, { name: 'Comment', table: 'comments' }), id: 'new' }],
      })

      const { summary } = judgePlan(document, app())

      expect(summary.existing).toEqual({ found: 1, missing: ['ghost'], unread: [] })
      expect(summary.states).toEqual({ planned: 1, present: 0, wired: 0, verified: 0, accepted: 0, drifted: 0, unjudged: 0, blocked: 0, waived: 0 })
    })

    test('should keep an existing element nobody could read out of both the found and the changed counts', () => {
      const { summary } = judgePlan(plan({ models: [model(EXISTING)] }), app({}, { models: UNREADABLE }))

      expect(summary.existing).toEqual({ found: 0, missing: [], unread: ['m'] })
      expect(summary.states.blocked).toBe(0)
    })

    test('should judge the comments fixture without calling anything it adds present', () => {
      const status = judgePlan(PlanDraftSchema.parse(loadCommentsPlan()), app())

      const added = status.elements.filter((element) => element.change === 'add')
      expect(added.length).toBeGreaterThan(0)
      expect(added.every((element) => element.state === 'planned')).toBe(true)
    })
  })

  describe('completion and files, what plan:verify reads', () => {
    test('should complete a kind with a mount point at wired, the rest at present', () => {
      expect(only(judgePlan(route(ADD), app()), 'r').completesAt).toBe('wired')
      expect(only(judgePlan(plan({ controllers: [controller(ADD, [action(ADD)])] }), app()), 'a').completesAt).toBe('wired')
      expect(only(judgePlan(view(ADD), app()), 'v').completesAt).toBe('wired')
      expect(only(judgePlan(plan({ models: [model(ADD)] }), app()), 'm').completesAt).toBe('present')
      expect(only(judgePlan(withColumn(ADD), app()), 'c').completesAt).toBe('present')
      expect(only(judgePlan(plan({ controllers: [controller(ADD)] }), app()), 'ctl').completesAt).toBe('present')
    })

    test('should complete a drop at present whatever its kind, so a removed route awaits verification', () => {
      const dropped = only(judgePlan(route(DROP, { name: 'posts.legacy' }), app()), 'r')

      expect(dropped).toMatchObject({ state: 'present', completesAt: 'present' })
      expect(awaitsVerification(dropped)).toBe(true)
      expect(awaitsVerification(only(judgePlan(route(DROP), app()), 'r'))).toBe(false)
    })

    test('should await verification at the completion state or unjudged, and never for an existing element', () => {
      expect(awaitsVerification(only(judgePlan(route(EXISTING), app()), 'r'))).toBe(false)
      expect(awaitsVerification(only(judgePlan(route(ADD), app()), 'r'))).toBe(true)
      expect(awaitsVerification(only(judgePlan(route(ADD, { name: 'posts.missing' }), app()), 'r'))).toBe(false)
      expect(awaitsVerification(only(judgePlan(view(ALTER), app()), 'v'))).toBe(true)
    })

    test('should name the files the readers found each element in, and none until it exists', () => {
      const status = judgePlan(
        plan({
          models: [model(EXISTING, { columns: [column(EXISTING)] })],
          validators: [{ id: 'val', change: EXISTING, name: 'PostPayloadSchema', fields: [] }],
          controllers: [controller(EXISTING, [action(EXISTING)])],
          routes: [{ id: 'r', change: EXISTING, method: 'GET', path: '/posts', name: 'posts.index', action: 'a', middleware: [], bind: [] }],
          views: [{ ...view(EXISTING, { page: 'posts/Index' }).views[0], id: 'v' }],
          resources: [{ id: 'res', change: EXISTING, name: 'PostResource', model: 'm', fields: [] }],
          policies: [{ id: 'pol', change: EXISTING, name: 'PostPolicy', model: 'm', abilities: [] }],
          sideEffects: [{ id: 'job', change: EXISTING, kind: 'job', name: 'SendDigest', trigger: 't', description: 'd' }],
        }),
        app(),
      )
      const files = Object.fromEntries(status.elements.map((element) => [element.id, element.files]))

      expect(files).toEqual({
        m: ['app/Models/Post.ts'],
        c: ['db/schema.ts'],
        val: ['app/Http/Validators/PostValidator.ts'],
        ctl: ['app/Http/Controllers/PostController.ts'],
        a: ['app/Http/Controllers/PostController.ts', 'routes/web.ts', 'src/app.ts'],
        r: ['routes/web.ts', 'src/app.ts'],
        v: ['resources/js/pages/posts/Index.tsx', 'app/Http/Controllers/PostController.ts', 'routes/web.ts', 'src/app.ts'],
        res: ['app/Http/Resources/PostResource.ts'],
        pol: ['app/Policies/PostPolicy.ts'],
        job: ['app/Jobs/SendDigest.ts'],
      })
      expect(only(judgePlan(route(ADD, { name: 'posts.missing' }), app()), 'r').files).toEqual([])
    })

    test('should name every routes file that may declare a route or shadow it: its scope for an entry route, all of them for a module\'s', () => {
      const routeFiles = [
        'routes/web.ts',
        'routes/comments.ts',
        'routes/admin/users.ts',
        'modules/billing/routes.ts',
        'modules/billing/routes/invoices.ts',
        'modules/shop/routes.ts',
      ].map((file) => ({ file, identifiers: [] }))
      const [index] = detail().routes as PlanAppRouteDetail[]
      const routeIn = (module: string | null): PlanAppRouteDetail => ({ ...index!, module })
      // No mount files, so only the routes files are asked about.
      const mounts = { entry: 'mounted' as const, modules: {}, files: { entry: [], descriptors: {} } }
      const filesOf = (overrides: Partial<PlanAppDetail>): string[] => only(judgePlan(route(EXISTING), app({ mounts, ...overrides })), 'r').files

      expect(filesOf({ routeFiles, routes: [routeIn(null)] })).toEqual(['routes/web.ts', 'routes/comments.ts', 'routes/admin/users.ts'])
      // The entry's routes and another module's register before a module's, and either may shadow it.
      expect(filesOf({ routeFiles, routes: [routeIn('billing')] })).toEqual([
        'modules/billing/routes.ts',
        'modules/billing/routes/invoices.ts',
        'routes/web.ts',
        'routes/comments.ts',
        'routes/admin/users.ts',
        'modules/shop/routes.ts',
      ])
      // The entry file did not parse, so the detail skipped it; the route still names it.
      expect(filesOf({ routeFiles: routeFiles.slice(1), routes: [routeIn(null)] })).toEqual(['routes/web.ts', 'routes/comments.ts', 'routes/admin/users.ts'])
      // No entry file was loaded: the project's `routes/` files alone.
      expect(filesOf({ routeFiles: routeFiles.slice(1), routes: [{ ...index!, module: null, file: undefined }] })).toEqual(['routes/comments.ts', 'routes/admin/users.ts'])
    })

    test('should name the files a mount was read from for a route, per scope', () => {
      const files = { entry: ['src/app.ts'], descriptors: { billing: 'modules/billing/index.ts' } }
      const routeFiles = ['routes/web.ts', 'modules/billing/routes.ts'].map((file) => ({ file, identifiers: [] }))
      const [index] = detail().routes as PlanAppRouteDetail[]
      const filesOf = (module: string | null): string[] =>
        only(judgePlan(route(EXISTING), app({ routeFiles, routes: [{ ...index!, module }], mounts: { entry: 'mounted', modules: { billing: 'mounted' }, files } })), 'r').files

      expect(filesOf(null)).toEqual(['routes/web.ts', 'src/app.ts'])
      expect(filesOf('billing')).toEqual(['modules/billing/routes.ts', 'routes/web.ts', 'src/app.ts', 'modules/billing/index.ts'])
    })

    test('should name the routes an action is wired through, so rewiring its route expires its record', () => {
      const status = judgePlan(plan({ controllers: [controller(EXISTING, [action(EXISTING)])] }), app())

      expect(only(status, 'a').files).toEqual(['app/Http/Controllers/PostController.ts', 'routes/web.ts', 'src/app.ts'])
      // The controller itself has no mount point, so it rests on its file alone.
      expect(only(status, 'ctl').files).toEqual(['app/Http/Controllers/PostController.ts'])
    })

    test('should name every routes file for an action when the routes did not read', () => {
      const routeFiles = ['routes/web.ts', 'routes/comments.ts'].map((file) => ({ file, identifiers: [] }))
      const status = judgePlan(plan({ controllers: [controller(EXISTING, [action(EXISTING)])] }), app({ routes: UNREADABLE, routeFiles }))

      expect(only(status, 'a').files).toEqual(['app/Http/Controllers/PostController.ts', 'routes/web.ts', 'routes/comments.ts', 'src/app.ts'])
    })

    test('should name the controllers returning a page and their routes, since the page is wired through them', () => {
      const status = judgePlan(view(EXISTING, { page: 'posts/Show' }), app())

      expect(only(status, 'v').files).toEqual(['resources/js/pages/posts/Show.tsx', 'app/Http/Controllers/PostController.ts', 'routes/web.ts', 'src/app.ts'])
    })

    test('should name the actions validating with a validator and the routes whose contract holds it', () => {
      const validators = [{ id: 'val', change: EXISTING, name: 'PostPayloadSchema', fields: [] }]
      const [index, show] = detail().routes as PlanAppRouteDetail[]
      const [indexAction, showAction] = detail().actions as PlanAppActionDetail[]
      const judged = (overrides: Partial<PlanAppDetail>): string[] => only(judgePlan(plan({ validators }), app(overrides)), 'val').files

      const inBody = judged({
        actions: [indexAction!, { ...showAction!, file: 'app/Http/Controllers/PostShowController.ts', validates: ['PostPayloadSchema'] }],
        routes: [index!, { ...show!, file: 'routes/web.ts' }],
      })
      expect(inBody).toEqual(['app/Http/Validators/PostValidator.ts', 'app/Http/Controllers/PostShowController.ts', 'routes/web.ts', 'src/app.ts'])

      const inContract = judged({
        routes: [index!, { ...show!, module: 'billing', contractSchemas: ['PostPayloadSchema'] }],
        routeFiles: ['routes/web.ts', 'modules/billing/routes.ts'].map((file) => ({ file, identifiers: [] })),
      })
      expect(inContract).toEqual(['app/Http/Validators/PostValidator.ts', 'routes/web.ts', 'modules/billing/routes.ts', 'src/app.ts'])
    })

    test('should name the files using a side effect, since removing the last use is what unwires it', () => {
      const sideEffects = { job: [{ className: 'SendDigest', module: null, file: 'app/Jobs/SendDigest.ts', usedIn: ['app/Http/Controllers/PostController.ts'], unprovenIn: [], mentionedIn: ['routes/web.ts'] }], event: [], listener: [], mail: [], notification: [] }
      const status = judgePlan(plan({ sideEffects: [{ id: 'job', change: EXISTING, kind: 'job', name: 'SendDigest', trigger: 't', description: 'd' }] }), app({ sideEffects }))

      expect(only(status, 'job').files).toEqual(['app/Jobs/SendDigest.ts', 'app/Http/Controllers/PostController.ts'])
    })

    test('should fingerprint nothing of an element no reader found a file of, whatever wires it', () => {
      const pages = [{ id: 'posts/Show', props: { status: 'undeclared' as const } }]

      expect(only(judgePlan(view(EXISTING, { page: 'posts/Show' }), app({ pages })), 'v').files).toEqual([])
    })
  })

  describe('a relationship whose target a later task adds', () => {
    const COMMENTS_TABLE: SourcedSchemaTable = {
      ...USERS_TABLE,
      identifier: 'comments',
      tableName: 'comments',
      columns: [
        { name: 'id', columnName: 'id', type: 'serial', sqlType: 'serial', notNull: true, primaryKey: true, unique: false },
        { name: 'postId', columnName: 'post_id', type: 'integer', sqlType: 'integer', notNull: true, primaryKey: false, unique: false, references: { table: 'posts', column: 'id' } },
      ],
    }
    const parentAndChild = plan({
      models: [
        model(ADD, { relationships: [{ name: 'comments', type: 'hasMany', target: 'k' }] }),
        {
          id: 'k',
          change: ADD,
          name: 'Comment',
          table: 'comments',
          columns: [column(ADD, { id: 'kc', name: 'postId', type: 'integer', references: { model: 'm', column: 'id' } })],
          relationships: [{ name: 'post', type: 'belongsTo', target: 'm' }],
          fillable: [],
        },
      ],
    })
    const post = (relationships: Array<{ name: string; type: 'hasMany'; relatedModel: string }>) => ({
      className: 'Post',
      module: null,
      file: 'app/Models/Post.ts',
      table: 'posts',
      relationships,
      fillable: ['title'],
    })
    const comment = { className: 'Comment', module: null, file: 'app/Models/Comment.ts', table: 'comments', relationships: [{ name: 'post', type: 'belongsTo' as const, relatedModel: 'Post' }], fillable: null }
    const USER = { className: 'User', module: null, file: 'app/Models/User.ts', table: 'users', relationships: [], fillable: null }

    test('should complete the parent without it while the target does not exist, and say where it is judged', () => {
      const status = judgePlan(parentAndChild, app())
      const parent = only(status, 'm')

      expect(parent.state).toBe('present')
      expect(parent.properties.map((property) => property.property)).toEqual(['table'])
      expect(parent.notes).toEqual(['Relationship comments waits on work a later task does: it is judged with k, in task/entity/k/data.'])
      expect(only(status, 'k').state).toBe('planned')
    })

    test('should judge it with the target, in the declaring model\u2019s file, once the target exists', () => {
      const tables = [POSTS_TABLE, USERS_TABLE, COMMENTS_TABLE]
      const built = { models: ['Post', 'User', 'Comment'] }
      const undeclared = only(judgePlan(parentAndChild, app({ tables, models: [post([]), comment, USER] }, built)), 'k')

      expect(undeclared.state).toBe('drifted')
      expect(undeclared.properties.filter((property) => property.verdict !== 'match')).toEqual([
        { property: 'relationship Post.comments', verdict: 'differ', planned: 'hasMany', actual: 'not declared' },
        { property: 'relationship Post.comments target', verdict: 'differ', planned: 'Comment', actual: 'not declared' },
      ])
      expect(undeclared.files).toEqual(['app/Models/Comment.ts', 'app/Models/Post.ts'])

      const declared = judgePlan(parentAndChild, app({ tables, models: [post([{ name: 'comments', type: 'hasMany', relatedModel: 'Comment' }]), comment, USER] }, built))
      expect(only(declared, 'k').state).toBe('present')
      expect(only(declared, 'k').properties.map((property) => property.property)).toEqual([
        'table',
        'relationship post',
        'relationship post target',
        'relationship Post.comments',
        'relationship Post.comments target',
      ])
      expect(only(declared, 'm').properties.map((property) => property.property)).toEqual(['table'])
    })

    test('should keep a relationship to an existing model or one of an earlier task on the model declaring it', () => {
      const toExisting = plan({
        models: [
          model(ADD, { relationships: [{ name: 'author', type: 'belongsTo', target: 'u' }] }),
          { id: 'u', change: EXISTING, name: 'User', table: 'users', columns: [], relationships: [], fillable: [] },
        ],
      })

      expect(only(judgePlan(toExisting, app()), 'm').properties.map((property) => property.property)).toEqual(['table', 'relationship author', 'relationship author target'])
      expect(only(judgePlan(parentAndChild, app()), 'm').notes).toHaveLength(1)
    })

    test('should key a module model\u2019s relationship with its module, so two roots\u2019 classes of one name stay apart', () => {
      const document = plan({
        models: parentAndChild.models.map((entry) => (entry.id === 'm' ? { ...entry, module: 'blog' } : entry)),
      })
      const built = app({ tables: [POSTS_TABLE, USERS_TABLE, COMMENTS_TABLE], models: [post([]), comment, USER] }, { models: ['Post', 'User', 'Comment'] })
      const properties = only(judgePlan(document, built), 'k').properties.map((property) => property.property)

      expect(properties).toContain('relationship blog/Post.comments')
    })
  })
})
