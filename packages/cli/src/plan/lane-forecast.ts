/**
 * The delegation forecast of RFC 0040 §5: the lane `change:lane` (§3) will give each element's implementation, read
 * from the plan alone before any code exists. A lower bound: the implementation can add facts the plan did not
 * predict, and those keep their own lane. Only what a person will still read is listed.
 */
import type { FactCode } from '../change/fact-classes'
import { PLAN_COMMAND_FILES } from './command-files'
import { judgePlanCommand } from './command-allowlist'
import type { PlanChange, PlanDraft } from './schema'

export interface PlanLaneForecastEntry {
  id: string
  change: PlanChange['kind']
  lane: 'medium' | 'high'
  /** The fact the implementation is expected to carry at that lane. */
  fact: FactCode
  /** Why, as the forecast prints it. */
  reason: string
}

type Kind = PlanChange['kind']
type Forecast = Omit<PlanLaneForecastEntry, 'id' | 'change'> | undefined

const medium = (fact: FactCode, reason: string): Forecast => ({ lane: 'medium', fact, reason })
const high = (fact: FactCode, reason: string): Forecast => ({ lane: 'high', fact, reason })

const EDITS_SOURCE = medium('source-edited', 'edits existing source')
const RENAMES_SOURCE = medium('source-renamed', 'renames existing source')

/** A file the scaffold writes when added, an edit to existing source otherwise; a drop deletes a file the element owns. */
function fileElement(kind: Kind): Forecast {
  if (kind === 'alter') return EDITS_SOURCE
  if (kind === 'rename') return RENAMES_SOURCE
  return undefined
}

/** A model's file; its table changes only through its columns, which are forecast on their own. */
function modelForecast(kind: Kind): Forecast {
  if (kind === 'alter') return medium('source-edited', 'edits an existing model')
  if (kind === 'drop' || kind === 'rename') return high('migration-destructive', `${kind === 'drop' ? 'drops' : 'renames'} a table`)
  return undefined
}

function columnForecast(kind: Kind, parent: Kind): Forecast {
  // An added model's columns are its table's creation, which the scaffold writes and the declaration lowers.
  if (parent === 'add') return undefined
  if (kind === 'add' || kind === 'alter') return medium('schema-changed', `${kind === 'add' ? 'adds to' : 'alters'} an existing table`)
  if (kind === 'drop' || kind === 'rename') return high('migration-destructive', `${kind === 'drop' ? 'drops' : 'renames'} a column`)
  return undefined
}

function policyForecast(kind: Kind): Forecast {
  if (kind === 'alter') return medium('policy-changed', 'edits an existing policy')
  if (kind === 'drop' || kind === 'rename') return high('policy-removed', `${kind === 'drop' ? 'removes' : 'renames'} a policy`)
  return undefined
}

function actionForecast(kind: Kind, parent: Kind): Forecast {
  if (parent === 'add' || kind === 'existing') return undefined
  return EDITS_SOURCE
}

/** A command is declared by what it writes only when it is a single-file generator `change:lane` reads (`planCommandFiles()`). */
function commandForecast(command: string): Forecast {
  const verdict = judgePlanCommand(command)
  if (verdict.allowed && PLAN_COMMAND_FILES[verdict.subcommand] !== undefined) return undefined
  return medium('file-added', 'writes what a blueprint or a generator writing several files writes, which no declaration reads')
}

/** The elements of `plan` whose implementation a person will still read, in document order. */
export function planLaneForecast(plan: PlanDraft): PlanLaneForecastEntry[] {
  const entries: PlanLaneForecastEntry[] = []
  const add = (id: string, change: Kind, forecast: Forecast): void => {
    if (forecast) entries.push({ id, change, ...forecast })
  }
  for (const model of plan.models) {
    add(model.id, model.change.kind, modelForecast(model.change.kind))
    for (const column of model.columns) add(column.id, column.change.kind, columnForecast(column.change.kind, model.change.kind))
  }
  for (const validator of plan.validators) add(validator.id, validator.change.kind, fileElement(validator.change.kind))
  for (const controller of plan.controllers) {
    add(controller.id, controller.change.kind, fileElement(controller.change.kind))
    for (const action of controller.actions) add(action.id, action.change.kind, actionForecast(action.change.kind, controller.change.kind))
  }
  // The scaffold writes no page, so an added page is a file no declaration owns.
  for (const view of plan.views) {
    const kind = view.change.kind
    if (kind === 'add') add(view.id, kind, medium('file-added', 'adds a page the scaffold does not write'))
    else if (kind !== 'existing') add(view.id, kind, kind === 'alter' ? EDITS_SOURCE : kind === 'rename' ? RENAMES_SOURCE : medium('source-removed', 'removes a page'))
  }
  for (const resource of plan.resources) add(resource.id, resource.change.kind, fileElement(resource.change.kind))
  for (const policy of plan.policies) add(policy.id, policy.change.kind, policyForecast(policy.change.kind))
  for (const effect of plan.sideEffects) add(effect.id, effect.change.kind, fileElement(effect.change.kind))
  // env, providers and config take only `add` or `existing`, each of which a declaration lowers.
  for (const command of plan.commands) add(command.id, 'add', commandForecast(command.command))
  return entries
}

/** The forecast as `plan:approve` prints it (RFC 0040 §5). */
export function formatPlanLaneForecast(entries: readonly PlanLaneForecastEntry[]): string[] {
  if (entries.length === 0) return ['Everything this plan changes can merge on evidence once enforcement is on, unless the implementation adds what it does not state.']
  const width = Math.max(...entries.map((entry) => entry.id.length))
  return [
    'A person will still read the implementation of:',
    ...entries.map((entry) => `  - ${entry.id.padEnd(width)}  ${entry.change.padEnd(8)} ${entry.lane === 'high' ? 'always high' : 'medium'} (${entry.fact}: ${entry.reason})`),
    'Everything else this plan adds can merge on evidence once enforcement is on.',
  ]
}
