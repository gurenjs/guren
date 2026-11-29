import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { changeBehaviours, changeCommits, changeTasks, observeRedRuns, type RedRunTestRun } from '../src/change/red-runs'
import { PlanSchema } from '../src/plan/schema'
import type { PlanTaskDerivation } from '../src/plan/tasks'
import { createTempRoot } from './helpers'
import { loadApprovedCommentsPlan, requestsRoute, TEST_APP_TYPE_IMPORT } from './plan-fixture'

const step = (id: string, acceptanceIds: string[] = []) => ({ id, kind: 'tests' as const, elementIds: [], generates: [], acceptanceIds, verify: [] })
const DERIVATION = {
  tasks: [
    { id: 'task/entity/model.post', title: { kind: 'foundation' }, intentIds: [], dependsOn: [], steps: [step('task/entity/model.post/tests', ['AC-posts-1'])] },
    { id: 'task/entity/model.comment', title: { kind: 'foundation' }, intentIds: [], dependsOn: [], steps: [step('task/entity/model.comment/tests', ['AC-comments-1']), step('task/entity/model.comment/http', ['AC-comments-1', 'AC-comments-2'])] },
  ],
  notes: [],
} as unknown as PlanTaskDerivation

describe('changeTasks', () => {
  test('should name the tasks whose step ids a commit message names, in the derivation order', () => {
    const commits = [{ sha: 'a', message: 'test: skeletons (task/entity/model.comment/tests).\n' }, { sha: 'b', message: 'feat: the post page' }]
    expect(changeTasks(DERIVATION, commits)).toEqual(['task/entity/model.comment'])
    expect(changeBehaviours(DERIVATION, ['task/entity/model.comment'])).toEqual(['AC-comments-1', 'AC-comments-2'])
    // A step id inside a longer word is not named.
    expect(changeTasks(DERIVATION, [{ sha: 'c', message: 'see task/entity/model.comment/tests-old' }])).toEqual([])
  })
})

