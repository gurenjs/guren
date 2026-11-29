/**
 * The browser half of `change:evidence` (RFC 0040 §4): the Playwright specs `guren add browser-tests` and
 * `browser:map` keep, run once under a run `browser:record` opened so the config writes `spec-report.json`, read
 * into cases, and the features the change touches that no passing smoke case covers. Nothing is read on a guess: a
 * report the reader does not know or that predates the run, a runner that failed with every case passing, an
 * incomplete map and a page no feature holds are each reported, never passed.
 */
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { loadBrowserMap } from '../browser-map-files'
import { BEHAVIOURS_CONFIG, GENERATED_BEHAVIOURS_DIR } from '../browser-behaviour-specs'
import { beginRun, BROWSER_RUNS_DIR } from '../browser-record'
import { smokeCaseTitle, SMOKE_SPEC_FILE } from '../browser-specs'
import { readScripts } from '../command-output'
import { toPosixRelative } from '../discovery'
import { discoverInertiaPageFiles } from '../inertia-pages'
import { fetchRuntimeErrors } from '../runtime-errors'
import { bunExecutable, runCaptured } from '../subprocess'
import type { BrowserMap } from '../browser-map'

export const PLAYWRIGHT_CONFIG = 'playwright.browser.config.ts'
const SPEC_REPORT = 'spec-report.json'
/** The browser-tests template's port; the run's origin names it, though Playwright starts its own server there. */
const BROWSER_TESTS_ORIGIN = 'http://127.0.0.1:4317'
// Playwright's own limit ends the run first, so it stops its web server; ours kills what is left.
const GLOBAL_TIMEOUT_MS = 15 * 60 * 1000
const RUN_TIMEOUT_MS = 20 * 60 * 1000
// The smoke spec as the JSON report names it, from the config's test directory.
const SMOKE_SPEC_REPORTED = SMOKE_SPEC_FILE.replace(/^tests\/browser\//u, '')

export interface BrowserCases {
  passed: number
  failed: number
  skipped: number
  fixme: number
}

export interface BrowserRunResult {
  cases: BrowserCases
  /** Titles of the smoke spec's cases that passed. */
  passing: string[]
}

interface ReportTest {
  status?: string
  expectedStatus?: string
  annotations?: Array<{ type?: string }>
  results?: Array<{ status?: string }>
}

interface ReportSpec {
  title?: string
  file?: string
  tests?: ReportTest[]
}

interface ReportSuite {
  file?: string
  specs?: ReportSpec[]
  suites?: ReportSuite[]
}

/**
 * The cases of a Playwright JSON report written at or after `since`: a test passed only when it was expected to pass
 * and did, with no attempt interrupted; `skipped` with a `fixme` annotation is a fixme, any other skip a skip, and
 * everything else (an unexpected or flaky result, an expected failure, an interrupted attempt) failed. `undefined`
 * for a document that is not such a report, one that started before `since`, or one whose run reported errors
 * outside any test (a web server that did not start).
 */
export function readSpecReport(document: unknown, since?: Date): BrowserRunResult | undefined {
  if (typeof document !== 'object' || document === null) return undefined
  const { suites, errors, config, stats } = document as { suites?: unknown; errors?: unknown; config?: unknown; stats?: { startTime?: unknown } }
  if (!Array.isArray(suites) || typeof config !== 'object' || config === null || typeof stats?.startTime !== 'string') return undefined
  const started = Date.parse(stats.startTime)
  if (Number.isNaN(started) || (since !== undefined && started < since.getTime() - 1000)) return undefined
  if (Array.isArray(errors) && errors.length > 0) return undefined
  const cases: BrowserCases = { passed: 0, failed: 0, skipped: 0, fixme: 0 }
  const passing: string[] = []
  const visit = (suite: ReportSuite, file: string | undefined): boolean => {
    const here = suite.file ?? file
    for (const spec of suite.specs ?? []) {
      for (const entry of spec.tests ?? []) {
        const interrupted = (entry.results ?? []).some((result) => result.status === 'interrupted')
        if (entry.status === 'expected' && entry.expectedStatus === 'passed' && !interrupted) {
          cases.passed++
          if (typeof spec.title === 'string' && (spec.file ?? here) === SMOKE_SPEC_REPORTED) passing.push(spec.title)
        } else if (entry.status === 'skipped' && !interrupted) {
          if ((entry.annotations ?? []).some((annotation) => annotation.type === 'fixme')) cases.fixme++
          else cases.skipped++
        } else if (['expected', 'unexpected', 'flaky', 'skipped'].includes(entry.status ?? '')) cases.failed++
        else return false
      }
    }
    return (suite.suites ?? []).every((child) => visit(child, here))
  }
  return (suites as ReportSuite[]).every((suite) => visit(suite, undefined)) ? { cases, passing } : undefined
}

type MapFeature = Pick<BrowserMap['features'][number], 'name' | 'file' | 'pages' | 'landmark'>

/**
 * The features of the browser map a change touches with no passing smoke case: every feature when a routes file or a
 * catalog changed, since neither says which feature it serves, and each changed page no feature holds by its path.
 * A feature is covered by its own smoke case, titled as the map titles it now, on a landmark that renders one page
 * only, since a case accepting either of two pages shows neither. A feature the base's map documented and the head's
 * does not hold is named too: its routes may be what the change removed.
 */
export function uncoveredFeatures(
  features: readonly MapFeature[],
  touched: { pages: ReadonlyMap<string, string>; unplaced: readonly string[]; everything: boolean; baseFeatureFiles?: readonly string[] },
  passing: readonly string[],
): string[] {
  const covered = (feature: MapFeature): boolean => {
    const title = smokeCaseTitle(feature)
    return title !== undefined && feature.landmark?.pages.length === 1 && passing.includes(title)
  }
  const hit = features.filter((feature) => touched.everything || feature.pages.some((page) => touched.pages.has(page)))
  const held = new Set(features.flatMap((feature) => feature.pages))
  const files = new Set(features.map((feature) => feature.file))
  return [
    ...hit.filter((feature) => !covered(feature)).map((feature) => feature.name),
    ...[...touched.pages].filter(([page]) => !held.has(page)).map(([, file]) => `${file} (no feature holds it)`),
    ...touched.unplaced.map((file) => `${file} (no feature holds it)`),
    ...(touched.baseFeatureFiles ?? []).filter((file) => !files.has(file)).map((file) => `${file} (a feature at the base that the head's map does not hold)`),
  ].sort()
}

/** A behaviour spec that did not pass: its title path, and the error codes its attempts ended on (`REPLAY_STALE`, …). */
export interface BehaviourFailure {
  title: string
  codes: string[]
}

export interface BehaviourRunResult {
  cases: BrowserCases
  failures: BehaviourFailure[]
}

interface ReportStep {
  kind?: unknown
  cache?: { mode?: unknown }
  error?: { code?: unknown }
}

/** An attempt, or a serial group's member record in one of its attempts: what a behaviour's verdict rests on. */
interface AttemptLike {
  status?: unknown
  error?: { code?: unknown }
  expectedFailure?: unknown
  steps?: ReportStep[]
}

interface BehaviourResult {
  testId?: unknown
  kind?: unknown
  file?: unknown
  titlePath?: unknown
  status?: unknown
  skip?: { cause?: unknown }
  expectedFailure?: unknown
  serialGroupId?: unknown
  attempts?: AttemptLike[]
}

interface SerialGroup {
  id?: unknown
  attempts?: Array<{ cutRetry?: unknown; members?: Array<AttemptLike & { testId?: unknown }> }>
}

/** A step that ran the agent live rather than replaying its recording: `--strict-cache` still runs one on a miss. */
const LIVE_STEP = 'LIVE_STEP'

/**
 * The cases of the e2e runner's `report.json` (`report-1`, RFC 0033 §13): passed only with attempts, no expected
 * failure and every agent step replayed; a generated spec's `explicit` skip with no failed attempt is a skip; all else
 * failed. A setup that did not pass is a failure, never a case; every one of `expectedFiles` must have run.
 * `undefined` for another schema, an older run or commit, a missing spec, or a bad end with no failure to show.
 */
export function readBehaviourReport(document: unknown, options: { since?: Date; commit?: string; expectedFiles?: readonly string[] } = {}): BehaviourRunResult | undefined {
  if (typeof document !== 'object' || document === null || (document as { schemaVersion?: unknown }).schemaVersion !== 'report-1') return undefined
  const run = (document as { run?: { startedAt?: unknown; status?: unknown; errors?: unknown; results?: unknown; serialGroups?: unknown; vcs?: { commit?: unknown } } }).run
  if (typeof run !== 'object' || run === null || typeof run.startedAt !== 'string' || !Array.isArray(run.results) || !Array.isArray(run.errors)) return undefined
  const started = Date.parse(run.startedAt)
  if (Number.isNaN(started) || (options.since !== undefined && started < options.since.getTime() - 1000)) return undefined
  if (options.commit !== undefined && typeof run.vcs?.commit === 'string' && run.vcs.commit !== options.commit) return undefined
  const results = run.results as BehaviourResult[]
  const ran = new Set(results.map((result) => result.file).filter((file): file is string => typeof file === 'string'))
  if ((options.expectedFiles ?? []).some((file) => !ran.has(file))) return undefined

  const groups = new Map((Array.isArray(run.serialGroups) ? run.serialGroups as SerialGroup[] : []).map((group) => [group.id, group] as const))
  const attemptsOf = (result: BehaviourResult): AttemptLike[] => {
    if (typeof result.serialGroupId !== 'string') return result.attempts ?? []
    return (groups.get(result.serialGroupId)?.attempts ?? []).filter((attempt) => attempt.cutRetry !== true).flatMap((attempt) => (attempt.members ?? []).filter((member) => member.testId === result.testId))
  }
  const cases: BrowserCases = { passed: 0, failed: 0, skipped: 0, fixme: 0 }
  const failures: BehaviourFailure[] = []
  for (const result of results) {
    const attempts = attemptsOf(result)
    const steps = attempts.flatMap((attempt) => attempt.steps ?? [])
    const live = steps.some((step) => step.kind === 'agent' && step.cache?.mode !== 'self-finalized')
    const expectedFailure = result.expectedFailure !== undefined || attempts.some((attempt) => attempt.expectedFailure !== undefined)
    const failedAttempt = attempts.some((attempt) => attempt.error !== undefined || ['failed', 'timed-out', 'interrupted'].includes(String(attempt.status)))
    const passed = result.status === 'passed' && attempts.length > 0 && !expectedFailure && !live
    const skipped = result.status === 'skipped' && result.skip?.cause === 'explicit' && !failedAttempt
      && typeof result.file === 'string' && result.file.startsWith(`${GENERATED_BEHAVIOURS_DIR}/`)
    if (result.kind === 'test' && passed) cases.passed++
    else if (result.kind === 'test' && skipped) cases.skipped++
    else if (!passed && !(result.kind === 'setup' && result.status === 'skipped')) {
      if (result.kind === 'test') cases.failed++
      const title = Array.isArray(result.titlePath) ? result.titlePath.filter((part): part is string => typeof part === 'string').join(' > ') : '(untitled)'
      const codes = [...new Set([
        ...attempts.map((attempt) => attempt.error?.code),
        ...steps.map((step) => step.error?.code),
        ...(live ? [LIVE_STEP] : []),
      ].filter((code): code is string => typeof code === 'string'))]
      failures.push({ title: result.kind === 'setup' ? `setup: ${title}` : title, codes: codes.length > 0 ? codes : [String(result.status)] })
    }
  }
  // A run that ended badly reported its own failures, or it is no reading: an error before any test shows nothing.
  if (failures.length === 0 && (run.errors.length > 0 || run.status !== 'passed')) return undefined
  return { cases, failures }
}

const BEHAVIOURS_SCRIPT = 'test:behaviours:ci'
// The runner's own limit ends the run first, so it tears down the app it started; ours kills what is left.
const BEHAVIOURS_MAX_DURATION_MS = 15 * 60 * 1000

/**
 * Runs the app's behaviour specs once under `--strict-cache` into `output`, a directory of this run alone, so no
 * earlier report and no other invocation answers for it and the app's own `.e2e/` is left as it was.
 */
export async function runBehaviourEvidence(cwd: string, output: string): Promise<BehaviourRunResult | { unavailable: string }> {
  const scripts = await readScripts(cwd)
  if (scripts[BEHAVIOURS_SCRIPT] === undefined) return { unavailable: `package.json has no ${BEHAVIOURS_SCRIPT} script, though ${BEHAVIOURS_CONFIG} exists` }
  const commit = (await runCaptured(['git', 'rev-parse', 'HEAD'], cwd)).stdout.trim() || undefined
  const expectedFiles = (await readdir(join(cwd, GENERATED_BEHAVIOURS_DIR)).catch(() => [] as string[])).filter((name) => name.endsWith('.e2e.ts')).map((name) => `${GENERATED_BEHAVIOURS_DIR}/${name}`).sort()
  const began = new Date()
  // A cache directory from the environment would replay recordings this checkout does not hold.
  const result = await runCaptured([bunExecutable(), 'run', BEHAVIOURS_SCRIPT, '--', `--output=${output}`, `--max-duration=${BEHAVIOURS_MAX_DURATION_MS}`], cwd, { unset: ['E2E_CACHE_DIR'], timeoutMs: RUN_TIMEOUT_MS, processGroup: true })
  if (result.timedOut) return { unavailable: 'the behaviour specs did not finish' }
  const reportFile = join(cwd, output, 'report.json')
  const text = await readFile(reportFile, 'utf8').catch(() => undefined)
  let document: unknown
  try {
    document = text === undefined ? undefined : JSON.parse(text)
  } catch {
    document = undefined
  }
  const report = readBehaviourReport(document, { since: began, ...(commit ? { commit } : {}), expectedFiles })
  if (!report) return { unavailable: text === undefined ? `the behaviour specs wrote no report.json (exit ${result.exitCode})` : 'the behaviour specs\' report.json is not a report-1 of this run at this commit with every generated spec in it, or the run ended badly with no failure to show' }
  if (result.exitCode !== 0 && report.failures.length === 0) return { unavailable: `${BEHAVIOURS_SCRIPT} exited ${result.exitCode} with no case failing` }
  return report
}

/** The Playwright specs' result, and the behaviour specs' where the app has their config, which run whatever the first did. */
export type BrowserEvidenceRun = BrowserRunResult & { uncovered: string[]; behaviours?: BehaviourRunResult | { unavailable: string } }
export type BrowserEvidenceUnavailable = { unavailable: string; behaviours?: BehaviourRunResult | { unavailable: string } }

export interface BrowserRunOptions {
  /** The feature documents `browser:map` committed at the merge base, app-relative. */
  baseFeatureFiles?: readonly string[]
}

/**
 * Runs the app's `test:browser` once under a run `beginRun()` opens and reads its report; `paths` are the change's
 * app-relative paths a page renders from, which the uncovered features are judged by.
 */
export async function runBrowserEvidence(cwd: string, paths: readonly string[], routesOrCatalogs: boolean, options: BrowserRunOptions = {}): Promise<BrowserEvidenceRun | BrowserEvidenceUnavailable> {
  const began = new Date()
  const run = await beginRun(cwd, { url: BROWSER_TESTS_ORIGIN, feature: 'change evidence' }, {
    readErrors: fetchRuntimeErrors,
    graphSnapshot: async () => null,
    commit: async () => null,
    now: () => began,
  })
  const specs = await playwrightEvidence(cwd, run.run, began, paths, routesOrCatalogs, options)
  // Behaviour specs count in the same aggregate, and never decide coverage: they replay recordings, no landmark.
  const behaviours = existsSync(join(cwd, BEHAVIOURS_CONFIG)) ? await runBehaviourEvidence(cwd, `${BROWSER_RUNS_DIR}/${run.run}/e2e`) : undefined
  return { ...specs, ...(behaviours ? { behaviours } : {}) }
}

async function playwrightEvidence(cwd: string, runName: string, began: Date, paths: readonly string[], routesOrCatalogs: boolean, options: BrowserRunOptions): Promise<(BrowserRunResult & { uncovered: string[] }) | { unavailable: string }> {
  const scripts = await readScripts(cwd)
  if (scripts['test:browser'] === undefined) return { unavailable: 'package.json has no test:browser script to run the browser specs with' }
  // Playwright writes the JSON report where this variable points, ahead of the config's path.
  const result = await runCaptured([bunExecutable(), 'run', 'test:browser', '--', `--global-timeout=${GLOBAL_TIMEOUT_MS}`], cwd, {
    env: { GUREN_BROWSER_RUN: runName },
    unset: ['PLAYWRIGHT_JSON_OUTPUT_FILE', 'PLAYWRIGHT_JSON_OUTPUT_DIR', 'PLAYWRIGHT_JSON_OUTPUT_NAME'],
    timeoutMs: RUN_TIMEOUT_MS,
    processGroup: true,
  })
  if (result.timedOut) return { unavailable: 'the browser specs did not finish' }
  const text = await readFile(join(cwd, BROWSER_RUNS_DIR, runName, SPEC_REPORT), 'utf8').catch(() => undefined)
  let document: unknown
  try {
    document = text === undefined ? undefined : JSON.parse(text)
  } catch {
    document = undefined
  }
  const report = readSpecReport(document, began)
  if (!report) return { unavailable: text === undefined ? `the browser specs wrote no ${SPEC_REPORT} (exit ${result.exitCode})` : `${SPEC_REPORT} is not a report of this run this version reads, or the run reported errors outside any test` }
  if (result.exitCode !== 0 && report.cases.failed === 0) return { unavailable: `test:browser exited ${result.exitCode} with no case failing` }

  let uncovered: string[]
  try {
    const map = await loadBrowserMap(cwd)
    if (!map.complete) return { unavailable: `the browser map is incomplete (${map.gaps.map((gap) => gap.section).join(', ') || 'a section did not read'}), so the features the change touches are not known` }
    const ids = new Map((await discoverInertiaPageFiles(cwd)).map((page) => [toPosixRelative(cwd, page.filePath), page.id] as const))
    const pages = new Map<string, string>()
    const unplaced: string[] = []
    for (const path of paths) {
      const id = ids.get(path)
      if (id !== undefined) pages.set(id, path)
      else if (/(?:^|\/)resources\/js\/pages\//u.test(path)) unplaced.push(path)
    }
    uncovered = uncoveredFeatures(map.features, { pages, unplaced, everything: routesOrCatalogs, ...(options.baseFeatureFiles ? { baseFeatureFiles: options.baseFeatureFiles } : {}) }, report.passing)
  } catch (error) {
    return { unavailable: `the browser map did not read: ${(error as Error).message.split('\n')[0]}` }
  }
  return { ...report, uncovered }
}
