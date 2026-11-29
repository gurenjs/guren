/**
 * The delegation forecast of RFC 0040 §5: the lane `change:lane` (§3) will give each element's implementation, read
 * from the plan alone before any code exists. An added file is low only where the declaration matcher will own it
 * (`planDeclaredFiles()`: what a scaffold step or a command of the plan writes). A lower bound: the implementation can
 * add facts the plan did not predict, and those keep their own lane. Only what a person will still read is listed.
 */
import { planDeclaredFiles } from '../change/declarations'
import type { FactCode } from '../change/fact-classes'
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

type Reason = readonly [en: string, ja: string]

// The entries keep the English reason only, as `plan:approve` prints them; the plan page looks the Japanese up here.
const REASONS_JA = new Map<string, string>()

const forecast = (lane: 'medium' | 'high', fact: FactCode, [en, ja]: Reason): Forecast => {
  REASONS_JA.set(en, ja)
  return { lane, fact, reason: en }
}
const medium = (fact: FactCode, reason: Reason): Forecast => forecast('medium', fact, reason)
const high = (fact: FactCode, reason: Reason): Forecast => forecast('high', fact, reason)

/** The Japanese of a reason {@link planLaneForecast} gave, or undefined for one it never gives. */
export function laneForecastReasonJa(reason: string): string | undefined {
  return REASONS_JA.get(reason)
}

const EDITS_SOURCE = medium('source-edited', ['edits existing source', '既存のソースを編集します'])
const RENAMES_SOURCE = medium('source-renamed', ['renames existing source', '既存のソースを改名します'])
const UNDECLARED = medium('file-added', ['no scaffold step or command of the plan writes it, so no declaration owns its file', 'プランの scaffold ステップもコマンドも書かないため、そのファイルを宣言で受け持つ要素がありません'])

// Commands whose output is ambient or a fact a plan element declares: docs, catalogs, tests, navigation entries.
const LOW_COMMANDS: ReadonlySet<string> = new Set(['make:adr', 'lang:publish', 'make:test', 'nav:add', 'nav:remove'])

/** Low when a declared file owns it, read by a person otherwise; a drop deletes a file the element owns at the root only. */
function fileElement(kind: Kind, declared: boolean, root: boolean): Forecast {
  if (kind === 'add') return declared ? undefined : UNDECLARED
  if (kind === 'alter') return EDITS_SOURCE
  if (kind === 'rename') return RENAMES_SOURCE
  if (kind === 'drop' && !root) return medium('source-removed', ['removes a module file, which no declaration owns', 'モジュールのファイルを削除しますが、それを受け持つ宣言がありません'])
  return undefined
}

/** A model's file and its table: the table changes through a rename the plan states and through its columns. */
function modelForecast(model: PlanDraft['models'][number], declared: boolean): Forecast {
  const kind = model.change.kind
  if (kind === 'drop') return high('migration-destructive', ['drops a table', 'テーブルを削除します'])
  if ((kind === 'alter' || kind === 'rename') && model.tableRenamedFrom !== undefined) return high('migration-destructive', ['renames a table', 'テーブルを改名します'])
  if (kind === 'add') return declared ? undefined : medium('file-added', ['no scaffold step writes it (a module model, or one a command writes), so its file, table and migration are read', 'scaffold ステップが書かない (モジュールのモデルか、コマンドが書くモデル) ため、ファイル、テーブル、マイグレーションを人が読みます'])
  if (kind === 'alter') return medium('source-edited', ['edits an existing model', '既存のモデルを編集します'])
  if (kind === 'rename') return RENAMES_SOURCE
  return undefined
}

function columnForecast(column: PlanDraft['models'][number]['columns'][number], parent: Kind): Forecast {
  const kind = column.change.kind
  // An added model's columns are its table's creation, forecast with the model.
  if (parent === 'add') return undefined
  if (kind === 'add') return medium('schema-changed', ['adds to an existing table', '既存のテーブルに追加します'])
  if (kind === 'alter') return medium('schema-changed', ['alters a column; always high where the change narrows its type', 'カラムを変更します。型を狭める変更なら常に high です'])
  if (kind === 'drop') return high('migration-destructive', ['drops a column', 'カラムを削除します'])
  // A property renamed over the SQL name its `columnName` keeps changes no column.
  if (kind === 'rename') return column.columnName !== undefined ? medium('schema-changed', ['renames the property over the column it keeps', 'columnName で残すカラムはそのままに、プロパティを改名します']) : high('migration-destructive', ['renames a column', 'カラムを改名します'])
  return undefined
}

function policyForecast(kind: Kind, declared: boolean): Forecast {
  if (kind === 'add') return declared ? undefined : medium('policy-added', ['no scaffold step writes it (a policy on an existing or module model), so it is read', 'scaffold ステップが書かない (既存のモデルかモジュールのモデルのポリシー) ため、人が読みます'])
  if (kind === 'alter' || kind === 'rename') return medium('policy-changed', kind === 'alter' ? ['edits an existing policy', '既存のポリシーを編集します'] : ['renames an existing policy', '既存のポリシーを改名します'])
  if (kind === 'drop') return high('policy-removed', ['removes a policy', 'ポリシーを削除します'])
  return undefined
}

