/**
 * The browser half of `change:evidence` (RFC 0040 §4): the Playwright specs `guren add browser-tests` and
 * `browser:map` keep, run once under a run `browser:record` opened so the config writes `spec-report.json`, read
 * into cases, and the features the change touches that no passing smoke case covers. Nothing is read on a guess: a
 * report the reader does not know or that predates the run, a runner that failed with every case passing, an
 * incomplete map and a page no feature holds are each reported, never passed.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { loadBrowserMap } from '../browser-map-files'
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

export interface BrowserRunOptions {
  /** The feature documents `browser:map` committed at the merge base, app-relative. */
  baseFeatureFiles?: readonly string[]
}

/**
 * Runs the app's `test:browser` once under a run `beginRun()` opens and reads its report; `paths` are the change's
 * app-relative paths a page renders from, which the uncovered features are judged by.
 */
export async function runBrowserEvidence(cwd: string, paths: readonly string[], routesOrCatalogs: boolean, options: BrowserRunOptions = {}): Promise<(BrowserRunResult & { uncovered: string[] }) | { unavailable: string }> {
  const scripts = await readScripts(cwd)
  if (scripts['test:browser'] === undefined) return { unavailable: 'package.json has no test:browser script to run the browser specs with' }
  const began = new Date()
  const run = await beginRun(cwd, { url: BROWSER_TESTS_ORIGIN, feature: 'change evidence' }, {
    readErrors: fetchRuntimeErrors,
    graphSnapshot: async () => null,
    commit: async () => null,
    now: () => began,
  })
  // Playwright writes the JSON report where this variable points, ahead of the config's path.
  const result = await runCaptured([bunExecutable(), 'run', 'test:browser', '--', `--global-timeout=${GLOBAL_TIMEOUT_MS}`], cwd, {
    env: { GUREN_BROWSER_RUN: run.run },
    unset: ['PLAYWRIGHT_JSON_OUTPUT_FILE', 'PLAYWRIGHT_JSON_OUTPUT_DIR', 'PLAYWRIGHT_JSON_OUTPUT_NAME'],
    timeoutMs: RUN_TIMEOUT_MS,
    processGroup: true,
  })
  if (result.timedOut) return { unavailable: 'the browser specs did not finish' }
  const text = await readFile(join(cwd, BROWSER_RUNS_DIR, run.run, SPEC_REPORT), 'utf8').catch(() => undefined)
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
