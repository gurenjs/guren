/**
 * The controller, routes and side-effect half of the plan scaffold (RFC 0030 §5, Part 3 item 6),
 * pure like `scaffold.ts`, which calls it. A controller holds exactly the planned actions, each
 * validating and authorizing as planned and then answering 501; nothing a reader credits as a
 * response is written. The routes go in an unmounted `routes/<collection>.ts` (D5), which the
 * `http` step mounts with `plan:scaffold --mount` (D3). Side-effect classes are `make:*`'s own.
 */

import { CONTROLLER_MEMBER_KINDS } from '../controller-methods'
import { CONTROLLERS_DIR, ROUTES_DIR, SIDE_EFFECT_DIRS } from '../discovery'
import { collectionSlug } from '../inflect'
import { buildControllerSource, type ControllerActionSource } from '../make-controller'
import { buildEventSource } from '../make-event'
import { buildJobSource } from '../make-job'
import { buildListenerSource } from '../make-listener'
import { buildMailSource } from '../make-mail'
import { buildNotificationSource } from '../make-notification'
import { AUTH_ALIAS, authAliasLine, buildRoutesSource, routeCall } from '../make-route'
import { isAutoIncrementPrimaryKey, quoteString } from '../schema-columns'
import { camelCase, importSpecifier, isBindingName, isIdentifier, pascalCase, quoteObjectKey } from '../utils'
import { entityDocPath } from './close-docs'
import type { PlanScaffoldUnwritten } from './scaffold-http'
import type { PlanAction, PlanColumn, PlanController, PlanDraft, PlanModel, PlanRoute, PlanSideEffect } from './schema'
import { TRIGGER_VERB } from './trigger-status'

const CONTRACT_FIELDS = ['params', 'query', 'body'] as const

/** Abilities asked of one record, which the gate resolves only from `[Model, record]`: an ORM record carries no class. */
const RECORD_ABILITIES: ReadonlySet<string> = new Set(['view', 'show', 'update', 'edit', 'delete', 'destroy', 'restore', 'forceDelete'])

/** Abilities `make:policy` writes without a record parameter, which stay on the bare class even where a record is bound. */
const CLASS_ABILITIES: ReadonlySet<string> = new Set(['viewAny', 'create'])

/** `Controller`'s own members, which an action of the same name would replace. */
const CONTROLLER_MEMBERS: ReadonlySet<string> = new Set(['constructor', ...Object.keys(CONTROLLER_MEMBER_KINDS)])

/** The middleware a plan route runs, in order: its own, then its action's authorization middleware, which applies on the route. */
export function plannedRouteMiddleware(route: Pick<PlanRoute, 'middleware'>, action: Pick<PlanAction, 'authorization'>): string[] {
  return [...new Set([...route.middleware, ...action.authorization.middleware])]
}

/** The `.agent()` metadata the scaffold registers for a plan route: what the manifest reads back. */
export function plannedAgentMetadata(route: Pick<PlanRoute, 'agent'>): { toolName: string; readOnlyHint: boolean } | undefined {
  return route.agent ? { toolName: route.agent.toolName, readOnlyHint: route.agent.readOnly } : undefined
}

/**
 * Whether the scaffold asks an action's policy of one bound record (`[Model, record]`) or of the bare class: a record
 * ability, on an action every route to which binds exactly one record of the policy's model, since `this.model()` throws otherwise.
 */
export function asksPolicyOfRecord(plan: Pick<PlanDraft, 'routes' | 'policies'>, action: PlanAction): boolean {
  const policy = action.authorization.policy
  const planned = policy && plan.policies.find((candidate) => candidate.id === policy.id)
  if (!policy || !planned || CLASS_ABILITIES.has(policy.ability)) return false
  const routes = plan.routes.filter((route) => route.action === action.id)
  return routes.length > 0 && routes.every((route) => route.bind.filter((binding) => binding.model === planned.model).length === 1)
}

/** The routes file a scaffold step writes for its entity, and the registrar it exports: `plan:scaffold`, `--mount`, `plan:next` and `guren check` all read it here. */
export function scaffoldRoutesFile(model: Pick<PlanModel, 'name'>): { path: string; registrar: string } {
  return { path: `${ROUTES_DIR}/${collectionSlug(model.name)}.ts`, registrar: `register${model.name}Routes` }
}

