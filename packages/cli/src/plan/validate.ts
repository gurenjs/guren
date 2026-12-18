/**
 * Reference checks for an implementation plan (RFC 0030 §2): the plan against
 * itself, and against the application as the scanners read it today.
 *
 * Results carry the id of the element they concern, so the rendered plan can show
 * each one beside its element. A section the scanners could not read
 * (`PlanAppUnreadable`) produces one warning naming the section and skips the
 * checks that would have read it: an unread scanner never passes and never fails.
 */

import { authMiddlewareVerdict } from '../audit'
import { describeMethod } from '../http-methods'
import { tableNameFor } from '../inflect'
import { check, type CheckResult, type CheckStatus } from '../check-result'
import {
  appNames,
  COLUMNS_ARE_A_LOWER_BOUND,
  findTable,
  isUnreadable,
  scopeName,
  type PlanAppName,
  type PlanAppScope,
  type PlanAppState,
  type PlanAppTable,
  type PlanAppUnreadable,
  VALIDATORS_ARE_A_LOWER_BOUND,
} from './app-state'
import { actionTargets, appSectionWords, columnTargets, consoleCommandTargets, endpointKey, NAMED_APP_SECTIONS, namedTargets, navigationRouteName, routeTarget, tableTarget, type PlanAppTarget } from './app-targets'
import { isParameterless } from '../utils'
import { VALIDATORS_DIR } from '../discovery'
import type { PlanLocale } from './locales'
import { PLAN_COMMAND_FORM, refusedPlanCommands } from './command-allowlist'
import { planCommandTargets, type PlanCommandTargetHit } from './command-targets'
import { readPlanConsoleCommand } from './console-command'
import { CONSOLE_ENTRY } from '../console-commands'
import { elementsAtPlannedEnd, judgeFreshness } from './freshness'
import { EXPECTABLE_SIDE_EFFECTS, fakedKinds, fakedUpstream } from './expected-side-effects'
import { listPlanReferences } from './references'
import { planEnvEntry } from '../env-declarations'
import { isRawEnvKey } from '@guren/server'
import { envEntryProblem } from '../plugin-manifest'
import { policyProviderName } from './scaffold-http'
import { planMayPassNow, routeAnswersBefore } from './scaffold-tests'
import { modelCreateOptions, seedAttributes, seedModelFacts } from './seed-attributes'
import { actorRow } from './seed-rows'
import { derivePlanTasks, modelNamed, planCommandTasks, type PlanTaskDerivation } from './tasks'
import {
  findDuplicatePlanIds,
  hasBaseline,
  listPlanElements,
  type PlanAcceptance,
  type Plan,
  type PlanAction,
  type PlanChange,
  type PlanColumn,
  type PlanDraft,
  type PlanElementSection,
  type PlanModel,
  type PlanFlowNode,
  type PlanRoute,
  type PlanJsonValue,
  type PlanOrder,
  type PlanRowsSource,
  type PlanSeedRow,
  type PlanSideEffect,
  planStamps,
} from './schema'

/** A finding as one language says it. */
export interface PlanCheckText {
  title: string
  message: string
  suggestion?: string
}

/**
 * A finding in the plan page's other locales (RFC 0030 §3). The CLI prints the English fields
 * alone ({@link withoutTranslations}), and the page shows them for a locale with no entry.
 */
export type PlanCheckTranslations = Partial<Record<Exclude<PlanLocale, 'en'>, PlanCheckText>>

export interface PlanCheckResult extends CheckResult {
  /** The plan element the finding belongs beside; absent on a plan-wide finding. */
  elementId?: string
  section?: PlanElementSection
  translations?: PlanCheckTranslations
}

/** The finding as the CLI prints it: `plan:render --json` keeps the shape it had before the page spoke Japanese. */
export function withoutTranslations(result: PlanCheckResult): PlanCheckResult {
  const { translations: _translations, ...english } = result
  return english
}

/** The Japanese of a message and its suggestion; the title comes from {@link TITLES_JA}. */
interface Japanese {
  message: string
  suggestion?: string
}

/** One note in both languages, for the sentences several findings append. */
interface Bilingual {
  en: string
  ja: string
}

/**
 * Matched before authentication, since `authorize` is an `auth` name too; authentication
 * itself goes through `guren audit`'s rule, so a plan and an audit cannot disagree.
 * `@guren/core` spells its own `authorize*`; an app's aliases match whole or to a
 * delimiter (`can`, `can:delete`), never as a prefix — `/^can/` also claimed
 * `cancelWindow`, and a name misread as authorization deletes the finding.
 */
const AUTHORIZATION_MIDDLEWARE = /^(?:authoriz|requireabilit)|^(?:can|gate|policy|ability)(?:[:.\-_]|$)/i

/** Which child change a parent's own change admits; `null` admits every kind. */
const CHILD_CHANGES_BY_PARENT: Record<PlanChange['kind'], ReadonlyArray<PlanChange['kind']> | null> = {
  add: ['add'],
  existing: ['existing'],
  drop: ['drop', 'existing'],
  alter: null,
  rename: null,
}

/**
 * The findings that state an application fact about one element's own name: an `add` finds
 * it, a `rename`'s old name or a `drop`'s target is gone. Finishing the plan's work produces
 * exactly these, which is what {@link settleBuiltFindings} answers.
 */
const APP_FACT_FINDINGS: ReadonlySet<string> = new Set(['plan:app-collision', 'plan:app-missing'])

/**
 * The findings with the plan's own finished work settled: on a plan with a baseline, an
 * app-fact finding on an element freshness calls `built` (stamped at the state the plan
 * starts it from, read now as the plan leaves it) becomes a `pass`, and one on an element
 * {@link unstampedAtEnd} names becomes a warning. A draft has no stamp.
 */
export function settleBuiltFindings(plan: PlanDraft | Plan, app: PlanAppState, checks: PlanCheckResult[]): { checks: PlanCheckResult[]; built: string[] } {
  if (!hasBaseline(plan)) return { checks, built: [] }
  const builtIds = new Set(judgeFreshness(plan, app).elements.filter((element) => element.basis === 'built').map((element) => element.id))
  const unstamped = unstampedAtEnd(plan, app)
  const built = new Set<string>()
  const settled = checks.map((result) => {
    if (result.status !== 'fail' || !APP_FACT_FINDINGS.has(result.key) || result.elementId === undefined) return result
    const note = unstamped.get(result.elementId)
    if (note) {
      const ja = result.translations?.ja
      return withJapanese(
        { ...result, key: 'plan:app-unjudged', status: 'warn' as const, message: `${result.message} ${note.en}` },
        ja && { message: `${ja.message}${note.ja}` },
      )
    }
    if (!builtIds.has(result.elementId)) return result
    built.add(result.elementId)
    const collision = result.key === 'plan:app-collision'
    const fact = collision ? 'the name is already there because the plan put it there' : 'the name is gone because the plan removed it'
    const factJa = collision ? 'プランが置いたため、名前がすでにあります' : 'プランが削除したため、名前がなくなっています'
    return withJapanese(
      { ...result, status: 'pass' as const, message: `Built by this plan: ${fact}, and the application reads as the plan leaves this element.` },
      { message: `このプランの作業が反映されています。${factJa}。アプリケーションは、この要素をプランが残す状態のとおりに読めます。` },
    )
  })
  return { checks: settled, built: [...built] }
}

const UNSTAMPED_VALIDATOR_NOTE: Bilingual = {
  en: "The baseline holds a hash for none of this plan's validators, so whether this plan built this one cannot be told; the application reads as the plan leaves it.",
  ja: 'ベースラインはこのプランのバリデーターのハッシュを一つも持たないため、このバリデーターをこのプランが作ったかどうかは判断できません。アプリケーションは、プランが残す状態のとおりに読めます。',
}

/**
 * Validators the application reads as the plan leaves them, on a baseline stamping none of the
 * plan's validators: every baseline stamped before validators were read is one. Their finding is
 * a warning rather than a pass, since the plan's own work and someone else's same-named export
 * look alike there; `plan:scaffold` still refuses to write over an export.
 */
function unstampedValidatorsAtEnd(plan: Plan, atEnd: ReadonlySet<string>): string[] {
  const stamped = plan.baseline.contextHash
  if (plan.validators.length === 0 || plan.validators.some((validator) => Object.hasOwn(stamped, validator.id))) return []
  // A revision's stamp settles its element by freshness alone (RFC 0040 §5).
  return plan.validators.filter((validator) => atEnd.has(validator.id) && !Object.hasOwn(planStamps(plan), validator.id)).map((validator) => validator.id)
}

const UNSTAMPED_COMMAND_NOTE: Bilingual = {
  en: 'The baseline holds no hash for this command, which no behaviour ran when the plan was stamped, so whether this plan generated it cannot be told; the application reads as the plan leaves it.',
  ja: 'ベースラインを記録した時点ではどの振る舞いもこのコマンドを実行していなかったため、ベースラインはこのコマンドのハッシュを持ちません。そのため、このプランが生成したコマンドかどうかは判断できません。アプリケーションは、プランが残す状態のとおりに読めます。',
}

/**
 * The elements no stamp covers that the application reads as the plan leaves them, each with why
 * its finding is a warning: the validators above, and a command a revision's behaviour came to run
 * after the baseline (RFC 0046 §3), whose name only the file its own call writes declares. A
 * baseline is never restamped, so a failure there would refuse every later approval of the plan.
 */
function unstampedAtEnd(plan: Plan, app: PlanAppState): Map<string, Bilingual> {
  const atEnd = elementsAtPlannedEnd(plan, app)
  const declared = isUnreadable(app.consoleCommands) ? app.knownConsoleCommands : app.consoleCommands
  // Read off the declarations, since the section stays unreadable beside one signature that is no literal.
  const ownAlone = (target: PlanAppTarget): boolean => {
    const holders = declared.filter((entry) => entry.name === target.current)
    return holders.length === 1 && holders[0]!.file === target.file
  }
  const commands = consoleCommandTargets(plan).filter((target) => !Object.hasOwn(plan.baseline.contextHash, target.id) && !Object.hasOwn(planStamps(plan), target.id) && ownAlone(target))
  return new Map<string, Bilingual>([
    ...unstampedValidatorsAtEnd(plan, atEnd).map((id) => [id, UNSTAMPED_VALIDATOR_NOTE] as const),
    ...commands.map((target) => [target.id, UNSTAMPED_COMMAND_NOTE] as const),
  ])
}

export function validatePlan(plan: PlanDraft, app: PlanAppState): PlanCheckResult[] {
  const results: PlanCheckResult[] = []
  const index = indexPlan(plan)

  checkDuplicateIds(plan, results)
  checkCommands(plan, results)
  checkCommandTargets(plan, app, results)
  checkInternalReferences(plan, index, results)
  checkTriggers(plan, index, results)
  checkCommandBehaviours(plan, app, results)
  checkOrders(plan, results)
  checkRows(plan, results)
  checkSeeds(plan, app, results)
  checkChangeConsistency(plan, results)
  checkEntryNames(plan, results)
  checkEnvDeclarations(plan, results)
  checkNavigation(plan, app, results)
  checkAgainstApp(plan, app, results)
  checkInflectedNames(plan, results)
  checkRouteAuthorization(plan, index, results)
  checkDataMigrations(plan, results)
  checkAcceptanceCoverage(plan, index, results)
  checkRedRuns(plan, app, results)
  checkApiOnlyViews(plan, app, results)
  checkRedirectTargets(plan, app, results)
  checkColumnDefaults(plan, results)

  return results
}

interface PlanIndex {
  byId: Map<string, PlanElementSection>
  actions: Map<string, PlanAction>
  /** Validator id → its field names, for the form fields that name one. */
  validatorFields: Map<string, Set<string>>
  /** Route id → the acceptance behaviours naming it. */
  acceptanceByRoute: Map<string, PlanAcceptance[]>
  /** Action id → the routes dispatching to it. */
  routesByAction: Map<string, PlanRoute[]>
}

function indexPlan(plan: PlanDraft): PlanIndex {
  const index: PlanIndex = {
    byId: new Map(listPlanElements(plan).map((ref) => [ref.id, ref.section])),
    actions: new Map(plan.controllers.flatMap((c) => c.actions.map((a) => [a.id, a] as const))),
    validatorFields: new Map(
      plan.validators.map((validator) => [validator.id, new Set(validator.fields.map((field) => field.name))]),
    ),
    acceptanceByRoute: new Map(),
    routesByAction: new Map(),
  }

  for (const task of plan.tasks) {
    for (const behaviour of task.acceptance) {
      if (behaviour.route !== undefined) push(index.acceptanceByRoute, behaviour.route, behaviour)
    }
  }
  for (const route of plan.routes) push(index.routesByAction, route.action, route)
  return index
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key)
  if (existing) existing.push(value)
  else map.set(key, [value])
}

/** The heading each key is grouped under; the renderer groups on `title`. */
const TITLES: Record<string, string> = {
  'plan:duplicate-id': 'Plan element ids',
  'plan:navigation-route': 'Plan navigation',
  'plan:navigation-entry': 'Plan navigation',
  'plan:command': 'Plan commands',
  'plan:command-target': 'Plan commands',
  'plan:reference': 'Plan references',
  'plan:change-consistency': 'Plan change consistency',
  'plan:app-collision': 'Plan against the application',
  'plan:app-missing': 'Plan against the application',
  'plan:app-unjudged': 'Plan against the application',
  'plan:app-unreadable': 'Plan against the application',
  'plan:api-only-view': 'Plan against the application',
  'plan:redirect-target': 'Plan responses',
  'plan:column-default': 'Plan columns',
  'plan:inflection': 'Plan naming',
  'plan:route-authorization': 'Plan route authorization',
  'plan:route-body': 'Plan route validation',
  'plan:any-user': 'Plan route authorization',
  'plan:action-no-body': 'Plan route validation',
  'plan:data-migration': 'Plan data migrations',
  'plan:rename-pair': 'Plan data migrations',
  'plan:acceptance': 'Plan acceptance coverage',
  'plan:may-pass-now': 'Plan acceptance coverage',
  'plan:already-holds': 'Plan acceptance coverage',
  'plan:flow-self-loop': 'Plan flows',
  'plan:trigger-kind': 'Plan triggers',
  'plan:expected-side-effect': 'Plan acceptance coverage',
  'plan:behaviour-command': 'Plan command behaviours',
  'plan:behaviour-command-task': 'Plan command behaviours',
  'plan:command-reads-unstated': 'Plan command behaviours',
  'plan:command-model-unwaited': 'Plan command behaviours',
  'plan:command-expect': 'Plan command behaviours',
  'plan:order-rows': 'Plan order expectations',
  'plan:order-given': 'Plan order expectations',
  'plan:rows-source': 'Plan row expectations',
  'plan:rows-fields': 'Plan row expectations',
  'plan:rows-missing': 'Plan row expectations',
  'plan:rows-given': 'Plan row expectations',
  'plan:order-storage': 'Plan order expectations',
  'plan:seed-model': 'Plan seeded rows',
  'plan:seed-row': 'Plan seeded rows',
  'plan:seed-values': 'Plan seeded rows',
  'plan:seed-required': 'Plan seeded rows',
  'plan:seed-actor': 'Plan seeded rows',
  'plan:seed-model-unwaited': 'Plan seeded rows',
  'plan:expected-model-unwaited': 'Plan expected rows',
}

