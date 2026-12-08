/**
 * Red runs observed from a change's own commits (RFC 0040 §4): a fresh clone carries none, so for each behaviour of
 * the tasks the change contains the evidence finds the commit its test first appears in, runs that test there, and
 * runs it again in an export of the head as the control. A run that could not show the same cases failing there and
 * passing at the head, for the right reason, is `unobserved`, never `reproduced`.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import type { CallExpression, Node, Statement } from '@babel/types'

import { canonicalSyntax, walk } from '../ast-walk'
import { cliEntry } from '../cli-entry'
import { isBuildOutputPath, NON_SOURCE_DIR_NAMES, TEST_FILE_PATTERN } from '../discovery'
import { ParseCache, parseSourceFile } from '../parse-cache'
import { acceptanceStatus, alreadyHoldingIds, bracketedTokens, planAcceptanceIds, SKELETON_BOOT_FAILED } from '../plan/acceptance-status'
import { behaviourRequestsHold, judgeBehaviourRequests } from '../plan/behaviour-requests'
import type { Plan, PlanDraft } from '../plan/schema'
import type { PlanTaskDerivation } from '../plan/tasks'
import { behaviourShape } from '../plan/verification'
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
  exitCode: number
  timedOut?: true
}

export interface RedRunOptions {
  /** The plan at the merge base: a behaviour is `landed` only where it states the same behaviour there. */
  basePlan?: ObservedPlan
  /** A commit exported with its install and `codegen` run in it. Defaults to `exportRevisions()`, installing from its own lockfile where it differs. */
  prepare?: (sha: string) => Promise<{ dir: string; dispose: () => Promise<void> } | { unavailable: string }>
  /** `bun test` on app-relative files in `dir`, as `plan:verify` runs it. */
  run?: (dir: string, files: readonly string[]) => Promise<RedRunTestRun>
}

type ObservedPlan = PlanDraft | Plan

const git = (cwd: string, args: string[]): Promise<string | undefined> =>
  execute('git', args, { cwd, maxBuffer: OUTPUT_LIMIT }).then((result) => result.stdout, () => undefined)

/**
 * The commits of the change, oldest first: every commit the head has and the base branch does not, merges aside, so
 * a side branch merged into the change keeps its commits and a merge of the base branch brings none.
 */