export function controllerFilePath(controller: PlanController): string {
  return `${CONTROLLERS_DIR}/${controller.className}.ts`
}

const SIDE_EFFECT_SOURCES: Record<PlanSideEffect['kind'], (className: string, eventName?: string) => string> = {
  job: buildJobSource,
  event: buildEventSource,
  // make:listener's shape: with --event where the plan's `triggeredBy` names its event in this root, else without.
  listener: buildListenerSource,
  mail: buildMailSource,
  notification: buildNotificationSource,
}

/** A class the scaffold names a file after, which discovery reads back by that file name. */
function classNameRefusal(id: string, name: string, kind: string): string[] {
  return isBindingName(name) && pascalCase(name) === name ? [] : [`${id} is named "${name}", which is not a PascalCase class name a ${kind} file can be named after.`]
}

/** `plan:status` finds a side-effect class by its file name in the kind's directory. */
export function sideEffectFilePath(effect: PlanSideEffect): string {
  return `${SIDE_EFFECT_DIRS[effect.kind]}/${effect.name}.ts`
}

/** `eventName` is a listener's event, which its source imports from `../Events/<eventName>`. */
export function buildPlanSideEffectSource(effect: PlanSideEffect, eventName?: string): string {
  return SIDE_EFFECT_SOURCES[effect.kind](effect.name, eventName)
}



export function sideEffectRefusals(effect: PlanSideEffect, declared: readonly string[]): string[] {
  const refusals = classNameRefusal(effect.id, effect.name, effect.kind)
  if (declared.includes(effect.name)) refusals.push(`${effect.id}: the application already declares a ${effect.kind} ${effect.name}.`)
  return refusals
}

export function controllerRefusals(controller: PlanController, actions: readonly PlanAction[], declared: readonly string[]): string[] {
  const refusals = classNameRefusal(controller.id, controller.className, 'controller')
  if (declared.includes(controller.className)) refusals.push(`${controller.id}: the application already declares a ${controller.className} controller.`)
  const seen = new Set<string>()
  for (const action of actions) {
    if (!isIdentifier(action.name)) refusals.push(`${action.id} is named "${action.name}", which a method cannot be named, and a route dispatches to a method by name.`)
    else if (CONTROLLER_MEMBERS.has(action.name)) refusals.push(`${action.id} is named "${action.name}", which would replace Controller's own ${action.name}(). Rename the action (plan:revise).`)
    if (seen.has(action.name)) refusals.push(`${controller.id} plans the action "${action.name}" twice.`)
    seen.add(action.name)
  }
  return refusals
}

/** A class or schema the emitted files import: its export name and the app-relative file declaring it. */
interface ImportedSymbol {
  name: string
  file: string
}

export interface PlanScaffoldSymbols {
  /** Each model class the root declares after this run, by name, with its file. */
  models: ReadonlyMap<string, string>
  /** Each validator schema the root's validator files export after this run, by name, with its file. */
  validators: ReadonlyMap<string, string>
  /** App-relative files that exist, which a `@docs` tag may name. */
  docs: ReadonlySet<string>
}

/** `import { ... } from '...'` lines, one per file, in the order files were first named. */
class Imports {
  private readonly byFile = new Map<string, Set<string>>()

  constructor(private readonly from: string) {}

  add(symbol: ImportedSymbol): string {
    const names = this.byFile.get(symbol.file) ?? new Set<string>()
    names.add(symbol.name)
    this.byFile.set(symbol.file, names)
    return symbol.name
  }

  lines(): string[] {
    return [...this.byFile].map(([file, names]) => `import { ${[...names].sort().join(', ')} } from '${importSpecifier(this.from, file)}'`)
  }
}

function oneLine(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}

/**
 * The model's foreign keys a payload cannot fill, which `create()` refuses unless they come through `set`.
 * Only an added model's `fillable` is whole: on any other it lists the names the plan adds.
 */
