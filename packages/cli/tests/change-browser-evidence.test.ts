import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { readBehaviourReport, readSpecReport, uncoveredFeatures } from '../src/change/browser-evidence'
import { collectChangeEvidence, type ChangeEvidenceOptions } from '../src/change/evidence'
import { judgeChangeLane } from '../src/change/lane'
import { openChange, resolveChange } from '../src/change/resolve'
import { createTempRoot } from './helpers'

interface CaseInput {
  title: string
  status: string
  expectedStatus?: string
  fixme?: true
  results?: string[]
  file?: string
}

const STARTED = '2026-11-29T10:00:00.000Z'
const report = (tests: CaseInput[], errors: unknown[] = [], startTime = STARTED) => ({
  config: {},
  errors,
  stats: { startTime },
  suites: [{
    title: 'smoke.browser.ts',
    file: 'generated/smoke.browser.ts',
    specs: [],
    suites: [{
      title: 'signed in',
      specs: tests.map((entry) => ({
        title: entry.title,
        ...(entry.file ? { file: entry.file } : {}),
        tests: [{ status: entry.status, expectedStatus: entry.expectedStatus ?? (entry.status === 'skipped' ? 'skipped' : 'passed'), annotations: entry.fixme ? [{ type: 'fixme' }] : [], results: (entry.results ?? ['passed']).map((status) => ({ status })) }],
      })),
    }],
  }],
})

describe('readSpecReport', () => {
  test('should count passed, failed, skipped and fixme cases, a flaky one, an expected failure and an interrupted one as failed', () => {
    expect(readSpecReport(report([
      { title: 'posts: GET /posts renders posts/Index', status: 'expected' },
      { title: 'comments: GET /comments renders comments/Index', status: 'unexpected' },
      { title: 'jobs: GET /jobs renders jobs/Index', status: 'flaky' },
      { title: 'tags: GET /tags renders tags/Index', status: 'expected', expectedStatus: 'failed' },
      { title: 'users: GET /users renders users/Index', status: 'skipped', results: ['interrupted'] },
      { title: 'drafts: every route rendering it takes a path parameter', status: 'skipped', fixme: true },
      { title: 'archive: skipped', status: 'skipped' },
      // A passing case outside the smoke spec covers no feature.
      { title: 'posts: seeds the posts', status: 'expected', file: 'posts.browser.ts' },
    ]))).toEqual({ cases: { passed: 2, failed: 4, skipped: 1, fixme: 1 }, passing: ['posts: GET /posts renders posts/Index'] })
  })

  test('should read nothing from a document that is not a report, one older than the run, or a run with errors outside any test', () => {
    expect(readSpecReport({ suites: [] })).toBeUndefined()
    expect(readSpecReport(report([], [{ message: 'webServer did not start' }]))).toBeUndefined()
    expect(readSpecReport(report([{ title: 'a', status: 'bogus' }]))).toBeUndefined()
    expect(readSpecReport(report([]), new Date('2026-11-29T11:00:00.000Z'))).toBeUndefined()
    expect(readSpecReport(report([]), new Date(STARTED))).toEqual({ cases: { passed: 0, failed: 0, skipped: 0, fixme: 0 }, passing: [] })
  })
})

const COMMIT = 'a'.repeat(40)
const SPEC = 'tests/browser/behaviours/generated/comments.e2e.ts'
const replayed = { kind: 'agent', cache: { mode: 'self-finalized', replayedActions: 2, totalActions: 2 } }
const passedAttempt = { status: 'passed', steps: [replayed] }
const behaviour = (title: string, fields: Record<string, unknown>) => ({ kind: 'test', file: SPEC, titlePath: ['comments', title], attempts: [passedAttempt], ...fields })
const behaviourReport = (results: Array<Record<string, unknown>>, run: Record<string, unknown> = {}) => ({
  schemaVersion: 'report-1',
  run: { startedAt: STARTED, status: 'failed', errors: [], vcs: { commit: COMMIT }, results, serialGroups: [], ...run },
})
const read = (document: unknown, extra: Parameters<typeof readBehaviourReport>[1] = {}) => readBehaviourReport(document, { since: new Date(STARTED), commit: COMMIT, expectedFiles: [SPEC], ...extra })

