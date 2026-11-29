/**
 * Red runs observed from a change's own commits (RFC 0040 §4): a fresh clone carries none, so for each behaviour of
 * the tasks the change contains the evidence finds the commit its test first appears in, runs that test there, and
 * runs it again at the head as the control. A run that could not show the test failing for the right reason is
 * `unobserved`, never `reproduced`.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import type { CallExpression } from '@babel/types'

import { canonicalSyntax, walk } from '../ast-walk'
import { cliEntry } from '../cli-entry'
import { TEST_FILE_PATTERN } from '../discovery'
import { ParseCache, parseSourceFile } from '../parse-cache'
import { acceptanceStatus, alreadyHoldingIds, bracketedTokens, planAcceptanceIds, SKELETON_BOOT_FAILED } from '../plan/acceptance-status'
import { judgeBehaviourRequests } from '../plan/behaviour-requests'
import type { Plan, PlanDraft } from '../plan/schema'
import type { PlanTaskDerivation } from '../plan/tasks'
import { bunExecutable, runCaptured } from '../subprocess'
import { scanTestCaseRequests } from '../test-requests'
import type { ResolvedChange } from './resolve'
import { exportBlobs, exportRevisions } from './revision-audit'

const execute = promisify(execFile)

const OUTPUT_LIMIT = 64 * 1024 * 1024
const CODEGEN_TIMEOUT_MS = 60_000
const TEST_TIMEOUT_MS = 180_000

export type RedRunState = 'reproduced' | 'landed' | 'exempt' | 'unobserved' | 'passed-before'

export interface RedRunObservation {
  id: string
  state: RedRunState
  /** The commit the test first appears in, where it was run. */
  commit?: string
  /** Why a run is `unobserved` or `passed-before`. */
  reason?: string
}

export interface ChangeCommit {
  sha: string
  message: string
}

export interface RedRunTestRun {
  /** The junit report, absent when none was written. */
  junit?: string
  output: string
  timedOut?: true
}

export interface RedRunOptions {
  /** A commit exported with its install and `codegen` run in it. Defaults to `exportRevisions()`, installing from its own lockfile where it differs. */
  prepare?: (sha: string) => Promise<{ dir: string; dispose: () => Promise<void> } | { unavailable: string }>
  /** `bun test` on app-relative files in `dir`. */
  run?: (dir: string, files: readonly string[]) => Promise<RedRunTestRun>
}

type ObservedPlan = Pick<Plan | PlanDraft, 'tasks' | 'routes'>

const git = (cwd: string, args: string[]): Promise<string | undefined> =>
  execute('git', args, { cwd, maxBuffer: OUTPUT_LIMIT }).then((result) => result.stdout, () => undefined)

/** The commits of the change, oldest first, along the head's first parents: a merge of the base branch brings none of its own. */
export async function changeCommits(cwd: string, mergeBase: string, head: string): Promise<ChangeCommit[]> {
  const listing = await git(cwd, ['log', '--first-parent', '--reverse', '--format=%H%x00%B%x1e', `${mergeBase}..${head}`])
  if (listing === undefined) throw new Error(`git could not list the commits between ${mergeBase.slice(0, 12)} and ${head.slice(0, 12)}`)
  return listing.split('\x1e').map((entry) => entry.replace(/^\n/u, '')).filter((entry) => entry.includes('\0')).map((entry) => {
    const at = entry.indexOf('\0')
    return { sha: entry.slice(0, at), message: entry.slice(at + 1) }
  })
}

