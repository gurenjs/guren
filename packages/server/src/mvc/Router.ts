import type { Context, MiddlewareHandler, Hono, Next } from 'hono'
import { Controller } from './Controller'
import type { Container } from '../container/Container'
import { assertRoutablePaths, mountRoute } from './mount-route'
import { flattenRequestQueries, formatValidationErrors, parseRequestBody, type ValidationErrorLike } from '../http/request'
import { getValidatedInput, setValidatedInput, type ValidatedInputRecord } from './validated-input'
import { ValidationException } from '../errors/exceptions/ValidationException'
import type { ValidationSchema } from '../http/middleware/validation'
import { capabilitiesOf, mergeCapabilities, type MiddlewareCapabilities } from '../http/middleware/capabilities'
import { AGENT_PREFLIGHT_HEADER, AGENT_PREFLIGHT_VERDICT_HEADER } from '../internal/agent-preflight'
import { AGENT_SURFACE_HEADER } from '../internal/agent-request'
import { readAgentConfirm } from '../internal/agent-confirm'
import {
  claimsRegisteredRoute,
  isClaimedRoute,
  markRouterRouteEntry,
  readAgentRouteHeader,
  readDispatchedToolRoute,
} from '../internal/dispatched-request'
import { refuseMisroutedToolCall } from '../agent/dispatched-route-guard'
import { withStagedHeaders } from '../http/middleware/response-headers'
import { trimSlashes } from '../support/trim-slashes'
import { extractPathParamNames, PATH_PARAM_PATTERN } from '../internal/route-path'
import { createPrototypeRouteHandler, isPrototypeHandler, type PrototypeRouteHandler } from './prototype'
import type { MiddlewareEntry } from '../introspection/types'

/** Constructor type for Controller classes. */
export type ControllerConstructor<T extends Controller = Controller> = (new (...args: any[]) => T) & {
  inject?: readonly string[]
}

type ControllerMethod<T extends Controller> = {
  [K in keyof T]: T[K] extends (...args: any[]) => any ? K : never
}[keyof T] & string

type ControllerMethodFor<C extends ControllerConstructor> = ControllerMethod<InstanceType<C>>

export type ControllerAction<C extends ControllerConstructor = ControllerConstructor> = [C, ControllerMethodFor<C>]
type AnyControllerConstructor = ControllerConstructor<Controller>
type AnyControllerAction = ControllerAction<AnyControllerConstructor>

export type RouteResult =
  | Response
  | string
  | number
  | boolean
  | Record<string, unknown>
  | Array<unknown>
  | null
  | void

/**
 * Inline handlers receive `next`, so Hono middleware (e.g.
 * `broadcast.sseMiddleware()`) can mount directly as a terminal handler.
 */
export type RouteHandler<C extends ControllerConstructor = ControllerConstructor> =
  | ((c: Context, next: Next) => RouteResult | Promise<RouteResult>)
  | ControllerAction<C>
  | PrototypeRouteHandler

type CallableRouteHandler = ((c: Context, next: Next) => RouteResult | Promise<RouteResult>) | AnyControllerAction

type AnyRouteHandler = CallableRouteHandler | PrototypeRouteHandler

type ModelBindingResolver = (value: string) => Promise<unknown>

/** Model class with a findOrFail static method. */
export interface BindableModel {
  findOrFail(id: unknown, key?: string): Promise<unknown>
  /** Bound values are model classes at runtime; the constructor name is the introspection payload. */
  readonly name?: string
}

/**
 * A model bound to a route parameter: the class alone looks the value up by
 * primary key, a `[Model, column]` tuple by that column. The controller reads
 * the resolved record with `this.model(Model)`.
 */
export type RouteModelBinding = BindableModel | readonly [BindableModel, string]

/** {@link RouteModelBinding} normalized for resolution. */
interface ModelBinding {
  model: BindableModel
  /** Column to look up by; `undefined` means the model's primary key. */
  key?: string
}

/**
 * A router-level `bind(param, ...)` entry. `model` is absent for custom
 * resolvers, whose value only reaches the action as a positional argument.
 */
interface RegisteredBinding {
  resolve: ModelBindingResolver
  model?: BindableModel
  /** The model's lookup column; `undefined` means its primary key. */
  key?: string
}

/** How a bound parameter is looked up: a model by `key` (absent: its primary key), or a custom resolver as registered. */
export type BindingLookup = { key?: string; model?: BindableModel } | { resolver: ModelBindingResolver }

/**
 * A route's lookup of one parameter: its route-level `bind`, else the router-level one. A parameter bound at both levels
 * runs both (the route's model for `this.model()`, the router's value positionally), so the router's is under `router`.
 */
export type RouteBindingLookup = BindingLookup & { router?: BindingLookup }

function normalizeModelBinding(binding: RouteModelBinding): ModelBinding {
  if (Array.isArray(binding)) {
    const [model, key] = binding as readonly [BindableModel, string]
    return { model, key }
  }
  return { model: binding as BindableModel }
}

async function resolveModelBinding({ model, key }: ModelBinding, value: string): Promise<unknown> {
  return key === undefined ? model.findOrFail(value) : model.findOrFail(value, key)
}

/**
 * A Resource class accepted as a response hint. Never instantiated — only the
 * constructor name is introspected.
 */
interface ResponseResourceClass {
  new (resource: any): { toJSON(): unknown }
}

/**
 * Type-level response hint: a Resource class, a single-element array (a
 * collection), or an object of hints (an envelope). Declarative only; `guren
 * codegen` turns it into the API client's `json()` type.
 */
export type ResourceResponseHint =
  | ResponseResourceClass
  | readonly [ResourceResponseHint]
  | { readonly [key: string]: ResourceResponseHint }

/** Serialized {@link ResourceResponseHint}: Resource classes become their class names. */
export type ResourceResponseShape =
  | string
  | [ResourceResponseShape]
  | { [key: string]: ResourceResponseShape }

type SchemaLike<T = unknown> = ValidationSchema<T> | undefined
type InferSchema<TSchema extends SchemaLike<unknown>> =
  TSchema extends ValidationSchema<infer TValue> ? TValue : never
type RouteParamsFor<TSchema extends SchemaLike<unknown>> =
  [TSchema] extends [ValidationSchema<any>] ? InferSchema<TSchema> : Record<string, string>
type RouteQueryFor<TSchema extends SchemaLike<unknown>> =
  [TSchema] extends [ValidationSchema<any>] ? InferSchema<TSchema> : Record<string, string | undefined>
type RouteBodyFor<TSchema extends SchemaLike<unknown>> =
  [TSchema] extends [ValidationSchema<any>] ? InferSchema<TSchema> : Record<string, unknown>

export interface TypedRouteContext<
  TParamsSchema extends SchemaLike<unknown>,
  TQuerySchema extends SchemaLike<unknown>,
  TBodySchema extends SchemaLike<unknown>,
> {
  ctx: Context
  params: RouteParamsFor<TParamsSchema>
  query: RouteQueryFor<TQuerySchema>
  body: RouteBodyFor<TBodySchema>
}

export type TypedRouteHandler<
  TParamsSchema extends SchemaLike<unknown>,
  TQuerySchema extends SchemaLike<unknown>,
  TBodySchema extends SchemaLike<unknown>,
  TOutputSchema extends SchemaLike<unknown>,
> = (
  input: TypedRouteContext<TParamsSchema, TQuerySchema, TBodySchema>,
) => ([TOutputSchema] extends [ValidationSchema<any>] ? InferSchema<TOutputSchema> : RouteResult)
  | Promise<[TOutputSchema] extends [ValidationSchema<any>] ? InferSchema<TOutputSchema> : RouteResult>

export interface RouteContractOptions<
  TParamsSchema extends SchemaLike<unknown> = undefined,
  TQuerySchema extends SchemaLike<unknown> = undefined,
  TBodySchema extends SchemaLike<unknown> = undefined,
  TOutputSchema extends SchemaLike<unknown> = undefined,
> extends RouteOpenApiMetadata {
  name?: string
  middlewares?: MiddlewareHandler[]
  params?: TParamsSchema
  query?: TQuerySchema
  body?: TBodySchema
  output?: TOutputSchema
  /**
   * Type-level response hint (see {@link ResourceResponseHint}); nothing runs
   * at request time. When both are set, `output` wins in generated types.
   */
  resource?: ResourceResponseHint
  /**
   * Route model bindings: param name → model (see {@link RouteModelBinding}).
   * A miss throws the model's not-found exception (404); the record reaches
   * the controller via `this.model(Post)`.
   */
  bind?: Record<string, RouteModelBinding>
  /** Agent exposure metadata (RFC 0016). See {@link AgentRouteMetadata}. */
  agent?: AgentRouteMetadata
}