/** {@link TITLES} in Japanese, plus the keys that have no English title and print as the key itself. */
const TITLES_JA: Record<string, string> = {
  'plan:duplicate-id': 'プランの要素 ID',
  'plan:duplicate-entry': 'プランのエントリ',
  'plan:provider-implied': 'プランのエントリ',
  'plan:env-declaration': 'プランの環境変数',
  'plan:navigation-route': 'プランのナビゲーション',
  'plan:navigation-entry': 'プランのナビゲーション',
  'plan:command': 'プランのコマンド',
  'plan:command-target': 'プランのコマンド',
  'plan:reference': 'プランの参照',
  'plan:change-consistency': 'プランの変更の整合性',
  'plan:app-collision': 'アプリケーションとの照合',
  'plan:app-missing': 'アプリケーションとの照合',
  'plan:app-unjudged': 'アプリケーションとの照合',
  'plan:app-unreadable': 'アプリケーションとの照合',
  'plan:api-only-view': 'アプリケーションとの照合',
  'plan:redirect-target': 'プランのレスポンス',
  'plan:column-default': 'プランの列',
  'plan:inflection': 'プランの命名',
  'plan:route-authorization': 'ルートの認可',
  'plan:route-body': 'ルートのバリデーション',
  'plan:any-user': 'ルートの認可',
  'plan:action-no-body': 'ルートのバリデーション',
  'plan:data-migration': 'プランのデータ移行',
  'plan:rename-pair': 'プランのデータ移行',
  'plan:acceptance': '受け入れ条件の網羅',
  'plan:may-pass-now': '受け入れ条件の網羅',
  'plan:already-holds': '受け入れ条件の網羅',
  'plan:flow-self-loop': 'プランのフロー',
  'plan:trigger-kind': '副作用のきっかけ',
  'plan:expected-side-effect': '受け入れ条件の網羅',
  'plan:behaviour-command': 'コマンドの振る舞い',
  'plan:behaviour-command-task': 'コマンドの振る舞い',
  'plan:command-reads-unstated': 'コマンドの振る舞い',
  'plan:command-model-unwaited': 'コマンドの振る舞い',
  'plan:command-expect': 'コマンドの振る舞い',
  'plan:order-rows': '並び順の期待',
  'plan:order-given': '並び順の期待',
  'plan:rows-source': '行の期待',
  'plan:rows-fields': '行の期待',
  'plan:rows-missing': '行の期待',
  'plan:rows-given': '行の期待',
  'plan:order-storage': '並び順の期待',
  'plan:seed-model': '準備する行',
  'plan:seed-row': '準備する行',
  'plan:seed-values': '準備する行',
  'plan:seed-required': '準備する行',
  'plan:seed-actor': '準備する行',
  'plan:seed-model-unwaited': '準備する行',
  'plan:expected-model-unwaited': '確かめる行',
}

/** `result` with its Japanese replaced; `undefined` drops it, so the page falls back to the English. */
function withJapanese(result: PlanCheckResult, ja: Japanese | undefined): PlanCheckResult {
  const { translations: _previous, ...english } = result
  if (ja === undefined) return english
  const text: PlanCheckText = { title: TITLES_JA[result.key] ?? result.title, message: ja.message }
  if (ja.suggestion !== undefined) text.suggestion = ja.suggestion
  return { ...english, translations: { ja: text } }
}

function finding(
  key: string,
  status: CheckStatus,
  message: string,
  extra: { elementId?: string; section?: PlanElementSection; suggestion?: string; ja?: Japanese } = {},
): PlanCheckResult {
  const { suggestion, ja, ...rest } = extra
  return withJapanese({ ...check(key, TITLES[key] ?? key, status, message, suggestion), ...rest }, ja)
}

/** How the page names each plan section, as `sections.*` in the Japanese dictionary does. */
const SECTION_JA: Record<PlanElementSection, string> = {
  models: 'モデル',
  columns: 'カラム',
  validators: 'バリデーター',
  controllers: 'コントローラー',
  actions: 'アクション',
  routes: 'ルート',
  views: 'ビュー',
  resources: 'Resource',
  policies: 'ポリシー',
  sideEffects: '副作用',
  providers: 'Provider',
  config: '設定',
  env: '環境変数',
  navigation: 'ナビゲーション',
  flows: 'フロー',
  commands: 'コマンド',
  tasks: 'タスク',
  acceptance: '受け入れ条件',
  questions: '質問',
}

/** The app root {@link scopeName} names, in Japanese; it spells `modules/<name>` the same in both. */
function scopeJa(english: string): string {
  return english === scopeName(null) ? 'プロジェクト直下' : english
}

const PLAN_COMMAND_FORM_JA = '`guren <subcommand> [args…]` か `bunx guren <subcommand> [args…]`'

function checkDuplicateIds(plan: PlanDraft, results: PlanCheckResult[]): void {
  for (const id of findDuplicatePlanIds(plan)) {
    results.push(
      finding('plan:duplicate-id', 'fail', `The id "${id}" is declared by more than one element.`, {
        elementId: id,
        suggestion: 'Ids share one namespace, since a revision addresses an element by id alone.',
        ja: {
          message: `ID「${id}」が複数の要素で宣言されています。`,
          suggestion: 'リビジョンは ID だけで要素を指すため、ID はすべての要素で一つの名前空間を共有します。',
        },
      }),
    )
  }
}

/** `plan:next` hands a command to the implementing agent as written, so only the allowlist's forms pass (§8). */
function checkCommands(plan: PlanDraft, results: PlanCheckResult[]): void {
  for (const { id, quoted, reason } of refusedPlanCommands(plan.commands)) {
    results.push(
      finding('plan:command', 'fail', `The command ${quoted} is refused: ${reason}.`, {
        elementId: id,
        section: 'commands',
        suggestion: `A plan's commands are ${PLAN_COMMAND_FORM} naming a generator (make:*, add <blueprint>); other work belongs to a step.`,
        ja: {
          message: `コマンド ${quoted} は使えません (${reason})。`,
          suggestion: `プランのコマンドは、ジェネレーター (make:*、add <blueprint>) を指定する ${PLAN_COMMAND_FORM_JA} の形に限られます。それ以外の作業はステップで行います。`,
        },
      }),
    )
  }
}

/**
 * The commands run before every step that builds what the plan adds or renames. A command breaks the
 * plan where `plan:scaffold` then refuses a target it left, where it declares a table the data step
 * declares (some blueprints with a migration), or where its output imports what no step has written
 * yet, which fails the commands step's own typecheck. Any other write is a stub its step edits.
 */
function checkCommandTargets(plan: PlanDraft, app: PlanAppState, results: PlanCheckResult[]): void {
  let derived: PlanTaskDerivation | undefined
  const derivation = (): PlanTaskDerivation => (derived ??= derivePlanTasks(plan, { apiOnly: app.apiOnly }))
  for (const { id, quoted, hits } of planCommandTargets(plan, app, derivation)) {
    // The step that runs this command: Foundation's, or the one of the task whose behaviours run it.
    const commandsStep = derivation().tasks.flatMap((task) => task.steps).find((step) => step.kind === 'commands' && step.elementIds.includes(id))?.id
    results.push(
      finding('plan:command-target', 'fail', `The command ${quoted} runs before the steps that build what the plan adds: ${targetClauses(hits, commandsStep).join('; ')}.`, {
        elementId: id,
        section: 'commands',
        suggestion: '`commands` are for what the plan does not declare. Drop this command: the step that owns each element writes it, and a factory or seeder for an element belongs in a step after the element exists.',
        ja: {
          message: `コマンド ${quoted} は、プランが追加するものを作るステップより前に実行されます。${targetClausesJa(hits, commandsStep).join('')}`,
          suggestion: '`commands` は、プランが宣言しないもののためにあります。このコマンドは外してください。各要素はそれを受け持つステップが書きます。要素の factory や seeder は、その要素ができた後のステップに入れます。',
        },
      }),
    )
  }
}

function targetClauses(hits: readonly PlanCommandTargetHit[], commandsStep: string | undefined): string[] {
  const later = (step: PlanCommandTargetHit['step']): string => (step === undefined ? 'a later step' : `step ${step.id}`)
  const typecheck = `so the commands step${commandsStep === undefined ? '' : ` (${commandsStep})`} fails its typecheck`
  const named = (hit: PlanCommandTargetHit): string => `${hit.label} (${hit.elementId})`
  return [
    ...groupByStep(hits.filter((hit) => hit.problem.kind === 'scaffold')).map(({ step, hits: group }) =>
      `it writes ${listHits(group)}, which plan:scaffold writes at ${later(step)}, refusing a target that already exists`),
    ...hits.flatMap(({ problem, ...hit }) =>
      problem.kind === 'table'
        ? [`it declares ${hit.label} (${hit.elementId}) in db/schema.ts${problem.migration ? ' and generates a migration for it' : ''}, before ${later(hit.step)} declares that table`]
        : []),
    ...groupByStep(hits.filter((hit) => hit.problem.kind === 'imports')).map(({ step, hits: group }) =>
      `it imports ${listHits(group)}, which ${later(step)} writes, ${typecheck}`),
    ...hits.flatMap((hit) => {
      const { problem } = hit
      if (problem.kind === 'schema') return [`it writes ${named(hit)} importing \`${problem.identifier}\` from db/schema, which does not declare it yet, ${typecheck}`]
      if (problem.kind === 'page') return [`it writes ${named(hit)} rendering the page ${problem.page}, which the application does not have, ${typecheck}`]
      return []
    }),
  ]
}

function targetClausesJa(hits: readonly PlanCommandTargetHit[], commandsStep: string | undefined): string[] {
  // The particle follows the step: ステップ <id> で, but 後のステップで with no space.
  const later = (step: PlanCommandTargetHit['step'], particle: string): string => (step === undefined ? `後のステップ${particle}` : `ステップ ${step.id} ${particle}`)
  const typecheck = `コマンドのステップ${commandsStep === undefined ? '' : ` (${commandsStep})`}の型チェックが失敗します`
  const named = (hit: PlanCommandTargetHit): string => `${hit.label} (${hit.elementId})`
  const list = (group: readonly PlanCommandTargetHit[]): string => group.map(named).join('、')
  return [
    ...groupByStep(hits.filter((hit) => hit.problem.kind === 'scaffold')).map(({ step, hits: group }) =>
      `${list(group)} を書きますが、これは plan:scaffold が${later(step, 'で')}書くものです。plan:scaffold は、すでにある書き込み先を拒否します。`),
    ...hits.flatMap(({ problem, ...hit }) =>
      problem.kind === 'table'
        ? [`${later(hit.step, 'が')}そのテーブルを宣言する前に、${hit.label} (${hit.elementId}) を db/schema.ts に宣言${problem.migration ? 'し、マイグレーションも生成' : ''}します。`]
        : []),
    ...groupByStep(hits.filter((hit) => hit.problem.kind === 'imports')).map(({ step, hits: group }) =>
      `${later(step, 'で')}書かれる ${list(group)} を import するため、${typecheck}。`),
    ...hits.flatMap((hit) => {
      const { problem } = hit
      if (problem.kind === 'schema') return [`${named(hit)} を書きますが、その中で import する db/schema の \`${problem.identifier}\` はまだ宣言されていないため、${typecheck}。`]
      if (problem.kind === 'page') return [`${named(hit)} を書きますが、それが描画するページ ${problem.page} がアプリケーションにないため、${typecheck}。`]
      return []
    }),
  ]
}