function unfillableForeignKeys(model: PlanModel): string[] {
  if (model.change.kind !== 'add') return []
  return model.columns
    .filter((column) => column.references && !column.primaryKey && column.change.kind !== 'drop' && !model.fillable.includes(column.name))
    .map((column) => column.name)
}

/**
 * An added model whose planned `fillable` is empty, where `create()` refuses every key of the data:
 * the columns a write names, all but a primary key the database fills (the integer key the table
 * numbers, or one with a planned default). A key it does not fill has to be written.
 */
function serverSetColumns(model: PlanModel): string[] | undefined {
  if (model.change.kind !== 'add' || model.fillable.length > 0) return undefined
  const kept = model.columns.filter((column) => column.change.kind !== 'drop')
  const primaryKeys = kept.filter((column) => column.primaryKey).length
  const filled = (column: PlanColumn): boolean => isAutoIncrementPrimaryKey(column, primaryKeys) || (column.primaryKey === true && column.default !== undefined)
  return kept.filter((column) => !filled(column)).map((column) => column.name)
}

/**
 * The comment for a write whose every column the server names. `create()` drops `id` from its data
 * and refuses it in `set` (`Model.filterFillable()`), so a model writing `id` is created by `forceCreate()`.
 */
function serverSetNote(model: PlanModel, columns: readonly string[]): string {
  const keys = columns.join(', ')
  if (columns.includes('id')) {
    return `${model.name}'s fillable is empty, and create() takes id from neither its data nor set: write the record with ${model.name}.forceCreate({ ${keys} }), naming each column and never spreading the request (RFC 0031)`
  }
  return `${model.name}'s fillable is empty, so create() refuses every key of its data: name each column it writes in set, as ${model.name}.create({}, { set: { ${keys} } }) (RFC 0031)`
}

function describeResponse(plan: PlanDraft, response: PlanAction['response']): string {
  const named = (id: string): string => {
    const element = [...plan.views.map((view) => ({ id: view.id, name: view.page })), ...plan.resources].find((candidate) => candidate.id === id)
    return element?.name ?? id
  }
  switch (response.kind) {
    case 'inertia':
      return `the Inertia page ${named(response.view)}`
    case 'redirect':
      return `a redirect to ${oneLine(response.to)}`
    case 'resource':
      return `the resource ${named(response.resource)}`
    case 'json':
      return `JSON: ${oneLine(response.description)}`
    case 'empty':
      return 'no content'
  }
}

export type PlanRoutesForm = 'scaffold' | 'screens' | 'promoted'

export class PlanHttpEmitter {
  constructor(
    private readonly plan: PlanDraft,
    private readonly symbols: PlanScaffoldSymbols,
    private readonly unwritten: PlanScaffoldUnwritten[],
  ) {}

  private leave(element: string, detail: string, reason: string): void {
    this.unwritten.push({ element, detail, reason })
  }

  private validator(id: string): ImportedSymbol | string {
    const planned = this.plan.validators.find((validator) => validator.id === id)
    if (!planned) return `the plan declares no ${id}`
    const file = this.symbols.validators.get(planned.name)
    return file === undefined ? `no root validator file exports ${planned.name} after this step, so the file cannot import it` : { name: planned.name, file }
  }

  private model(id: string): ImportedSymbol | string {
    const planned = this.plan.models.find((model) => model.id === id)
    if (!planned) return `the plan declares no ${id}`
    const file = this.symbols.models.get(planned.name)
    return file === undefined ? `the root declares no ${planned.name} model after this step, so the file cannot import it` : { name: planned.name, file }
  }

  private docsComment(model: PlanModel): string[] {
    const doc = entityDocPath(model)
    return this.symbols.docs.has(doc) ? ['', `@docs ${doc}`] : []
  }

  /** A validator the plan names but the file cannot import is listed as unwritten, never emitted. */
  private validation(action: PlanAction, field: (typeof CONTRACT_FIELDS)[number], imports: Imports): string[] {
    const id = action[field]
    if (!id) return []
    const schema = this.validator(id)
    if (typeof schema === 'string') {
      this.leave(action.id, `${field} validator`, schema)
      return []
    }
    const name = imports.add(schema)
    return [field === 'body' ? `    await this.validateBody(${name})` : `    this.validate${field === 'query' ? 'Query' : 'Params'}(${name})`]
  }