export interface RouteOpenApiMetadata {
  summary?: string
  description?: string
  tags?: string[]
  operationId?: string
  deprecated?: boolean
}

/**
 * Agent exposure metadata (RFC 0016); declaring it marks the route as a tool.
 * Storage only: no defaults, and no route name required here (`.agent()` may
 * precede `.name()`) — the name requirement is enforced over `definitions()`.
 */
export interface AgentRouteMetadata {
  /** Tool description. Absent, the route's OpenAPI `description` ?? `summary` stands in. */
  description?: string
  /** Tool name override. Defaults to the route name, used verbatim. */
  toolName?: string
  /** Protocol surfaces this tool appears on. Unset surfaces count as exposed. */
  expose?: { mcp?: boolean; webMcp?: boolean }
  /** MCP ToolAnnotations override: the tool does not modify its environment. Unset: GET/QUERY routes read-only. */
  readOnlyHint?: boolean
  /** MCP ToolAnnotations override. `false` is the strong claim "additive updates only"; unset keeps the spec default (true for non-read-only tools). */
  destructiveHint?: boolean
  /** MCP ToolAnnotations override: repeat calls with the same arguments have no additional effect. Unset: PUT/DELETE routes idempotent. */
  idempotentHint?: boolean
  /** Route invocations through an agent surface require server-side approval. */
  approval?: 'required'
  /**
   * Ask the calling user before the call runs (RFC 0042 §2). A surface that
   * cannot ask refuses the call, and the tool is not registered over WebMCP.
   */
  confirm?: true | { message?: string }
  /** Argument fields masked in agent audit logs. */
  redact?: string[]
  /** Render this tool's result in an MCP Apps host with an Inertia page (RFC 0038). */
  ui?: AgentUiPage | AgentRouteUi
}

/** A page by id: a generated `PageContract` (anything with a string `id`), or the id itself. */
export type AgentUiPage = { readonly id: string } | string

/** The object form of `AgentRouteMetadata.ui` (RFC 0038 §1). */
export interface AgentRouteUi {
  /** Absent for a tool a view calls but that renders no view of its own. */
  page?: AgentUiPage
  /** MCP Apps `_meta.ui.visibility`. Default `['model', 'app']`. */
  visibility?: ReadonlyArray<'model' | 'app'>
}

/**
 * Snapshot taken at attach and again at `definitions()`, so neither the caller
 * nor a consumer can mutate the router's agent metadata. Scoped to this field:
 * `schemas` and the spread OpenAPI metadata still alias the registry.
 */
function cloneAgentMetadata(metadata: AgentRouteMetadata): AgentRouteMetadata {
  if (metadata.ui === undefined) return structuredClone(metadata)
  const { ui, ...rest } = metadata
  return { ...structuredClone(rest), ui: structuredClone(pageIdsOf(ui)) }
}

/**
 * A generated `PageContract` reduced to its id, since its `props()` method is
 * what `structuredClone` throws on. Everything else is kept as written for
 * `deriveAgentToolUi()` to judge, so a malformed declaration is reported as written.
 */
function pageIdsOf(ui: unknown): AgentRouteMetadata['ui'] {
  // A contract spread with options keeps them, so the derivation can refuse the mixed shape.
  if (isPageLike(ui) && ('visibility' in ui || 'page' in ui)) {
    const { visibility, page } = ui as { visibility?: unknown; page?: unknown }
    return { id: ui.id, visibility, page } as unknown as AgentRouteMetadata['ui']
  }
  if (isPageLike(ui)) return ui.id
  if (typeof ui === 'object' && ui !== null && isPageLike((ui as { page?: unknown }).page)) {
    return { ...(ui as AgentRouteUi), page: (ui as { page: { id: string } }).page.id }
  }
  return ui as AgentRouteMetadata['ui']
}

function isPageLike(value: unknown): value is { id: string } {
  return typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'string'
}

interface RegisteredRoute {
  method: string
  path: string
  handler: AnyRouteHandler
  /** Handlers attached at this route's own registration. */
  middlewares: MiddlewareHandler[]
  /** Handlers inherited from the enclosing `middleware(handler).group(...)` scopes. */
  scopedMiddlewares: MiddlewareHandler[]
  name?: string
  routeMiddlewareNames: string[]
  schemas?: {
    params?: SchemaLike<unknown>
    query?: SchemaLike<unknown>
    body?: SchemaLike<unknown>
    output?: SchemaLike<unknown>
  }
  resource?: ResourceResponseHint
  openapi?: RouteOpenApiMetadata
  bindings?: Map<string, ModelBinding>
  agent?: AgentRouteMetadata
  module?: string
  /** Registered with the `prototype` handler (RFC 0021): answered from the fixture until a controller replaces it. */
  prototype?: true
}

/** A registered route definition, as handed out for introspection. */
export interface RouteDefinition {
  /** Uppercased HTTP method (GET, POST, PUT, PATCH, DELETE, QUERY, or any custom method registered via on()) */
  method: string
  path: string
  name?: string
  schemas?: {
    params?: SchemaLike<unknown>
    query?: SchemaLike<unknown>
    body?: SchemaLike<unknown>
    output?: SchemaLike<unknown>
  }
  /**
   * Serialized `RouteContractOptions.resource`. Absent when no hint was
   * declared, or when any class in it has no usable name — a partial hint
   * would claim a shape the wire does not have.
   */
  resource?: ResourceResponseShape
  middlewareNames?: string[]
  hasInlineMiddleware?: boolean
  /**
   * Capabilities aggregated from the route's middleware chain. Always present
   * from this release (`{}` means none recognized), so consumers can tell that
   * from an older server's absent field. Shape is internal (RFC 0007).
   */
  capabilities?: MiddlewareCapabilities
  controller?: {
    name: string
    action: string
  }
  /** Route model bindings: param name → bound model class name (from `bind`) */
  bindings?: Record<string, string>
  /**
   * `true` when a request to this route is refused with 422 unless its body
   * satisfies `schemas.body`, controller actions included. A reader of another
   * server version's definitions treats an absent flag as not enforced.
   */
  validatesBody?: true
  /** Agent metadata as declared (RFC 0016), no defaults applied. Absent: not a tool. */
  agent?: AgentRouteMetadata
  /** Still on its fixture (RFC 0021): registered with the `prototype` handler rather than a controller. */
  prototype?: true
  /** The `defineModule()` name of the module whose registrar added the route (the outer one, when modules nest). Absent: the app's own route. */
  module?: string
  summary?: string
  description?: string
  tags?: string[]
  operationId?: string
  deprecated?: boolean
}

/**
 * Chainable builder for configuring a registered route.
 *
 * `in M`: `M`'s only independent occurrence is a method parameter (the
 * `RouteBuilder<M>` returns restate it), compared bivariantly. Without the
 * annotation a `Router<never>` passes as a `Router<'auth'>`, failing at `mount()`.
 */
export interface RouteBuilder<in M extends string = never> {
  name(routeName: string): RouteBuilder<M>
  /** Attach middleware to this specific route. See {@link RouteMiddlewareInput}. */
  middleware(...items: RouteMiddlewareInput<M>[]): RouteBuilder<M>
  /** Expose this route as an agent tool (RFC 0016). See {@link AgentRouteMetadata}. */
  agent(metadata: AgentRouteMetadata): RouteBuilder<M>
}

/**
 * Accepted by `.middleware()`: a registered alias name or a handler function.
 * Resolution is by kind, not position — every name runs before every handler,
 * across scopes, so an inline handler on an outer group runs *after* a named
 * one on an inner group. Only aliases land in `middlewareNames`, which is how
 * `guren audit` reports middleware it cannot otherwise identify.
 */
export type RouteMiddlewareInput<M extends string = never> = M | MiddlewareHandler

/** Storage form of {@link RouteMiddlewareInput}, unparameterized by alias union. */
type MiddlewareScopeEntry = string | MiddlewareHandler

/**
 * Group scopes unwind synchronously, so an `async` callback registers routes
 * after the scope was popped, silently losing the group's prefix and
 * middleware. `=> void` accepts an async function, so catch it at runtime.
 */
function assertSyncGroupCallback(result: unknown, method: string): void {
  if (typeof (result as PromiseLike<unknown> | undefined)?.then !== 'function') return

  throw new Error(
    `Router.${method}() callback returned a promise. Group scopes are applied synchronously, `
    + 'so routes registered after an await would silently lose the group\'s prefix and middleware. '
    + 'Register the routes synchronously, and await anything they depend on before opening the group.',
  )
}

function partitionMiddleware(
  items: readonly MiddlewareScopeEntry[],
): { names: string[]; handlers: MiddlewareHandler[] } {
  const names: string[] = []
  const handlers: MiddlewareHandler[] = []

  for (const item of items) {
    if (typeof item === 'string') names.push(item)
    else handlers.push(item)
  }

  return { names, handlers }
}