function listHits(hits: readonly PlanCommandTargetHit[]): string {
  const names = hits.map((hit) => `${hit.label} (${hit.elementId})`)
  return names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

function groupByStep(hits: readonly PlanCommandTargetHit[]): Array<{ step: PlanCommandTargetHit['step']; hits: PlanCommandTargetHit[] }> {
  const groups = new Map<string | undefined, { step: PlanCommandTargetHit['step']; hits: PlanCommandTargetHit[] }>()
  for (const hit of hits) {
    const group = groups.get(hit.step?.id) ?? { step: hit.step, hits: [] }
    group.hits.push(hit)
    groups.set(hit.step?.id, group)
  }
  return [...groups.values()]
}

/**
 * The section a step's kind commits it to. `null` is a kind deliberately free to name
 * any element: a `store` step may reasonably be a model or a resource, a `decision` a
 * validator or a policy. Total, so a new kind is a decision rather than a default.
 */
const FLOW_KIND_SECTIONS: Record<PlanFlowNode['kind'], PlanElementSection | null> = {
  route: 'routes',
  action: 'actions',
  page: 'views',
  event: 'sideEffects',
  actor: null,
  job: null,
  store: null,
  external: null,
  decision: null,
}

function checkInternalReferences(plan: PlanDraft, index: PlanIndex, results: PlanCheckResult[]): void {
  for (const reference of listPlanReferences(plan)) {
    // A flow step's expected section comes from its kind, and its finding belongs among
    // that flow's own step and edge findings, which `checkFlows` keeps in order.
    if (reference.field === 'flow.node') continue
    const where = { elementId: reference.from.id, section: reference.from.section }
    const found = index.byId.get(reference.to)
    const named = `${reference.labelJa}に指定された「${reference.to}」`
    if (reference.expected === null) {
      if (found === undefined) {
        results.push(
          finding('plan:reference', 'fail', `${reference.label} "${reference.to}", which no element declares.`, {
            ...where,
            ja: { message: `${named}を宣言している要素がありません。` },
          }),
        )
      }
      continue
    }
    if (found !== undefined && reference.expected.includes(found)) continue
    const what = found === undefined ? 'no plan element' : `a ${found} element`
    const whatJa = found === undefined ? 'プランのどの要素でもありません' : `${SECTION_JA[found]}の要素です`
    results.push(
      finding(
        'plan:reference',
        'fail',
        `${reference.label} names "${reference.to}", which is ${what}; ${reference.expected.join(' or ')} was expected.`,
        { ...where, ja: { message: `${named}は${whatJa}。${reference.expected.map((section) => SECTION_JA[section]).join('か')}の要素を指定してください。` } },
      ),
    )
  }

  checkFlows(plan, index, results)
  checkFormFields(plan, index, results)
}

/** What each kind of side effect may name in `triggeredBy` (RFC 0044 §4): the sections and, for a side effect, its kinds. */
const TRIGGER_KINDS: Record<PlanSideEffect['kind'], { actions: boolean; sideEffects: ReadonlyArray<PlanSideEffect['kind']>; one?: true; reads: string; readsJa: string }> = {
  event: { actions: true, sideEffects: ['job', 'listener'], reads: 'an action, a job or a listener that emits it', readsJa: 'それを発行するアクション、ジョブ、リスナー' },
  listener: { actions: false, sideEffects: ['event'], one: true, reads: 'exactly one event, the one it handles', readsJa: '処理するイベントちょうど 1 つ' },
  job: { actions: true, sideEffects: ['job', 'listener'], reads: 'an action, a job or a listener that dispatches it', readsJa: 'それを積むアクション、ジョブ、リスナー' },
  mail: { actions: true, sideEffects: ['job', 'listener'], reads: 'an action, a job or a listener that sends it', readsJa: 'それを送るアクション、ジョブ、リスナー' },
  notification: { actions: true, sideEffects: ['job', 'listener'], reads: 'an action, a job or a listener that sends it', readsJa: 'それを送るアクション、ジョブ、リスナー' },
}

/**
 * `plan:trigger-kind`: each id a side effect's `triggeredBy` names is of a kind that can cause it,
 * and a listener names one event. `plan:expected-side-effect`: a behaviour expects an event, job or
 * notification. Never a listener, which does not run under a faked event manager, nor a mail, whose
 * class never reaches `fakeMail()`. An id of the wrong section or none is `plan:reference`'s.
 */
function checkTriggers(plan: PlanDraft, index: PlanIndex, results: PlanCheckResult[]): void {
  const effects = new Map(plan.sideEffects.map((effect) => [effect.id, effect]))
  for (const effect of plan.sideEffects) {
    if (effect.triggeredBy === undefined) continue
    const rule = TRIGGER_KINDS[effect.kind]
    const where = { elementId: effect.id, section: 'sideEffects' as const }
    if (rule.one && effect.triggeredBy.length !== 1) {
      results.push(finding('plan:trigger-kind', 'fail', `Listener "${effect.name}" names ${effect.triggeredBy.length} triggers; it takes ${rule.reads}.`, {
        ...where,
        ja: { message: `リスナー「${effect.name}」のきっかけが ${effect.triggeredBy.length} 個あります。指定できるのは${rule.readsJa}です。` },
      }))
    }
    for (const id of effect.triggeredBy) {
      const section = index.byId.get(id)
      const trigger = effects.get(id)
      const allowed = section === 'actions' ? rule.actions : section === 'sideEffects' && trigger !== undefined ? rule.sideEffects.includes(trigger.kind) : true
      if (allowed) continue
      const what = trigger === undefined ? 'an action' : `${/^[aeiou]/u.test(trigger.kind) ? 'an' : 'a'} ${trigger.kind}`
      results.push(finding('plan:trigger-kind', 'fail', `${effect.kind[0]!.toUpperCase()}${effect.kind.slice(1)} "${effect.name}" names "${id}", ${what}, as a trigger; it takes ${rule.reads}.`, {
        ...where,
        ja: { message: `「${effect.name}」（${effect.kind}）のきっかけに指定された「${id}」は${trigger === undefined ? 'アクション' : ` ${trigger.kind} `}です。指定できるのは${rule.readsJa}です。` },
      }))
    }
  }
  for (const task of plan.tasks) {
    for (const behaviour of task.acceptance) {
      const named = new Set<string>()
      const faked = fakedKinds(plan, (behaviour.expect.sideEffects ?? []).map((entry) => entry.element))
      for (const { element } of behaviour.expect.sideEffects ?? []) {
        if (named.has(element)) {
          results.push(finding('plan:expected-side-effect', 'fail', `Behaviour "${behaviour.id}" expects "${element}" twice; state it once, with the count it must happen.`, {
            elementId: behaviour.id,
            section: 'acceptance',
            ja: { message: `振る舞い「${behaviour.id}」が「${element}」を二度期待しています。起きる回数を添えて 1 回だけ書いてください。` },
          }))
        }
        named.add(element)
        const effect = effects.get(element)
        const kind = effect?.kind
        const upstream = effect && EXPECTABLE_SIDE_EFFECTS.has(effect.kind) ? fakedUpstream(plan, effect, faked) : undefined
        if (upstream) {
          const service = upstream.kind === 'event' ? 'the event manager' : 'the queue'
          results.push(finding('plan:expected-side-effect', 'warn', `Behaviour "${behaviour.id}" expects "${element}", which is sent behind "${upstream.id}"; it also expects a side effect asserted on a fake of ${service}, which then runs nothing that sends ${effect!.name}, so the two are asserted in two tests carrying the id.`, {
            elementId: behaviour.id,
            section: 'acceptance',
            ja: { message: `振る舞い「${behaviour.id}」は「${element}」を期待していますが、これは「${upstream.id}」の先で送られます。同じ振る舞いが${upstream.kind === 'event' ? 'イベント' : 'キュー'}の偽物で確かめる副作用も期待しているため、そのテストでは ${effect!.name} を送る処理が動きません。id を持つテストを 2 つに分けて確かめます。` },
          }))
        }
        if (kind === 'listener') {
          results.push(finding('plan:expected-side-effect', 'fail', `Behaviour "${behaviour.id}" expects listener "${element}"; a listener does not run under a faked event manager, so expect the event it handles, or what it sends.`, {
            elementId: behaviour.id,
            section: 'acceptance',
            ja: { message: `振る舞い「${behaviour.id}」がリスナー「${element}」を期待しています。イベントを偽物にするとリスナーは動かないので、処理するイベントか、リスナーが送るものを期待してください。` },
          }))
        } else if (kind === 'mail') {
          results.push(finding('plan:expected-side-effect', 'fail', `Behaviour "${behaviour.id}" expects mail "${element}"; fakeMail() records the message and not the class that built it, so no test can assert this mail by class. Expect the event, job or notification that sends it, or leave the mail to the approval.`, {
            elementId: behaviour.id,
            section: 'acceptance',
            ja: { message: `振る舞い「${behaviour.id}」がメール「${element}」を期待しています。fakeMail() が記録するのはメッセージだけで、組み立てたクラスは残らないため、このメールをクラスで確かめるテストは書けません。メールを送るイベント、ジョブ、通知を期待するか、メールは承認に任せてください。` },
          }))
        }
      }
    }
  }
}

/** `ConsoleKernel.handle()` answers these itself, so `TestApp.console()` refuses them (RFC 0046 §1). */
const KERNEL_ANSWERED_NAMES: ReadonlySet<string> = new Set(['help', '--help', '-h', 'list'])

/** The expectations and the field only a request has, which a behaviour running a command cannot state. */
const REQUEST_ONLY_EXPECTATIONS = ['status', 'redirect', 'inertia', 'errors'] as const

const UNREAD_COMMAND: Record<'generator' | 'words' | 'module', Bilingual> = {
  generator: {
    en: 'is not a `make:command` call, so the plan writes no console command a test could run',
    ja: 'は `make:command` の呼び出しではないため、テストで実行できるコンソールコマンドをプランが生成しません',
  },
  words: {
    en: 'is a `make:command` call whose console name cannot be read',
    ja: 'は `make:command` の呼び出しですが、コンソールコマンドの名前を読み取れません',
  },
  module: {
    en: 'writes the command into a module, whose kernel registration no reader follows yet',
    ja: 'はコマンドをモジュールに生成します。モジュールのコマンドの登録は、まだ読み取りの対象外です',
  },
}

/**
 * A behaviour that runs a console command (RFC 0046 §3): the element it names is a `make:command`
 * call whose console name reads, in the project root, under a name of its own, and the behaviour
 * states only what a command run can show. Of the application it reads only whether `src/console.ts`
 * exists; a name the application already holds is `checkAgainstApp()`'s, as for every other target.
 */
function checkCommandBehaviours(plan: PlanDraft, app: PlanAppState, results: PlanCheckResult[]): void {
  const calls = new Map(plan.commands.map((command) => [command.id, readPlanConsoleCommand(command.command)] as const))
  // The generator runs once, in the task whose behaviours run the command: two tasks leave it no one step.
  for (const [commandId, taskIds] of planCommandTasks(plan)) {
    if (taskIds.length < 2 || !calls.has(commandId)) continue
    const tasks = taskIds.map((id) => `"${id}"`).join(', ')
    results.push(
      finding('plan:behaviour-command-task', 'fail', `Behaviours of ${taskIds.length} tasks run "${commandId}" (${tasks}), and a command is generated in the one task whose behaviours run it.`, {
        elementId: commandId,
        section: 'commands',
        suggestion: 'State every behaviour of the command in one task, or in tasks that name the same model as their entity.',
        ja: {
          message: `${taskIds.length} つのタスク（${tasks}）の振る舞いが「${commandId}」を実行しています。コマンドは、それを実行する振る舞いのタスク 1 つの中で生成されます。`,
          suggestion: 'このコマンドの振る舞いは 1 つのタスクにまとめるか、entity に同じモデルを書いたタスクに置いてください。',
        },
      }),
    )
  }

  // Advisory: a command that reads no model is a fair plan, and the derivation cannot tell.
  const namesRows = plan.tasks.some((task) => task.acceptance.some((behaviour) => (behaviour.route !== undefined && behaviour.seed !== undefined) || behaviour.expect.database !== undefined))
  for (const note of planCommandTasks(plan).size === 0 && !namesRows ? [] : derivePlanTasks(plan, { apiOnly: app.apiOnly }).notes) {
    if (note.kind === 'seed-model-unwaited') {
      const [taskId, behaviourId, ...modelIds] = note.ids
      const models = modelIds.map((id) => `「${id}」`).join('、')
      const unwaited = (note.unwaited ?? []).map((id) => `"${id}"`).join('、')
      const message = `タスク "${taskId}" の振る舞い「${behaviourId}」は ${models} の行を準備しますが、このタスクはそのモデルを変更する ${unwaited} を待たないため、表が準備する値を受け取れる前にテストが走ることがあります。振る舞いは、その変更より後のタスクに書いてください。`
      results.push(finding('plan:seed-model-unwaited', 'warn', note.message, { elementId: behaviourId, section: 'acceptance', ja: { message } }))
      continue
    }
    if (note.kind === 'expected-model-unwaited') {
      const [taskId, behaviourId, ...modelIds] = note.ids
      const models = modelIds.map((id) => `「${id}」`).join('、')
      const unwaited = (note.unwaited ?? []).map((id) => `"${id}"`).join('、')
      const message = `タスク "${taskId}" の振る舞い「${behaviourId}」は ${models} の行を確かめますが、このタスクはそのモデルを変更する ${unwaited} を待たないため、その作業を手で先に済ませるまでステップの検証が通りません。振る舞いは、その変更より後のタスクに書いてください。`
      results.push(finding('plan:expected-model-unwaited', 'warn', note.message, { elementId: behaviourId, section: 'acceptance', ja: { message } }))
      continue
    }
    if (note.kind !== 'command-reads-unstated' && note.kind !== 'command-model-unwaited') continue
    const [taskId, ...commandIds] = note.ids
    const commands = commandIds.map((id) => `「${id}」`).join('、')
    const unwaited = (note.unwaited ?? []).map((id) => `"${id}"`).join('、')
    const message =
      note.kind === 'command-reads-unstated'
        ? `タスク "${taskId}" は ${commands} を実行しますが、プランにはコマンドが読むものを書けないため、このタスクは ${unwaited} の作業を待ちません。コマンドがそのタスクの作るモデルを読む場合は、振る舞いを書くタスクの entity にそのモデルを書いてください。そのタスクがモデルの変更を待つようになります。`
        : `タスク "${taskId}" は ${commands} を実行し、entity のモデルは ${unwaited} が変更します。2 つのタスクが互いに依存していて、プランでは "${taskId}" が先にあるため、このタスクはモデルの変更を待ちません。コマンドの振る舞いは、モデルの変更より前に来ないタスクに書いてください。`
    results.push(finding(note.kind === 'command-reads-unstated' ? 'plan:command-reads-unstated' : 'plan:command-model-unwaited', 'warn', note.message, { elementId: commandIds[0], section: 'commands', ja: { message } }))
  }

  // What is wrong with a command is said once, on the first behaviour that runs it.
  const judged = new Set<string>()
  const fail = (key: string, behaviour: PlanAcceptance, message: string, ja: Japanese, suggestion?: string): void => {
    results.push(finding(key, 'fail', message, { elementId: behaviour.id, section: 'acceptance', suggestion, ja }))
  }

  for (const behaviour of plan.tasks.flatMap((task) => task.acceptance)) {
    if (behaviour.command === undefined) {
      if (behaviour.expect.exitCode !== undefined) {
        fail('plan:command-expect', behaviour, `Behaviour "${behaviour.id}" expects an exit code, which only a console command has; it requests a route.`, {
          message: `振る舞い「${behaviour.id}」は終了コードを期待していますが、終了コードがあるのはコンソールコマンドだけです。この振る舞いはルートをリクエストします。`,
        })
      }
      continue
    }

    const stated = [
      ...REQUEST_ONLY_EXPECTATIONS.filter((key) => behaviour.expect[key] !== undefined).map((key) => `expect.${key}`),
      ...(behaviour.input === undefined ? [] : ['input']),
    ]
    if (stated.length > 0) {
      fail('plan:command-expect', behaviour, `Behaviour "${behaviour.id}" runs a console command and states ${stated.join(', ')}, which only a request has.`, {
        message: `振る舞い「${behaviour.id}」はコンソールコマンドを実行しますが、リクエストにしかない ${stated.join('、')} を書いています。`,
        suggestion: 'コマンドの振る舞いに書けるのは expect.exitCode、expect.order、expect.database、expect.sideEffects です。input は書けません。',
      }, 'A command behaviour states expect.exitCode, expect.order, expect.database and expect.sideEffects, and carries no input.')
    }
    if (behaviour.kind !== 'success' && behaviour.kind !== 'state') {
      fail('plan:behaviour-command', behaviour, `Behaviour "${behaviour.id}" runs a console command and is of kind "${behaviour.kind}", which describes a request; a command behaviour is "success" or "state".`, {
        message: `振る舞い「${behaviour.id}」はコンソールコマンドを実行しますが、種類「${behaviour.kind}」はリクエストについてのものです。コマンドの振る舞いの種類は "success" か "state" です。`,
      })
    }

    if (behaviour.alreadyHolds === true) {
      fail('plan:behaviour-command', behaviour, `Behaviour "${behaviour.id}" is marked "alreadyHolds" and runs a console command the plan itself generates, which nothing can run before that work.`, {
        message: `振る舞い「${behaviour.id}」には "alreadyHolds" が付いていますが、実行するコンソールコマンドはこのプランが生成するもので、その作業の前には実行できません。`,
      })
    }

    const call = calls.get(behaviour.command)
    // An id no command declares is `plan:reference`'s, and a command the allowlist refuses `plan:command`'s.
    if (call === undefined || ('unread' in call && call.unread === 'refused') || judged.has(behaviour.command)) continue
    judged.add(behaviour.command)
    const unread = 'unread' in call ? call.unread : call.module === undefined ? undefined : 'module'
    if (unread !== undefined) {
      const why = UNREAD_COMMAND[unread as keyof typeof UNREAD_COMMAND]
      fail('plan:behaviour-command', behaviour, `Behaviour "${behaviour.id}" runs "${behaviour.command}", which ${why.en}.`, {
        message: `振る舞い「${behaviour.id}」が実行する「${behaviour.command}」${why.ja}。`,
        suggestion: '`guren make:command <Name> --command <name>` を、プロジェクト直下に生成する形で commands に書いてください。',
      }, 'State it in `commands` as `guren make:command <Name> --command <name>`, written into the project root.')
      continue
    }
    if ('unread' in call) continue
    // `make:command` registers the class there and only warns when it cannot, so the command would never run.
    if (app.consoleEntry === 'absent') {
      fail('plan:behaviour-command', behaviour, `Behaviour "${behaviour.id}" runs "${behaviour.command}", and the application has no ${CONSOLE_ENTRY}, where a generated command is registered.`, {
        message: `振る舞い「${behaviour.id}」は「${behaviour.command}」を実行しますが、生成したコマンドを登録する ${CONSOLE_ENTRY} がアプリケーションにありません。`,
        suggestion: `${CONSOLE_ENTRY} で ConsoleKernel を作ってエクスポートしてください。`,
      }, `Create ${CONSOLE_ENTRY} exporting a ConsoleKernel.`)
    }
    if (KERNEL_ANSWERED_NAMES.has(call.name)) {
      fail('plan:behaviour-command', behaviour, `Behaviour "${behaviour.id}" runs the console command "${call.name}", which the kernel answers itself, so no generated command runs under that name.`, {
        message: `振る舞い「${behaviour.id}」が実行するコンソールコマンド「${call.name}」は、カーネル自身が応答する名前です。生成したコマンドがその名前で実行されることはありません。`,
      })
    }
    for (const other of plan.commands) {
      const competitor = other.id === behaviour.command ? undefined : calls.get(other.id)
      if (competitor === undefined) continue
      if ('unread' in competitor) {
        // A call the reader cannot place still runs, and may register this name or write this class.
        if (competitor.unread === 'words') {
          fail('plan:behaviour-command', behaviour, `Behaviour "${behaviour.id}" runs the console command "${call.name}", and "${other.id}" is a \`make:command\` call whose console name cannot be read, so nothing says it writes another one.`, {
            message: `振る舞い「${behaviour.id}」はコンソールコマンド「${call.name}」を実行しますが、「${other.id}」は名前を読み取れない \`make:command\` の呼び出しです。別のコマンドを生成するとは言い切れません。`,
          })
        }
      } else if (competitor.name === call.name) {
        fail('plan:behaviour-command', behaviour, `Behaviour "${behaviour.id}" runs the console command "${call.name}", which "${other.id}" also writes; a kernel registers one command under a name.`, {
          message: `振る舞い「${behaviour.id}」が実行するコンソールコマンド「${call.name}」は、「${other.id}」も生成します。カーネルが 1 つの名前で登録できるコマンドは 1 つです。`,
        })
      } else if (competitor.className === call.className && competitor.module === undefined) {
        fail('plan:behaviour-command', behaviour, `Behaviour "${behaviour.id}" runs "${behaviour.command}", and "${other.id}" writes the same class, ${call.className}, into the same file, so one call replaces the other's command or is refused.`, {
          message: `振る舞い「${behaviour.id}」が実行する「${behaviour.command}」と「${other.id}」は、同じクラス ${call.className} を同じファイルに生成します。片方がもう片方のコマンドを上書きするか、生成を断られます。`,
        })
      }
    }
  }
}

/**
 * What `expect.order` and `expect.rows` refuse of a source alike (RFC 0046 §3, RFC 0047 §2): the rows
 * are read from where the behaviour's target puts them, the lines of a command's output, a prop of
 * the page a route renders, or the JSON body of one that renders none. `what` is the Japanese noun
 * for what is read (並び or 行).
 */
function rowsSourceProblems(
  rows: PlanRowsSource,
  behaviour: PlanAcceptance,
  views: ReadonlyMap<string, PlanDraft['views'][number]>,
  what: string,
): Array<[string, string]> {
  const problems: Array<[string, string]> = []
  const command = behaviour.command !== undefined
  const page = behaviour.expect.inertia
  if ('lines' in rows) {
    const { fields } = rows.lines
    if (!command) problems.push(['reads its rows from printed lines, which only a console command writes; it requests a route.', `は出力の行から${what}を読みますが、行を出力するのはコンソールコマンドだけです。この振る舞いはルートをリクエストします。`])
    const repeated = fields.find((field, index) => fields.indexOf(field) !== index)
    if (repeated !== undefined) problems.push([`names the field "${repeated}" twice in its lines.`, `は、行のフィールド「${repeated}」を二度書いています。`])
  } else if ('prop' in rows) {
    const [first] = rows.prop.split('.')
    const view = page === undefined ? undefined : views.get(page)
    if (command) {
      problems.push([`reads its rows from the prop "${rows.prop}", and a console command answers with printed lines.`, `は prop「${rows.prop}」から${what}を読みますが、コンソールコマンドが返すのは出力の行です。`])
    } else if (page === undefined) {
      problems.push([`reads its rows from the prop "${rows.prop}" and expects no page (expect.inertia), so nothing says which page holds it.`, `は prop「${rows.prop}」から${what}を読みますが、期待するページ (expect.inertia) がないため、どのページの prop かが決まりません。`])
    } else if (view && !view.props.some((prop) => prop.name === first)) {
      problems.push([`reads its rows from the prop "${rows.prop}", and the page "${view.page}" declares no prop "${first}".`, `は prop「${rows.prop}」から${what}を読みますが、ページ「${view.page}」に「${first}」という prop がありません。`])
    }
  } else if (command || page !== undefined) {
    problems.push(
      command
        ? ['reads its rows from a JSON body, and a console command answers with printed lines.', `は JSON のボディから${what}を読みますが、コンソールコマンドが返すのは出力の行です。`]
        : ['reads its rows from a JSON body and expects a page (expect.inertia), whose rows are a prop.', `は JSON のボディから${what}を読みますが、ページ (expect.inertia) を期待しています。ページの行は prop から読みます。`],
    )
  }
  return problems
}

/** HTTP forbids a body on these statuses, so no assertion on rows can pass. */
const BODYLESS_STATUSES: ReadonlySet<number> = new Set([204, 205, 304])

/**
 * What `expect.order` and `expect.rows` judge of a route's response alike. A status that forbids a
 * body fails. A redirect, another 3xx and validation errors only warn: a response may still carry
 * rows beside them (a JSON 302, a custom validation renderer), which `TestApp` reads. A command's
 * are `plan:command-expect`'s. `subject` is what is expected, in English and Japanese.
 */
function rowlessResponseProblems(behaviour: PlanAcceptance, [subject, ja]: readonly [string, string]): Array<{ status: 'fail' | 'warn'; message: string; ja: string }> {
  if (behaviour.command !== undefined) return []
  const problems: Array<{ status: 'fail' | 'warn'; message: string; ja: string }> = []
  const { redirect, status, errors } = behaviour.expect
  if (status !== undefined && BODYLESS_STATUSES.has(status)) {
    problems.push({
      status: 'fail',
      message: `expects ${subject} and the status ${status}, whose response has no body.`,
      ja: `は${ja}とステータス ${status} の両方を期待していますが、このステータスのレスポンスはボディを持ちません。`,
    })
  } else if (status !== undefined && status >= 300 && status < 400) {
    problems.push({
      status: 'warn',
      message: `expects ${subject} and the status ${status}, whose response seldom carries rows; its test passes only if that body holds them.`,
      ja: `は${ja}とステータス ${status} の両方を期待しています。このステータスのレスポンスが行を持つことはまれで、テストはそのボディに行があるときだけ通ります。`,
    })
  }
  if (redirect !== undefined) {
    problems.push({
      status: 'warn',
      message: `expects ${subject} and a redirect, whose response seldom carries rows; its test passes only if the redirect's body holds them.`,
      ja: `は${ja}と転送 (redirect) の両方を期待しています。転送のレスポンスが行を持つことはまれで、テストはそのボディに行があるときだけ通ります。`,
    })
  }
  if (errors !== undefined && errors.length > 0) {
    problems.push({
      status: 'warn',
      message: `expects ${subject} and validation errors (expect.errors); a validation failure answers { message, errors }, so its test passes only if the application renders rows beside them.`,
      ja: `は${ja}と検証エラー (expect.errors) の両方を期待しています。検証に失敗したときのレスポンスは { message, errors } なので、テストはアプリケーションが行も一緒に返すときだけ通ります。`,
    })
  }
  return problems
}

/** An `expect.order` (RFC 0046 §3): a response that has rows, its source, and keys its lines hold, each once. */
function checkOrders(plan: PlanDraft, results: PlanCheckResult[]): void {
  const views = new Map(plan.views.map((view) => [view.id, view]))
  for (const [task, behaviour] of plan.tasks.flatMap((task) => task.acceptance.map((behaviour) => [task, behaviour] as const))) {
    const order = behaviour.expect.order
    if (order === undefined) continue
    const report = (status: 'fail' | 'warn', message: string, ja: string): void => {
      results.push(finding('plan:order-rows', status, `Behaviour "${behaviour.id}" ${message}`, {
        elementId: behaviour.id,
        section: 'acceptance',
        ja: { message: `振る舞い「${behaviour.id}」${ja}` },
      }))
    }
    const fail = (message: string, ja: string): void => report('fail', message, ja)
    for (const problem of rowlessResponseProblems(behaviour, ['an order', '並び順'])) report(problem.status, problem.message, problem.ja)
    for (const [message, ja] of rowsSourceProblems(order.rows, behaviour, views, '並び')) fail(message, ja)
    if ('lines' in order.rows) {
      const { fields } = order.rows.lines
      for (const { key } of order.by) {
        if (!fields.includes(key)) fail(`orders by "${key}", which is not one of the fields of its lines (${fields.join(', ')}).`, `は「${key}」で並べますが、行のフィールド (${fields.join('、')}) にありません。`)
      }
    }

    const twice = order.by.find((entry, index) => order.by.findIndex((other) => other.key === entry.key) !== index)
    if (twice) fail(`orders by "${twice.key}" twice.`, `は「${twice.key}」での並びを二度書いています。`)

    // A primary key is unique, so an order whose first key is it ascending is decided by it alone.
    if (order.by[0].key === 'id' && order.by[0].direction === 'asc') {
      results.push(finding('plan:order-storage', 'warn', `Behaviour "${behaviour.id}" orders by id ascending, the order SQLite stores such a table in, so its test passes with the sort removed whatever order its rows are inserted in.`, {
        elementId: behaviour.id,
        section: 'acceptance',
        suggestion: 'Order by a column the plan states, such as createdAt, with id after it to break ties.',
        ja: {
          message: `振る舞い「${behaviour.id}」は id の昇順で並べます。SQLite はこの順で表を保存するので、行をどの順で入れても、並べ替えを消したままテストが通ります。`,
          suggestion: 'createdAt のように計画が書く列で並べ、同じ値の行は id で並べてください。',
        },
      }))
    }

    const listed = listedModel(plan, task, behaviour, order.rows) ?? ('prop' in order.rows ? undefined : orderedSeedModel(behaviour, order))
    const seeded = seededOrderProblems(behaviour, order, listed)
    if (seeded !== undefined) {
      for (const [message, ja] of seeded) {
        results.push(finding('plan:order-given', 'warn', `Behaviour "${behaviour.id}" ${message}`, {
          elementId: behaviour.id,
          section: 'acceptance',
          suggestion: 'Seed the rows in another order than the expected one, with a tie on every key before the last.',
          ja: {
            message: `振る舞い「${behaviour.id}」${ja}`,
            suggestion: '期待する順とは別の順で行を準備し、最後のキーより前の各キーが同じ値になる組を含めてください。',
          },
        }))
      }
    } else if (behaviour.given.length === 0 && (listed !== undefined || 'prop' in order.rows || (behaviour.seed ?? []).length === 0)) {
      // Printed lines or a JSON body whose seeded model is not one: any seed counts as setup there, as for plan:rows-given.
      results.push(finding('plan:order-given', 'warn', `Behaviour "${behaviour.id}" expects an order and gives no rows; a test passes an order only on rows that could have broken it.`, {
        elementId: behaviour.id,
        section: 'acceptance',
        suggestion: 'Give rows inserted in another order than the expected one, with a tie on every key before the last.',
        ja: {
          message: `振る舞い「${behaviour.id}」は並び順を期待していますが、行の準備 (given) がありません。並び順のテストは、順序を崩しうる行があって初めて通ります。`,
          suggestion: '期待する順とは別の順で挿入した行を、最後のキーより前の各キーが同じ値になる組を含めて書いてください。',
        },
      }))
    }
  }
}

/** Keys in any order: two sources are one when they read the same rows. */
function sameRowsSource(a: PlanRowsSource, b: PlanRowsSource): boolean {
  const canonical = (value: unknown): string =>
    Array.isArray(value)
      ? `[${value.map(canonical).join(',')}]`
      : value !== null && typeof value === 'object'
        ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`
        : JSON.stringify(value)
  return canonical(a) === canonical(b)
}

/** The character `splitLine()` in `@guren/testing` splits a printed line on, for each separator. */
const LINE_SEPARATORS = { tab: '\t', comma: ',', space: ' ' } as const

/** Whether every number in a parsed JSON value is finite: `1e309` parses as `Infinity`, which `assertRows()` refuses. */
function finiteJson(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(finiteJson)
  if (value !== null && typeof value === 'object') return Object.values(value).every(finiteJson)
  return true
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/**
 * An `expect.rows` (RFC 0047 §2): a source `assertRows()` can read for the behaviour's target, rows
 * of names a literal can spell, a `missing` beside the database row it leaves out, and names the
 * page's resource declares. Each entry holds one row, as an `expect.database` entry does.
 */
function checkRows(plan: PlanDraft, results: PlanCheckResult[]): void {
  const views = new Map(plan.views.map((view) => [view.id, view]))
  const resources = new Map(plan.resources.map((resource) => [resource.id, resource]))
  for (const [task, behaviour] of plan.tasks.flatMap((task) => task.acceptance.map((behaviour) => [task, behaviour] as const))) {
    const entries = behaviour.expect.rows
    if (entries === undefined) continue
    const report = (code: 'plan:rows-source' | 'plan:rows-fields' | 'plan:rows-missing', status: 'fail' | 'warn', message: string, ja: string): void => {
      results.push(finding(code, status, `Behaviour "${behaviour.id}" ${message}`, {
        elementId: behaviour.id,
        section: 'acceptance',
        ja: { message: `振る舞い「${behaviour.id}」${ja}` },
      }))
    }
    const fail = (code: 'plan:rows-source' | 'plan:rows-fields' | 'plan:rows-missing', message: string, ja: string): void => report(code, 'fail', message, ja)
    for (const problem of rowlessResponseProblems(behaviour, ['rows', '行'])) report('plan:rows-source', problem.status, problem.message, problem.ja)

    const seen = new Set<string>()
    for (const [position, entry] of entries.entries()) {
      const label = `expect.rows[${position}]`
      for (const [message, ja] of rowsSourceProblems(entry.rows, behaviour, views, '行')) {
        const key = `${message}\u0000${ja}`
        if (!seen.has(key)) fail('plan:rows-source', message, ja)
        seen.add(key)
      }
      if (entry.has === undefined && entry.missing === undefined) {
        fail('plan:rows-source', `states neither has nor missing in ${label}.`, `の ${label} には has も missing もありません。`)
      }
      for (const [side, row] of [['has', entry.has], ['missing', entry.missing]] as const) {
        if (row === undefined) continue
        const twice = row.find((pair, index) => row.findIndex((other) => other.name === pair.name) !== index)
        if (twice) fail('plan:rows-source', `names "${twice.name}" twice in the ${side} of ${label}.`, `の ${label} の ${side} に「${twice.name}」が二度あります。`)
        for (const pair of row) {
          if (pair.name.split('.').includes('')) {
            fail('plan:rows-source', `names "${pair.name}" in ${label}, a name with an empty segment, which assertRows() refuses.`, `の ${label} の「${pair.name}」は空の部分を含む名前で、assertRows() が受け付けません。`)
          }
          if (!finiteJson(parsedJson(pair.json))) {
            fail('plan:rows-source', `gives "${pair.name}" in ${label} a number too large to read as one, which assertRows() refuses.`, `の ${label} の「${pair.name}」の値に、数として読めないほど大きい数があり、assertRows() が受け付けません。`)
          }
          if (pair.name.split('.').includes('__proto__')) {
            fail('plan:rows-source', `names "${pair.name}" in ${label}, and a test cannot spell a __proto__ segment as a literal key.`, `の ${label} に「${pair.name}」がありますが、__proto__ を含む名前はテストのリテラルで書けません。`)
          }
          if ('lines' in entry.rows) {
            const { fields } = entry.rows.lines
            if (!fields.includes(pair.name)) {
              fail('plan:rows-source', `names "${pair.name}" in ${label}, which is not one of the fields of its lines (${fields.join(', ')}).`, `の ${label} の「${pair.name}」は、行のフィールド (${fields.join('、')}) にありません。`)
            } else if (typeof parsedJson(pair.json) !== 'string') {
              fail('plan:rows-source', `gives "${pair.name}" in ${label} a value that is not a string, and a field of a printed line is one.`, `の ${label} の「${pair.name}」の値が文字列ではありません。出力の行のフィールドは文字列です。`)
            } else if ((parsedJson(pair.json) as string).includes(LINE_SEPARATORS[entry.rows.lines.separator])) {
              fail('plan:rows-source', `gives "${pair.name}" in ${label} a value holding the separator of its lines, which a field split from a line never holds.`, `の ${label} の「${pair.name}」の値に行の区切り文字が含まれていますが、行を区切って得たフィールドに区切り文字は残りません。`)
            }
          }
        }
      }
      if (entry.missing !== undefined) {
        const subsumed = entries.some(
          (other) =>
            other.has !== undefined &&
            sameRowsSource(other.rows, entry.rows) &&
            entry.missing!.every((pair) => other.has!.some((held) => held.name === pair.name && sameJsonValue(parsedJson(held.json), parsedJson(pair.json)))),
        )
        if (subsumed) {
          fail('plan:rows-source', `expects the rows of ${label} to leave out a row that a has of the same source requires, which no response satisfies.`, `の ${label} が除くと書いた行は、同じ取り出し元の has が含むと書いた行に一致するので、どのレスポンスも満たせません。`)
        }
      }

      if ('prop' in entry.rows && !entry.rows.prop.includes('.') && behaviour.expect.inertia !== undefined) {
        const prop = views.get(behaviour.expect.inertia)?.props.find((candidate) => candidate.name === (entry.rows as { prop: string }).prop)
        const resource = prop?.resource === undefined ? undefined : resources.get(prop.resource)
        if (resource) {
          const declared = resource.fields.map((field) => field.name)
          for (const pair of [...(entry.has ?? []), ...(entry.missing ?? [])]) {
            const [first] = pair.name.split('.')
            if (!declared.includes(first)) {
              fail('plan:rows-fields', `names "${pair.name}" in ${label}, and the resource "${resource.name}" of the prop "${prop!.name}" has no field "${first}" (${declared.join(', ')}).`, `の ${label} の「${pair.name}」について、prop「${prop!.name}」のリソース「${resource.name}」には「${first}」というフィールドがありません (${declared.join('、')})。`)
            }
          }
        }
      }
    }

    const unseeded = entries.some((entry) => entry.missing !== undefined && !seedsRow(behaviour, entry.missing, listedModel(plan, task, behaviour, entry.rows), 'lines' in entry.rows))
    if (unseeded && !(behaviour.expect.database ?? []).some((entry) => (entry.has ?? []).length > 0)) {
      fail('plan:rows-missing', 'expects rows to be left out and neither seeds them nor states a database row with has, so its test passes whether or not that row was ever created.', 'は行が除かれることを期待していますが、その行を準備 (seed) しておらず、has を持つ expect.database もないため、その行がそもそも作られなくてもテストが通ります。')
    }

    // A source naming no model (a prop with no resource) cannot tell which seeded rows it lists, so any seed counts as setup there.
    const listedSeeded = entries.some((entry) => {
      const model = listedModel(plan, task, behaviour, entry.rows)
      return model === undefined ? (behaviour.seed ?? []).length > 0 : seededRowsOf(behaviour, model).length > 0
    })
    if (behaviour.given.length === 0 && !listedSeeded) {
      results.push(finding('plan:rows-given', 'warn', `Behaviour "${behaviour.id}" expects rows and gives no setup; a test can only show which rows are listed on rows it created.`, {
        elementId: behaviour.id,
        section: 'acceptance',
        suggestion: 'Give the rows the test creates: one that stays listed beside each one left out, and fewer than a page of the list.',
        ja: {
          message: `振る舞い「${behaviour.id}」は行を期待していますが、準備 (given) がありません。どの行が表示されるかは、テストが作った行で初めて確かめられます。`,
          suggestion: 'テストが作る行を書いてください。除かれる行ごとに表示されたままの行を添え、一覧の 1 ページに収まる件数にします。',
        },
      }))
    }
  }
}

/**
 * For printed lines or a JSON body whose task names no model (a command's story task): the one seeded model
 * every row of which states each key the order reads besides `id`; none where no model or several do.
 */
function orderedSeedModel(behaviour: PlanAcceptance, order: PlanOrder): string | undefined {
  const keys = order.by.map((entry) => entry.key).filter((key) => key !== 'id')
  const models = [...new Set((behaviour.seed ?? []).map((row) => row.model))].filter((model) =>
    seededRowsOf(behaviour, model).every((row) => keys.every((key) => (row.values ?? []).some((value) => value.name === key))))
  return models.length === 1 ? models[0] : undefined
}

/** The plan model a rows source lists: a page prop's resource's model, or for printed lines and a JSON body the model the task names; a prop typed without a resource names none. */
function listedModel(plan: PlanDraft, task: PlanDraft['tasks'][number], behaviour: PlanAcceptance, source: PlanRowsSource): string | undefined {
  if ('prop' in source) {
    const name = source.prop.split('.')[0]
    const resource = plan.views.find((view) => view.id === behaviour.expect.inertia)?.props.find((prop) => prop.name === name)?.resource
    return plan.resources.find((candidate) => candidate.id === resource)?.model
  }
  return modelNamed(plan.models, task.entity)?.id
}

function seededRowsOf(behaviour: PlanAcceptance, model: string | undefined): PlanSeedRow[] {
  return model === undefined ? [] : (behaviour.seed ?? []).filter((row) => row.model === model)
}

/** The value a seeded row gives `name`: a stated value, or a ref followed to the value its earlier row states; `undefined` when neither says. */
function seededValue(seed: ReadonlyArray<PlanSeedRow>, row: PlanSeedRow, name: string): { value: unknown } | undefined {
  const value = (row.values ?? []).find((candidate) => candidate.name === name)
  if (value !== undefined) return { value: parsedJson(value.json) }
  const ref = (row.refs ?? []).find((candidate) => candidate.name === name)
  const target = ref === undefined ? undefined : seed.slice(0, seed.indexOf(row)).find((candidate) => candidate.as === ref.row)
  return target === undefined ? undefined : seededValue(seed, target, ref!.column ?? 'id')
}

/** Whether a seeded row of the listed model carries every name and value of `row`, as a `missing` row of `expect.rows` names them; a printed field is the value's text. */
function seedsRow(behaviour: PlanAcceptance, row: ReadonlyArray<PlanJsonValue>, model: string | undefined, printed: boolean): boolean {
  const seed = behaviour.seed ?? []
  const asRead = (value: unknown): unknown => printed && (typeof value === 'number' || typeof value === 'boolean') ? String(value) : value
  return seededRowsOf(behaviour, model).some((seeded) =>
    row.every((pair) => {
      const given = seededValue(seed, seeded, pair.name)
      return given !== undefined && sameJsonValue(asRead(given.value), parsedJson(pair.json))
    }),
  )
}

/**
 * What the seed of an ordered behaviour leaves untested (RFC 0048 §2), read from the rows of the
 * listed model: fewer than two, already in the expected order as inserted or by the ids they state
 * (SQLite returns a table by id), or no tie on a key before the last. `undefined` when no row of
 * that model is seeded, so the prose rule applies; nothing when the rows cannot be judged.
 */
function seededOrderProblems(behaviour: PlanAcceptance, order: PlanOrder, model: string | undefined): Array<[string, string]> | undefined {
  const ordered = seededRowsOf(behaviour, model)
  if (ordered.length === 0) return undefined
  if (ordered.length < 2) return [['seeds one row of the ordered model, and an order shows only between two.', 'が準備する並べる対象の行は 1 行だけで、並び順は 2 行以上で初めて確かめられます。']]
  const stated = (row: PlanSeedRow, key: string): PlanJsonValue | undefined => (row.values ?? []).find((value) => value.name === key)
  const statedIds = ordered.filter((row) => stated(row, 'id') !== undefined).length
  // Generated ids cannot be placed against stated ones, which only matters to an order that reads id.
  if (statedIds !== 0 && statedIds !== ordered.length && order.by.some((entry) => entry.key === 'id')) return []
  if (!order.by.every((entry) => entry.key === 'id' || ordered.every((row) => stated(row, entry.key) !== undefined))) return []

  const printed = 'lines' in order.rows
  const keyOf = (row: PlanSeedRow, index: number, entry: PlanOrder['by'][number]): unknown => {
    const pair = stated(row, entry.key)
    const value = pair === undefined ? index + 1 : parsedJson(pair.json)
    if (entry.as === 'number') return typeof value === 'string' && value.trim() !== '' ? Number(value) : value
    // A printed field is compared as the text the command prints.
    return printed && (typeof value === 'number' || typeof value === 'boolean') ? String(value) : value
  }
  const tuples = ordered.map((row, index) => order.by.map((entry) => keyOf(row, index, entry)))
  const comparable = order.by.every((_, position) => {
    const kinds = new Set(tuples.map((tuple) => typeof tuple[position]))
    return kinds.size === 1 && (kinds.has('number') || kinds.has('string')) && tuples.every((tuple) => !(typeof tuple[position] === 'number' && Number.isNaN(tuple[position])))
  })
  if (!comparable) return []

  const problems: Array<[string, string]> = []
  const compare = (a: unknown[], b: unknown[]): number => {
    for (const [position, entry] of order.by.entries()) {
      const left = a[position] as number | string
      const right = b[position] as number | string
      if (left === right) continue
      return (left < right ? -1 : 1) * (entry.direction === 'asc' ? 1 : -1)
    }
    return 0
  }
  const sorted = (list: unknown[][]): boolean => list.every((tuple, index) => index === 0 || compare(list[index - 1], tuple) <= 0)
  if (sorted(tuples)) {
    problems.push(['seeds the rows of the ordered model already in the expected order, so its test passes with the sort removed.', 'は並べる対象の行を、期待する順のまま準備しています。並べ替えを消してもテストが通ります。'])
  } else if (statedIds === ordered.length) {
    const ids = ordered.map((row) => parsedJson(stated(row, 'id')!.json))
    if (ids.every((id) => typeof id === 'number')) {
      const byId = tuples.map((tuple, index) => ({ tuple, id: ids[index] as number })).sort((a, b) => a.id - b.id)
      if (sorted(byId.map((entry) => entry.tuple))) {
        problems.push(['states ids that put the rows of the ordered model in the expected order, the order SQLite returns them in with no sort, so its test passes with the sort removed.', 'が準備する並べる対象の行は、書いた id の順に並べると期待する順になります。SQLite は並べ替えなしでこの順に返すので、並べ替えを消してもテストが通ります。'])
      }
    }
  }
  // A key decides something only between two rows equal on every key before it and different on it, as assertOrdered() requires.
  for (let depth = 0; depth < order.by.length; depth += 1) {
    const decided = tuples.some((tuple, index) =>
      tuples.some((other, at) => at > index && tuple.slice(0, depth).every((value, position) => value === other[position]) && tuple[depth] !== other[depth]),
    )
    if (decided) continue
    const key = order.by[depth].key
    if (depth === 0) {
      problems.push([`seeds no two rows that differ on "${key}", so the key decides nothing in its test.`, `は「${key}」の値が異なる 2 行を準備していないので、テストでこのキーが並びを決める場面がありません。`])
    } else {
      const keys = order.by.slice(0, depth).map((entry) => entry.key).join(', ')
      problems.push([`seeds no two rows equal on ${keys} and different on "${key}", so the key "${key}" decides nothing in its test.`, `は ${keys} が同じで「${key}」が異なる 2 行を準備していないので、テストでキー「${key}」が並びを決める場面がありません。`])
    }
  }
  return problems
}

/** `published_at` read as `publishedAt`: the attribute a seed names when it copies an SQL name. */
function camelCase(name: string): string {
  return name.replace(/_([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase())
}

/**
 * A behaviour's `seed` (RFC 0048 §2): rows of a root model of the plan, each name once, references to
 * earlier rows only, attributes the model plans or the application's schema declares, and the columns
 * a row cannot be inserted without. The model reference itself is `plan:reference`'s.
 */
function checkSeeds(plan: PlanDraft, app: PlanAppState, results: PlanCheckResult[]): void {
  const models = new Map(plan.models.map((model) => [model.id, model]))
  for (const behaviour of plan.tasks.flatMap((task) => task.acceptance)) {
    if (behaviour.seed === undefined) continue
    const report = (code: 'plan:seed-model' | 'plan:seed-row' | 'plan:seed-values' | 'plan:seed-required' | 'plan:seed-actor', status: 'fail' | 'warn', message: string, ja: string, suggestion?: [string, string]): void => {
      results.push(finding(code, status, `Behaviour "${behaviour.id}" ${message}`, {
        elementId: behaviour.id,
        section: 'acceptance',
        ...(suggestion ? { suggestion: suggestion[0] } : {}),
        ja: { message: `振る舞い「${behaviour.id}」${ja}`, ...(suggestion ? { suggestion: suggestion[1] } : {}) },
      }))
    }
    const named = new Map<string, PlanSeedRow>()
    for (const row of behaviour.seed) {
      if (named.has(row.as)) report('plan:seed-row', 'fail', `seeds two rows named "${row.as}".`, `は「${row.as}」という名前の行を 2 つ準備しています。`)
      for (const ref of row.refs ?? []) {
        const target = named.get(ref.row)
        if (target === undefined) {
          report('plan:seed-row', 'fail', `sets "${ref.name}" of the row "${row.as}" from the row "${ref.row}", which is not seeded before it.`, `の行「${row.as}」は「${ref.name}」を行「${ref.row}」から取りますが、その行はこれより前に準備されていません。`)
          continue
        }
        const targetModel = models.get(target.model)
        const column = ref.column ?? 'id'
        const attributes = targetModel === undefined || targetModel.module !== undefined ? undefined : seedAttributes(targetModel, app.tables, modelCreateOptions(targetModel, app.modelCreate))
        if (attributes !== undefined && 'known' in attributes && !attributes.known.has(column)) {
          report('plan:seed-values', attributes.opaque ? 'warn' : 'fail', `sets "${ref.name}" of the row "${row.as}" from "${column}" of the row "${ref.row}", and ${targetModel!.name} has no such attribute${attributes.opaque ? ' the schema reader could see' : ''}.`, `の行「${row.as}」は「${ref.name}」を行「${ref.row}」の「${column}」から取りますが、${targetModel!.name} にその属性${attributes.opaque ? 'はスキーマの読み取りで見つかり' : 'があり'}ません。`)
        }
      }
      const attributes = [...(row.values ?? []).map((value) => value.name), ...(row.refs ?? []).map((ref) => ref.name)]
      const twice = attributes.find((name, index) => attributes.indexOf(name) !== index)
      if (twice) report('plan:seed-row', 'fail', `sets "${twice}" of the row "${row.as}" twice.`, `の行「${row.as}」は「${twice}」を二度設定しています。`)
      named.set(row.as, row)

      const model = models.get(row.model)
      if (model === undefined) continue
      if (model.module !== undefined) {
        report('plan:seed-model', 'fail', `seeds the row "${row.as}" of ${model.name}, a model of the module ${model.module}, and a seed names root models only.`, `の行「${row.as}」はモジュール ${model.module} のモデル ${model.name} の行です。準備できるのはルートのモデルだけです。`)
        continue
      }
      checkSeedAttributes(row, model, attributes, app, report)
    }
    const signsIn = actorRow(behaviour)
    const actorModel = signsIn === undefined ? undefined : models.get(signsIn.model)
    if (signsIn !== undefined && actorModel !== undefined && app.authModels !== undefined && !app.authModels.includes(actorModel.name)) {
      const providers = app.authModels.join(', ')
      report(
        'plan:seed-actor',
        'warn',
        `signs in as the row "${signsIn.as}" of ${actorModel.name}, and the application signs in through ${providers}, so its test signs in as a row the user provider does not read.`,
        `は ${actorModel.name} の行「${signsIn.as}」としてサインインしますが、アプリのサインインは ${providers} を読むため、テストはユーザーのプロバイダが読まない行でサインインします。`,
        [`Seed the actor as a row of ${providers}.`, `actor には ${providers} の行を準備してください。`],
      )
    }
  }
}

function checkSeedAttributes(
  row: PlanSeedRow,
  model: PlanModel,
  attributes: string[],
  app: PlanAppState,
  report: (code: 'plan:seed-values' | 'plan:seed-required', status: 'fail' | 'warn', message: string, ja: string, suggestion?: [string, string]) => void,
): void {
  const read = seedAttributes(model, app.tables, modelCreateOptions(model, app.modelCreate))
  if ('unreadable' in read) {
    report('plan:seed-values', 'warn', `seeds the row "${row.as}" of ${model.name}, and the application's tables could not be read to check its attributes: ${read.unreadable}`, `の行「${row.as}」は ${model.name} の行ですが、アプリの表を読めず、属性を確かめられませんでした: ${read.unreadable}`)
    return
  }
  if ('missing' in read) {
    report('plan:seed-values', 'warn', `seeds the row "${row.as}" of ${model.name}, and the table "${read.missing}" was not found in the application to check its attributes.`, `の行「${row.as}」は ${model.name} の行ですが、表「${read.missing}」がアプリに見つからず、属性を確かめられませんでした。`)
    return
  }
  for (const name of attributes) {
    if (read.known.has(name)) continue
    const sqlName = read.planned.find((column) => column.columnName === name)?.name ?? (read.known.has(camelCase(name)) ? camelCase(name) : undefined)
    report(
      'plan:seed-values',
      read.opaque ? 'warn' : 'fail',
      `sets "${name}" on the row "${row.as}", and ${model.name} has no such attribute${read.opaque ? ' the schema reader could see' : ''}.`,
      `の行「${row.as}」は「${name}」を設定しますが、${model.name} にその属性${read.opaque ? 'はスキーマの読み取りで見つかり' : 'があり'}ません。`,
      sqlName === undefined ? undefined : [`A seed names attributes, not SQL columns: write "${sqlName}".`, `seed は SQL の列名ではなく属性名で書きます。「${sqlName}」と書いてください。`],
    )
  }

  const set = new Set(attributes)
  for (const name of read.required) {
    if (set.has(name)) continue
    report('plan:seed-required', 'warn', `seeds the row "${row.as}" without "${name}", which ${model.name} cannot be inserted without; its scaffolded test leaves the value to be written.`, `の行「${row.as}」は「${name}」を設定していませんが、${model.name} はこの値なしでは挿入できません。雛形のテストでは、この値は手で書く箇所として残ります。`)
  }
}

