/**
 * The browser half of `change:evidence` (RFC 0040 §4): the Playwright specs `guren add browser-tests` and
 * `browser:map` keep, run once under a run `browser:record` opened so the config writes `spec-report.json`, read
 * into cases, and the features the change touches that no passing case covers. Nothing is read on a guess: a
 * report the reader does not know, a runner that failed with every case passing, and a page no feature holds are
 * each reported, never passed.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { loadBrowserMap } from '../browser-map-files'
import { beginRun, BROWSER_RUNS_DIR } from '../browser-record'
import { readScripts } from '../command-output'
import { discoverInertiaPageFiles } from '../inertia-pages'
import { fetchRuntimeErrors } from '../runtime-errors'
import { bunExecutable, runCaptured } from '../subprocess'
import { toPosixRelative } from '../discovery'

export const PLAYWRIGHT_CONFIG = 'playwright.browser.config.ts'
const SPEC_REPORT = 'spec-report.json'
/** The browser-tests template's port; the run's origin names it, though Playwright starts its own server there. */
const BROWSER_TESTS_ORIGIN = 'http://127.0.0.1:4317'
const RUN_TIMEOUT_MS = 20 * 60 * 1000

export interface BrowserCases {
  passed: number
  failed: number
  skipped: number
  fixme: number
}

export interface BrowserRunResult {
  cases: BrowserCases
  /** Titles of the cases that passed, as Playwright reports a spec's own title. */
  passing: string[]
}

interface ReportTest {
  status?: string
  annotations?: Array<{ type?: string }>
}

interface ReportSpec {
  title?: string
  tests?: ReportTest[]
}

interface ReportSuite {
  specs?: ReportSpec[]
  suites?: ReportSuite[]
}

/**
 * The cases of a Playwright JSON report: a test `expected` passed, `unexpected` and `flaky` (passed on a retry)
 * failed, `skipped` with a `fixme` annotation is a fixme and any other skip a skip. `undefined` for a document that
 * is not such a report, or one whose run reported errors outside any test (a web server that did not start).
 */
export function readSpecReport(document: unknown): BrowserRunResult | undefined {
  if (typeof document !== 'object' || document === null || !Array.isArray((document as { suites?: unknown }).suites)) return undefined
  const errors = (document as { errors?: unknown }).errors
  if (Array.isArray(errors) && errors.length > 0) return undefined
  const cases: BrowserCases = { passed: 0, failed: 0, skipped: 0, fixme: 0 }
  const passing: string[] = []
  const visit = (suite: ReportSuite): boolean => {
    for (const spec of suite.specs ?? []) {
      for (const entry of spec.tests ?? []) {
        if (entry.status === 'expected') {
          cases.passed++
          if (typeof spec.title === 'string') passing.push(spec.title)
        } else if (entry.status === 'unexpected' || entry.status === 'flaky') cases.failed++
        else if (entry.status === 'skipped') {
          if ((entry.annotations ?? []).some((annotation) => annotation.type === 'fixme')) cases.fixme++
          else cases.skipped++
        } else return false
      }
    }
    return (suite.suites ?? []).every(visit)
  }
  return (document as { suites: ReportSuite[] }).suites.every(visit) ? { cases, passing } : undefined
}

/**
 * The features of the browser map a change touches with no passing smoke case (`<feature>: …`, the title
 * `buildSmokeSpec()` gives): every feature when a routes file or a catalog changed, since neither says which
 * feature it serves, and each changed page no feature holds by its path.
 */
export function uncoveredFeatures(
  features: ReadonlyArray<{ name: string; pages: readonly string[] }>,
  touched: { pages: ReadonlyMap<string, string>; unplaced: readonly string[]; everything: boolean },
  passing: readonly string[],
): string[] {
  const covered = (name: string): boolean => passing.some((title) => title.startsWith(`${name}: `))
  const hit = features.filter((feature) => touched.everything || feature.pages.some((page) => touched.pages.has(page)))
  const held = new Set(features.flatMap((feature) => feature.pages))
  return [
    ...hit.filter((feature) => !covered(feature.name)).map((feature) => feature.name),
    ...[...touched.pages].filter(([page]) => !held.has(page)).map(([, file]) => `${file} (no feature holds it)`),
    ...touched.unplaced.map((file) => `${file} (no feature holds it)`),
  ].sort()
}

/**
 * Runs the app's `test:browser` once under a run `beginRun()` opens and reads its report; `paths` are the change's
 * app-relative paths a page renders from, which the uncovered features are judged by.
 */
export async function runBrowserEvidence(cwd: string, paths: readonly string[], routesOrCatalogs: boolean): Promise<(BrowserRunResult & { uncovered: string[] }) | { unavailable: string }> {
  const scripts = await readScripts(cwd)
  if (scripts['test:browser'] === undefined) return { unavailable: 'package.json has no test:browser script to run the browser specs with' }
  const run = await beginRun(cwd, { url: BROWSER_TESTS_ORIGIN, feature: 'change evidence' }, {
    readErrors: fetchRuntimeErrors,
    graphSnapshot: async () => null,
    commit: async () => null,
    now: () => new Date(),
  })
  const result = await runCaptured([bunExecutable(), 'run', 'test:browser'], cwd, { env: { GUREN_BROWSER_RUN: run.run }, timeoutMs: RUN_TIMEOUT_MS, processGroup: true })
  if (result.timedOut) return { unavailable: 'the browser specs did not finish' }
  const text = await readFile(join(cwd, BROWSER_RUNS_DIR, run.run, SPEC_REPORT), 'utf8').catch(() => undefined)
  let document: unknown
  try {
    document = text === undefined ? undefined : JSON.parse(text)
  } catch {
    document = undefined
  }
  const report = readSpecReport(document)
  if (!report) return { unavailable: text === undefined ? `the browser specs wrote no ${SPEC_REPORT} (exit ${result.exitCode})` : `${SPEC_REPORT} is not a report this version reads, or the run reported errors outside any test` }
  if (result.exitCode !== 0 && report.cases.failed === 0) return { unavailable: `test:browser exited ${result.exitCode} with no case failing` }

  let uncovered: string[]
  try {
    const map = await loadBrowserMap(cwd)
    const ids = new Map((await discoverInertiaPageFiles(cwd)).map((page) => [toPosixRelative(cwd, page.filePath), page.id] as const))
    const pages = new Map<string, string>()
    const unplaced: string[] = []
    for (const path of paths) {
      const id = ids.get(path)
      if (id !== undefined) pages.set(id, path)
      else if (/(?:^|\/)resources\/js\/pages\//u.test(path)) unplaced.push(path)
    }
    uncovered = uncoveredFeatures(map.features, { pages, unplaced, everything: routesOrCatalogs }, report.passing)
  } catch (error) {
    return { unavailable: `the browser map did not read: ${(error as Error).message.split('\n')[0]}` }
  }
  return { ...report, uncovered }
}
