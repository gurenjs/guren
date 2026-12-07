/**
 * The files the screens task's `pages` step writes (RFC 0040 §5): each entity's routes file, holding the
 * routes it creates on their fixture, and the validators those routes and pages name, in that entity's
 * validator file. The derivation reads it to keep the entity's scaffold off those files, and the screens
 * scaffold to write them, so the two cannot disagree on who writes a file.
 */

import { unwritableType } from './scaffold-http'
import type { PlanDraft, PlanModel, PlanResource, PlanRoute, PlanValidator } from './schema'

export interface PlanScreensFiles {
  model: PlanModel
  /** The created routes of the entity's task, in document order. */
  routes: PlanRoute[]
  /** The screens task's validators assigned to this entity's file, in document order. */
  validators: PlanValidator[]
}

/** A page data type (RFC 0021 §6): the shape the pages render, which the resource is later held to. */
export interface PlanScreensDataType {
  resource: PlanResource
  model: PlanModel
}

export interface PlanScreensWrites {
  files: PlanScreensFiles[]
  /** One per resource a created view's prop names, in document order. */
  dataTypes: PlanScreensDataType[]
  /** A created route, a screens validator or a named resource no file takes, with why. */
  left: Array<{ id: string; section: 'routes' | 'validators' | 'resources'; reason: string }>
}

/**
 * `creates` and `validatorIds` are the pages step's; `routeModel` names the model of the entity task completing a
 * route, `undefined` for any other task. A validator goes to the first written route, in document order, whose
 * contract or page form names it.
 */
export function screensWritesWith(
  plan: PlanDraft,
  creates: ReadonlySet<string>,
  validatorIds: ReadonlySet<string>,
  routeModel: (routeId: string) => PlanModel | undefined,
): PlanScreensWrites {
  const left: PlanScreensWrites['left'] = []
  const byModel = new Map<string, PlanScreensFiles>()
  const routeOwner = new Map<string, PlanScreensFiles>()
  const actions = new Map(plan.controllers.flatMap((controller) => controller.actions.map((action) => [action.id, action] as const)))
  for (const route of plan.routes) {
    if (!creates.has(route.id)) continue
    const model = routeModel(route.id)
    let reason: string | undefined
    if (!model) reason = 'its action is completed by a task of no entity, and plan:scaffold writes a created route only into an entity’s routes file'
    else if (model.module) reason = `its entity ${model.id} sits in module "${model.module}", and plan:scaffold writes to the project root only`
    else if (model.change.kind !== 'add') reason = `its entity ${model.id} exists already, and plan:scaffold writes no route into an existing routes file`
    if (reason !== undefined || !model) {
      left.push({ id: route.id, section: 'routes', reason: reason as string })
      continue
    }
    let files = byModel.get(model.id)
    if (!files) {
      files = { model, routes: [], validators: [] }
      byModel.set(model.id, files)
    }
    files.routes.push(route)
    routeOwner.set(route.id, files)
  }

  const assigned = new Map<string, PlanScreensFiles>()
  const assign = (validator: string | undefined, files: PlanScreensFiles | undefined): void => {
    if (validator !== undefined && files && validatorIds.has(validator) && !assigned.has(validator)) assigned.set(validator, files)
  }
  for (const route of plan.routes) {
    const files = routeOwner.get(route.id)
    const action = files ? actions.get(route.action) : undefined
    if (action) for (const field of [action.params, action.query, action.body]) assign(field, files)
  }
  for (const view of plan.views) if (creates.has(view.id) && view.form) assign(view.form.validator, routeOwner.get(view.form.submitsTo))
  for (const validator of plan.validators) {
    if (!validatorIds.has(validator.id)) continue
    const files = assigned.get(validator.id)
    if (validator.module) left.push({ id: validator.id, section: 'validators', reason: `it sits in module "${validator.module}", and plan:scaffold writes to the project root only` })
    else if (files) files.validators.push(validator)
    else left.push({ id: validator.id, section: 'validators', reason: 'no route the screens scaffold writes, and no page form submitting to one, names it' })
  }
  return { files: [...byModel.values()], dataTypes: screensDataTypes(plan, creates, left), left }
}

/** The resources a created view's prop names, each typed once from its planned fields in a file named after its model. */
function screensDataTypes(plan: PlanDraft, creates: ReadonlySet<string>, left: PlanScreensWrites['left']): PlanScreensDataType[] {
  const named = new Set(plan.views.filter((view) => creates.has(view.id)).flatMap((view) => view.props.flatMap((prop) => (prop.resource ? [prop.resource] : []))))
  const typed = new Map<string, PlanScreensDataType>()
  for (const resource of plan.resources) {
    if (!named.has(resource.id)) continue
    const model = plan.models.find((candidate) => candidate.id === resource.model)
    let reason: string | undefined
    if (resource.change.kind !== 'add') reason = 'it exists already, so the pages render what it serializes'
    else if (resource.module || model?.module) reason = `it sits in module "${resource.module ?? model?.module}", and plan:scaffold writes to the project root only`
    else if (!model) reason = `its model ${resource.model} is not in the plan`
    else if (typed.has(model.id)) reason = `${typed.get(model.id)!.resource.id} types the pages of ${model.name} already`
    else reason = resource.fields.map((field) => unwritableType(field.type)).find((why) => why !== undefined)
    if (reason !== undefined || !model) left.push({ id: resource.id, section: 'resources', reason: reason as string })
    else typed.set(model.id, { resource, model })
  }
  return [...typed.values()]
}