/** JSON values compared as `assertRows()` compares them: object keys in any order, nothing coerced. */
function sameJsonValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameJsonValue(item, b[index]))
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && sameJsonValue(left[key], right[key]))
}

function checkFlows(plan: PlanDraft, index: PlanIndex, results: PlanCheckResult[]): void {
  for (const flow of plan.flows) {
    const fail = (message: string, ja: string): void => {
      results.push(finding('plan:reference', 'fail', message, { elementId: flow.id, section: 'flows', ja: { message: ja } }))
    }
    const nodes = new Set<string>()
    for (const node of flow.nodes) {
      // A step id is the flow's own, so a duplicate is only a duplicate here — and it
      // is what makes an edge end ambiguous.
      if (nodes.has(node.id)) {
        fail(`Flow step "${node.id}" is declared twice, so an edge naming it is ambiguous.`, `フローのステップ「${node.id}」が二度宣言されているため、それを指す矢印がどちらのステップを指すか決まりません。`)
      }
      nodes.add(node.id)

      // A node need not name an element — an actor and an external service are not plan
      // elements — but one that does is a reference like any other.
      if (!node.element) continue
      const section = index.byId.get(node.element)
      if (section === undefined) {
        fail(`Flow step "${node.label}" names element "${node.element}", which the plan does not declare.`, `フローのステップ「${node.label}」が指す要素「${node.element}」は、プランで宣言されていません。`)
        continue
      }
      // Where a step's kind names a section, the element has to be in it: a step drawn
      // as a route and pointing at a page reads as a route in the picture.
      const expected = FLOW_KIND_SECTIONS[node.kind]
      if (expected === null) continue
      // An event step is drawn as an event, so the side effect it names has to be one.
      const effect = section === 'sideEffects' ? plan.sideEffects.find((candidate) => candidate.id === node.element) : undefined
      if (node.kind === 'event' && effect !== undefined && effect.kind !== 'event') {
        fail(
          `Flow step "${node.label}" is an event step but names "${node.element}", which is a ${effect.kind}.`,
          `フローのステップ「${node.label}」はイベントのステップですが、指している「${node.element}」は ${effect.kind} です。`,
        )
        continue
      }
      if (section === expected) continue
      fail(
        `Flow step "${node.label}" is a ${node.kind} step but names "${node.element}", which is a ${section} element.`,
        `フローのステップ「${node.label}」は ${node.kind} のステップですが、${SECTION_JA[section]}の要素「${node.element}」を指しています。`,
      )
    }
    for (const edge of flow.edges) {
      // Node ids are the flow's own, so an edge is checked against its own flow rather
      // than against the plan: two flows may both have a node called `start`. This runs
      // before the self-loop rule, or a mistyped `{ from: 'typo', to: 'typo' }` would be
      // reported as a loop on a step that does not exist.
      const missing = new Set<string>()
      for (const [end, id] of [['from', edge.from], ['to', edge.to]] as const) {
        if (nodes.has(id) || missing.has(id)) continue
        missing.add(id)
        fail(`A flow edge's "${end}" names "${id}", which is no step of this flow.`, `フローの矢印の ${end} に指定された「${id}」は、このフローのステップではありません。`)
      }
      if (missing.size > 0 || edge.from !== edge.to) continue

      // The layout drops a self-loop, because a line from a box to itself draws nothing.
      // Saying so is the point: a plan that describes a retry on one step should not
      // find out from a picture that quietly left it out.
      results.push(
        finding('plan:flow-self-loop', 'warn', `Flow step "${edge.from}" loops to itself, which the diagram does not draw.`, {
          elementId: flow.id,
          section: 'flows',
          ja: { message: `フローのステップ「${edge.from}」は自分自身へ戻ります。この矢印は図に描かれません。` },
        }),
      )
    }
  }
}