export interface RouterMountOptions {
  container?: Container
  /**
   * Mount each `prototype` route as a path nothing registers: `c.notFound()` with no middleware or contract in front,
   * so it cannot be told from an unregistered path, yet a route registered after it never takes its requests.
   */
  darkPrototypes?: boolean
}

const RESOURCE_ACTIONS = [
  { method: 'index', suffix: '', httpMethod: 'get' },
  { method: 'create', suffix: '/create', httpMethod: 'get' },
  { method: 'store', suffix: '', httpMethod: 'post' },
  { method: 'show', suffix: '/:param', httpMethod: 'get' },
  { method: 'edit', suffix: '/:param/edit', httpMethod: 'get' },
  { method: 'update', suffix: '/:param', httpMethod: 'put' },
  { method: 'destroy', suffix: '/:param', httpMethod: 'delete' },
] as const

/** Available actions for resource routes. */
export type ResourceAction = 'index' | 'create' | 'store' | 'show' | 'edit' | 'update' | 'destroy'

/** Options for configuring resource routes. */
export interface ResourceRouteOptions {
  name?: string
  param?: string
  only?: ResourceAction[]
  except?: ResourceAction[]
  /**
   * Per-action agent exposure (RFC 0016); an action not listed is not exposed.
   * Listing an action this call does not register throws — metadata for a tool
   * that cannot exist is a wiring mistake, not a no-op.
   */
  agent?: Partial<Record<ResourceAction, AgentRouteMetadata>>
}

/**
 * Instance-based router for app-local route registration and mounting.
 *
 * `in M` is an explicit pin, not the source of the contravariance: the
 * `RouteBuilder<M>` return positions already force it (measured).
 */
export class Router<in M extends string = never> {
  private readonly registry: RegisteredRoute[] = []
  private readonly prefixStack: string[] = []
  private readonly namedRoutes: Map<string, RegisteredRoute> = new Map()
  private readonly middlewareStack: MiddlewareScopeEntry[][] = []
  private readonly middlewareAliases: Map<string, MiddlewareHandler> = new Map()
  private readonly middlewareGroups: Map<string, string[]> = new Map()
  private readonly modelBindings: Map<string, RegisteredBinding> = new Map()

  aliasMiddleware<N extends string>(name: N, handler: MiddlewareHandler): Router<M | N> {
    this.middlewareAliases.set(name, handler)
    return this as Router<M | N>
  }

  groupMiddleware<N extends string>(name: N, middlewareNames: M[]): Router<M | N> {
    this.middlewareGroups.set(name, middlewareNames)
    return this as Router<M | N>
  }

  /** Open a middleware scope for the returned builder. See {@link RouteMiddlewareInput}. */
  middleware(...items: RouteMiddlewareInput<M>[]): RouterMiddlewareGroupBuilder<M> {
    return new RouterMiddlewareGroupBuilder(this, items)
  }

  /**
   * Bind a route parameter for every route on this router whose path names it.
   * A model resolves through `findOrFail` and reaches the controller both via
   * `this.model(Model)` and positionally; a custom resolver's value arrives
   * only positionally, in path-parameter order.
   */
  bind(param: string, modelOrResolver: RouteModelBinding | ModelBindingResolver): this {
    if (typeof modelOrResolver === 'function' && !('findOrFail' in modelOrResolver)) {
      this.modelBindings.set(param, { resolve: modelOrResolver as ModelBindingResolver })
      return this
    }

    const binding = normalizeModelBinding(modelOrResolver as RouteModelBinding)
    this.modelBindings.set(param, {
      model: binding.model,
      ...(binding.key === undefined ? {} : { key: binding.key }),
      resolve: (value) => resolveModelBinding(binding, value),
    })
    return this
  }

