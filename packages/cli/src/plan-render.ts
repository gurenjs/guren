/**
 * `guren plan:render` (RFC 0030 §3): validate a plan document and write it as one
 * self-contained HTML file. The page is written beside the plan, never into `docs/`:
 * it is a review artifact, not project knowledge, and nothing regenerates it.
 */

import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, relative, resolve, sep } from 'node:path'

import { CliError, formatSchemaIssues } from './cli-error'
import type { PlanAppState } from './plan/app-state'
import { planOutputPath, writeFileAtomic } from './plan/beside'
import { isPlanLocale, matchPlanLocale, PLAN_LOCALES, type PlanLocale } from './plan/locales'
import { planChangesExisting, planImpact } from './plan/impact'
import { laneForecastReasonJa, planLaneForecast } from './plan/lane-forecast'
import { groupElementsWithoutBehaviour, planElementsWithoutBehaviour } from './plan/reach'
import { renderPlanHtml } from './plan/render'
import { settleBuiltFindings, validatePlan, withoutTranslations, type PlanCheckResult } from './plan/validate'
import { planSchemaFor, type Plan, type PlanDraft } from './plan/schema'

export interface RenderPlanFileOptions {
  /**
   * Required: a page rendered with no checks shows an empty banner, which reads as a
   * clean plan. A function is resolved after the plan parses, so a mistyped path does
   * not pay for a scan of the application.
   */
  app: PlanAppState | ((plan: PlanDraft | Plan) => Promise<PlanAppState>)
  /** Where to write. Relative paths resolve against the working directory, as a shell argument reads. */
  output?: string
  /** Resolves the plan and the output path. The application root is {@link RenderPlanFileOptions.app}'s. */
  cwd?: string
  /** The locale the page's own words open in (`--locale`). One the page does not ship is refused. */
  locale?: string
  /** The application's default locale, asked only when neither `locale` nor the plan's language decides. */
  appLocale?: () => Promise<string | undefined>
}

export interface RenderedPlanFile {
  path: string
  /** Every §2 finding the page received, in English alone: the page carries their translations as well. */
  checks: PlanCheckResult[]
}

/**
 * Either form renders. A document carrying a `baseline` is held to `PlanSchema`, so
 * that a malformed baseline is reported rather than silently dropping the plan's
 * identity; anything else is a draft.
 */
export function parsePlanDocument(document: unknown): PlanDraft | Plan {
  const parsed = planSchemaFor(document).safeParse(document)
  if (parsed.success) return parsed.data
  throw new CliError(`The plan does not match the plan schema:\n${formatSchemaIssues(parsed.error)}`)
}