/** An action is its controller's file: added with an added controller, or deleted with a dropped one. */
function actionForecast(kind: Kind, parent: Kind): Forecast {
  if (kind === 'existing' || parent === 'add' || parent === 'drop') return undefined
  return EDITS_SOURCE
}

/** A route the scaffold writes for an added root controller is declared; any other is an edit to the routes file. */
function routeForecast(kind: Kind, scaffolded: boolean): Forecast {
  if (kind === 'add') return scaffolded ? undefined : medium('route-added', ['routes an action no scaffold step writes the route of', 'scaffold ステップがルートを書かないアクションへのルートです'])
  if (kind === 'rename') return medium('route-changed', ['renames a route, which no declaration matches by its new name', 'ルートを改名しますが、新しい名前で照合する宣言がありません'])
  if (kind === 'alter') return medium('source-edited', ['changes a route registration in an existing routes file', '既存のルートファイルにあるルートの登録を変更します'])
  if (kind === 'drop') return medium('source-edited', ['removes a route registration in an existing routes file', '既存のルートファイルにあるルートの登録を削除します'])
  return undefined
}

function commandForecast(id: string, command: string, declared: ReadonlySet<string>): Forecast {
  if (declared.has(id)) return undefined
  const verdict = judgePlanCommand(command)
  if (verdict.allowed && LOW_COMMANDS.has(verdict.subcommand)) return undefined
  return medium('file-added', ['writes files no declaration reads (a blueprint, a generator writing several files, or a call change:lane does not read)', '宣言で読めないファイルを書きます (blueprint、複数のファイルを書くジェネレーター、change:lane が読まない呼び出し)'])
}

/** The elements of `plan` whose implementation a person will still read, in document order. */
export function planLaneForecast(plan: PlanDraft): PlanLaneForecastEntry[] {
  const declared = new Set([...planDeclaredFiles(plan).values()].flatMap((file) => file.elements))
  const entries: PlanLaneForecastEntry[] = []
  const add = (id: string, change: Kind, forecast: Forecast): void => {
    if (forecast) entries.push({ id, change, ...forecast })
  }
  for (const model of plan.models) {
    add(model.id, model.change.kind, modelForecast(model, declared.has(model.id)))
    for (const column of model.columns) add(column.id, column.change.kind, columnForecast(column, model.change.kind))
  }
  for (const validator of plan.validators) {
    const kind = validator.change.kind
    // A dropped validator's file is no element the removal matcher owns.
    add(validator.id, kind, kind === 'drop' ? medium('source-removed', ['removes a validator, which no declaration owns', 'バリデーターを削除しますが、それを受け持つ宣言がありません']) : fileElement(kind, declared.has(validator.id), validator.module === undefined))
  }
  const scaffoldedActions = new Set<string>()
  for (const controller of plan.controllers) {
    add(controller.id, controller.change.kind, fileElement(controller.change.kind, declared.has(controller.id), controller.module === undefined))
    for (const action of controller.actions) {
      add(action.id, action.change.kind, actionForecast(action.change.kind, controller.change.kind))
      if (controller.change.kind === 'add' && controller.module === undefined && declared.has(controller.id)) scaffoldedActions.add(action.id)
    }
  }
  for (const route of plan.routes) add(route.id, route.change.kind, routeForecast(route.change.kind, scaffoldedActions.has(route.action)))
  // The scaffold writes no page, so an added page is a file no declaration owns.
  for (const view of plan.views) {
    const kind = view.change.kind
    if (kind === 'add') add(view.id, kind, medium('file-added', ['adds a page the scaffold does not write', 'scaffold が書かないページを追加します']))
    else if (kind !== 'existing') add(view.id, kind, kind === 'alter' ? EDITS_SOURCE : kind === 'rename' ? RENAMES_SOURCE : medium('source-removed', ['removes a page', 'ページを削除します']))
  }
  for (const resource of plan.resources) add(resource.id, resource.change.kind, fileElement(resource.change.kind, declared.has(resource.id), resource.module === undefined))
  for (const policy of plan.policies) add(policy.id, policy.change.kind, policyForecast(policy.change.kind, declared.has(policy.id)))
  for (const effect of plan.sideEffects) add(effect.id, effect.change.kind, fileElement(effect.change.kind, declared.has(effect.id), effect.module === undefined))
  // The entry a provider or config element adds is declared; its own file is the plan's to name, not to write.
  for (const entry of [...(plan.providers ?? []), ...(plan.config ?? [])]) {
    if (entry.change.kind === 'add' && !declared.has(entry.id)) add(entry.id, 'add', medium('file-added', ['its entry is declared, but its file is the plan\'s to name, not to write', 'エントリは宣言されますが、ファイルはプランが名前を決めるだけで書きはしません']))
  }
  for (const command of plan.commands) add(command.id, 'add', commandForecast(command.id, command.command, declared))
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