  on<C extends ControllerConstructor>(method: string, path: string, handler: RouteHandler<C>, ...middlewares: MiddlewareHandler[]): RouteBuilder<M>
  on<
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    method: string,
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  ): RouteBuilder<M>
  on<
    C extends ControllerConstructor,
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    method: string,
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: ControllerAction<C> | PrototypeRouteHandler,
  ): RouteBuilder<M>
  on(method: string, path: string, handlerOrOptions: unknown, ...rest: unknown[]): RouteBuilder<M> {
    return this.register(method.toUpperCase(), path, handlerOrOptions, rest)
  }

  get<C extends ControllerConstructor>(path: string, handler: RouteHandler<C>, ...middlewares: MiddlewareHandler[]): RouteBuilder<M>
  get<
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  ): RouteBuilder<M>
  get<
    C extends ControllerConstructor,
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: ControllerAction<C> | PrototypeRouteHandler,
  ): RouteBuilder<M>
  get(path: string, handlerOrOptions: unknown, ...rest: unknown[]): RouteBuilder<M> {
    return this.register('GET', path, handlerOrOptions, rest)
  }

  post<C extends ControllerConstructor>(path: string, handler: RouteHandler<C>, ...middlewares: MiddlewareHandler[]): RouteBuilder<M>
  post<
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  ): RouteBuilder<M>
  post<
    C extends ControllerConstructor,
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: ControllerAction<C> | PrototypeRouteHandler,
  ): RouteBuilder<M>
  post(path: string, handlerOrOptions: unknown, ...rest: unknown[]): RouteBuilder<M> {
    return this.register('POST', path, handlerOrOptions, rest)
  }

  put<C extends ControllerConstructor>(path: string, handler: RouteHandler<C>, ...middlewares: MiddlewareHandler[]): RouteBuilder<M>
  put<
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  ): RouteBuilder<M>
  put<
    C extends ControllerConstructor,
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: ControllerAction<C> | PrototypeRouteHandler,
  ): RouteBuilder<M>
  put(path: string, handlerOrOptions: unknown, ...rest: unknown[]): RouteBuilder<M> {
    return this.register('PUT', path, handlerOrOptions, rest)
  }

  patch<C extends ControllerConstructor>(path: string, handler: RouteHandler<C>, ...middlewares: MiddlewareHandler[]): RouteBuilder<M>
  patch<
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  ): RouteBuilder<M>
  patch<
    C extends ControllerConstructor,
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: ControllerAction<C> | PrototypeRouteHandler,
  ): RouteBuilder<M>
  patch(path: string, handlerOrOptions: unknown, ...rest: unknown[]): RouteBuilder<M> {
    return this.register('PATCH', path, handlerOrOptions, rest)
  }

  delete<C extends ControllerConstructor>(path: string, handler: RouteHandler<C>, ...middlewares: MiddlewareHandler[]): RouteBuilder<M>
  delete<
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  ): RouteBuilder<M>
  delete<
    C extends ControllerConstructor,
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: ControllerAction<C> | PrototypeRouteHandler,
  ): RouteBuilder<M>
  delete(path: string, handlerOrOptions: unknown, ...rest: unknown[]): RouteBuilder<M> {
    return this.register('DELETE', path, handlerOrOptions, rest)
  }

  /**
   * HTTP QUERY (RFC 10008): safe and idempotent like GET, but carries a body.
   * Handlers must not mutate state — CSRF protection deliberately skips QUERY
   * on that assumption (`createCsrfMiddleware`'s `methods` option opts in).
   */
  query<C extends ControllerConstructor>(path: string, handler: RouteHandler<C>, ...middlewares: MiddlewareHandler[]): RouteBuilder<M>
  query<
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  ): RouteBuilder<M>
  query<
    C extends ControllerConstructor,
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: ControllerAction<C> | PrototypeRouteHandler,
  ): RouteBuilder<M>
  query(path: string, handlerOrOptions: unknown, ...rest: unknown[]): RouteBuilder<M> {
    return this.register('QUERY', path, handlerOrOptions, rest)
  }

  group(prefix: string, callback: (router: Router<M>) => void): this {
    this.prefixStack.push(prefix)
    try {
      assertSyncGroupCallback(callback(this), 'group')
    } finally {
      this.prefixStack.pop()
    }
    return this
  }

  route(name: string, params: Record<string, string | number> = {}): string {
    const route = this.namedRoutes.get(name)
    if (!route) {
      throw new Error(`Route [${name}] not defined.`)
    }

    return substituteParams(route.path, params)
  }

  hasRoute(name: string): boolean {
    return this.namedRoutes.has(name)
  }

  resource<C extends ControllerConstructor>(
    path: string,
    controller: C,
    options: ResourceRouteOptions = {},
  ): this {
    const baseName = options.name ?? path.replace(/^\//u, '').replace(/\//gu, '.')
    const paramName = options.param ?? 'id'
    const { only, except, agent } = options

    // Pure predicate, run up front so the orphan check below lands before any
    // mutation: a rejected resource() leaves the router exactly as it was.
    const registrable = new Set<ResourceAction>()
    for (const { method } of RESOURCE_ACTIONS) {
      if (only && !only.includes(method)) continue
      if (except?.includes(method)) continue
      if (typeof (controller.prototype as Record<string, unknown>)[method] === 'function') {
        registrable.add(method)
      }
    }

    if (agent) {
      // An explicitly-undefined value (`destroy: enabled ? meta : undefined`) is
      // not a declaration; only real metadata for an unregistrable action throws.
      const orphaned = (Object.keys(agent) as ResourceAction[])
        .filter((action) => agent[action] !== undefined && !registrable.has(action))
      if (orphaned.length > 0) {
        throw new Error(
          `Router.resource('${path}'): agent metadata declared for ${orphaned.map((a) => `"${a}"`).join(', ')}, `
            + 'but no such route was registered (excluded via only/except, or missing from the controller). '
            + 'Agent metadata for a tool that cannot exist is a wiring mistake.',
        )
      }
    }

    for (const { method, suffix, httpMethod } of RESOURCE_ACTIONS) {
      if (!registrable.has(method)) continue

      const actualSuffix = suffix.replace(':param', `:${paramName}`)
      const routePath = path + actualSuffix

      const builder = this[httpMethod](routePath, [controller, method as ControllerMethodFor<C>]).name(`${baseName}.${method}`)
      const agentMetadata = agent?.[method]
      if (agentMetadata) builder.agent(agentMetadata)
    }

    return this
  }

  mount(app: Hono, options: RouterMountOptions = {}): void {
    assertRoutablePaths(this.registry)
    // Resolve every chain before touching Hono: a bad later route must not
    // leave earlier routes mounted when the caller fixes it and retries.
    const prepared = this.registry.map((route) => {
      if (options.darkPrototypes && isPrototypeHandler(route.handler)) {
        const dark: MiddlewareHandler = async (c) => c.notFound()
        // No dispatch guard either: its 400 for a misrouted tool call would tell a dark path from an absent one.
        return { route, chain: [markRouterRouteEntry(dark)] }
      }
      const resolvedMiddlewares = this.resolveMiddlewareNames(route.routeMiddlewareNames)
      const handler = isPrototypeHandler(route.handler)
        ? createPrototypeRouteHandler(route, {
            container: options.container,
            routeUrl: (name, params) => this.route(name, params),
          })
        : resolveHandler(route.handler, this.modelBindings, options.container, route.bindings, route.path)
      const contractMiddleware = createContractValidationMiddleware(route)
      const inlineMiddlewares = [...route.scopedMiddlewares, ...route.middlewares]
      // Last before the handler, so a verdict answers only for a request that
      // cleared every other gate. The capability walk is lazy: aggregating
      // expands every alias and group, wasted work on non-agent routes.
      const preflightMiddleware = createAgentPreflightMiddleware(route, () =>
        this.aggregateCapabilities(route.routeMiddlewareNames, inlineMiddlewares))
      const chain = [...resolvedMiddlewares, ...inlineMiddlewares]
      const confirmGuard = createAgentConfirmGuard(route)
      if (confirmGuard) chain.push(confirmGuard)
      if (contractMiddleware) chain.push(contractMiddleware)
      if (preflightMiddleware) chain.push(preflightMiddleware)
      chain.push(handler)
      // Wrapped, not prepended: each Hono handler is a route entry of its own.
      chain[0] = markRouterRouteEntry(guardDispatchedRoute(route, chain[0]!, this.registry))
      return { route, chain }
    })
    for (const { route, chain } of prepared) {
      mountRoute(app, route.method, route.path, ...chain)
    }
  }

  clear(): void {
    this.registry.splice(0, this.registry.length)
    this.namedRoutes.clear()
    this.prefixStack.splice(0, this.prefixStack.length)
    this.middlewareStack.splice(0, this.middlewareStack.length)
  }

  resetMiddleware(): void {
    this.middlewareAliases.clear()
    this.middlewareGroups.clear()
    this.modelBindings.clear()
  }

  definitions(): RouteDefinition[] {
    return this.registry.map(({ method, path, name, schemas, resource, openapi, routeMiddlewareNames, middlewares, scopedMiddlewares, handler, bindings, agent, prototype, module }) => ({
      method,
      path,
      name,
      schemas,
      prototype,
      ...(module === undefined ? {} : { module }),
      resource: serializeResourceHint(resource),
      agent: agent ? cloneAgentMetadata(agent) : undefined,
      middlewareNames: [...routeMiddlewareNames],
      // Route-local only, so a group-scoped handler does not make every route in
      // the group report middleware it never attached. Capabilities see it all.
      hasInlineMiddleware: middlewares.length > 0,
      capabilities: this.aggregateCapabilities(routeMiddlewareNames, [...scopedMiddlewares, ...middlewares]),
      controller: isControllerAction(handler)
        ? { name: handler[0].name, action: String(handler[1]) }
        : undefined,
      bindings: serializeBindings(path, bindings, this.modelBindings),
      ...(schemas?.body ? { validatesBody: true as const } : {}),
      ...openapi,
    }))
  }

  /** How many routes are registered, without building {@link definitions}. */
  get routeCount(): number {
    return this.registry.length
  }

  /**
   * Records `module` on every route registered from index `start` on. `mountModuleRoutes()` calls
   * it once the registrar settled, so a route an async registrar adds after an `await` counts, and a
   * module a registrar mounts itself is named after the outer one, which `manifest.modules` lists.
   * @internal
   */
  assignModule(start: number, module: string): void {
    for (let index = start; index < this.registry.length; index++) this.registry[index]!.module = module
  }

  /**
   * The handler behind each {@link definitions} entry, index-aligned with it
   * (RFC 0026 §3): the controller class there is reduced to its name.
   */
  registeredHandlers(): ReadonlyArray<{ index: number; controller?: ControllerConstructor; action?: string }> {
    return this.registry.map(({ handler }, index) =>
      isControllerAction(handler) ? { index, controller: handler[0], action: String(handler[1]) } : { index })
  }

  /** Model identities behind the serialized binding names, indexed like definitions (RFC 0032). */
  registeredModelBindings(): ReadonlyArray<Record<string, BindableModel>> {
    return this.registry.map(({ path, bindings }) => {
      const result: Record<string, BindableModel> = Object.create(null)
      for (const parameter of extractPathParamNames(path)) {
        const model = this.modelBindings.get(parameter)?.model
        if (model) result[parameter] = model
      }
      for (const [parameter, binding] of bindings ?? []) result[parameter] = binding.model
      return result
    })
  }

  /**
   * How each bound parameter is looked up, indexed like definitions (RFC 0040 §3): what `registeredModelBindings()`
   * names a model of, by its lookup column, a router-level model with its class, and a custom resolver, which it leaves out.
   * Only a controller action resolves bindings, so an inline or prototype handler's route looks nothing up.
   */
  registeredBindingLookups(): ReadonlyArray<Record<string, RouteBindingLookup>> {
    return this.registry.map(({ path, bindings, handler }) => {
      const result: Record<string, RouteBindingLookup> = Object.create(null)
      if (!isControllerAction(handler)) return result
      const routerLevel = new Map<string, BindingLookup>()
      for (const parameter of extractPathParamNames(path)) {
        const registered = this.modelBindings.get(parameter)
        if (registered) routerLevel.set(parameter, registered.model ? { model: registered.model, ...(registered.key === undefined ? {} : { key: registered.key }) } : { resolver: registered.resolve })
      }
      for (const [parameter, lookup] of routerLevel) result[parameter] = lookup
      for (const [parameter, binding] of bindings ?? []) {
        const router = routerLevel.get(parameter)
        result[parameter] = { ...(binding.key === undefined ? {} : { key: binding.key }), ...(router ? { router } : {}) }
      }
      return result
    })
  }

  /**
   * Every alias and group resolved, and each route's chain in `mount()` order,
   * index-aligned with {@link definitions} (RFC 0026 §3). Like `definitions()`,
   * an unregistered name is reported rather than thrown.
   */
  describeMiddleware(): { aliases: Record<string, MiddlewareEntry>; routes: MiddlewareEntry[][] } {
    const aliases: Record<string, MiddlewareEntry> = {}
    for (const name of [...this.middlewareAliases.keys(), ...this.middlewareGroups.keys()].sort()) {
      aliases[name] = this.describeNamedMiddleware(name)
    }

    const routes = this.registry.map((route) => [
      ...route.routeMiddlewareNames.map((name) => aliases[name] ?? this.describeNamedMiddleware(name)),
      ...[...route.scopedMiddlewares, ...route.middlewares].map((handler): MiddlewareEntry => ({
        kind: 'inline',
        name: handler.name || null,
        capabilities: this.aggregateCapabilities([], [handler]),
      })),
    ])

    return { aliases, routes }
  }

  applyMiddlewareScope<T>(items: readonly MiddlewareScopeEntry[], callback: () => T): T {
    this.middlewareStack.push([...items])
    try {
      return callback()
    } finally {
      this.middlewareStack.pop()
    }
  }

  private register(
    method: string,
    path: string,
    handlerOrOptions: unknown,
    rest: unknown[],
  ): RouteBuilder<M> {
    if (isRouteContractOptions(handlerOrOptions)) {
      const options = handlerOrOptions as RouteContractOptions
      const [handlerOrAction] = rest

      if (isControllerAction(handlerOrAction as AnyRouteHandler)) {
        const builder = this.add(method, path, handlerOrAction as AnyControllerAction, options.middlewares ?? [])
        if (options.name) builder.name(options.name)
        const route = this.registry[this.registry.length - 1]
        applyRouteContract(route, options)
        return builder
      }

      // Detected here, before wrapping: a function sentinel would lose its
      // identity inside createContractHandler(), and the name it resolves by
      // only exists once .name() has run on the builder, so mount() reads it.
      if (isPrototypeHandler(handlerOrAction)) {
        const builder = this.add(method, path, handlerOrAction, options.middlewares ?? [])
        if (options.name) builder.name(options.name)
        const route = this.registry[this.registry.length - 1]
        applyRouteContract(route, options)
        return builder
      }

      const contractHandler = handlerOrAction as TypedRouteHandler<SchemaLike<unknown>, SchemaLike<unknown>, SchemaLike<unknown>, SchemaLike<unknown>>
      if (typeof contractHandler !== 'function') {
        throw new Error(`Router.${method.toLowerCase()} requires a handler function when route contract options are provided.`)
      }

      const wrappedHandler = createContractHandler(path, options, contractHandler)
      const builder = this.add(method, path, wrappedHandler, options.middlewares ?? [])

      if (options.name) {
        builder.name(options.name)
      }

      const route = this.registry[this.registry.length - 1]
      applyRouteContract(route, options)
      return builder
    }

    return this.add(method, path, handlerOrOptions as AnyRouteHandler, rest as MiddlewareHandler[])
  }

  private add(method: string, path: string, handler: AnyRouteHandler, middlewares: MiddlewareHandler[] = []): RouteBuilder<M> {
    const fullPath = joinPaths(this.prefixStack, path)
    const scope = partitionMiddleware(this.middlewareStack.flat())
    const route: RegisteredRoute = {
      method,
      path: fullPath,
      handler,
      // Copied, never aliased: `RouteBuilder.middleware()` pushes here, and the
      // caller's `options.middlewares` array may be shared across routes.
      middlewares: [...middlewares],
      scopedMiddlewares: scope.handlers,
      routeMiddlewareNames: scope.names,
    }
    if (isPrototypeHandler(handler)) route.prototype = true

    this.registry.push(route)
    return createRouteBuilder(route, this.namedRoutes)
  }

  /**
   * Security capabilities on a route's middleware chain, across named aliases
   * (group-expanded) and inline handlers. Unlike `resolveMiddlewareNames`,
   * unregistered names are skipped rather than thrown: `definitions()` must
   * stay side-effect-free for routers that never mount (audit, codegen).
   */
  private aggregateCapabilities(
    names: string[],
    inline: MiddlewareHandler[],
    seen?: Set<string>,
    seenStamps?: Set<MiddlewareCapabilities>,
  ): MiddlewareCapabilities {
    const aggregated: MiddlewareCapabilities = {}
    const visited = seen ?? new Set<string>()
    // One handler can appear twice in a chain (inline and via an alias or
    // group). `mergeCapabilities` counts each call as an independent check,
    // degrading 'any' to 'mixed', so each stamp is merged once — threaded
    // through the group recursion alongside `visited`.
    const merged = seenStamps ?? new Set<MiddlewareCapabilities>()

    const absorbStamp = (stamp: MiddlewareCapabilities | undefined): void => {
      if (!stamp || merged.has(stamp)) return
      merged.add(stamp)
      mergeCapabilities(aggregated, stamp)
    }

    for (const name of names) {
      if (visited.has(name)) continue
      visited.add(name)

      const groupNames = this.middlewareGroups.get(name)
      if (groupNames) {
        // Built from stamps already recorded in `merged`; no de-dup of its own.
        mergeCapabilities(aggregated, this.aggregateCapabilities(groupNames, [], visited, merged))
        continue
      }

      absorbStamp(capabilitiesOf(this.middlewareAliases.get(name)))
    }

    for (const handler of inline) absorbStamp(capabilitiesOf(handler))

    return aggregated
  }

  private describeNamedMiddleware(name: string): MiddlewareEntry {
    const capabilities = this.aggregateCapabilities([name], [])
    if (this.middlewareGroups.has(name)) {
      const members = this.expandGroup(name, new Set())
      const unresolved = members.filter((member) => !this.middlewareAliases.has(member))
      return { kind: 'group', name, members, capabilities, ...(unresolved.length > 0 ? { unresolvedMembers: unresolved } : {}) }
    }
    return this.middlewareAliases.has(name)
      ? { kind: 'alias', name, capabilities }
      : { kind: 'alias', name, capabilities, unresolved: true }
  }

  /** A group's alias names through nested groups, each group expanded once whatever path reaches it. */
  private expandGroup(name: string, visited: Set<string>): string[] {
    visited.add(name)
    return (this.middlewareGroups.get(name) ?? []).flatMap((member) => {
      if (!this.middlewareGroups.has(member)) return [member]
      return visited.has(member) ? [] : this.expandGroup(member, visited)
    })
  }

  private resolveMiddlewareNames(names: string[], seen?: Set<string>): MiddlewareHandler[] {
    const handlers: MiddlewareHandler[] = []
    const visited = seen ?? new Set<string>()

    for (const name of names) {
      const groupNames = this.middlewareGroups.get(name)
      if (groupNames) {
        if (visited.has(name)) {
          throw new Error(`Circular middleware group detected: "${name}"`)
        }

        const nextVisited = new Set(visited)
        nextVisited.add(name)
        handlers.push(...this.resolveMiddlewareNames(groupNames, nextVisited))
        continue
      }

      const handler = this.middlewareAliases.get(name)
      if (handler) {
        handlers.push(handler)
        continue
      }

      throw new Error(`Middleware "${name}" is not registered. Use router.aliasMiddleware() to register it.`)
    }

    return handlers
  }
}

