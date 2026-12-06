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
  const junit = (outcomes: Record<string, 'passed' | 'failed'>, title = 'behaves'): string =>
    `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="bun test"><testsuite name="t.test.ts" file="tests/comments.test.ts">${Object.entries(outcomes).map(([id, outcome]) => `<testcase name="[${id}] ${title}" file="tests/comments.test.ts">${outcome === 'failed' ? '<failure type="AssertionError" />' : ''}</testcase>`).join('')}</testsuite></testsuites>`

  interface Control {
    outcomes?: Record<string, 'passed' | 'failed'>
    exitCode?: number
    title?: string
  }

  /** A fake preparer and runner: at a commit each behaviour has `atCommit`; at the head (the control) every one passes unless `control` says. */
  function runner(head: string, atCommit: Record<string, 'passed' | 'failed'>, control: Control = {}, output = '') {
    const runs: string[] = []
    const prepared: string[] = []
    const prepare = async (sha: string) => {
      prepared.push(sha)
      return { dir: join(root, `prepared-${sha}`), dispose: async () => {} }
    }
    const run = async (dir: string, files: readonly string[]): Promise<RedRunTestRun> => {
      const atHead = dir.endsWith(head)
      runs.push(`${atHead ? 'head' : 'commit'}:${files.join(',')}`)
      if (!atHead) return { junit: junit(atCommit), output, exitCode: 1 }
      const passing = Object.fromEntries(Object.keys(atCommit).map((id) => [id, 'passed' as const]))
      return { junit: junit({ ...passing, ...control.outcomes }, control.title), output: '', exitCode: control.exitCode ?? 0 }
    }
    return { run, prepare, runs, prepared }
  }

  test('should reproduce a red run at the commit a test first appears in, with the head as the control', async () => {
    const { dir, commit } = await repo()
    const base = await commit('init', { 'README.md': '# app\n' })
    const red = await commit('test: comments (task/entity/model.comment/tests)', { 'tests/comments.test.ts': testFile(testCase('AC-comments-1'), testCase('AC-comments-2')) })
    const head = await commit('feat: comments (task/entity/model.comment/http)', { 'app/Http/Controllers/CommentController.ts': 'export class CommentController {}\n' })
    const fake = runner(head, { 'AC-comments-1': 'failed', 'AC-comments-2': 'passed' })

    const observed = await observeRedRuns(dir, { mergeBase: base, head, appPrefix: '' }, plan, ['AC-comments-1', 'AC-comments-2', 'AC-comments-4'], await changeCommits(dir, base, head), fake)
    expect(observed).toEqual([
      { id: 'AC-comments-1', state: 'reproduced', commit: red },
      { id: 'AC-comments-2', state: 'passed-before', commit: red, reason: 'its test passed at the commit it first appears in' },
      { id: 'AC-comments-4', state: 'unobserved', reason: 'no commit of the change has a test of it that requests its route' },
    ])
    // One run at the commit for both behaviours, one control in an export of the head.
    expect(fake.prepared).toEqual([red, head])
    expect(fake.runs).toEqual(['commit:tests/comments.test.ts', 'head:tests/comments.test.ts'])
  })

  test('should follow a behaviour that runs a console command by the console() call of its test', async () => {
    const scheduled = (id: string): Record<string, unknown> => ({ id, description: 'Lists the scheduled posts.', kind: 'success', actor: 'ops', command: 'command.postsScheduled', given: ['two scheduled posts'], expect: { exitCode: 0 } })
    const commands = PlanSchema.parse({
      ...loadApprovedCommentsPlan(),
      planVersion: 4,
      commands: [{ id: 'command.postsScheduled', command: 'guren make:command PostsScheduled --command posts:scheduled', reason: 'ops list them' }],
      tasks: [...(loadApprovedCommentsPlan().tasks as unknown[]), { id: 'task.scheduled', entity: 'Scheduled posts', summary: 'List them.', covers: [], acceptance: [scheduled('AC-scheduled-1'), scheduled('AC-scheduled-2')] }],
    })
    const runs = (id: string, name: string): string => `test('[${id}] behaves', () => {\n  void ((app: TestApp, kernel: never) => app.console(kernel, '${name}'))\n})\n`
    const { dir, commit } = await repo()
    const base = await commit('init', { 'README.md': '# app\n' })
    const red = await commit('test: scheduled (task/story/task.scheduled/tests)', { 'tests/comments.test.ts': testFile(runs('AC-scheduled-1', 'posts:scheduled'), runs('AC-scheduled-2', 'posts:due')) })
    const head = await commit('feat: scheduled (task/story/task.scheduled/commands)', { 'app/Console/Commands/PostsScheduledCommand.ts': 'export class PostsScheduledCommand {}\n' })
    const fake = runner(head, { 'AC-scheduled-1': 'failed' })

    expect(await observeRedRuns(dir, { mergeBase: base, head, appPrefix: '' }, commands, ['AC-scheduled-1', 'AC-scheduled-2'], await changeCommits(dir, base, head), fake)).toEqual([
      { id: 'AC-scheduled-1', state: 'reproduced', commit: red },
      { id: 'AC-scheduled-2', state: 'unobserved', reason: 'no commit of the change has a test of it that runs its console command' },
    ])
  })

  test('should read a behaviour already tested at the merge base as landed, and one marked alreadyHolds as exempt', async () => {
    const { dir, commit } = await repo()
    const base = await commit('init', { 'tests/comments.test.ts': testFile(testCase('AC-comments-1')) })
    const head = await commit('feat: comments (task/entity/model.comment/http)', { 'app/Http/Controllers/CommentController.ts': 'export class CommentController {}\n' })
    const holding = PlanSchema.parse({ ...loadApprovedCommentsPlan(), tasks: (loadApprovedCommentsPlan().tasks as Array<{ acceptance: Array<Record<string, unknown>> }>).map((task) => ({ ...task, acceptance: task.acceptance.map((behaviour) => (behaviour.id === 'AC-comments-2' ? { ...behaviour, alreadyHolds: true } : behaviour)) })) })
    const fake = runner(head, {})
    const commits = await changeCommits(dir, base, head)

    expect(await observeRedRuns(dir, { mergeBase: base, head, appPrefix: '' }, holding, ['AC-comments-1', 'AC-comments-2'], commits, { ...fake, basePlan: holding }))
      .toEqual([{ id: 'AC-comments-1', state: 'landed' }, { id: 'AC-comments-2', state: 'exempt' }])
    expect(fake.runs).toEqual([])
    // A behaviour the base plan states otherwise is not what the base's test was written for: it is read from the
    // change's first commit, which here holds source beside it.
    const changed = PlanSchema.parse({ ...loadApprovedCommentsPlan(), tasks: (loadApprovedCommentsPlan().tasks as Array<{ acceptance: Array<Record<string, unknown>> }>).map((task) => ({ ...task, acceptance: task.acceptance.map((behaviour) => (behaviour.id === 'AC-comments-1' ? { ...behaviour, expect: { status: 201 } } : behaviour)) })) })
    expect(await observeRedRuns(dir, { mergeBase: base, head, appPrefix: '' }, plan, ['AC-comments-1'], commits, { ...fake, basePlan: changed }))
      .toEqual([{ id: 'AC-comments-1', state: 'unobserved', commit: head, reason: 'the commit its test first appears in also holds source, so the test never ran without its implementation' }])
  })

  test('should not read a behaviour as landed when the change rewrites its test', async () => {
    const { dir, commit } = await repo()
    const base = await commit('init', { 'tests/comments.test.ts': testFile(testCase('AC-comments-1')) })
    const rewritten = await commit('test: tighten (task/entity/model.comment/tests)', { 'tests/comments.test.ts': testFile(testCase('AC-comments-1', '\n  void 2')) })
    const head = await commit('docs: note', { 'README.md': '# app\n' })

    expect(await observeRedRuns(dir, { mergeBase: base, head, appPrefix: '' }, plan, ['AC-comments-1'], await changeCommits(dir, base, head), { ...runner(head, { 'AC-comments-1': 'failed' }), basePlan: plan }))
      .toEqual([{ id: 'AC-comments-1', state: 'reproduced', commit: rewritten }])
  })

  test('should leave unobserved a test edited after it appears, one beside its implementation, one that did not load, and one failing at the head', async () => {
    const { dir, commit } = await repo()
    const base = await commit('init', { 'README.md': '# app\n' })
    const edited = await commit('test: one (task/entity/model.comment/tests)', { 'tests/comments.test.ts': testFile(testCase('AC-comments-1')) })
    const squashed = await commit('feat: two', { 'tests/destroy.test.ts': testFile(testCase('AC-comments-4')), 'app/Policies/CommentPolicy.ts': 'export class CommentPolicy {}\n' })
    const head = await commit('feat: three', { 'tests/comments.test.ts': testFile(testCase('AC-comments-1', '\n  void 1')) })
    const commits = await changeCommits(dir, base, head)

    expect(await observeRedRuns(dir, { mergeBase: base, head, appPrefix: '' }, plan, ['AC-comments-1', 'AC-comments-4'], commits, runner(head, {}))).toEqual([
      { id: 'AC-comments-1', state: 'unobserved', commit: edited, reason: 'its test, or what its file holds beside its cases, was edited after the commit it first appears in' },
      { id: 'AC-comments-4', state: 'unobserved', commit: squashed, reason: 'the commit its test first appears in also holds source, so the test never ran without its implementation' },
    ])

    const { dir: other, commit: next } = await repo()
    const start = await next('init', { 'README.md': '# app\n' })
    const red = await next('test: (task/entity/model.comment/tests)', { 'tests/comments.test.ts': testFile(testCase('AC-comments-1')) })
    const end = await next('feat: (task/entity/model.comment/http)', { 'app/Http/Controllers/CommentController.ts': 'export class CommentController {}\n' })
    const range = { mergeBase: start, head: end, appPrefix: '' }
    const otherCommits = await changeCommits(other, start, end)
    expect(await observeRedRuns(other, range, plan, ['AC-comments-1'], otherCommits, runner(end, { 'AC-comments-1': 'failed' }, {}, "error: Cannot find module '@/app/Models/Comment'\n")))
      .toEqual([{ id: 'AC-comments-1', state: 'unobserved', commit: red, reason: 'its test file did not load, so its cases failed without reaching the route' }])
    expect(await observeRedRuns(other, range, plan, ['AC-comments-1'], otherCommits, runner(end, { 'AC-comments-1': 'failed' }, { outcomes: { 'AC-comments-1': 'failed' } })))
      .toEqual([{ id: 'AC-comments-1', state: 'unobserved', commit: red, reason: 'its test does not pass at the head' }])
    expect(await observeRedRuns(other, range, plan, ['AC-comments-1'], otherCommits, runner(end, { 'AC-comments-1': 'failed' }, { exitCode: 1 })))
      .toEqual([{ id: 'AC-comments-1', state: 'unobserved', commit: red, reason: 'its test run at the head exited 1: a test file failed to load, a hook threw, or another case failed' }])
    expect(await observeRedRuns(other, range, plan, ['AC-comments-1'], otherCommits, runner(end, { 'AC-comments-1': 'failed' }, { title: 'another case' })))
      .toEqual([{ id: 'AC-comments-1', state: 'unobserved', commit: red, reason: 'the cases that ran at the head are not the ones that failed at the commit its test first appears in' }])
    const unprepared = { ...runner(end, {}), prepare: async () => ({ unavailable: 'no node_modules is installed here; run bun install' }) }
    expect(await observeRedRuns(other, range, plan, ['AC-comments-1'], otherCommits, unprepared))
      .toEqual([{ id: 'AC-comments-1', state: 'unobserved', commit: red, reason: 'its commit could not be prepared: no node_modules is installed here; run bun install' }])
  })
})