describe('observeRedRuns (RFC 0040 §4)', () => {
  let root: string
  const plan = PlanSchema.parse(loadApprovedCommentsPlan())

  beforeAll(async () => {
    root = await createTempRoot('guren-red-runs-')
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

  let repos = 0
  async function repo(): Promise<{ dir: string; commit: (message: string, files: Record<string, string>) => Promise<string> }> {
    const dir = join(root, `repo-${repos++}`)
    await mkdir(dir, { recursive: true })
    await git(dir, ['init', '--initial-branch=main'])
    await git(dir, ['config', 'user.email', 'test@example.com'])
    await git(dir, ['config', 'user.name', 'Test'])
    const commit = async (message: string, files: Record<string, string>): Promise<string> => {
      for (const [path, content] of Object.entries(files)) {
        await mkdir(dirname(join(dir, path)), { recursive: true })
        await writeFile(join(dir, path), content, 'utf8')
      }
      await git(dir, ['add', '-A'])
      await git(dir, ['commit', '--allow-empty', '-m', message])
      return git(dir, ['rev-parse', 'HEAD'])
    }
    return { dir, commit }
  }

  const testCase = (id: string, extra = ''): string => `test('[${id}] behaves', () => {\n  ${requestsRoute(id)}${extra}\n})\n`
  const testFile = (...cases: string[]): string => `${TEST_APP_TYPE_IMPORT}import { test } from 'bun:test'\n\n${cases.join('\n')}`
  const junit = (outcomes: Record<string, 'passed' | 'failed'>): string =>
    `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="bun test"><testsuite name="t.test.ts" file="tests/comments.test.ts">${Object.entries(outcomes).map(([id, outcome]) => `<testcase name="[${id}] behaves" file="tests/comments.test.ts">${outcome === 'failed' ? '<failure type="AssertionError" />' : ''}</testcase>`).join('')}</testsuite></testsuites>`

  /** A fake runner: at the prepared commit each behaviour has `atCommit`, at the head every one passes unless `atHead` says. */
  function runner(atCommit: Record<string, 'passed' | 'failed'>, atHead: Record<string, 'passed' | 'failed'> = {}, output = '') {
    const runs: string[] = []
    const run = async (dir: string, files: readonly string[]): Promise<RedRunTestRun> => {
      runs.push(`${dir.endsWith('prepared') ? 'commit' : 'head'}:${files.join(',')}`)
      if (dir.endsWith('prepared')) return { junit: junit(atCommit), output }
      return { junit: junit({ ...Object.fromEntries(Object.keys(atCommit).map((id) => [id, 'passed' as const])), ...atHead }), output: '' }
    }
    const prepared: string[] = []
    const prepare = async (sha: string) => {
      prepared.push(sha)
      return { dir: join(root, 'prepared'), dispose: async () => {} }
    }
    return { run, prepare, runs, prepared }
  }

  test('should reproduce a red run at the commit a test first appears in, with the head as the control', async () => {
    const { dir, commit } = await repo()
    const base = await commit('init', { 'README.md': '# app\n' })
    const red = await commit('test: comments (task/entity/model.comment/tests)', { 'tests/comments.test.ts': testFile(testCase('AC-comments-1'), testCase('AC-comments-2')) })
    const head = await commit('feat: comments (task/entity/model.comment/http)', { 'app/Http/Controllers/CommentController.ts': 'export class CommentController {}\n' })
    const fake = runner({ 'AC-comments-1': 'failed', 'AC-comments-2': 'passed' })

    const observed = await observeRedRuns(dir, { mergeBase: base, head, appPrefix: '' }, plan, ['AC-comments-1', 'AC-comments-2', 'AC-comments-4'], await changeCommits(dir, base, head), fake)
    expect(observed).toEqual([
      { id: 'AC-comments-1', state: 'reproduced', commit: red },
      { id: 'AC-comments-2', state: 'passed-before', commit: red, reason: 'its test passed at the commit it first appears in' },
      { id: 'AC-comments-4', state: 'unobserved', reason: 'no commit of the change has a test of it that requests its route' },
    ])
    // One run at the commit for both behaviours, one control at the head.
    expect(fake.prepared).toEqual([red])
    expect(fake.runs).toEqual(['commit:tests/comments.test.ts', 'head:tests/comments.test.ts'])
  })

  test('should read a behaviour already tested at the merge base as landed, and one marked alreadyHolds as exempt', async () => {
    const { dir, commit } = await repo()
    const base = await commit('init', { 'tests/comments.test.ts': testFile(testCase('AC-comments-1')) })
    const head = await commit('feat: comments (task/entity/model.comment/http)', { 'app/Http/Controllers/CommentController.ts': 'export class CommentController {}\n' })
    const holding = PlanSchema.parse({ ...loadApprovedCommentsPlan(), tasks: (loadApprovedCommentsPlan().tasks as Array<{ acceptance: Array<Record<string, unknown>> }>).map((task) => ({ ...task, acceptance: task.acceptance.map((behaviour) => (behaviour.id === 'AC-comments-2' ? { ...behaviour, alreadyHolds: true } : behaviour)) })) })
    const fake = runner({})

    expect(await observeRedRuns(dir, { mergeBase: base, head, appPrefix: '' }, holding, ['AC-comments-1', 'AC-comments-2'], await changeCommits(dir, base, head), fake))
      .toEqual([{ id: 'AC-comments-1', state: 'landed' }, { id: 'AC-comments-2', state: 'exempt' }])
    expect(fake.runs).toEqual([])
  })

  test('should leave unobserved a test edited after it appears, one beside its implementation, one that did not load, and one failing at the head', async () => {
    const { dir, commit } = await repo()
    const base = await commit('init', { 'README.md': '# app\n' })
    const edited = await commit('test: one (task/entity/model.comment/tests)', { 'tests/comments.test.ts': testFile(testCase('AC-comments-1')) })
    const squashed = await commit('feat: two', { 'tests/destroy.test.ts': testFile(testCase('AC-comments-4')), 'app/Policies/CommentPolicy.ts': 'export class CommentPolicy {}\n' })
    const head = await commit('feat: three', { 'tests/comments.test.ts': testFile(testCase('AC-comments-1', '\n  void 1')) })
    const commits = await changeCommits(dir, base, head)

    expect(await observeRedRuns(dir, { mergeBase: base, head, appPrefix: '' }, plan, ['AC-comments-1', 'AC-comments-4'], commits, runner({}))).toEqual([
      { id: 'AC-comments-1', state: 'unobserved', commit: edited, reason: 'its test was edited after the commit it first appears in' },
      { id: 'AC-comments-4', state: 'unobserved', commit: squashed, reason: 'the commit its test first appears in also holds source, so the test never ran without its implementation' },
    ])

    const { dir: other, commit: next } = await repo()
    const start = await next('init', { 'README.md': '# app\n' })
    const red = await next('test: (task/entity/model.comment/tests)', { 'tests/comments.test.ts': testFile(testCase('AC-comments-1')) })
    const end = await next('feat: (task/entity/model.comment/http)', { 'app/Http/Controllers/CommentController.ts': 'export class CommentController {}\n' })
    const range = { mergeBase: start, head: end, appPrefix: '' }
    const otherCommits = await changeCommits(other, start, end)
    expect(await observeRedRuns(other, range, plan, ['AC-comments-1'], otherCommits, runner({ 'AC-comments-1': 'failed' }, {}, "error: Cannot find module '@/app/Models/Comment'\n")))
      .toEqual([{ id: 'AC-comments-1', state: 'unobserved', commit: red, reason: 'its test file did not load, so its cases failed without reaching the route' }])
    expect(await observeRedRuns(other, range, plan, ['AC-comments-1'], otherCommits, runner({ 'AC-comments-1': 'failed' }, { 'AC-comments-1': 'failed' })))
      .toEqual([{ id: 'AC-comments-1', state: 'unobserved', commit: red, reason: 'its test does not pass at the head' }])
    const unprepared = { ...runner({}), prepare: async () => ({ unavailable: 'no node_modules is installed here; run bun install' }) }
    expect(await observeRedRuns(other, range, plan, ['AC-comments-1'], otherCommits, unprepared))
      .toEqual([{ id: 'AC-comments-1', state: 'unobserved', commit: red, reason: 'its commit could not be prepared: no node_modules is installed here; run bun install' }])
  })
})