/** The words of a commit message with the punctuation around them taken off: how a message names a step id (`plan-implement`). */
function messageWords(message: string): Set<string> {
  return new Set(message.split(/\s+/u).map((word) => word.replace(/^[(["'`]+/u, '').replace(/[)\]"'`.,;:!?]+$/u, '')).filter((word) => word.length > 0))
}

/** The tasks of `derivation`, in its order, that a commit of the change names a step of. */
export function changeTasks(derivation: PlanTaskDerivation, commits: readonly ChangeCommit[]): string[] {
  const named = new Set(commits.flatMap((commit) => [...messageWords(commit.message)]))
  return derivation.tasks.filter((task) => task.steps.some((step) => named.has(step.id))).map((task) => task.id)
}

/** The behaviours of those tasks, by the steps that judge them, in task order. */
export function changeBehaviours(derivation: PlanTaskDerivation, tasks: readonly string[]): string[] {
  const wanted = new Set(tasks)
  return [...new Set(derivation.tasks.filter((task) => wanted.has(task.id)).flatMap((task) => task.steps.flatMap((step) => step.acceptanceIds)))]
}

// A commit holding source beside its test was squashed: the test never ran without its implementation.
const IMPLEMENTATION = /^(?:modules\/[^/]+\/)?(?:app|routes|src|config|db|resources)\//u
// What says a test file did not load: the case failed without reaching its route.
const LOAD_FAILURE = new RegExp(`^error: (?:Cannot find (?:module|package)|Could not resolve|${SKELETON_BOOT_FAILED.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')})`, 'mu')

interface Revision {
  sha: string
  files: string[]
}

/** Every `test`, `it` or `describe` whose literal title carries `[id]`, as syntax, per file. */
function caseText(sources: ReadonlyMap<string, string>, id: string): string {
  const cases: string[] = []
  for (const [file, source] of [...sources].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const ast = parseSourceFile(source, file)
    if (!ast) return `unparsed:${file}`
    walk(ast.program, (visited) => {
      if (visited.type !== 'CallExpression') return
      const node = visited as unknown as CallExpression
      const callee = node.callee
      const base = callee.type === 'MemberExpression' ? callee.object : callee
      if (base.type !== 'Identifier' || !['test', 'it', 'describe'].includes(base.name)) return
      const title = node.arguments[0]
      const text = title?.type === 'StringLiteral' ? title.value : title?.type === 'TemplateLiteral' && title.expressions.length === 0 ? title.quasis.map((quasi) => quasi.value.cooked ?? '').join('') : undefined
      if (text !== undefined && bracketedTokens(text).includes(id)) cases.push(`${file}\0${canonicalSyntax(node)}`)
    })
  }
  return cases.join('\n')
}

/**
 * Each behaviour's red run among `ids`: `exempt` when marked `alreadyHolds`, `landed` when a case titled with it
 * requests its route at the merge base, else run at the first commit of the change where such a case exists and at the
 * head. `cwd` is the head's checkout, where the control runs.
 */
export async function observeRedRuns(
  cwd: string,
  change: Pick<ResolvedChange, 'mergeBase' | 'head' | 'appPrefix'>,
  plan: ObservedPlan,
  ids: readonly string[],
  commits: readonly ChangeCommit[],
  options: RedRunOptions = {},
): Promise<RedRunObservation[]> {
  const root = (await git(cwd, ['rev-parse', '--show-toplevel']))?.trim()
  if (root === undefined) return ids.map((id) => ({ id, state: 'unobserved', reason: 'git could not name the repository root' }))
  const prepare = options.prepare ?? ((sha: string) => prepareCommit(cwd, change.appPrefix, sha))
  const run = options.run ?? runTests
  const holding = alreadyHoldingIds(plan as Pick<Plan, 'tasks'>)
  const declared = planAcceptanceIds(plan as Pick<Plan, 'tasks'>)
  const scratch = await mkdtemp(join(tmpdir(), 'guren-red-runs-'))
  let exports = 0

  /** The app's test files at `sha` carrying `[id]` literally, app-relative. */
  const carriers = async (sha: string, id: string): Promise<string[]> => {
    const listing = await git(root, ['grep', '-l', '-z', '-F', '-e', `[${id}]`, sha, '--', change.appPrefix || '.'])
    return (listing ?? '').split('\0').filter((entry) => entry.length > 0).map((entry) => entry.slice(sha.length + 1))
      .filter((path) => path.startsWith(change.appPrefix) && !path.includes('node_modules/')).map((path) => path.slice(change.appPrefix.length))
      .filter((path) => TEST_FILE_PATTERN.test(path)).sort()
  }
  /** Those files at `sha`, written under the scratch directory at their own paths. */
  const materialize = async (sha: string, files: readonly string[]): Promise<string> => {
    const tree = join(scratch, String(exports++))
    const wanted = new Set(files.map((file) => `${change.appPrefix}${file}`))
    const refused = await exportBlobs(root, sha, tree, change.appPrefix, (path) => wanted.has(path))
    if (refused) throw new Error(refused)
    return join(tree, change.appPrefix)
  }
  const requestsRoute = async (sha: string, id: string, files: string[]): Promise<boolean> => {
    const dir = await materialize(sha, files)
    const scan = await scanTestCaseRequests(dir, files.map((file) => join(dir, file)), new ParseCache(), (token) => token === id)
    const findings = judgeBehaviourRequests(plan, [id], scan, new Map([[id, files]]))
    return findings.misses.length === 0 && findings.unreadable.length === 0
  }
  const sourcesAt = async (sha: string, files: readonly string[]): Promise<Map<string, string>> =>
    new Map(await Promise.all(files.map(async (file) => [file, (await git(root, ['show', `${sha}:${change.appPrefix}${file}`])) ?? ''] as const)))

  const observations = new Map<string, RedRunObservation>()
  const unobserved = (id: string, reason: string, commit?: string): void => { observations.set(id, { id, state: 'unobserved', ...(commit ? { commit } : {}), reason }) }
  const toRun = new Map<string, { revision: Revision; ids: string[] }>()
  try {
    for (const id of ids) {
      if (holding.has(id)) {
        observations.set(id, { id, state: 'exempt' })
        continue
      }
      const atBase = await carriers(change.mergeBase, id)
      if (atBase.length > 0 && await requestsRoute(change.mergeBase, id, atBase)) {
        observations.set(id, { id, state: 'landed' })
        continue
      }
      let first: Revision | undefined
      for (const commit of commits) {
        const files = await carriers(commit.sha, id)
        if (files.length > 0 && await requestsRoute(commit.sha, id, files)) {
          first = { sha: commit.sha, files }
          break
        }
      }
      if (!first) {
        unobserved(id, 'no commit of the change has a test of it that requests its route')
        continue
      }
      const atHead = await carriers(change.head, id)
      if (caseText(await sourcesAt(first.sha, first.files), id) !== caseText(await sourcesAt(change.head, atHead), id)) {
        unobserved(id, 'its test was edited after the commit it first appears in', first.sha)
        continue
      }
      const touched = ((await git(root, ['diff', '--name-only', '-z', `${first.sha}^`, first.sha])) ?? '').split('\0')
        .filter((path) => path.startsWith(change.appPrefix)).map((path) => path.slice(change.appPrefix.length))
      if (touched.some((path) => IMPLEMENTATION.test(path) && !TEST_FILE_PATTERN.test(path))) {
        unobserved(id, 'the commit its test first appears in also holds source, so the test never ran without its implementation', first.sha)
        continue
      }
      const key = `${first.sha}\0${first.files.join('\0')}`
      const entry = toRun.get(key) ?? { revision: first, ids: [] }
      entry.ids.push(id)
      toRun.set(key, entry)
    }

    const failedFirst: Array<{ id: string; revision: Revision }> = []
    for (const { revision, ids: group } of toRun.values()) {
      const prepared = await prepare(revision.sha)
      if ('unavailable' in prepared) {
        for (const id of group) unobserved(id, `its commit could not be prepared: ${prepared.unavailable}`, revision.sha)
        continue
      }
      try {
        const outcome = outcomes(await run(prepared.dir, revision.files), declared)
        for (const id of group) {
          const seen = outcome instanceof Map ? outcome.get(id) : undefined
          if (!(outcome instanceof Map)) unobserved(id, outcome.unavailable, revision.sha)
          else if (seen === undefined) unobserved(id, 'no case of it ran at the commit its test first appears in', revision.sha)
          else if (seen.every((result) => result === 'passed')) observations.set(id, { id, state: 'passed-before', commit: revision.sha, reason: 'its test passed at the commit it first appears in' })
          else if (seen.every((result) => result === 'failed')) failedFirst.push({ id, revision })
          else unobserved(id, 'its cases did not all fail at the commit its test first appears in', revision.sha)
        }
      } finally {
        await prepared.dispose()
      }
    }

    const controls = new Map<string, CaseOutcomes>()
    for (const { id, revision } of failedFirst) {
      const files = await carriers(change.head, id)
      const key = files.join('\0')
      if (!controls.has(key)) controls.set(key, outcomes(await run(cwd, files), declared))
      const control = controls.get(key)!
      if (!(control instanceof Map)) unobserved(id, `at the head, ${control.unavailable}`, revision.sha)
      else if (control.get(id)?.every((result) => result === 'passed')) observations.set(id, { id, state: 'reproduced', commit: revision.sha })
      else unobserved(id, 'its test does not pass at the head', revision.sha)
    }
  } catch (error) {
    for (const id of ids) if (!observations.has(id)) unobserved(id, `the change's commits could not be read: ${(error as Error).message.split('\n')[0]}`)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
  return ids.map((id) => observations.get(id)!)
}

/** Each declared id's case outcomes in one run, or why the run shows nothing: a file that did not load shows no red run. */
type CaseOutcomes = Map<string, Array<'passed' | 'failed' | 'skipped'>> | { unavailable: string }

function outcomes(result: RedRunTestRun, declared: readonly string[]): CaseOutcomes {
  if (result.timedOut) return { unavailable: 'its test did not finish' }
  if (LOAD_FAILURE.test(result.output)) return { unavailable: 'its test file did not load, so its cases failed without reaching the route' }
  const report = acceptanceStatus(result.junit, declared)
  if (report.state === 'blocked') return { unavailable: report.reason }
  const behaviours = report.state === 'judged' ? report.behaviours : report.observed
  return new Map(behaviours.filter((behaviour) => behaviour.cases.length > 0).map((behaviour) => [behaviour.id, behaviour.cases.map((entry) => entry.outcome)]))
}

async function prepareCommit(cwd: string, appPrefix: string, sha: string): Promise<{ dir: string; dispose: () => Promise<void> } | { unavailable: string }> {
  const exported = await exportRevisions(cwd, appPrefix, { commit: sha }, 'prepared', { otherLockfile: 'frozen' })
  if ('unavailable' in exported) return exported
  const dir = exported.trees.commit
  // A test importing `.guren/` does not load without it; a codegen that fails shows as a test that does not load.
  await execute(process.execPath, [cliEntry(), 'codegen', '--app', dir], { cwd: dir, timeout: CODEGEN_TIMEOUT_MS, maxBuffer: OUTPUT_LIMIT }).catch(() => undefined)
  return { dir, dispose: exported.dispose }
}

async function runTests(dir: string, files: readonly string[]): Promise<RedRunTestRun> {
  const outfile = join(tmpdir(), `guren-red-run-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.xml`)
  try {
    // A bare argument is a filter Bun matches against paths; `./` makes it the file.
    const result = await runCaptured([bunExecutable(), 'test', ...files.map((file) => `./${file}`), '--reporter=junit', `--reporter-outfile=${outfile}`], dir, { timeoutMs: TEST_TIMEOUT_MS })
    const junit = await readFile(outfile, 'utf8').catch(() => undefined)
    return { ...(junit === undefined ? {} : { junit }), output: `${result.stdout}\n${result.stderr}`, ...(result.timedOut ? { timedOut: true as const } : {}) }
  } finally {
    await rm(outfile, { force: true })
  }
}