  /**
   * The planned validators and policy ability run for real, before the 501: a request the plan
   * rejects is rejected already. The ability is asked before the body is read, so a caller the
   * policy denies gets 403 whatever it sent. No response is written: the readers credit the one named.
   */
  private action(controller: PlanController, action: PlanAction, model: PlanModel, imports: Imports): ControllerActionSource {
    const lines = [...this.validation(action, 'params', imports), ...this.validation(action, 'query', imports)]
    const notes: string[] = []
    const routes = this.plan.routes.filter((route) => route.action === action.id)
    const policy = action.authorization.policy
    if (policy) {
      const planned = this.plan.policies.find((candidate) => candidate.id === policy.id)
      const subject = planned ? this.model(planned.model) : `the plan declares no ${policy.id}`
      if (typeof subject === 'string') this.leave(action.id, 'policy ability', subject)
      else {
        const name = imports.add(subject)
        const ability = quoteString(policy.ability)
        const record = isBindingName(camelCase(name)) ? camelCase(name) : 'record'
        if (asksPolicyOfRecord(this.plan, action)) {
          lines.push(`    const ${record} = this.model(${name})`, `    await this.authorize(${ability}, [${name}, ${record}])`)
        } else {
          lines.push(`    await this.authorize(${ability}, ${name})`)
          if (RECORD_ABILITIES.has(policy.ability)) {
            notes.push(`${policy.ability} is asked of one ${name}: once the action loads it, pass [${name}, ${record}], since the bare class reaches the policy with no record`)
          }
        }
      }
    }
    lines.push(...this.validation(action, 'body', imports))
    const posted = routes.some((route) => route.method === 'POST')
    const everyColumn = posted ? serverSetColumns(model) : undefined
    const serverSet = action.body && posted && !everyColumn ? unfillableForeignKeys(model) : []
    if (everyColumn && everyColumn.length > 0) {
      notes.push(serverSetNote(model, everyColumn))
    } else if (serverSet.length > 0) {
      const keys = serverSet.join(', ')
      notes.push(`${keys} ${serverSet.length === 1 ? 'is' : 'are'} not fillable: write ${serverSet.length === 1 ? 'it' : 'them'} with ${model.name}.create(data, { set: { ${keys} } }) (RFC 0031)`)
    }
    // `plan:status` reads a trigger in the action's own body, never in a helper method or a service it calls (RFC 0044 §4).
    const triggered = this.plan.sideEffects.filter((effect) => effect.kind !== 'listener' && effect.triggeredBy?.includes(action.id))
    if (triggered.length > 0) {
      const calls = triggered.map((effect) => `${TRIGGER_VERB[effect.kind]} ${effect.name}`).join(', ')
      notes.push(`Planned trigger: it ${calls}; write each call in this action itself, where plan:status reads it`)
    }
    const response = describeResponse(this.plan, action.response)
    this.leave(action.id, 'response', `the stub answers 501 until the http step writes ${response}`)
    lines.push(`    throw HttpException.notImplemented(${quoteString(`${controller.className}.${action.name} is planned and not written yet`)})`)
    return {
      name: action.name,
      comment: [`Planned response: ${response}`, ...action.rules.map((rule) => `Rule: ${oneLine(rule)}`), ...notes],
      body: lines.join('\n'),
    }
  }

  controller(controller: PlanController, actions: readonly PlanAction[], model: PlanModel): string {
    const path = controllerFilePath(controller)
    const imports = new Imports(path)
    const sources = actions.map((action) => this.action(controller, action, model, imports))
    return buildControllerSource({
      className: controller.className,
      coreImports: sources.length > 0 ? ['HttpException'] : [],
      imports: imports.lines(),
      classComment: ['Written by plan:scaffold: each action validates and authorizes as planned, then answers 501 until the http step writes it.', ...this.docsComment(model)],
      actions: sources,
    })
  }