export async function changeCommits(cwd: string, base: string, head: string): Promise<ChangeCommit[]> {
  const listing = await git(cwd, ['log', '--no-merges', '--topo-order', '--reverse', '--format=%H%x00%B%x1e', `${base}..${head}`])
  if (listing === undefined) throw new Error(`git could not list the commits between ${base.slice(0, 12)} and ${head.slice(0, 12)}`)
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

/** A test file `plan:verify` would select: the suffix `discoverTestFiles()` reads, in no dot or non-source directory. */
function isDiscoveredTest(path: string): boolean {
  const segments = path.split('/')
  return TEST_FILE_PATTERN.test(path) && !isBuildOutputPath(path) && segments.every((segment, index) => !segment.startsWith('.') && (index === segments.length - 1 || !NON_SOURCE_DIR_NAMES.has(segment)))
}

// A commit holding source beside its test was squashed: the test never ran without its implementation.
const IMPLEMENTATION = /^(?:modules\/[^/]+\/)?(?:app|routes|src|config|db|resources)\//u
// What says a test file did not load: the case failed without reaching its route.
const LOAD_FAILURE = new RegExp(`^error: (?:Cannot find (?:module|package)|Could not resolve|${SKELETON_BOOT_FAILED.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')})`, 'mu')

const TEST_CALLEES = new Set(['test', 'it', 'describe'])

/** The local names a file binds `test`, `it` and `describe` of `bun:test` to, the globals among them. */
function testNames(statements: readonly Statement[]): Set<string> {
  const names = new Set(TEST_CALLEES)
  for (const statement of statements) {
    if (statement.type !== 'ImportDeclaration' || statement.source.value !== 'bun:test') continue
    for (const specifier of statement.specifiers) {
      const imported = specifier.type === 'ImportSpecifier' ? (specifier.imported.type === 'Identifier' ? specifier.imported.name : specifier.imported.value) : undefined
      if (imported !== undefined && TEST_CALLEES.has(imported)) names.add(specifier.local.name)
    }
  }
  return names
}

/** The literal title of a test call (`test(...)`, `test.only(...)`, `test.each(rows)(...)`): `null` when not literal, `undefined` when no test call. */
function testTitle(node: CallExpression, names: ReadonlySet<string>): string | null | undefined {
  let callee: Node = node.callee
  while (callee.type === 'MemberExpression' || callee.type === 'CallExpression') callee = callee.type === 'MemberExpression' ? callee.object : callee.callee
  if (callee.type !== 'Identifier' || !names.has(callee.name)) return undefined
  const title = node.arguments[0]
  if (title?.type === 'StringLiteral') return title.value
  if (title?.type === 'TemplateLiteral' && title.expressions.length === 0) return title.quasis.map((quasi) => quasi.value.cooked ?? '').join('')
  return null
}

/**
 * What a test of `id` rests on in its files, as syntax: every top-level statement but the test calls titled with
 * other tokens only, so the case, the file's imports and its own helpers are held and another behaviour's case is
 * not. A file that does not parse, or a test call whose title is not literal, gives `undefined`.
 */
function caseFingerprint(sources: ReadonlyMap<string, string>, id: string): string | undefined {
  const parts: string[] = []
  for (const [file, source] of [...sources].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const ast = parseSourceFile(source, file)
    if (!ast) return undefined
    const names = testNames(ast.program.body)
    let opaque = false
    walk(ast.program, (visited) => {
      if (visited.type === 'CallExpression' && testTitle(visited as unknown as CallExpression, names) === null) opaque = true
    })
    if (opaque) return undefined
    const kept = ast.program.body.filter((statement) => {
      if (statement.type !== 'ExpressionStatement' || statement.expression.type !== 'CallExpression') return true
      const title = testTitle(statement.expression, names)
      if (title === undefined || title === null) return true
      const tokens = bracketedTokens(title)
      return tokens.length === 0 || tokens.includes(id)
    })
    parts.push(`${file}\0${canonicalSyntax(kept)}`)
  }
  return parts.join('\n')
}

interface FirstAppearance {
  sha: string
  files: string[]
}

/** One case of a run: its file as Bun names it, its title, and how it ended. */
interface CaseOutcome {
  key: string
  outcome: 'passed' | 'failed' | 'skipped'
}

type RunOutcomes = { cases: Map<string, CaseOutcome[]>; exitCode: number } | { unavailable: string }

/** Each declared id's cases in one run, or why the run shows nothing: a file that did not load shows no red run. */
function outcomes(result: RedRunTestRun, declared: readonly string[]): RunOutcomes {
  if (result.timedOut) return { unavailable: 'its test did not finish' }
  if (LOAD_FAILURE.test(result.output)) return { unavailable: 'its test file did not load, so its cases failed without reaching the route' }
  const report = acceptanceStatus(result.junit, declared)
  if (report.state === 'blocked') return { unavailable: report.reason }
  // A report naming an undeclared id, or one id in two files, is what plan:verify fails on.
  if (report.state === 'invalid') return { unavailable: 'its test report names a behaviour the plan does not, or one behaviour in several files' }
  return {
    exitCode: result.exitCode,
    cases: new Map(report.behaviours.filter((behaviour) => behaviour.cases.length > 0).map((behaviour) => [behaviour.id, behaviour.cases.map((entry) => ({ key: `${entry.file}\0${entry.title}`, outcome: entry.outcome }))])),
  }
}

const caseKeys = (cases: readonly CaseOutcome[]): string => cases.map((entry) => entry.key).sort().join('\n')

/**
 * Each behaviour's red run among `ids`: `exempt` when marked `alreadyHolds`, `landed` when a case titled with it
 * requests its route or runs its command at the merge base and the base plan states the same behaviour, else run at the first commit of
 * the change where such a case exists and in an export of the head. Commits are read once each for every behaviour.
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
  const runsCommand = new Set((plan as Pick<Plan, 'tasks'>).tasks.flatMap((task) => task.acceptance.flatMap((behaviour) => (behaviour.command === undefined ? [] : [behaviour.id]))))
  const declared = planAcceptanceIds(plan as Pick<Plan, 'tasks'>)
  const scratch = await mkdtemp(join(tmpdir(), 'guren-red-runs-'))
  let exports = 0

  const sourcesAt = async (sha: string, files: readonly string[]): Promise<Map<string, string>> =>
    new Map(await Promise.all(files.map(async (file) => [file, (await git(root, ['show', `${sha}:${change.appPrefix}${file}`])) ?? ''] as const)))
  /** Per id of `wanted`, the test files at `sha` carrying `[id]` as a token, app-relative: one grep for them all. */
  const carriersAt = async (sha: string, wanted: readonly string[]): Promise<{ carriers: Map<string, string[]>; sources: Map<string, string> }> => {
    const listing = wanted.length === 0 ? '' : await git(root, ['grep', '-l', '-z', '-F', ...wanted.flatMap((id) => ['-e', `[${id}]`]), sha, '--', change.appPrefix || '.'])
    const files = (listing ?? '').split('\0').filter((entry) => entry.length > 0).map((entry) => entry.slice(sha.length + 1))
      .filter((path) => path.startsWith(change.appPrefix)).map((path) => path.slice(change.appPrefix.length)).filter(isDiscoveredTest).sort()
    const sources = await sourcesAt(sha, files)
    const ask = new Set(wanted)
    const carriers = new Map<string, string[]>()
    for (const [file, source] of sources) {
      for (const token of new Set(bracketedTokens(source))) if (ask.has(token)) carriers.set(token, [...(carriers.get(token) ?? []), file])
    }
    return { carriers, sources }
  }
  /** The ids among `carriers` whose case at `sha` requests the behaviour's route or runs its command, read from those files written out. */
  const requesting = async (sha: string, carriers: ReadonlyMap<string, string[]>): Promise<Set<string>> => {
    const files = [...new Set([...carriers.values()].flat())]
    if (files.length === 0) return new Set()
    const tree = join(scratch, String(exports++))
    const wanted = new Set(files.map((file) => `${change.appPrefix}${file}`))
    try {
      const refused = await exportBlobs(root, sha, tree, change.appPrefix, (path) => wanted.has(path))
      if (refused) throw new Error(refused)
      const dir = join(tree, change.appPrefix)
      const scan = await scanTestCaseRequests(dir, files.map((file) => join(dir, file)), new ParseCache(), (token) => carriers.has(token))
      const found = new Set<string>()
      for (const [id, carrying] of carriers) {
        const findings = judgeBehaviourRequests(plan, [id], scan, new Map([[id, carrying]]))
        if (behaviourRequestsHold(findings)) found.add(id)
      }
      return found
    } finally {
      await rm(tree, { recursive: true, force: true })
    }
  }

  const observations = new Map<string, RedRunObservation>()
  const unobserved = (id: string, reason: string, commit?: string): void => { observations.set(id, { id, state: 'unobserved', ...(commit ? { commit } : {}), reason }) }
  try {
    for (const id of ids) if (holding.has(id)) observations.set(id, { id, state: 'exempt' })
    let pending = ids.filter((id) => !observations.has(id))

    // A behaviour the base plan states otherwise is not the one the base's test was written for.
    const basePlan = options.basePlan
    const sameAtBase = (id: string): boolean => basePlan !== undefined && behaviourShape(basePlan, id) !== undefined && behaviourShape(basePlan, id) === behaviourShape(plan, id)
    const atBase = await carriersAt(change.mergeBase, pending.filter(sameAtBase))
    const requestedAtBase = await requesting(change.mergeBase, atBase.carriers)
    // A test the change rewrites is not the one whose red run landed with it.
    const keptAtHead = await carriersAt(change.head, [...requestedAtBase])
    for (const id of requestedAtBase) {
      const before = caseFingerprint(new Map(atBase.carriers.get(id)!.map((file) => [file, atBase.sources.get(file)!])), id)
      const after = caseFingerprint(new Map((keptAtHead.carriers.get(id) ?? []).map((file) => [file, keptAtHead.sources.get(file)!])), id)
      if (before !== undefined && before === after) observations.set(id, { id, state: 'landed' })
    }
    pending = pending.filter((id) => !observations.has(id))

    const first = new Map<string, FirstAppearance>()
    for (const commit of commits) {
      if (pending.length === 0) break
      const { carriers } = await carriersAt(commit.sha, pending)
      for (const id of await requesting(commit.sha, carriers)) first.set(id, { sha: commit.sha, files: carriers.get(id)! })
      pending = pending.filter((id) => !first.has(id))
    }
    for (const id of pending) unobserved(id, runsCommand.has(id) ? 'no commit of the change has a test of it that runs its console command' : 'no commit of the change has a test of it that requests its route')

    const atHead = await carriersAt(change.head, [...first.keys()])
    const bySha = new Map<string, string[]>()
    for (const [id, appearance] of first) {
      const before = caseFingerprint(await sourcesAt(appearance.sha, appearance.files), id)
      const after = caseFingerprint(new Map((atHead.carriers.get(id) ?? []).map((file) => [file, atHead.sources.get(file)!])), id)
      if (before === undefined || after === undefined) {
        unobserved(id, 'its test file has a test whose title is not literal, or does not parse', appearance.sha)
        continue
      }
      if (before !== after) {
        unobserved(id, 'its test, or what its file holds beside its cases, was edited after the commit it first appears in', appearance.sha)
        continue
      }
      const touched = await git(root, ['diff', '--no-renames', '--name-only', '-z', `${appearance.sha}^`, appearance.sha])
      if (touched === undefined) {
        unobserved(id, 'git could not list what the commit its test first appears in changed', appearance.sha)
        continue
      }
      if (touched.split('\0').filter((path) => path.startsWith(change.appPrefix)).map((path) => path.slice(change.appPrefix.length)).some((path) => IMPLEMENTATION.test(path) && !TEST_FILE_PATTERN.test(path))) {
        unobserved(id, 'the commit its test first appears in also holds source, so the test never ran without its implementation', appearance.sha)
        continue
      }
      bySha.set(appearance.sha, [...(bySha.get(appearance.sha) ?? []), id])
    }

    // One export and one run per commit, for every behaviour first appearing there.
    const failedFirst = new Map<string, { sha: string; cases: CaseOutcome[] }>()
    for (const [sha, group] of bySha) {
      const seen = await runAt(prepare, run, sha, [...new Set(group.flatMap((id) => first.get(id)!.files))].sort(), declared)
      for (const id of group) {
        if ('unavailable' in seen) {
          unobserved(id, seen.unavailable, sha)
          continue
        }
        const cases = seen.cases.get(id)
        if (cases === undefined) unobserved(id, 'no case of it ran at the commit its test first appears in', sha)
        else if (cases.every((entry) => entry.outcome === 'passed')) observations.set(id, { id, state: 'passed-before', commit: sha, reason: 'its test passed at the commit it first appears in' })
        else if (cases.every((entry) => entry.outcome === 'failed')) failedFirst.set(id, { sha, cases })
        else unobserved(id, 'its cases did not all fail at the commit its test first appears in', sha)
      }
    }

    if (failedFirst.size > 0) {
      // The control runs in an export of the head too, so an uncommitted edit in the checkout cannot answer for it.
      const control = await runAt(prepare, run, change.head, [...new Set([...failedFirst.keys()].flatMap((id) => atHead.carriers.get(id) ?? []))].sort(), declared)
      for (const [id, { sha, cases }] of failedFirst) {
        if ('unavailable' in control) {
          unobserved(id, `at the head, ${control.unavailable}`, sha)
          continue
        }
        const passing = control.cases.get(id)
        if (control.exitCode !== 0) unobserved(id, `its test run at the head exited ${control.exitCode}: a test file failed to load, a hook threw, or another case failed`, sha)
        else if (passing === undefined || !passing.every((entry) => entry.outcome === 'passed')) unobserved(id, 'its test does not pass at the head', sha)
        else if (caseKeys(passing) !== caseKeys(cases)) unobserved(id, 'the cases that ran at the head are not the ones that failed at the commit its test first appears in', sha)
        else observations.set(id, { id, state: 'reproduced', commit: sha })
      }
    }
  } catch (error) {
    for (const id of ids) if (!observations.has(id)) unobserved(id, `the change's commits could not be read: ${(error as Error).message.split('\n')[0]}`)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
  return ids.map((id) => observations.get(id)!)
}

/** One run of `files` in an export of `sha`, disposed of whatever the run did. */
async function runAt(
  prepare: NonNullable<RedRunOptions['prepare']>,
  run: NonNullable<RedRunOptions['run']>,
  sha: string,
  files: readonly string[],
  declared: readonly string[],
): Promise<RunOutcomes> {
  const prepared = await prepare(sha)
  if ('unavailable' in prepared) return { unavailable: `its commit could not be prepared: ${prepared.unavailable}` }
  try {
    return outcomes(await run(prepared.dir, files), declared)
  } finally {
    await prepared.dispose()
  }
}

async function prepareCommit(cwd: string, appPrefix: string, sha: string): Promise<{ dir: string; dispose: () => Promise<void> } | { unavailable: string }> {
  const exported = await exportRevisions(cwd, appPrefix, { commit: sha }, 'prepared', { otherLockfile: 'frozen' })
  if ('unavailable' in exported) return exported
  const dir = exported.trees.commit
  try {
    // A test importing `.guren/` reads what codegen writes; one that failed would fail the case before its route.
    await execute(process.execPath, [cliEntry(), 'codegen', '--app', dir], { cwd: dir, timeout: CODEGEN_TIMEOUT_MS, maxBuffer: OUTPUT_LIMIT })
  } catch {
    await exported.dispose()
    return { unavailable: `codegen failed at ${sha.slice(0, 12)}` }
  }
  return { dir, dispose: exported.dispose }
}

async function runTests(dir: string, files: readonly string[]): Promise<RedRunTestRun> {
  const outfile = join(tmpdir(), `guren-red-run-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.xml`)
  try {
    const result = await runCaptured([bunExecutable(), 'test', ...files, '--reporter=junit', `--reporter-outfile=${outfile}`], dir, { timeoutMs: TEST_TIMEOUT_MS })
    const junit = await readFile(outfile, 'utf8').catch(() => undefined)
    return { ...(junit === undefined ? {} : { junit }), output: `${result.stdout}\n${result.stderr}`, exitCode: result.exitCode, ...(result.timedOut ? { timedOut: true as const } : {}) }
  } finally {
    await rm(outfile, { force: true })
  }
}