/** Whether two paths reach one file. A target that does not exist is not the plan, which does. */
async function isSameFile(target: string, plan: string): Promise<boolean> {
  try {
    const [a, b] = await Promise.all([stat(target), stat(plan)])
    return a.dev === b.dev && a.ino === b.ino
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/**
 * The locale the page opens in: the flag, then the plan's own language, then the
 * application's. The application is read only when the first two give no answer.
 */
async function pageLocale(plan: PlanDraft | Plan, options: RenderPlanFileOptions): Promise<PlanLocale | undefined> {
  if (options.locale !== undefined) {
    if (isPlanLocale(options.locale)) return options.locale
    throw new CliError(`The plan page has no ${options.locale} locale. Choose one of: ${PLAN_LOCALES.join(', ')}.`)
  }
  if (matchPlanLocale(plan.locale) !== undefined || options.appLocale === undefined) return undefined
  return matchPlanLocale(await options.appLocale())
}

/** Reads and parses a plan file, every failure a `CliError` naming the path. Shared by the commands that take a plan. */
/** `document` is the file as written, before parsing fills defaulted sections in. */
export async function readPlanFile(planPath: string, cwd: string = process.cwd()): Promise<{ path: string; plan: PlanDraft | Plan; document: unknown }> {
  const absolutePlan = resolve(cwd, planPath)

  let raw: string
  try {
    raw = await readFile(absolutePlan, 'utf8')
  } catch (error) {
    throw new CliError(`Cannot read the plan at ${absolutePlan}: ${(error as Error).message}`)
  }

  let document: unknown
  try {
    document = JSON.parse(raw)
  } catch (error) {
    throw new CliError(`${absolutePlan} is not valid JSON: ${(error as Error).message}`)
  }

  return { path: absolutePlan, plan: parsePlanDocument(document), document }
}

/**
 * What approving the plan accepts (RFC 0030 §4), pinned to the page so the person reads it before
 * approving: the elements no behaviour can reach. Advisory, since it asks nothing to be fixed; the
 * Dev Center's review serves this page, so it shows the same list.
 */
export function withoutBehaviourCheck(plan: PlanDraft | Plan): PlanCheckResult | undefined {
  const elements = planElementsWithoutBehaviour(plan)
  if (elements.length === 0) return undefined
  return {
    key: 'plan:without-behaviour',
    title: 'Completes without a behaviour',
    status: 'warn',
    advisory: true,
    message: `No behaviour can reach ${elements.length === 1 ? 'this element' : `these ${elements.length} elements`}, so approving the plan accepts each as complete on its step's verified run, with no waiver at plan:close: ${groupElementsWithoutBehaviour(elements).join('; ')}.`,
    suggestion: "plan:approve records the acceptance for this plan hash only, and plan:status reports each one accepted once its step's run holds.",
    translations: {
      ja: {
        title: '振る舞いなしで完了する要素',
        message: `${elements.length === 1 ? 'この要素' : `この ${elements.length} 個の要素`}にはどの振る舞いも届かないため、プランを承認すると、それぞれステップの検証が通った時点で完了として受け入れられ、plan:close での免除は要りません。${groupElementsWithoutBehaviour(elements, 'ja').join('。')}。`,
        suggestion: 'plan:approve は、このプランのハッシュに対してだけ受け入れを記録します。plan:status は、ステップの実行結果が有効な間、それぞれを受け入れ済み (accepted) として報告します。',
      },
    },
  }
}

/**
 * The delegation forecast (RFC 0040 §5), pinned to the page so the person approving it sees what they will still
 * read of the implementation. Advisory: a lower bound, which asks nothing to be fixed.
 */
export function laneForecastCheck(plan: PlanDraft | Plan): PlanCheckResult | undefined {
  const entries = planLaneForecast(plan)
  if (entries.length === 0) return undefined
  return {
    key: 'plan:lane-forecast',
    title: 'Read by a person',
    status: 'warn',
    advisory: true,
    message: `A person will still read the implementation of ${entries.length === 1 ? 'this element' : `these ${entries.length} elements`}: ${entries.map((entry) => `${entry.id} (${entry.change}, ${entry.lane === 'high' ? 'always high' : 'medium'}: ${entry.fact}, ${entry.reason})`).join('; ')}.`,
    suggestion: 'A lower bound: the implementation can add facts the plan does not state, which keep their own lane. Everything else the plan adds can merge on evidence once enforcement is on.',
    translations: {
      ja: {
        title: '人が読む実装',
        message: `${entries.length === 1 ? 'この要素' : `この ${entries.length} 個の要素`}の実装は、引き続き人が読みます。${entries.map((entry) => `${entry.id} (${entry.change}、${entry.lane === 'high' ? '常に high' : 'medium'}: ${entry.fact}、${laneForecastReasonJa(entry.reason) ?? entry.reason})`).join('。')}。`,
        suggestion: 'これは下限です。実装がプランにない事実を加えることがあり、その事実はそれぞれのレーンのままです。プランが追加するほかのものは、強制が有効になれば証拠をもとにマージできます。',
      },
    },
  }
}

export async function renderPlanFile(planPath: string, options: RenderPlanFileOptions): Promise<RenderedPlanFile> {
  const cwd = options.cwd ?? process.cwd()
  const { path: absolutePlan, plan } = await readPlanFile(planPath, cwd)
  const app = typeof options.app === 'function' ? await options.app(plan) : options.app
  // RFC 0030 §3: a failing check is pinned to the top of the page, never a reason to render nothing.
  const settled = settleBuiltFindings(plan, app, validatePlan(plan, app)).checks
  const advisories = [withoutBehaviourCheck(plan), laneForecastCheck(plan)].filter((check): check is PlanCheckResult => check !== undefined)
  const checks = [...settled, ...advisories]
  // `null` draws no Impact, for a page with no application read; `[]` is a plan that changes nothing existing.
  const nothingExistingChanges = !planChangesExisting(plan)
  const impact = app.impact ? planImpact(plan, app.impact) : nothingExistingChanges ? [] : null
  const html = renderPlanHtml({
    plan,
    checks,
    ...(impact ? { impact } : {}),
    // From where the command ran, which is where the printed commands and the agent run from.
    planFile: relative(cwd, absolutePlan).split(sep).join('/'),
    uiLocale: await pageLocale(plan, options),
  })
  const target = options.output ? resolve(cwd, options.output) : planOutputPath(absolutePlan)

  // The plan is the input every later step reads, and this command keeps no copy of it,
  // so an `-o` that lands on it would end the work rather than render it. Compared by
  // identity rather than by path: a case-insensitive filesystem, a symlink and a hard
  // link all reach one file under two names.
  if (await isSameFile(target, absolutePlan)) {
    throw new CliError(`Refusing to write the page over the plan itself at ${target}. Choose another -o path.`)
  }

  // The directory is created, so `-o build/plan.html` works before `build/` exists. Written
  // through a temporary beside the page, so a crash never leaves a torn page; `plan:next`
  // excludes such a leftover (`planBesideExclusions`). Re-rendering over the page is the normal case.
  try {
    await mkdir(dirname(target), { recursive: true })
    await writeFileAtomic(target, html)
  } catch (error) {
    // A path the user chose, answered with the path rather than with a stack trace.
    if (error instanceof CliError) throw error
    throw new CliError(`Cannot write the page to ${target}: ${(error as Error).message}`)
  }
  return { path: target, checks: checks.map(withoutTranslations) }
}
