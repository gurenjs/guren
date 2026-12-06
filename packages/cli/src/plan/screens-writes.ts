/**
 * The files the screens task's `pages` step writes (RFC 0040 §5): each entity's routes file, holding the
 * routes it creates on their fixture, and the validators those routes and pages name, in that entity's
 * validator file. The derivation reads it to keep the entity's scaffold off those files, and the screens
 * scaffold to write them, so the two cannot disagree on who writes a file.
 */

import type { PlanDraft, PlanModel, PlanRoute, PlanValidator } from './schema'

export interface PlanScreensFiles {
  model: PlanModel
  /** The created routes of the entity's task, in document order. */
  routes: PlanRoute[]
  /** The screens task's validators assigned to this entity's file, in document order. */
  validators: PlanValidator[]
}

export interface PlanScreensWrites {
  files: PlanScreensFiles[]
  /** A created route or a screens validator no entity file takes, with why. */
  left: Array<{ id: string; section: 'routes' | 'validators'; reason: string }>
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
  return { files: [...byModel.values()], left }
}