  /**
   * `scaffold`: what a scaffold step writes, called first in the entry registrar once mounted, so an `auth` alias the
   * entry sets replaces this one. `screens`: what the screens task writes and mounts, each route on its fixture with
   * no binding or tool. `promoted`: that file once the http step named every action, which `plan:next` shows.
   */
  routes(model: PlanModel, routes: readonly PlanRoute[], form: PlanRoutesForm = 'scaffold'): string {
    const { path, registrar } = scaffoldRoutesFile(model)
    const imports = new Imports(path)
    const controllers = new Map<string, string>()
    const actionOwner = new Map(this.plan.controllers.flatMap((controller) => controller.actions.map((action) => [action.id, { controller, action }] as const)))
    const fixture = form === 'screens'
    let authed = false
    const lines = routes.map((route) => {
      const { controller, action } = actionOwner.get(route.action)!
      if (fixture) {
        const owed = [route.bind.length > 0 && 'its bindings', plannedAgentMetadata(route) && 'its agent metadata'].filter(Boolean)
        this.leave(route.id, 'handler', `answers from its prototype fixture until the http step names ${controller.className}.${action.name}${owed.length > 0 ? ` and adds ${owed.join(' and ')}` : ''}`)
      } else {
        controllers.set(controller.className, controllerFilePath(controller))
      }
      const contract = [`name: ${quoteString(route.name)}`]
      for (const field of CONTRACT_FIELDS) {
        const id = action[field]
        if (!id) continue
        const schema = this.validator(id)
        if (typeof schema === 'string') this.leave(route.id, `${field} contract`, schema)
        else contract.push(`${field}: ${imports.add(schema)}`)
      }
      const bindings = fixture ? [] : route.bind.flatMap((binding) => {
        const bound = this.model(binding.model)
        if (typeof bound === 'string') {
          this.leave(route.id, `bind ${binding.param}`, bound)
          return []
        }
        const name = imports.add(bound)
        return [`${quoteObjectKey(binding.param)}: ${binding.key ? `[${name}, ${quoteString(binding.key)}]` : name}`]
      })
      if (bindings.length > 0) contract.push(`bind: { ${bindings.join(', ')} }`)
      const agent = fixture ? undefined : plannedAgentMetadata(route)
      if (agent) contract.push(`agent: { toolName: ${quoteString(agent.toolName)}, readOnlyHint: ${agent.readOnlyHint} }`)
      const middleware = plannedRouteMiddleware(route, action).filter((name) => {
        if (name === AUTH_ALIAS) return true
        this.leave(route.id, `middleware ${name}`, `plan:scaffold registers only the ${AUTH_ALIAS} alias; the http step applies ${name} with the handler the application aliases it to`)
        return false
      })
      const chain = middleware.map((name) => `.middleware(${quoteString(name)})`).join('')
      authed ||= middleware.length > 0
      const receiver = middleware.length > 0 ? 'authRouter' : 'router'
      const handler = fixture ? 'prototype' : `[${controller.className}, ${quoteString(action.name)}]`
      return routeCall(receiver, route.method.toLowerCase(), route.path, handler, { contract: `{ ${contract.join(', ')} }`, chain })
    })
    const controllerImports = [...controllers].map(([className, file]) => `import ${className} from '${importSpecifier(path, file)}'`)
    // The screens form and its promotion share one comment: the change lane reads a promotion only where the comments did not move.
    const comment = form === 'scaffold'
      ? [
          'Written by plan:scaffold and not mounted: the http step mounts it with `plan:scaffold --mount`,',
          'which calls it first in the entry registrar, so an auth alias the entry sets replaces the one here.',
        ]
      : [
          'Written by plan:scaffold for the screens task, which mounted it first in the entry registrar, so an auth',
          'alias the entry sets replaces the one here. A route is promoted by naming its action in place of `prototype`.',
        ]
    return buildRoutesSource({
      coreImports: [...(fixture ? ['prototype'] : []), ...(authed ? ['requireAuthenticated'] : [])],
      imports: [...controllerImports, ...imports.lines()],
      registrar,
      comment: [...comment, ...this.docsComment(model)],
      body: [...(authed ? [authAliasLine('authRouter', 'router')] : []), ...lines],
    })
  }
}