function applyRouteContract(route: RegisteredRoute, options: RouteContractOptions): void {
  route.schemas = { params: options.params, query: options.query, body: options.body, output: options.output }
  route.resource = options.resource
  route.openapi = {
    summary: options.summary,
    description: options.description,
    tags: options.tags,
    operationId: options.operationId,
    deprecated: options.deprecated,
  }
  if (options.bind) {
    route.bindings = new Map(
      Object.entries(options.bind).map(([param, binding]) => [param, normalizeModelBinding(binding)]),
    )
  }
  if (options.agent) {
    route.agent = cloneAgentMetadata(options.agent)
  }
}

class RouterMiddlewareGroupBuilder<in M extends string = never> {
  constructor(
    private readonly router: Router<M>,
    private readonly items: readonly MiddlewareScopeEntry[],
  ) {}

  group(callback: (router: Router<M>) => void): Router<M> {
    return this.router.applyMiddlewareScope(this.items, () => {
      assertSyncGroupCallback(callback(this.router), 'middleware(...).group')
      return this.router
    })
  }

  get<C extends ControllerConstructor>(path: string, handler: RouteHandler<C>, ...middlewares: MiddlewareHandler[]): RouteBuilder<M>
  get<
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  ): RouteBuilder<M>
  get<
    C extends ControllerConstructor,
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: ControllerAction<C> | PrototypeRouteHandler,
  ): RouteBuilder<M>
  get(path: string, handlerOrOptions: unknown, ...rest: unknown[]): RouteBuilder<M> {
    return this.router.applyMiddlewareScope(this.items, () => this.router.get(path, handlerOrOptions as never, ...(rest as never[])))
  }

  post<C extends ControllerConstructor>(path: string, handler: RouteHandler<C>, ...middlewares: MiddlewareHandler[]): RouteBuilder<M>
  post<
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  ): RouteBuilder<M>
  post<
    C extends ControllerConstructor,
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: ControllerAction<C> | PrototypeRouteHandler,
  ): RouteBuilder<M>
  post(path: string, handlerOrOptions: unknown, ...rest: unknown[]): RouteBuilder<M> {
    return this.router.applyMiddlewareScope(this.items, () => this.router.post(path, handlerOrOptions as never, ...(rest as never[])))
  }

  put<C extends ControllerConstructor>(path: string, handler: RouteHandler<C>, ...middlewares: MiddlewareHandler[]): RouteBuilder<M>
  put<
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  ): RouteBuilder<M>
  put<
    C extends ControllerConstructor,
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: ControllerAction<C> | PrototypeRouteHandler,
  ): RouteBuilder<M>
  put(path: string, handlerOrOptions: unknown, ...rest: unknown[]): RouteBuilder<M> {
    return this.router.applyMiddlewareScope(this.items, () => this.router.put(path, handlerOrOptions as never, ...(rest as never[])))
  }

  patch<C extends ControllerConstructor>(path: string, handler: RouteHandler<C>, ...middlewares: MiddlewareHandler[]): RouteBuilder<M>
  patch<
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  ): RouteBuilder<M>
  patch<
    C extends ControllerConstructor,
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: ControllerAction<C> | PrototypeRouteHandler,
  ): RouteBuilder<M>
  patch(path: string, handlerOrOptions: unknown, ...rest: unknown[]): RouteBuilder<M> {
    return this.router.applyMiddlewareScope(this.items, () => this.router.patch(path, handlerOrOptions as never, ...(rest as never[])))
  }

  delete<C extends ControllerConstructor>(path: string, handler: RouteHandler<C>, ...middlewares: MiddlewareHandler[]): RouteBuilder<M>
  delete<
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  ): RouteBuilder<M>
  delete<
    C extends ControllerConstructor,
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: ControllerAction<C> | PrototypeRouteHandler,
  ): RouteBuilder<M>
  delete(path: string, handlerOrOptions: unknown, ...rest: unknown[]): RouteBuilder<M> {
    return this.router.applyMiddlewareScope(this.items, () => this.router.delete(path, handlerOrOptions as never, ...(rest as never[])))
  }

  query<C extends ControllerConstructor>(path: string, handler: RouteHandler<C>, ...middlewares: MiddlewareHandler[]): RouteBuilder<M>
  query<
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  ): RouteBuilder<M>
  query<
    C extends ControllerConstructor,
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: ControllerAction<C> | PrototypeRouteHandler,
  ): RouteBuilder<M>
  query(path: string, handlerOrOptions: unknown, ...rest: unknown[]): RouteBuilder<M> {
    return this.router.applyMiddlewareScope(this.items, () => this.router.query(path, handlerOrOptions as never, ...(rest as never[])))
  }

  on<C extends ControllerConstructor>(method: string, path: string, handler: RouteHandler<C>, ...middlewares: MiddlewareHandler[]): RouteBuilder<M>
  on<
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    method: string,
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  ): RouteBuilder<M>
  on<
    C extends ControllerConstructor,
    TParamsSchema extends SchemaLike<unknown>,
    TQuerySchema extends SchemaLike<unknown>,
    TBodySchema extends SchemaLike<unknown>,
    TOutputSchema extends SchemaLike<unknown>,
  >(
    method: string,
    path: string,
    options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
    handler: ControllerAction<C> | PrototypeRouteHandler,
  ): RouteBuilder<M>
  on(method: string, path: string, handlerOrOptions: unknown, ...rest: unknown[]): RouteBuilder<M> {
    return this.router.applyMiddlewareScope(this.items, () => this.router.on(method, path, handlerOrOptions as never, ...(rest as never[])))
  }
}