/** A form field names a field of its validator, which is a name rather than an id. */
function checkFormFields(plan: PlanDraft, index: PlanIndex, results: PlanCheckResult[]): void {
  for (const view of plan.views) {
    const fields = view.form && index.validatorFields.get(view.form.validator)
    if (!view.form || !fields) continue
    for (const field of view.form.fields) {
      if (fields.has(field.field)) continue
      results.push(
        finding(
          'plan:reference',
          'fail',
          `The form field "${field.field}" names no field of validator "${view.form.validator}".`,
          {
            elementId: view.id,
            section: 'views',
            ja: { message: `フォームのフィールド「${field.field}」は、バリデーター「${view.form.validator}」のどのフィールドでもありません。` },
          },
        ),
      )
    }
  }
}

function checkChangeConsistency(plan: PlanDraft, results: PlanCheckResult[]): void {
  const report = (
    childId: string,
    section: PlanElementSection,
    noun: Bilingual,
    childKind: string,
    parentKind: string,
    parentLabel: Bilingual,
    allowed: ReadonlyArray<string>,
  ): void => {
    results.push(
      finding(
        'plan:change-consistency',
        'fail',
        `A "${childKind}" ${noun.en} sits under ${parentLabel.en}, whose change is "${parentKind}"; `
          + `only ${allowed.join(' or ')} is consistent there.`,
        {
          elementId: childId,
          section,
          ja: {
            message: `変更が「${parentKind}」の${parentLabel.ja}の下に、変更が「${childKind}」の${noun.ja}があります。ここに置ける${noun.ja}の変更は ${allowed.join('、')} だけです。`,
          },
        },
      ),
    )
  }

  for (const model of plan.models) {
    const allowed = CHILD_CHANGES_BY_PARENT[model.change.kind]
    if (!allowed) continue
    for (const column of model.columns) {
      if (allowed.includes(column.change.kind)) continue
      report(column.id, 'columns', { en: 'column', ja: 'カラム' }, column.change.kind, model.change.kind, { en: `model "${model.name}"`, ja: `モデル「${model.name}」` }, allowed)
    }
  }

  for (const controller of plan.controllers) {
    const allowed = CHILD_CHANGES_BY_PARENT[controller.change.kind]
    if (!allowed) continue
    for (const action of controller.actions) {
      if (allowed.includes(action.change.kind)) continue
      const parent = { en: `controller "${controller.className}"`, ja: `コントローラー「${controller.className}」` }
      report(action.id, 'actions', { en: 'action', ja: 'アクション' }, action.change.kind, controller.change.kind, parent, allowed)
    }
  }
}