describe('readBehaviourReport', () => {
  test('should count the behaviour specs, naming each that did not pass with its codes', () => {
    expect(read(behaviourReport([
      behaviour('AC-comments-1 stores a comment', { status: 'passed' }),
      behaviour('AC-comments-2 refuses an empty body', { status: 'failed', attempts: [{ status: 'failed', error: { code: 'REPLAY_STALE' }, steps: [] }] }),
      behaviour('AC-comments-3 redirects a guest', { status: 'flaky', attempts: [{ status: 'failed', error: { code: 'LOCATOR_NOT_FOUND' } }, passedAttempt] }),
      behaviour('AC-comments-4 forbids another user', { status: 'skipped', skip: { cause: 'explicit', reason: 'no outcome a locator can check' }, attempts: [] }),
      behaviour('AC-comments-5 lists them', { status: 'skipped', skip: { cause: 'setup-failed', reason: 'setup' }, attempts: [] }),
      behaviour('AC-comments-6 fails on purpose', { status: 'passed', expectedFailure: { reason: 'known' } }),
      // A step the agent ran live passed, but no recording answered for it.
      behaviour('AC-comments-7 edits it', { status: 'passed', attempts: [{ status: 'passed', steps: [{ kind: 'agent', cache: { mode: 'missed', reason: 'no-entry', replayedActions: 0, totalActions: 3 } }] }] }),
      // A skip after a failed attempt hides the failure.
      behaviour('AC-comments-8 deletes it', { status: 'skipped', skip: { cause: 'explicit', reason: 'fixture missing' }, attempts: [{ status: 'failed', error: { code: 'ASSERTION_FAILED' } }] }),
      { kind: 'setup', file: 'tests/browser/behaviours/auth.setup.e2e.ts', titlePath: ['sign in'], status: 'passed', attempts: [{ status: 'passed', steps: [] }] },
    ]))).toEqual({
      cases: { passed: 1, failed: 6, skipped: 1, fixme: 0 },
      failures: [
        { title: 'comments > AC-comments-2 refuses an empty body', codes: ['REPLAY_STALE'] },
        { title: 'comments > AC-comments-3 redirects a guest', codes: ['LOCATOR_NOT_FOUND'] },
        { title: 'comments > AC-comments-5 lists them', codes: ['skipped'] },
        { title: 'comments > AC-comments-6 fails on purpose', codes: ['passed'] },
        { title: 'comments > AC-comments-7 edits it', codes: ['LIVE_STEP'] },
        { title: 'comments > AC-comments-8 deletes it', codes: ['ASSERTION_FAILED'] },
      ],
    })
  })

  test('should read a serial member by its group\'s records, and a failed setup as a failure but no behaviour', () => {
    const report = behaviourReport([
      behaviour('AC-comments-1 stores a comment', { status: 'failed', serialGroupId: 'g1', testId: 't1', attempts: [] }),
      { kind: 'setup', file: 'tests/browser/behaviours/auth.setup.e2e.ts', titlePath: ['sign in'], status: 'failed', attempts: [{ status: 'failed', error: { code: 'LOGIN_FAILED' } }] },
    ], { serialGroups: [{ id: 'g1', attempts: [{ members: [{ testId: 't1', status: 'failed', error: { code: 'REPLAY_STALE' }, steps: [] }] }] }] })
    expect(read(report)).toEqual({
      cases: { passed: 0, failed: 1, skipped: 0, fixme: 0 },
      failures: [{ title: 'comments > AC-comments-1 stores a comment', codes: ['REPLAY_STALE'] }, { title: 'setup: sign in', codes: ['LOGIN_FAILED'] }],
    })
  })

  test('should read a run that ended in an error when it shows the failure, and nothing when it shows none', () => {
    const stale = behaviourReport([behaviour('AC-comments-2 refuses an empty body', { status: 'failed', attempts: [{ status: 'failed', error: { code: 'REPLAY_STALE' } }] })], { status: 'error' })
    expect(read(stale)?.failures).toEqual([{ title: 'comments > AC-comments-2 refuses an empty body', codes: ['REPLAY_STALE'] }])
    expect(read(behaviourReport([behaviour('AC-comments-1 stores a comment', { status: 'passed' })], { status: 'error' }))).toBeUndefined()
    expect(read(behaviourReport([behaviour('AC-comments-1 stores a comment', { status: 'passed' })], { status: 'passed', errors: [{ code: 'INVALID_CONFIG' }] }))).toBeUndefined()
  })

  test('should read nothing from another schema, an older run, another commit, or a run missing a generated spec', () => {
    const green = behaviourReport([behaviour('AC-comments-1 stores a comment', { status: 'passed' })], { status: 'passed' })
    expect(read(green)).toEqual({ cases: { passed: 1, failed: 0, skipped: 0, fixme: 0 }, failures: [] })
    expect(read({ ...green, schemaVersion: 'report-2' })).toBeUndefined()
    expect(read(green, { since: new Date('2026-11-29T11:00:00.000Z') })).toBeUndefined()
    expect(read(green, { commit: 'b'.repeat(40) })).toBeUndefined()
    expect(read(green, { expectedFiles: [SPEC, 'tests/browser/behaviours/generated/posts.e2e.ts'] })).toBeUndefined()
    // A pass with no attempt is no reading of a pass.
    expect(read(behaviourReport([behaviour('AC-comments-1 stores a comment', { status: 'passed', attempts: [] })], { status: 'passed' }))?.cases.failed).toBe(1)
  })
})