function createRouteBuilder<M extends string = never>(route: RegisteredRoute, namedRoutes: Map<string, RegisteredRoute>): RouteBuilder<M> {
  return {
    name(routeName: string): RouteBuilder<M> {
      route.name = routeName
      namedRoutes.set(routeName, route)
      return this
    },
    middleware(...items: RouteMiddlewareInput<M>[]): RouteBuilder<M> {
      const { names, handlers } = partitionMiddleware(items)
      route.routeMiddlewareNames.push(...names)
      route.middlewares.push(...handlers)
      return this
    },
    agent(metadata: AgentRouteMetadata): RouteBuilder<M> {
      // Refuse a second declaration rather than replace or merge: replacing
      // silently drops security fields the first carried (approval, redact).
      if (route.agent) {
        throw new Error(
          `Route ${route.method} ${route.path} already carries agent metadata `
            + '(declared via route options or an earlier .agent() call). Declare it once.',
        )
      }
      route.agent = cloneAgentMetadata(metadata)
      return this
    },
  }
}

function substituteParams(path: string, params: Record<string, string | number>): string {
  return path.replace(PATH_PARAM_PATTERN, (match, prefix, key) => {
    if (!Object.prototype.hasOwnProperty.call(params, key)) {
      return match
    }

    return `${prefix}${encodeURIComponent(String(params[key]))}`
  })
}

function createContractHandler<
  TParamsSchema extends SchemaLike<unknown>,
  TQuerySchema extends SchemaLike<unknown>,
  TBodySchema extends SchemaLike<unknown>,
  TOutputSchema extends SchemaLike<unknown>,
>(
  path: string,
  options: RouteContractOptions<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
  handler: TypedRouteHandler<TParamsSchema, TQuerySchema, TBodySchema, TOutputSchema>,
): (ctx: Context) => Promise<RouteResult> {
  return async (ctx) => {
    const params = parseRouteSegment(options.params, ctx.req.param(), 422)
    if (params instanceof Response) {
      return params
    }

    const query = parseRouteSegment(options.query, flattenRequestQueries(ctx), 422)
    if (query instanceof Response) {
      return query
    }

    // The parsed body reaches the schema unnarrowed, so a contract may bind
    // any shape — `z.array()`, `z.string()` — not only an object one.
    const payload = options.body ? await parseRequestBody(ctx) : {}
    const body = parseRouteSegment(options.body, payload, 422)
    if (body instanceof Response) {
      return body
    }

    const result = await handler({
      ctx,
      params: params as RouteParamsFor<TParamsSchema>,
      query: query as RouteQueryFor<TQuerySchema>,
      body: body as RouteBodyFor<TBodySchema>,
    })

    if (!options.output) {
      return result as RouteResult
    }

    // A Response result carries its value as a JSON body; validate that, not the Response object.
    let outputValue: unknown = result
    let sourceBody: string | undefined
    if (result instanceof Response) {
      try {
        sourceBody = await result.clone().text()
        outputValue = JSON.parse(sourceBody)
      } catch {
        return result as RouteResult
      }
    }

    const output = options.output.safeParse(outputValue)
    if (!output.success) {
      throw new Error(
        `Route output validation failed for ${options.name ?? path}: ${JSON.stringify(formatValidationErrors(output.error))}`,
      )
    }

    // Return the parsed data so schema defaults/transforms/coercions reach the client.
    if (!(result instanceof Response)) {
      return output.data as RouteResult
    }

    return (rebuildJsonResponse(result, sourceBody as string, output.data) ?? result) as RouteResult
  }
}

/**
 * Re-serialize a JSON response from schema-parsed data, or `null` when parsing
 * was a no-op. Headers describing the *previous* body are dropped: the parsed
 * payload may differ in length (defaults) and content (transforms), so a copied
 * `Content-Length` or `ETag` would misdescribe what is sent.
 */
function rebuildJsonResponse(source: Response, sourceBody: string, data: unknown): Response | null {
  const body = JSON.stringify(data)
  if (body === sourceBody) {
    return null
  }

  const headers = new Headers(source.headers)
  dropStaleBodyHeaders(headers)
  return new Response(body, { status: source.status, headers })
}

function dropStaleBodyHeaders(headers: Headers): void {
  headers.delete('content-length')
  headers.delete('etag')
}

function parseRouteSegment<T>(
  schema: ValidationSchema<T> | undefined,
  data: unknown,
  status: number,
): T | Response {
  if (!schema) {
    return data as T
  }

  const result = schema.safeParse(data)
  if (result.success) {
    return result.data
  }

  return validationErrorResponse(result.error, status)
}