/**
 * The application entry's lists (RFC 0040 §5): one element per name, since two would declare one entry, and no
 * provider an added policy implies, which the policy's scaffold writes and registers and the policy element declares.
 */
function checkEntryNames(plan: PlanDraft, results: PlanCheckResult[]): void {
  const implied = new Map(plan.policies.filter((policy) => policy.change.kind === 'add').map((policy) => [policyProviderName(policy), policy.id]))
  const lists = [
    { section: 'providers' as const, noun: 'provider class', nounJa: (name: string) => `Provider クラス「${name}」`, entries: (plan.providers ?? []).map((entry) => ({ id: entry.id, name: entry.className })) },
    { section: 'config' as const, noun: 'config definition', nounJa: (name: string) => `設定の定義「${name}」`, entries: (plan.config ?? []).map((entry) => ({ id: entry.id, name: entry.name })) },
    { section: 'env' as const, noun: 'environment key', nounJa: (name: string) => `環境変数「${name}」`, entries: (plan.env ?? []).map((entry) => ({ id: entry.id, name: entry.key })) },
    { section: 'navigation' as const, noun: 'navigation entry for route', nounJa: (name: string) => `ルート「${name}」のナビゲーションエントリ`, entries: (plan.navigation ?? []).map((entry) => ({ id: entry.id, name: navigationRouteName(plan, entry) })) },
  ]
  for (const { section, noun, nounJa, entries } of lists) {
    const seen = new Map<string, string>()
    for (const entry of entries) {
      const first = seen.get(entry.name)
      if (first !== undefined) {
        results.push(finding('plan:duplicate-entry', 'fail', `The ${noun} "${entry.name}" is declared by "${first}" and "${entry.id}"; one element declares one entry.`, {
          elementId: entry.id,
          section,
          ja: { message: `${nounJa(entry.name)}が「${first}」と「${entry.id}」の両方で宣言されています。一つのエントリは一つの要素で宣言します。` },
        }))
      } else {
        seen.set(entry.name, entry.id)
      }
      const policy = section === 'providers' ? implied.get(entry.name) : undefined
      if (policy === undefined) continue
      results.push(finding('plan:provider-implied', 'fail', `The provider "${entry.name}" is the one the policy "${policy}" implies, which its scaffold writes and registers; leave it to the policy element.`, {
        elementId: entry.id,
        section,
        ja: { message: `Provider「${entry.name}」はポリシー「${policy}」から導かれるもので、その scaffold が書いて登録します。ポリシーの要素に任せてください。` },
      }))
    }
  }
}

/**
 * An entry links a parameterless `GET` that renders a page (RFC 0040 §5): a plan route is read off the plan, an
 * application route by its name off the routes file (whether it renders a page is `guren check`'s). An entry the
 * plan adds carries its label, and a `can` asks an ability its policy lists.
 */
function checkNavigation(plan: PlanDraft, app: PlanAppState, results: PlanCheckResult[]): void {
  const actions = new Map(plan.controllers.flatMap((controller) => controller.actions.map((action) => [action.id, action] as const)))
  for (const entry of plan.navigation ?? []) {
    const at = { elementId: entry.id, section: 'navigation' as const }
    const fail = (key: string, message: string, ja: string): void => void results.push(finding(key, 'fail', message, { ...at, ja: { message: ja } }))
    const links = `このエントリが指す「${entry.route}」`
    const onlyGet = 'エントリが指せるのは、パスパラメーターのない GET ルートだけです。'
    if (entry.change.kind === 'add' && entry.label === undefined) {
      fail('plan:navigation-entry', `The entry for "${entry.route}" is added with no label.`, `「${entry.route}」のエントリが、ラベルなしで追加されています。`)
    }
    // defineNavigation() refuses a blank label, which NonEmptySchema lets through.
    if (entry.label !== undefined && entry.label.trim() === '') {
      fail('plan:navigation-entry', `The entry for "${entry.route}" has a blank label.`, `「${entry.route}」のエントリのラベルが空です。`)
    }
    const fields = (entry.where ?? []).map(({ field }) => field)
    const twice = fields.find((field, index) => fields.indexOf(field) !== index)
    if (twice !== undefined) {
      fail('plan:navigation-entry', `The entry for "${entry.route}" states the where field "${twice}" twice.`, `「${entry.route}」のエントリは、where のフィールド「${twice}」を二度指定しています。`)
    }
    if (entry.can) {
      const policy = plan.policies.find((candidate) => candidate.id === entry.can!.policy)
      if (policy && !policy.abilities.some((ability) => ability.name === entry.can!.ability)) {
        fail(
          'plan:navigation-entry',
          `The entry for "${entry.route}" asks "${entry.can.ability}" of the policy "${policy.id}", which lists no such ability.`,
          `「${entry.route}」のエントリはポリシー「${policy.id}」に「${entry.can.ability}」を問い合わせますが、そのポリシーにこのアビリティはありません。`,
        )
      }
    }
    const byId = plan.routes.find((candidate) => candidate.id === entry.route)
    const appNamed = isUnreadable(app.routes) ? [] : app.routes.filter((candidate) => candidate.name === entry.route)
    if (byId && appNamed.length > 0 && byId.name !== entry.route) {
      fail(
        'plan:navigation-route',
        `"${entry.route}" is both the id of the plan's route "${byId.name}" and the name of a route the application registers; give the plan's route another id.`,
        `「${entry.route}」は、プランのルート「${byId.name}」の ID であり、アプリケーションが登録しているルートの名前でもあります。プランのルートに別の ID を付けてください。`,
      )
    }
    if (entry.change.kind === 'drop') continue
    // Every plan route claiming the name, whichever comes first in the document: one that takes it away wins.
    const claims = byId ? [] : plan.routes.filter((candidate) => candidate.name === entry.route || (candidate.change.kind === 'rename' && candidate.change.from === entry.route))
    const dropped = claims.find((candidate) => candidate.change.kind === 'drop' && candidate.name === entry.route)
    const renamed = claims.find((candidate) => candidate.change.kind === 'rename' && candidate.change.from === entry.route)
    const added = claims.find((candidate) => candidate.change.kind === 'add')
    if (dropped) {
      fail('plan:navigation-route', `The entry links "${entry.route}", which the plan drops (${dropped.id}).`, `${links}は、プランで削除されます (${dropped.id})。`)
      continue
    }
    if (renamed) {
      fail(
        'plan:navigation-route',
        `The entry links "${entry.route}", which the plan renames to "${renamed.name}"; link it by the id "${renamed.id}".`,
        `${links}は、プランで「${renamed.name}」に改名されます。ID「${renamed.id}」で指定してください。`,
      )
      continue
    }
    if (added) {
      fail('plan:navigation-route', `The entry names "${entry.route}", a route the plan adds; link it by the id "${added.id}".`, `このエントリが名前で指定した「${entry.route}」は、プランが追加するルートです。ID「${added.id}」で指定してください。`)
      continue
    }
    // The plan's own statement of the route, an `existing` or `alter` one by name included, is what it will be.
    const route = byId ?? claims[0]
    if (route) {
      const linksRoute = `このエントリが指す「${route.id}」`
      if (route.change.kind === 'drop') fail('plan:navigation-route', `The entry links the route "${route.id}", which the plan drops.`, `このエントリが指すルート「${route.id}」は、プランで削除されます。`)
      if (route.method !== 'GET' || !isParameterless(route.path)) {
        fail(
          'plan:navigation-route',
          `The entry links "${route.id}" (${route.method} ${route.path}); an entry links a GET route with no path parameter.`,
          `${linksRoute}は ${route.method} ${route.path} です。${onlyGet}`,
        )
      }
      const action = actions.get(route.action)
      const response = action?.response
      if (response && response.kind !== 'inertia') {
        fail('plan:navigation-route', `The entry links "${route.id}", whose action does not render a page.`, `${linksRoute}のアクションは、ページを描画しません。`)
      }
      const view = response?.kind === 'inertia' ? plan.views.find((candidate) => candidate.id === response.view) : undefined
      if (action?.change.kind === 'drop' || view?.change.kind === 'drop') {
        const actionDropped = action?.change.kind === 'drop'
        fail(
          'plan:navigation-route',
          `The entry links "${route.id}", whose ${actionDropped ? 'action' : 'page'} the plan drops.`,
          `${linksRoute}の${actionDropped ? 'アクション' : 'ページ'}は、プランで削除されます。`,
        )
      }
      continue
    }
    if (isUnreadable(app.routes)) {
      results.push(finding('plan:navigation-route', 'warn', `The routes could not be read (${app.routes.unreadable}), so the route "${entry.route}" the entry links was not confirmed.`, {
        ...at,
        ja: { message: `ルートを読み取れなかったため (${app.routes.unreadable})、このエントリが指すルート「${entry.route}」を確認できませんでした。` },
      }))
      continue
    }
    if (appNamed.length === 0) {
      fail(
        'plan:navigation-route',
        `The entry links "${entry.route}", which is neither the id of a route in the plan nor the name of one the application registers.`,
        `${links}は、プランのルートの ID でも、アプリケーションが登録しているルートの名前でもありません。`,
      )
    } else if (!appNamed.some((candidate) => candidate.method.toUpperCase() === 'GET' && isParameterless(candidate.path))) {
      const endpoints = appNamed.map((candidate) => `${candidate.method} ${candidate.path}`)
      fail(
        'plan:navigation-route',
        `The entry links "${entry.route}" (${endpoints.join(', ')}); an entry links a GET route with no path parameter.`,
        `${links}は ${endpoints.join('、')} です。${onlyGet}`,
      )
    }
  }
}

/** A reason another module words in English, which the Japanese text quotes as it is. */
function bothAs(english: string | undefined): Bilingual | undefined {
  return english === undefined ? undefined : { en: english, ja: english }
}

/** A planned key is what `guren plugin` would declare for it, so it takes that command's rules and `defineEnv()`'s (RFC 0027 §1). */
function checkEnvDeclarations(plan: PlanDraft, results: PlanCheckResult[]): void {
  for (const entry of plan.env ?? []) {
    const problem: Bilingual | undefined = isRawEnvKey(entry.key)
      ? {
          en: 'defineEnv() refuses NODE_ENV and GUREN_* keys, which are framework gates, not app settings.',
          ja: 'NODE_ENV と GUREN_* のキーはフレームワークの切り替えに使うため、defineEnv() は受け付けません。',
        }
      : entry.secret === true && entry.default !== undefined
        ? {
            en: 'a secret key states no default, since the plan is committed and rendered and a secret is never echoed.',
            ja: 'プランはコミットされてページにも描画され、秘密の値は表示しないため、秘密のキーには既定値を書きません。',
          }
        : bothAs(envEntryProblem(planEnvEntry(entry)))
    if (problem === undefined) continue
    results.push(finding('plan:env-declaration', 'fail', `The environment key "${entry.key}" cannot be declared as planned: ${problem.en}`, {
      elementId: entry.id,
      section: 'env',
      ja: { message: `環境変数「${entry.key}」は、プランのとおりには宣言できません: ${problem.ja}` },
    }))
  }
}

type TargetCheck = Pick<PlanAppTarget, 'id' | 'section' | 'current' | 'previous' | 'kind' | 'noun'> & {
  /** What the name belongs to: ` of table "comments"` in English, `テーブル「comments」の` ahead of the noun in Japanese. */
  scope?: Bilingual
  /** The app root the plan puts the element in; absent where the section is not read per root. */
  root?: PlanAppScope
  /** The other app roots declaring a name, which is what makes an absence a placement. */
  elsewhere?: (name: string) => string[]
  /**
   * Why the name is the application's rather than one app root's: it then collides with
   * any root's, and where only another root declares it the element is unjudged rather
   * than missing. The finding quotes this. Absent means the root's own names answer both.
   */
  shared?: Bilingual
  /**
   * Why an absent name is unconfirmed rather than missing, when the reader answers a
   * lower bound: the result warns and quotes this. A collision is positive evidence either way.
   */
  unconfirmedBecause?: Bilingual
}

/** {@link PlanAppTarget.noun} in Japanese; a noun missing here is printed as the English one. */
const NOUN_JA: Record<string, string> = {
  'model class': 'モデルクラス',
  'controller class': 'コントローラークラス',
  validator: 'バリデーター',
  resource: 'Resource',
  policy: 'ポリシー',
  'provider class': 'Provider クラス',
  'config definition': '設定の定義',
  'environment key': '環境変数',
  'navigation entry for route': 'ナビゲーションエントリ',
  page: 'ページ',
  'console command': 'コンソールコマンド',
  table: 'テーブル',
  column: 'カラム',
  action: 'アクション',
  'route name': 'ルート名',
}