describe('uncoveredFeatures', () => {
  const feature = (name: string, pages: string[], landmarkPages = pages.slice(0, 1)) => ({
    name,
    file: `docs/browser/${name}.md`,
    pages,
    landmark: { method: 'GET', path: `/${name}`, middleware: [], pages: landmarkPages },
  })
  const features = [feature('posts', ['posts/Index', 'posts/Show']), feature('jobs', ['jobs/Index'])]

  test('should name a touched feature with no passing smoke case, and a page no feature holds', () => {
    const touched = { pages: new Map([['posts/Show', 'resources/js/pages/posts/Show.tsx'], ['drafts/Index', 'resources/js/pages/drafts/Index.tsx']]), unplaced: [], everything: false }
    expect(uncoveredFeatures(features, touched, [])).toEqual(['posts', 'resources/js/pages/drafts/Index.tsx (no feature holds it)'])
    expect(uncoveredFeatures(features, touched, ['posts: GET /posts renders posts/Index'])).toEqual(['resources/js/pages/drafts/Index.tsx (no feature holds it)'])
  })

  test('should take every feature as touched by a routes file or a catalog', () => {
    const touched = { pages: new Map<string, string>(), unplaced: [], everything: true }
    expect(uncoveredFeatures(features, touched, ['posts: GET /posts renders posts/Index'])).toEqual(['jobs'])
    // A title that only begins with the feature's name is another feature's case.
    expect(uncoveredFeatures([feature('post', ['post/Index'])], touched, ['posts: GET /posts renders posts/Index'])).toEqual(['post'])
  })

  test('should not take a landmark rendering two pages as covering either, and name a feature the base documented', () => {
    const touched = { pages: new Map<string, string>(), unplaced: [], everything: true }
    expect(uncoveredFeatures([feature('admin', ['admin/Index'], ['admin/Index', 'users/Index'])], touched, ['admin: GET /admin renders admin/Index or users/Index'])).toEqual(['admin'])
    expect(uncoveredFeatures(features, { ...touched, baseFeatureFiles: ['docs/browser/posts.md', 'docs/browser/billing.md'] }, ['posts: GET /posts renders posts/Index', 'jobs: GET /jobs renders jobs/Index']))
      .toEqual(["docs/browser/billing.md (a feature at the base that the head's map does not hold)"])
  })
})