function validationErrorResponse(error: ValidationErrorLike, status: number): Response {
  return new Response(JSON.stringify({ errors: formatValidationErrors(error) }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

/**
 * Validate one request segment, throwing `ValidationException` (422). The
 * controller-action path throws rather than responding so `ExceptionHandler`
 * renders it: JSON for API requests, a redirect with the error bag for Inertia.
 */
function throwOnInvalid<T>(schema: ValidationSchema<T>, data: unknown): T {
  const result = schema.safeParse(data)
  if (!result.success) {
    throw ValidationException.withMessages(formatValidationErrors(result.error))
  }
  return result.data
}

/**
 * `first`, refusing a request `buildToolRequest` built for another route (RFC 0016 §3):
 * a path value equal to an earlier route's literal segment (`new` on `/posts/:id`,
 * behind `/posts/new`) would run a route the scope and approval gates never judged.
 * The refusal calls neither `first` nor `next()`, which would run this route's rest. Any
 * other request reaches `first` as Hono called it; `length` and `name` are kept for `hono/dev`.
 */
function guardDispatchedRoute(
  route: RegisteredRoute,
  first: MiddlewareHandler,
  registry: readonly RegisteredRoute[],
): MiddlewareHandler {
  const guarded = function (this: unknown, c: Context, next: Next): Promise<Response | void> {
    const target = readDispatchedToolRoute(c.req.raw)
    if (target === undefined) {
      // Off a socket the mark is gone; the header refuses only a route it names on neither
      // name nor shape, and nothing when it names no route at all (a page from before a deploy).
      const claimed = readAgentRouteHeader(c.req.raw)
      if (claimed === undefined || isClaimedRoute(claimed, route) || !claimsRegisteredRoute(claimed, registry)) {
        return first.call(this, c, next)
      }
      return Promise.resolve(refuseMisroutedToolCall(c, claimed, { fromHeader: true }))
    }
    if (target.method === route.method.toUpperCase() && target.path === route.path && target.name === route.name) {
      return first.call(this, c, next)
    }
    return Promise.resolve(refuseMisroutedToolCall(c, target))
  }
  Object.defineProperty(guarded, 'length', { value: first.length })
  Object.defineProperty(guarded, 'name', { value: first.name })
  return guarded
}

/**
 * Refuses a WebMCP call to a `confirm` route (RFC 0042 §2.5): the browser calls the
 * route past the pipeline that asks, and a page loaded before `confirm` was declared
 * still holds the tool. It refuses and never authorizes, since any client sets the header.
 */
function createAgentConfirmGuard(route: RegisteredRoute): MiddlewareHandler | null {
  if (!route.agent || !readAgentConfirm(route.agent.confirm)) {
    return null
  }

  return async (c, next) => {
    if (c.req.header(AGENT_SURFACE_HEADER) !== 'webmcp') {
      return next()
    }
    return c.json(
      {
        message:
          `"${route.name ?? route.path}" asks the calling user to confirm before it runs, which a WebMCP call `
          + 'cannot do. Nothing was run. Reload the page: the tool is no longer registered.',
      },
      403,
    )
  }
}

/**
 * The preflight seam: what a request must pass before the handler, reported
 * instead of executed. Mounted last, so the chain in front really ran; only
 * `.agent()` routes honour the header. An inline handler's contract is checked
 * here (safe: this branch never calls `next()`), and `unverified` names the checks only
 * the action itself would make, such as `await this.authorize(...)`.
 */
function createAgentPreflightMiddleware(
  route: RegisteredRoute,
  capabilities: () => MiddlewareCapabilities,
): MiddlewareHandler | null {
  if (!route.agent) {
    return null
  }

  const schemas = route.schemas
  // Resolved once, here: the chain a route was mounted with cannot change, so
  // asking per request would only move the walk somewhere hotter.
  const unverified = capabilities().authorization === undefined ? ['authorization'] : []

  return async (c, next) => {
    if (c.req.header(AGENT_PREFLIGHT_HEADER) === undefined) {
      return next()
    }

    // A controller route's contract middleware ran in front, refused any invalid
    // segment and left its record; an inline handler validates only later.
    if (!getValidatedInput(c)) {
      if (schemas?.params) throwOnInvalid(schemas.params, c.req.param())
      if (schemas?.query) throwOnInvalid(schemas.query, flattenRequestQueries(c))
      if (schemas?.body) throwOnInvalid(schemas.body, await parseRequestBody(c))
    }
    const validated = (['params', 'query', 'body'] as const).filter((segment) => schemas?.[segment])

    // Marked as a verdict so nothing downstream mistakes it for the route's own
    // output: it satisfies no `output` schema and is not `structuredContent`.
    c.header(AGENT_PREFLIGHT_VERDICT_HEADER, '1')
    return c.json({
      preflight: true,
      allowed: true,
      route: route.name,
      validated,
      unverified,
      message:
        'Preflight only: the request passed this route\'s middleware'
        + (validated.length > 0 ? ` and its ${validated.join(', ')} schema${validated.length > 1 ? 's' : ''}` : '')
        // The seam is mounted last, so the route's middleware did run and may
        // have had effects of its own; the message must not promise otherwise.
        + '. The handler did not run. The route\'s own middleware did run, so any effect a'
        + ' middleware on this route has of its own has already happened.'
        + (unverified.length > 0
          ? ' No authorization middleware was found on this route, so any check inside the'
            + ' handler itself was not evaluated.'
          : ''),
    })
  }
}

function createContractValidationMiddleware(route: RegisteredRoute): MiddlewareHandler | null {
  if (!isControllerAction(route.handler)) {
    return null
  }

  const schemas = route.schemas
  if (!schemas || (!schemas.params && !schemas.query && !schemas.body && !schemas.output)) {
    return null
  }
  const validatesInput = Boolean(schemas.params || schemas.query || schemas.body)

  return async (c, next) => {
    if (validatesInput) {
      const record: ValidatedInputRecord = { route: route.name }
      if (schemas.params) {
        record.params = throwOnInvalid(schemas.params, c.req.param())
      }

      if (schemas.query) {
        record.query = throwOnInvalid(schemas.query, flattenRequestQueries(c))
      }

      if (schemas.body) {
        // The payload travels with the record, so a later `this.input()` or
        // `validateBody()` in the action reuses it instead of parsing again.
        const payload = await parseRequestBody(c)
        const result = schemas.body.safeParse(payload)
        if (!result.success) {
          // Keyed as `Controller.validateBody()` keys it (the full dotted path,
          // every message): an Inertia form reads its error bag by those keys.
          throw ValidationException.fromZodError(result.error)
        }
        record.body = result.data
        record.rawBody = { value: payload }
      }

      setValidatedInput(c, record)
    }

    await next()

    // Only a body the schema describes: `output` states what the action
    // *returns*, so an error response (written by the exception handler) is
    // outside it — validating it rewrote every 422 into `500 Response
    // validation failed`. A preflight verdict is excluded too: the handler
    // never ran.
    const isSuccess = c.res !== undefined && c.res.status >= 200 && c.res.status < 300
    if (schemas.output && isSuccess && c.res.headers.get(AGENT_PREFLIGHT_VERDICT_HEADER) === null) {
      let sourceBody: string
      let parsedBody: unknown
      try {
        sourceBody = await c.res.clone().text()
        parsedBody = JSON.parse(sourceBody)
      } catch {
        return
      }

      const parsed = schemas.output.safeParse(parsedBody)
      if (!parsed.success) {
        const errors = 'flatten' in parsed.error && typeof (parsed.error as any).flatten === 'function'
          ? (parsed.error as any).flatten()
          : parsed.error
        c.res = c.json({ message: 'Response validation failed', errors }, 500)
        return
      }

      // Rebuild from parsed data so schema defaults/transforms reach the client.
      const rebuilt = rebuildJsonResponse(c.res, sourceBody, parsed.data)
      if (rebuilt) {
        c.res = rebuilt
        // Hono's `c.res` setter copies every header off the replaced response, which
        // restores the ones rebuildJsonResponse just dropped — drop them again.
        dropStaleBodyHeaders(c.res.headers)
      }
    }
  }
}

function controllerAction(
  controller: Controller,
  [ControllerClass, methodName]: AnyControllerAction,
): (...args: unknown[]) => unknown {
  const method = (controller as unknown as Record<PropertyKey, unknown>)[methodName as PropertyKey]
  if (typeof method !== 'function') {
    throw new Error(`Controller method ${String(methodName)} is not defined on ${ControllerClass.name}.`)
  }
  return method as (...args: unknown[]) => unknown
}

function resolveHandler(
  action: CallableRouteHandler,
  modelBindings: Map<string, RegisteredBinding>,
  container?: Container,
  routeBindings?: Map<string, ModelBinding>,
  path?: string,
): MiddlewareHandler {
  if (isControllerAction(action)) {
    const [ControllerClass] = action
    return async (c) => {
      const inject = ControllerClass.inject
      let controller: Controller

      if (inject && inject.length > 0 && container) {
        const deps = inject.map((key) => container.make(key))
        controller = new ControllerClass(...deps)
      } else {
        controller = new ControllerClass()
      }

      controller.setContext(c)
      if (container) {
        controller.setContainer(container)
      }

      const hasRouteBindings = routeBindings !== undefined && routeBindings.size > 0
      if (!hasRouteBindings && modelBindings.size === 0) {
        const result = controllerAction(controller, action).call(controller, c)
        return ensureResponse(isThenable(result) ? await result : result, c)
      }

      // `this.model()` is keyed by class, so remember the classes a route-level
      // bind claimed: a router-level bind() must not overwrite them.
      const routeBoundModels = new Set<unknown>()
      const routeLookups = hasRouteBindings ? routeBindingLookups(c, routeBindings) : []
      // Router-level bindings travel as positional arguments after the context,
      // in path-parameter order; model ones also reach `this.model(Model)`.
      const routerLookups = modelBindings.size > 0 ? routerBindingLookups(c, modelBindings, path) : []
      // Started together, but read in order: the route-level group, then the action
      // check, then the router-level group, so a missing action is reported ahead of a router-level 404.
      const together = lookupsMayOverlap([...routeLookups, ...routerLookups])
      const routeSettled = together ? Promise.allSettled(routeLookups.map((lookup) => lookup.resolve())) : undefined
      const routerSettled = together ? Promise.allSettled(routerLookups.map((lookup) => lookup.resolve())) : undefined

      for (const { model, value } of await resolveLookups(routeLookups, routeSettled)) {
        controller.setResolvedModel(model, value)
        routeBoundModels.add(model)
      }

      const method = controllerAction(controller, action)

      const args: unknown[] = [c]
      for (const { model, value } of await resolveLookups(routerLookups, routerSettled)) {
        if (model && !routeBoundModels.has(model)) controller.setResolvedModel(model, value)
        args.push(value)
      }

      const result = await method.apply(controller, args)
      return ensureResponse(result, c)
    }
  }

  const respond = (result: unknown, c: Context): Response => {
    // Middleware mounted as a handler may set the response via c.res and return
    // nothing — honor it instead of synthesizing a 204.
    if (result === undefined && c.finalized) {
      return c.res
    }
    return ensureResponse(result, c)
  }
  // Not `async`: a handler that answers at once leaves no promise to wait for.
  return (c, next) => {
    const result = action(c, next)
    return (isThenable(result) ? Promise.resolve(result).then((value) => respond(value, c)) : respond(result, c)) as Promise<Response>
  }
}

/** One bound parameter of a request: its model (absent for a custom resolver) and the lookup, not yet started. */
interface BindingLookupTask<TModel extends BindableModel | undefined> {
  model: TModel
  resolve(): Promise<unknown>
}

function routeBindingLookups(c: Context, routeBindings: Map<string, ModelBinding>): Array<BindingLookupTask<BindableModel>> {
  const params = c.req.param() as Record<string, string>
  const lookups: Array<BindingLookupTask<BindableModel>> = []
  for (const [paramName, binding] of routeBindings) {
    const value = params[paramName]
    if (value !== undefined) lookups.push({ model: binding.model, resolve: () => resolveModelBinding(binding, value) })
  }
  return lookups
}

function routerBindingLookups(
  c: Context,
  modelBindings: Map<string, RegisteredBinding>,
  path?: string,
): Array<BindingLookupTask<BindableModel | undefined>> {
  const params = c.req.param() as Record<string, string>
  const lookups: Array<BindingLookupTask<BindableModel | undefined>> = []
  for (const param of path ? extractPathParamNames(path) : []) {
    const binding = modelBindings.get(param)
    const value = params[param]
    if (binding && value !== undefined) lookups.push({ model: binding.model, resolve: async () => binding.resolve(value) })
  }
  return lookups
}

// Registered by `@guren/orm`'s Model under the same key (`CONCURRENT_LOOKUPS` in its internal-keys.ts).
const CONCURRENT_LOOKUPS = Symbol.for('guren.orm.concurrentLookups')

/**
 * Lookups may run together only when each is a model's own `findOrFail()` that
 * the model says may overlap another: a custom resolver may read what an
 * earlier one produced, and the model knows whether a transaction is open.
 */
function lookupsMayOverlap(lookups: ReadonlyArray<BindingLookupTask<BindableModel | undefined>>): boolean {
  return lookups.length > 1 && lookups.every(({ model }) => {
    const probe = model && (model as unknown as Record<symbol, unknown>)[CONCURRENT_LOOKUPS]
    return typeof probe === 'function' && probe.call(model) === true
  })
}

/**
 * The lookups' values in order: from `settled` when they were started together,
 * throwing the first failure in order, else resolved one at a time.
 */
async function resolveLookups<TModel extends BindableModel | undefined>(
  lookups: ReadonlyArray<BindingLookupTask<TModel>>,
  settled: Promise<Array<PromiseSettledResult<unknown>>> | undefined,
): Promise<Array<{ model: TModel; value: unknown }>> {
  if (settled) {
    return (await settled).map((outcome, index) => {
      if (outcome.status === 'rejected') throw outcome.reason
      return { model: lookups[index].model, value: outcome.value }
    })
  }

  const resolved: Array<{ model: TModel; value: unknown }> = []
  for (const lookup of lookups) {
    resolved.push({ model: lookup.model, value: await lookup.resolve() })
  }
  return resolved
}

/** A query builder is awaited like a promise, so this asks for `then` rather than the class. */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof (value as { then?: unknown } | null | undefined)?.then === 'function'
}

function ensureResponse(result: unknown, c: Context): Response {
  return withStagedHeaders(c, buildResponse(result))
}

function buildResponse(result: unknown): Response {
  if (result instanceof Response) {
    return result
  }

  if (result === undefined || result === null) {
    return new Response(null, { status: 204 })
  }

  if (typeof result === 'string') {
    return new Response(result, {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })
  }

  if (typeof result === 'object') {
    return new Response(JSON.stringify(result), {
      headers: { 'Content-Type': 'application/json' },
    })
  }

  return new Response(String(result))
}

/**
 * Introspectable model bindings: per-route `bind` entries plus router-level
 * ones whose param appears in the path (route-level wins). Bindings without a
 * usable constructor name are omitted rather than emitted as an empty string.
 */
function serializeBindings(
  path: string,
  routeBindings: Map<string, ModelBinding> | undefined,
  routerBindings: Map<string, RegisteredBinding>,
): Record<string, string> | undefined {
  const entries = new Map<string, string>()

  for (const param of extractPathParamNames(path)) {
    const name = routerBindings.get(param)?.model?.name
    if (name) entries.set(param, name)
  }

  for (const [param, { model }] of routeBindings ?? []) {
    if (model.name) entries.set(param, model.name)
  }

  return entries.size > 0 ? Object.fromEntries(entries) : undefined
}

/**
 * Serializes a {@link ResourceResponseHint}, replacing Resource classes with
 * their names. All-or-nothing: one unnamed class voids the whole hint, because
 * a response type missing a key describes a payload the server never sends.
 */
function serializeResourceHint(hint: ResourceResponseHint | undefined): ResourceResponseShape | undefined {
  if (hint === undefined) {
    return undefined
  }

  if (typeof hint === 'function') {
    return hint.name || undefined
  }

  // A value outside the type is reachable (nothing validates at runtime) and
  // must be rejected before `Object.entries`, which recurses forever on a
  // string (every character is itself a one-character string) and throws on null.
  if (typeof hint !== 'object' || hint === null) {
    return undefined
  }

  // Array.isArray does not narrow the readonly tuple member of the union, so
  // without the assertion the tuple would serialize as `{ '0': ... }`.
  if (Array.isArray(hint)) {
    const inner = serializeResourceHint((hint as readonly ResourceResponseHint[])[0])
    return inner === undefined ? undefined : [inner]
  }

  // Only an envelope literal is left: a class instance enumerates to nothing
  // through `Object.entries` and would serialize to `{}`.
  const proto = Object.getPrototypeOf(hint)
  if (proto !== Object.prototype && proto !== null) {
    return undefined
  }

  const entries: Array<[string, ResourceResponseShape]> = []
  for (const [key, value] of Object.entries(hint)) {
    const serialized = serializeResourceHint(value as ResourceResponseHint)
    if (serialized === undefined) return undefined
    entries.push([key, serialized])
  }
  // Object.fromEntries defines own properties, so a `__proto__` envelope key
  // lands as data instead of invoking the prototype setter and vanishing.
  return Object.fromEntries(entries)
}

function isControllerAction(action: AnyRouteHandler): action is AnyControllerAction {
  return Array.isArray(action)
}

function isRouteContractOptions(value: unknown): value is RouteContractOptions<SchemaLike<unknown>, SchemaLike<unknown>, SchemaLike<unknown>, SchemaLike<unknown>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }

  return 'params' in value
    || 'query' in value
    || 'body' in value
    || 'output' in value
    || 'resource' in value
    || 'bind' in value
    || 'name' in value
    || 'middlewares' in value
    || 'agent' in value
    || 'summary' in value
    || 'description' in value
    || 'tags' in value
    || 'operationId' in value
    || 'deprecated' in value
}

function joinPaths(prefixStack: string[], path: string): string {
  const segments = [...prefixStack, path]
    .filter(Boolean)
    .map(trimSlashes)
    .filter(Boolean)

  if (segments.length === 0) {
    return '/'
  }

  const combined = segments.join('/')
  return '/' + combined.replace(/\/+/gu, '/')
}