function checkTarget(target: TargetCheck, existing: ReadonlyArray<string>, results: PlanCheckResult[]): void {
  const has = (name: string): boolean => existing.includes(name)
  const elsewhere = (name: string): string[] => target.elsewhere?.(name) ?? []
  const where = { elementId: target.id, section: target.section }
  const root = target.root === undefined ? 'this application' : scopeName(target.root)
  const rootJa = target.root === undefined ? 'このアプリケーション' : scopeJa(scopeName(target.root))
  const nounJa = NOUN_JA[target.noun] ?? target.noun
  // Japanese names the route first: ルート「posts.index」のナビゲーションエントリ.
  const subjectJa = (name: string): string =>
    target.noun === 'navigation entry for route' ? `ルート「${name}」の${nounJa}` : `${target.scope?.ja ?? ''}${nounJa}「${name}」`
  const collides = (name: string): boolean => has(name) || (target.shared !== undefined && elsewhere(name).length > 0)
  const collision = (name: string): void => {
    const other = has(name) ? undefined : elsewhere(name)[0]
    results.push(
      finding(
        'plan:app-collision',
        'fail',
        `The ${target.noun} "${name}"${target.scope?.en ?? ''} already exists in ${other ?? root}.`
          + (other ? ` ${target.shared?.en}` : ''),
        {
          ...where,
          ja: { message: `${subjectJa(name)}は、${other ? scopeJa(other) : rootJa}にすでにあります。${other ? (target.shared?.ja ?? '') : ''}` },
        },
      ),
    )
  }
  const missing = (name: string): void => {
    const others = elsewhere(name)
    const unconfirmed = (others.length > 0 ? target.shared : undefined) ?? target.unconfirmedBecause
    results.push(
      finding(
        unconfirmed ? 'plan:app-unjudged' : 'plan:app-missing',
        unconfirmed ? 'warn' : 'fail',
        `The ${target.noun} "${name}"${target.scope?.en ?? ''} was not found in ${root}, and the plan's change is "${target.kind}".`
          + (others.length > 0 ? ` This application declares one in ${others.join(', ')}.` : '')
          + (unconfirmed ? ` ${unconfirmed.en}` : ''),
        {
          ...where,
          ja: {
            message: `${subjectJa(name)}が${rootJa}に見つかりませんが、プランでの変更は「${target.kind}」です。`
              + (others.length > 0 ? `このアプリケーションでは ${others.map(scopeJa).join('、')} で宣言されています。` : '')
              + (unconfirmed ? unconfirmed.ja : ''),
          },
        },
      ),
    )
  }

  if (target.kind === 'add') {
    if (collides(target.current)) collision(target.current)
    return
  }
  if (target.kind === 'rename') {
    const previous = target.previous ?? target.current
    if (!has(previous)) missing(previous)
    else if (previous !== target.current && collides(target.current)) collision(target.current)
    return
  }
  if (!has(target.current)) missing(target.current)
}

/**
 * `make:module` writes `export * from '../modules/<name>/db/schema'` into the project's
 * own `db/schema.ts`, which is the file drizzle-kit reads, so two roots declaring one
 * name are one SQL table in one migration set and two identical exports of it.
 */
const SHARED_SCHEMA: Bilingual = {
  en: "Every app root's schema is re-exported from the project's own db/schema.ts, so one name is one SQL table.",
  ja: 'プロジェクト直下と各モジュールのスキーマは、どれもプロジェクトの db/schema.ts から再エクスポートされるため、同じ名前は一つの SQL テーブルになります。',
}

/** {@link COLUMNS_ARE_A_LOWER_BOUND} and {@link VALIDATORS_ARE_A_LOWER_BOUND} with their Japanese. */
const COLUMNS_LOWER_BOUND: Bilingual = {
  en: COLUMNS_ARE_A_LOWER_BOUND,
  ja: 'スキーマのパーサーが報告するテーブルのカラムは下限です。スプレッドで書いたカラムは報告されません。',
}
const VALIDATORS_LOWER_BOUND: Bilingual = {
  en: VALIDATORS_ARE_A_LOWER_BOUND,
  ja: `バリデーターは、${VALIDATORS_DIR}/ のファイルが宣言してエクスポートするものから読み取ります。ほかの場所で宣言や再エクスポートをしたスキーマは見えません。`,
}

/** What the unreadable-section warning calls each section the scanners read. */
const APP_SECTION_JA: Record<string, string> = {
  models: 'モデル',
  controllers: 'コントローラー',
  validators: 'バリデーター',
  resources: 'Resource',
  policies: 'ポリシー',
  providers: 'Provider',
  config: '設定',
  env: '環境変数',
  navigation: 'ナビゲーション',
  pages: 'ページ',
  'console commands': 'コンソールコマンド',
  tables: 'テーブル',
  actions: 'アクション',
  routes: 'ルート',
}

/**
 * A section as one app root sees it: the names declared there, and where else the same
 * name is declared. A plan element states its root with `module`, and a same-named
 * element in another root neither satisfies an `existing` nor collides with an `add`.
 */
function inRoot(
  entries: ReadonlyArray<PlanAppName>,
  module: string | undefined,
): { root: PlanAppScope; names: string[]; elsewhere: (name: string) => string[] } {
  const root = module ?? null
  return {
    root,
    names: entries.filter((entry) => entry.module === root).map((entry) => entry.name),
    elsewhere: (name) => [
      ...new Set(entries.filter((entry) => entry.name === name && entry.module !== root).map((entry) => scopeName(entry.module))),
    ],
  }
}

/**
 * Runs `use` against a readable section, or reports why it could not be judged. The
 * one way to reach a section's contents: a check that forgot the guard would skip
 * silently, and a warning nobody emitted is indistinguishable from a clean section.
 */
function withSection<T>(
  name: string,
  section: T[] | PlanAppUnreadable,
  results: PlanCheckResult[],
  use: (readable: T[]) => void,
  /** Elements this section would also have judged, which the section warning does not name. */
  orElse?: (reason: string) => void,
): void {
  if (!isUnreadable(section)) {
    use(section)
    return
  }
  const nameJa = APP_SECTION_JA[name] ?? name
  results.push(
    finding(
      'plan:app-unreadable',
      'warn',
      `The application's ${name} could not be read (${section.unreadable}), so the plan's ${name} were neither confirmed nor refuted.`,
      { ja: { message: `アプリケーションの${nameJa}を読み取れなかったため (${section.unreadable})、プランの${nameJa}は確かめられませんでした。` } },
    ),
  )
  orElse?.(section.unreadable)
}

function checkAgainstApp(plan: PlanDraft, app: PlanAppState, results: PlanCheckResult[]): void {
  const targets = namedTargets(plan)
  for (const appSection of NAMED_APP_SECTIONS) {
    // A `defineEnv()` or navigation file, or a command's signature, the reader cannot read whole is a legitimate shape, so it warns only a plan stating one.
    if ((appSection === 'env' || appSection === 'navigation' || appSection === 'consoleCommands') && !targets.some((target) => target.appSection === appSection)) continue
    withSection(appSectionWords(appSection), app[appSection], results, (entries) => {
      for (const target of targets) {
        if (target.appSection !== appSection) continue
        const { names, ...placement } = target.perRoot
          ? inRoot(entries, target.module)
          : { names: appNames(entries), root: undefined, elsewhere: undefined }
        const unconfirmedBecause = appSection === 'validators' ? VALIDATORS_LOWER_BOUND : undefined
        checkTarget({ ...target, ...placement, unconfirmedBecause }, names, results)
      }
    }, () => {
      if (appSection !== 'consoleCommands') return
      // A name a signature that did read registers is a collision whatever the unread ones hold.
      for (const target of targets) if (target.appSection === appSection) checkTarget(target, appNames(app.knownConsoleCommands), results)
    })
  }

  withSection('tables', app.tables, results, (tables) => {
    const declared = tables.flatMap((table) => [
      { name: table.identifier, module: table.module },
      ...(table.tableName ? [{ name: table.tableName, module: table.module }] : []),
    ])
    for (const model of plan.models) {
      const { names, ...scoped } = inRoot(declared, model.module)
      checkTarget({ ...tableTarget(model), ...scoped, shared: SHARED_SCHEMA }, names, results)
      checkColumnsAgainstApp(model, tables, scoped.elsewhere, results)
    }
  },
  (reason) => {
    for (const model of plan.models) {
      if (model.change.kind === 'add' || model.columns.length === 0) continue
      reportUnjudgedColumns(model, { en: `the application's schema could not be read (${reason})`, ja: `アプリケーションのスキーマを読み取れませんでした (${reason})。` }, results)
    }
  })

  withSection('actions', app.actions, results, (actions) => {
    for (const controller of plan.controllers) {
      const { names, ...scoped } = inRoot(actions, controller.module)
      for (const target of actionTargets(controller)) checkTarget({ ...target, ...scoped }, names, results)
    }
  })

  withSection('routes', app.routes, results, (routes) => {
    const names = routes.flatMap((route) => (route.name ? [route.name] : []))
    const endpoints = new Set(routes.map((route) => endpointKey(route.method, route.path)))
    for (const route of plan.routes) {
      const target = routeTarget(route)
      checkTarget(target, names, results)
      if (route.change.kind !== 'add' || !endpoints.has(target.endpoint!)) continue
      results.push(
        finding('plan:app-collision', 'fail', `The route "${route.method} ${route.path}" is already registered by this application.`, {
          elementId: route.id,
          section: 'routes',
          ja: { message: `ルート「${route.method} ${route.path}」は、このアプリケーションですでに登録されています。` },
        }),
      )
    }
  })
}

function checkColumnsAgainstApp(
  model: PlanModel,
  tables: ReadonlyArray<PlanAppTable>,
  elsewhere: (name: string) => string[],
  results: PlanCheckResult[],
): void {
  const targets = columnTargets(model)
  const lookup = targets[0]?.table?.lookup
  if (lookup === undefined) return
  const table = findTable(tables, lookup, model.module ?? null)
  if (!table) {
    const other = elsewhere(lookup)
    const scope = scopeName(model.module ?? null)
    reportUnjudgedColumns(
      model,
      {
        en: `table "${lookup}" was not found in ${scope}`
          + (other.length > 0 ? `, though this application declares one in ${other.join(', ')}` : ''),
        ja: `テーブル「${lookup}」が${scopeJa(scope)}に見つかりませんでした。`
          + (other.length > 0 ? `ただし、このアプリケーションでは ${other.map(scopeJa).join('、')} で宣言されています。` : ''),
      },
      results,
    )
    return
  }
  const tableName = table.tableName ?? table.identifier
  for (const target of targets) {
    checkTarget(
      { ...target, scope: { en: ` of table "${tableName}"`, ja: `テーブル「${tableName}」の` }, unconfirmedBecause: COLUMNS_LOWER_BOUND },
      table.columns,
      results,
    )
  }
}

/**
 * Columns the checks did not reach. Without it they are skipped in silence, which on
 * the rendered page is indistinguishable from a column that was checked and passed.
 */
function reportUnjudgedColumns(model: PlanModel, because: Bilingual, results: PlanCheckResult[]): void {
  results.push(
    finding(
      'plan:app-unjudged',
      'warn',
      `The ${model.columns.length} planned column(s) of "${model.name}" were neither confirmed nor refuted: ${because.en}.`,
      {
        elementId: model.id,
        section: 'models',
        ja: { message: `モデル「${model.name}」でプランした ${model.columns.length} 個のカラムは、確かめられませんでした。${because.ja}` },
      },
    ),
  )
}

function checkInflectedNames(plan: PlanDraft, results: PlanCheckResult[]): void {
  for (const model of plan.models) {
    if (model.change.kind !== 'add') continue
    const expected = tableNameFor(model.name)
    if (model.table === expected) continue
    results.push(
      finding(
        'plan:inflection',
        'warn',
        `Model "${model.name}" declares table "${model.table}"; Guren's own inflection derives "${expected}".`,
        {
          elementId: model.id,
          section: 'models',
          suggestion: 'A table the scaffolders do not derive has to be written by hand everywhere it is named.',
          ja: {
            message: `モデル「${model.name}」はテーブル「${model.table}」を宣言していますが、Guren の語形変化の規則では「${expected}」になります。`,
            suggestion: 'scaffold が導かないテーブル名は、それを使う箇所すべてに手で書く必要があります。',
          },
        },
      ),
    )
  }
}

function classifyMiddleware(names: ReadonlyArray<string>): { authenticates: boolean; authorizes: boolean } {
  const rest: string[] = []
  let authorizes = false
  for (const name of names) {
    if (AUTHORIZATION_MIDDLEWARE.test(name)) authorizes = true
    else rest.push(name)
  }
  return { authenticates: authMiddlewareVerdict({ middlewareNames: rest, capabilities: undefined }) !== 'none', authorizes }
}

function checkRouteAuthorization(plan: PlanDraft, index: PlanIndex, results: PlanCheckResult[]): void {
  for (const route of plan.routes) {
    if (route.change.kind !== 'add' && route.change.kind !== 'alter') continue
    const action = index.actions.get(route.action)
    const method = describeMethod(route.method)
    const { authenticates, authorizes } = classifyMiddleware([...route.middleware, ...(action?.authorization.middleware ?? [])])

    if (!method.safe && authenticates && !authorizes && !action?.authorization.policy && !action?.authorization.anyUser) {
      results.push(
        finding(
          'plan:route-authorization',
          'warn',
          `"${route.name}" mutates and requires authentication, but names no policy or authorization middleware.`,
          {
            elementId: route.id,
            section: 'routes',
            suggestion:
              'Authentication says who is calling; it does not say they may. If every signed-in user may, set "anyUser": true in the action\'s authorization.',
            ja: {
              message: `「${route.name}」はデータを変更し、認証も必要ですが、ポリシーも認可のミドルウェアも指定していません。`,
              suggestion:
                '認証は呼び出し元が誰かを確かめるだけで、その操作をしてよいかまでは判断しません。サインインしていれば誰でもよい操作なら、アクションの authorization に "anyUser": true を書きます。',
            },
          },
        ),
      )
    }

    if (method.bodyCarrying && action && !action.body && !action.noBody) {
      results.push(
        finding(
          'plan:route-body',
          'warn',
          `"${route.name}" carries a ${route.method} body, but action "${action.name}" names no body validator.`,
          {
            elementId: route.id,
            section: 'routes',
            suggestion: 'If the action reads no body, set "noBody": true on it.',
            ja: {
              message: `「${route.name}」は ${route.method} のボディを受け取りますが、アクション「${action.name}」はボディのバリデーターを指定していません。`,
              suggestion: 'アクションがボディを読まないなら、そのアクションに "noBody": true を書きます。',
            },
          },
        ),
      )
    }

    if (action?.authorization.anyUser && !authenticates) {
      results.push(
        finding('plan:any-user', 'warn', `Action "${action.name}" lets any signed-in user, but "${route.name}" requires no sign-in.`, {
          elementId: route.id,
          section: 'routes',
          suggestion: 'Add the authentication middleware to the route or the action, or drop "anyUser".',
          ja: {
            message: `アクション「${action.name}」はサインインしている人なら誰でも実行できるとしていますが、「${route.name}」はサインインを求めていません。`,
            suggestion: 'ルートかアクションに認証のミドルウェアを足すか、"anyUser" を外します。',
          },
        }),
      )
    }
  }

  for (const action of plan.controllers.flatMap((controller) => controller.actions)) {
    if (!action.noBody || action.body === undefined) continue
    results.push(
      finding('plan:action-no-body', 'fail', `Action "${action.name}" says it reads no body, but names the body validator "${action.body}".`, {
        elementId: action.id,
        section: 'actions',
        suggestion: 'Keep one: drop "noBody" or the body validator.',
        ja: {
          message: `アクション「${action.name}」はボディを読まないとしていますが、ボディのバリデーター「${action.body}」を指定しています。`,
          suggestion: '"noBody" とボディのバリデーターのどちらかを外します。',
        },
      }),
    )
  }
}

const MIGRATION_ANSWER = 'Answer every time; { "kind": "none", "reason": ... } is an accepted answer.'
const MIGRATION_ANSWER_JA = '毎回答えてください。{ "kind": "none", "reason": ... } も答えとして認められます。'