describe('change:evidence on a change a page renders from', () => {
  let root: string
  let repos = 0

  beforeAll(async () => {
    root = await createTempRoot('guren-browser-evidence-')
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  async function git(cwd: string, args: string[]): Promise<string> {
    const proc = Bun.spawn(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    if (code !== 0) throw new Error(`git ${args.join(' ')} failed with code ${code}: ${stderr}`)
    return stdout.trim()
  }

  async function change(withConfig: boolean): Promise<{ repo: string; base: string; head: string }> {
    const repo = join(root, `repo-${repos++}`)
    await mkdir(repo, { recursive: true })
    await git(repo, ['init', '--initial-branch=main'])
    await git(repo, ['config', 'user.email', 'test@example.com'])
    await git(repo, ['config', 'user.name', 'Test'])
    const commit = async (files: Record<string, string>): Promise<string> => {
      for (const [path, content] of Object.entries(files)) {
        await mkdir(dirname(join(repo, path)), { recursive: true })
        await writeFile(join(repo, path), content, 'utf8')
      }
      await git(repo, ['add', '-A'])
      await git(repo, ['commit', '-m', 'change'])
      return git(repo, ['rev-parse', 'HEAD'])
    }
    const base = await commit({ '.gitignore': '.guren\n', 'README.md': '# app\n', ...(withConfig ? { 'playwright.browser.config.ts': 'export default {}\n' } : {}) })
    const head = await commit({ 'resources/js/pages/posts/Index.tsx': 'export default function Index() { return null }\n' })
    return { repo, base, head }
  }

  const evidenceOf = (repo: string, base: string, head: string, browserRun?: ChangeEvidenceOptions['browserRun']) =>
    collectChangeEvidence({
      cwd: repo,
      base,
      head,
      deps: false,
      audit: true,
      gate: async () => ({ cwd: repo, ok: true, changed: false, stages: [] }),
      lane: async (cwd, from, to) => {
        const resolved = await resolveChange(cwd, from, to)
        const { reader, dispose } = openChange(cwd, resolved)
        try {
          return await judgeChangeLane(resolved, reader)
        } finally {
          await dispose()
        }
      },
      ...(browserRun ? { browserRun } : {}),
    })
  const browserHolds = (holds: Array<{ code: string }>): string[] => holds.map((hold) => hold.code).filter((code) => code.startsWith('browser-'))

  test('should hold a page change in an application with no browser configuration as uncovered', async () => {
    const { repo, base, head } = await change(false)
    const evidence = await evidenceOf(repo, base, head)
    expect(browserHolds(evidence.holds)).toEqual(['browser-uncovered'])
    expect(evidence.browser.uncovered).toEqual(['resources/js/pages/posts/Index.tsx'])
  })

  test('should hold on a failed case, an unread report, or an uncovered feature, and on nothing when every touched feature passes', async () => {
    const { repo, base, head } = await change(true)
    const passing = { cases: { passed: 3, failed: 0, skipped: 0, fixme: 0 }, passing: ['posts: GET /posts renders posts/Index'], uncovered: [] }
    const clean = await evidenceOf(repo, base, head, async () => passing)
    expect(browserHolds(clean.holds)).toEqual([])
    expect(clean.browser).toMatchObject({ configured: true, report: 'read', cases: passing.cases, uncovered: [] })

    expect(browserHolds((await evidenceOf(repo, base, head, async () => ({ ...passing, cases: { ...passing.cases, failed: 1 } }))).holds)).toEqual(['browser-failed'])
    expect(browserHolds((await evidenceOf(repo, base, head, async () => ({ ...passing, uncovered: ['posts'] }))).holds)).toEqual(['browser-uncovered'])
    // Behaviour specs count in the same aggregate and hold on their own failures and unread reports.
    const stale = await evidenceOf(repo, base, head, async () => ({ ...passing, behaviours: { cases: { passed: 1, failed: 1, skipped: 0, fixme: 0 }, failures: [{ title: 'comments > AC-comments-2', codes: ['REPLAY_STALE'] }] } }))
    expect(browserHolds(stale.holds)).toEqual(['browser-failed'])
    expect(stale.holds.find((hold) => hold.code === 'browser-failed')?.message).toContain('comments > AC-comments-2 (REPLAY_STALE)')
    expect(stale.browser.cases).toEqual({ passed: 4, failed: 1, skipped: 0, fixme: 0 })
    expect(stale.browser.behaviours).toEqual({ report: 'read', failures: [{ title: 'comments > AC-comments-2', codes: ['REPLAY_STALE'] }] })
    const noBehaviours = await evidenceOf(repo, base, head, async () => ({ ...passing, behaviours: { unavailable: 'the behaviour specs wrote no report.json (exit 2)' } }))
    expect(browserHolds(noBehaviours.holds)).toEqual(['browser-report-unavailable'])
    expect(noBehaviours.browser.cases).toEqual(passing.cases)
    expect(noBehaviours.browser.behaviours).toEqual({ report: 'unavailable', failures: [], reason: 'the behaviour specs wrote no report.json (exit 2)' })
    // The behaviour specs are judged whatever the Playwright specs showed.
    const both = await evidenceOf(repo, base, head, async () => ({ unavailable: 'the browser map is incomplete', behaviours: { cases: { passed: 0, failed: 1, skipped: 0, fixme: 0 }, failures: [{ title: 'comments > AC-comments-2', codes: ['REPLAY_STALE'] }] } }))
    expect(browserHolds(both.holds).sort()).toEqual(['browser-failed', 'browser-report-unavailable'])

    const unread = await evidenceOf(repo, base, head, async () => ({ unavailable: 'the browser specs wrote no spec-report.json (exit 1)' }))
    expect(browserHolds(unread.holds)).toEqual(['browser-report-unavailable'])
    expect(unread.browser).toMatchObject({ report: 'unavailable', reason: 'the browser specs wrote no spec-report.json (exit 1)' })
  })

  test('should run nothing under --no-audit and hold the page change', async () => {
    const { repo, base, head } = await change(true)
    let ran = false
    const evidence = await collectChangeEvidence({ cwd: repo, base, head, deps: false, audit: false, gate: async () => ({ cwd: repo, ok: true, changed: false, stages: [] }), browserRun: async () => { ran = true; return { unavailable: 'x' } } })
    expect(ran).toBe(false)
    expect(browserHolds(evidence.holds)).toEqual(['browser-evidence-unavailable'])
  })
})