function checkDataMigrations(plan: PlanDraft, results: PlanCheckResult[]): void {
  for (const model of plan.models) {
    // A model `alter` is expressed by its columns, which carry their own answer; only a
    // table that is renamed or dropped is a data migration of the model itself.
    const movesTable = model.change.kind === 'drop' || model.tableRenamedFrom !== undefined
    if (movesTable && !model.dataMigration) {
      results.push(
        finding(
          'plan:data-migration',
          'fail',
          `Model "${model.name}" ${model.change.kind === 'drop' ? 'drops' : 'renames'} table "${model.tableRenamedFrom ?? model.table}" and states no dataMigration.`,
          {
            elementId: model.id,
            section: 'models',
            suggestion: MIGRATION_ANSWER,
            ja: {
              message: `モデル「${model.name}」はテーブル「${model.tableRenamedFrom ?? model.table}」を${model.change.kind === 'drop' ? '削除' : '改名'}しますが、dataMigration を書いていません。`,
              suggestion: MIGRATION_ANSWER_JA,
            },
          },
        ),
      )
    }

    if (model.change.kind !== 'add') {
      for (const column of model.columns) {
        if (column.change.kind === 'existing' || column.change.kind === 'add') continue
        if (column.dataMigration) continue
        results.push(
          finding(
            'plan:data-migration',
            'fail',
            `Column "${column.name}" of "${model.name}" is a "${column.change.kind}" on an existing table and states no dataMigration.`,
            {
              elementId: column.id,
              section: 'columns',
              suggestion: MIGRATION_ANSWER,
              ja: {
                message: `モデル「${model.name}」のカラム「${column.name}」は既存のテーブルに対する「${column.change.kind}」ですが、dataMigration を書いていません。`,
                suggestion: MIGRATION_ANSWER_JA,
              },
            },
          ),
        )
      }
    }

    reportRenamePair(model, results)
  }
}

/**
 * Exactly one dropped and one added column of the same type on one table. A looser
 * rule fires once per pair and gets suppressed wholesale, which is worse than silence.
 */
function reportRenamePair(model: PlanModel, results: PlanCheckResult[]): void {
  const dropped = model.columns.filter((column) => column.change.kind === 'drop')
  const added = model.columns.filter((column) => column.change.kind === 'add')
  if (dropped.length !== 1 || added.length !== 1) return
  const from = dropped[0] as PlanColumn
  const to = added[0] as PlanColumn
  if (from.type !== to.type) return
  results.push(
    finding(
      'plan:rename-pair',
      'warn',
      `"${model.name}" drops "${from.name}" and adds "${to.name}" with the same type, which reads as a rename.`,
      {
        elementId: to.id,
        section: 'columns',
        suggestion: 'A rename keeps the rows; a drop and an add do not.',
        ja: {
          message: `モデル「${model.name}」は「${from.name}」を削除し、同じ型の「${to.name}」を追加します。これは改名のように見えます。`,
          suggestion: '改名なら行は残りますが、削除と追加では残りません。',
        },
      },
    ),
  )
}

function checkAcceptanceCoverage(plan: PlanDraft, index: PlanIndex, results: PlanCheckResult[]): void {
  const behavioursOf = (routeId: string): PlanAcceptance[] => index.acceptanceByRoute.get(routeId) ?? []

  for (const controller of plan.controllers) {
    for (const action of controller.actions) {
      if (action.change.kind !== 'alter') continue
      const routes = index.routesByAction.get(action.id) ?? []
      // A behaviour's `route` is a plan route id, so an action the plan states no
      // route for cannot be covered at all — a different fix from an uncovered route.
      if (routes.length === 0) {
        results.push(
          finding(
            'plan:acceptance',
            'fail',
            `Action "${action.name}" is altered, but the plan states no route reaching it, so no acceptance behaviour can name one.`,
            {
              elementId: action.id,
              section: 'actions',
              suggestion: 'Restate the route this action serves as { "kind": "existing" }, then give it an acceptance behaviour.',
              ja: {
                message: `アクション「${action.name}」は変更されますが、そこへ届くルートがプランにないため、受け入れ条件の振る舞いでルートを指定できません。`,
                suggestion: 'このアクションが応答するルートを { "kind": "existing" } として書き、そのルートに受け入れ条件の振る舞いを付けてください。',
              },
            },
          ),
        )
        continue
      }
      if (routes.some((route) => behavioursOf(route.id).length > 0)) continue
      results.push(
        finding(
          'plan:acceptance',
          'fail',
          `Action "${action.name}" is altered, but no acceptance behaviour names any of its routes.`,
          {
            elementId: action.id,
            section: 'actions',
            suggestion: 'An altered action may change no shape a scanner reads, so its behaviours are the only evidence it works.',
            ja: {
              message: `アクション「${action.name}」は変更されますが、そのルートを指定した受け入れ条件の振る舞いがありません。`,
              suggestion: '変更したアクションはスキャナーが読める形を何も変えないことがあるため、動くことを示す証拠は振る舞いしかありません。',
            },
          },
        ),
      )
    }
  }

  for (const route of plan.routes) {
    if (route.change.kind !== 'add' && route.change.kind !== 'alter') continue
    const action = index.actions.get(route.action)
    if (!action) continue
    const kinds = new Set(behavioursOf(route.id).map((behaviour) => behaviour.kind))
    const { authenticates } = classifyMiddleware([...route.middleware, ...action.authorization.middleware])
    const wanted: Array<[boolean, PlanAcceptance['kind'], Bilingual]> = [
      [Boolean(action.body ?? action.params ?? action.query), 'validation', { en: 'names a validator', ja: 'バリデーターを指定しています' }],
      [authenticates, 'unauthenticated', { en: 'requires authentication', ja: '認証が必要です' }],
      [action.authorization.policy !== undefined && !action.authorization.anyUser, 'forbidden', { en: 'enforces a policy', ja: 'ポリシーで制限しています' }],
    ]
    for (const [applies, kind, because] of wanted) {
      if (!applies || kinds.has(kind)) continue
      results.push(
        finding('plan:acceptance', 'warn', `"${route.name}" ${because.en}, but no acceptance behaviour of kind "${kind}" names it.`, {
          elementId: route.id,
          section: 'routes',
          ja: { message: `「${route.name}」は${because.ja}が、このルートを指定した種類「${kind}」の受け入れ条件の振る舞いがありません。` },
        }),
      )
    }
  }
}

/**
 * The behaviours whose test may pass before the implementation exists, as `plan:scaffold` reports
 * them after approval, and a mark `alreadyHolds` on a behaviour that does not hold before the plan's
 * work, which only gives up the red run (RFC 0030 §5). An unread model section reads the plan's root models.
 */
function checkRedRuns(plan: PlanDraft, app: PlanAppState, results: PlanCheckResult[]): void {
  const derivation = derivePlanTasks(plan, { apiOnly: app.apiOnly })
  const rootModels = isUnreadable(app.models)
    ? plan.models.filter((model) => !model.module && (model.change.kind === 'existing' || model.change.kind === 'alter')).map((model) => model.name)
    : app.models.filter((model) => model.module === null).map((model) => model.name)
  const routes = new Map(plan.routes.map((route) => [route.id, route]))
  const actions = new Map(plan.controllers.flatMap((controller) => controller.actions.map((action) => [action.id, action] as const)))

  for (const { id, step, because } of planMayPassNow(plan, derivation, rootModels, seedModelFacts(plan, app.tables, app.modelCreate))) {
    const name = routes.get(because.route)?.name ?? because.route
    const exists = because.kind === 'exists'
    const answers = exists ? `"${name}" exists already (${because.change})` : `${because.task} mounts "${name}" before this behaviour's tests step`
    const answersJa = exists ? `「${name}」はすでにあります (${because.change})` : `${because.task} が、この振る舞いのテストのステップより前に「${name}」をマウントします`
    results.push(
      finding('plan:may-pass-now', 'warn', `Behaviour "${id}" may pass before its implementation exists: ${answers}, and its test has nothing to set up, so tests:fail would refuse ${step}.`, {
        elementId: id,
        section: 'acceptance',
        suggestion:
          exists
            ? 'If it guards what the route does today, mark it "alreadyHolds": true (not where the plan adds that guard, whose test fails today); otherwise give it a setup or an expectation the route meets only once the work is done.'
            : `Move it to ${because.task}, which adds the route: its tests step sees the test fail before that work exists.`,
        ja: {
          message: `振る舞い「${id}」は、実装ができる前に通ってしまうかもしれません。${answersJa}。テストで準備することも何もないため、tests:fail は ${step} を拒否します。`,
          suggestion: exists
            ? 'ルートが今すでに守っていることを確かめる振る舞いなら、"alreadyHolds": true を付けてください (その守りをプランが追加するなら付けません。そのテストは今は失敗します)。そうでなければ、作業が終わって初めてルートが満たす準備か期待を書いてください。'
            : `ルートを追加する ${because.task} へ移してください。そのタスクのテストのステップなら、作業ができる前にテストが失敗することを確かめられます。`,
        },
      }),
    )
  }

  for (const task of derivation.tasks) {
    const step = task.steps.find((candidate) => candidate.kind === 'tests')
    if (!step?.verify.includes('tests:fail')) continue
    for (const behaviour of plan.tasks.flatMap((intent) => intent.acceptance)) {
      if (behaviour.alreadyHolds !== true || !step.acceptanceIds.includes(behaviour.id)) continue
      const route = behaviour.route === undefined ? undefined : routes.get(behaviour.route)
      if (!route) continue
      const before = routeAnswersBefore(plan, derivation, task, route)
      const unheld = (why: Bilingual, suggestion: Bilingual): void => {
        results.push(finding('plan:already-holds', 'warn', `Behaviour "${behaviour.id}" is marked "alreadyHolds", but ${why.en}.`, {
          elementId: behaviour.id,
          section: 'acceptance',
          suggestion: suggestion.en,
          ja: { message: `振る舞い「${behaviour.id}」には "alreadyHolds" が付いていますが、${why.ja}。`, suggestion: suggestion.ja },
        }))
      }
      const dropTheMark: Bilingual = {
        en: 'Drop the mark, so tests:fail sees its test fail before the implementation exists.',
        ja: 'この印を外してください。そうすれば tests:fail で、実装ができる前にテストが失敗することを確かめられます。',
      }
      if (!before) {
        unheld({
          en: `nothing answers its route "${route.name}" before its tests step, so it cannot hold yet`,
          ja: `テストのステップより前にルート「${route.name}」に応答するものがないため、まだ成り立ちません`,
        }, dropTheMark)
      } else if (before.kind === 'wired') {
        unheld({
          en: `its route "${route.name}" is added by ${before.task}, so it holds only through this plan's work`,
          ja: `ルート「${route.name}」は ${before.task} で追加されるため、このプランの作業によってしか成り立ちません`,
        }, {
          en: `Move it to ${before.task} and drop the mark: that task's tests step sees it fail before the route exists.`,
          ja: `${before.task} へ移して印を外してください。そのタスクのテストのステップで、ルートができる前に失敗することを確かめられます。`,
        })
      } else if (behaviour.kind === 'unauthenticated' && addsAuthentication(route, actions.get(route.action), app)) {
        unheld({
          en: `the plan puts authentication on "${route.name}", which the application's route does not apply now, so its test fails today`,
          ja: `プランは「${route.name}」に認証を付けますが、アプリケーションの今のルートには認証がないため、そのテストは今は失敗します`,
        }, dropTheMark)
      }
    }
  }
}

/**
 * Whether the plan puts authentication on a route that lacks it now: the route's or its action's
 * middleware authenticates, and the registered route (`loadPlanAppState()` reads its middleware) does
 * not. `false` without that evidence: no route read once by its current name, an inline middleware.
 * An existing route counts too, since the scaffold writes an altered action's middleware onto it.
 */
function addsAuthentication(route: PlanRoute, action: PlanAction | undefined, app: PlanAppState): boolean {
  if (isUnreadable(app.routes)) return false
  if (!classifyMiddleware([...route.middleware, ...(action?.authorization.middleware ?? [])]).authenticates) return false
  const name = route.change.kind === 'rename' ? route.change.from : route.name
  const registered = app.routes.filter((candidate) => candidate.name === name)
  const found = registered.length === 1 ? registered[0]! : undefined
  if (!found?.middleware || found.hasInlineMiddleware || found.authenticationRequired) return false
  return !classifyMiddleware(found.middleware).authenticates
}

function checkApiOnlyViews(plan: PlanDraft, app: PlanAppState, results: PlanCheckResult[]): void {
  if (!app.apiOnly) return
  for (const view of plan.views) {
    results.push(
      finding('plan:api-only-view', 'fail', `This application is API-only, and "${view.page}" is an Inertia page it cannot render.`, {
        elementId: view.id,
        section: 'views',
        ja: { message: `このアプリケーションは API 専用のため、Inertia のページ「${view.page}」を描画できません。` },
      }),
    )
  }
}

/**
 * A redirect's `to` is a path (`/posts`), an absolute URL, or the name of a `GET` route the plan keeps or the
 * application registers: the screens fixture and the tests read it as one or the other, and a name taken for a
 * path sends every form to a page that does not exist. An action the plan drops is not judged.
 */
function checkRedirectTargets(plan: PlanDraft, app: PlanAppState, results: PlanCheckResult[]): void {
  for (const controller of plan.controllers) {
    if (controller.change.kind === 'drop') continue
    for (const action of controller.actions) {
      const response = action.response
      if (action.change.kind === 'drop' || response?.kind !== 'redirect') continue
      const name = response.to
      if (name.startsWith('/') || /^https?:\/\//i.test(name)) continue
      const fail = (message: string, ja: string): void => {
        results.push(finding('plan:redirect-target', 'fail', message, {
          elementId: action.id,
          section: 'actions',
          suggestion: 'Write the path the redirect lands on (/posts), or the name of a GET route.',
          ja: { message: ja },
        }))
      }
      const claims = plan.routes.filter((route) => route.name === name || (route.change.kind === 'rename' && route.change.from === name))
      const removed = claims.find((route) => (route.change.kind === 'drop' && route.name === name) || (route.change.kind === 'rename' && route.change.from === name && route.name !== name))
      if (removed) {
        fail(
          `The redirect goes to "${name}", which the plan ${removed.change.kind === 'drop' ? 'drops' : `renames to "${removed.name}"`} (${removed.id}).`,
          `転送先の「${name}」は、プランで${removed.change.kind === 'drop' ? '削除されます' : `「${removed.name}」に改名されます`} (${removed.id})。`,
        )
        continue
      }
      const method = claims.find((route) => route.name === name)?.method ?? (isUnreadable(app.routes) ? undefined : app.routes.find((route) => route.name === name)?.method)
      if (method === 'GET') continue
      const unconfirmed = isUnreadable(app.routes) ? app.routes.unreadable : app.routesSkipped?.join('; ')
      if (method === undefined && unconfirmed !== undefined) {
        results.push(finding('plan:redirect-target', 'warn', `Not every route could be read (${unconfirmed}), so the route "${name}" this action redirects to was not confirmed.`, {
          elementId: action.id,
          section: 'actions',
          ja: { message: `ルートをすべては読み取れなかったため (${unconfirmed})、このアクションの転送先のルート「${name}」を確認できませんでした。` },
        }))
        continue
      }
      if (method === undefined) {
        fail(
          `The redirect goes to "${name}", which is neither a path (it does not start with "/") nor a route the plan declares or the application registers.`,
          `転送先の「${name}」は、"/" で始まる経路でも、計画やアプリケーションにあるルートの名前でもありません。`,
        )
      } else {
        fail(`The redirect goes to "${name}", a ${method} route; a redirect lands on a GET route.`, `転送先の「${name}」は ${method} のルートです。転送は GET のルートに着地します。`)
      }
    }
  }
}

/** `now()` is how a date or datetime column defaults to the current time; a bare `now` is written as SQL and names a column. */
function checkColumnDefaults(plan: PlanDraft, results: PlanCheckResult[]): void {
  for (const model of plan.models) {
    for (const column of model.columns) {
      if ((column.type !== 'date' && column.type !== 'datetime') || column.default === undefined || !/^now$/i.test(column.default.trim())) continue
      results.push(finding('plan:column-default', 'fail', `The default "${column.default}" is written into the schema as SQL, where it names a column; the current time is "now()".`, {
        elementId: column.id,
        section: 'columns',
        suggestion: 'Write "default": "now()".',
        ja: { message: `既定値「${column.default}」はそのまま SQL としてスキーマに書かれ、列の名前として読まれます。現在時刻は「now()」と書きます。` },
      }))
    }
  }
}
