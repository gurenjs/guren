/**
 * The executing half of `guren plan:verify` (RFC 0030 §6): runs a step's verify commands
 * and its tests, and records the result at a fingerprint of the files that hold the
 * step's elements. `bun test` boots the application and `db:migrate` opens the configured
 * database, so this runs where those can. What cannot run here (no script, no tool, no
 * drizzle-kit to ask, no database reachable, a timeout) is `blocked`, never a failed
 * implementation. Subprocesses go through `exec`, the seam tests fake.
 */

import { readFile, rm } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'

import { runCheck } from '../check'
import { formatAdvisoryFinding, formatFinding, gatingResults, type CheckReport } from '../check-result'
import { capFindings, codegenFallback, OUTPUT_ERROR_PATTERN, outputFindings, outputTail, resolveScriptCommand } from '../command-output'
import { discoverTestFiles } from '../discovery'
import { readBracketedTokenFiles } from '../docs-acceptance'
import { resolveAppDrizzleKit, type AppDrizzleKit } from '../make-migration'
import { advisoryCheckResults } from '../manifest-section'
import { PROTOTYPE_FIXTURE_FILE } from '../prototype-check'
import { bunExecutable, type CapturedExec, type CapturedRun } from '../subprocess'
import {
  acceptanceStatus,
  alreadyHoldingIds,
  copyRowsReport,
  planAcceptanceIds,
  SKELETON_BOOT_FAILED,
  type AcceptanceBehaviourStatus,
  type AcceptanceError,
  type AcceptanceReport,
} from './acceptance-status'
import { behaviourRequestFailure, readBehaviourRequests } from './behaviour-requests'
import { assertedSideEffectIds } from './expected-side-effects'
import { discoverSectionFiles } from './discovery'
import type { Plan, PlanDraft } from './schema'
import type { PlanCommandRecord, PlanFingerprint, PlanRedRun, PlanStepRecord } from './state'
import { awaitsVerification, createdByStep, PROTOTYPE_HANDLER, type PlanElementStatus, type PlanStatus } from './status'
import { findPlanStep, SCREENS_TASK_ID, type PlanDerivedStep, type PlanDerivedTask, type PlanTaskDerivation, type PlanVerifyCommand } from './tasks'
import { isUnreadable, type PlanAppUnreadable } from './unreadable'
import { behaviourShape, carriedRedRuns, hashFiles } from './verification'

export interface PlanStepVerification {
  stepId: string
  taskId: string
  record: PlanStepRecord
}

export interface PlanVerifierOptions {
  root: string
  /** What every record of this verifier names as the plan it ran against. */
  planDigest: string
  /**
   * The plan's status, asked for once, after `codegen` has run: judged earlier it reads a
   * tree with no generated files, which blocks what imports them.
   */
  status: () => Promise<PlanStatus>
  exec: CapturedExec
  /** Per command. A child killed for it is `blocked`. */
  timeoutMs: number
  /** The app's `package.json` scripts. */
  scripts: Record<string, string>
  /** Element ids a waiver covers (RFC 0030 §6): left out of every step's judgement, and recorded. */
  waived?: ReadonlySet<string>
  /** The records this run starts from, by step id: where a `tests:fail` step's red runs are carried from. */
  previous?: Readonly<Record<string, PlanStepRecord>>
  /** The plan is proposed (RFC 0040 §5): a screens step does not verify over work {@link beyondScreens} finds. */
  proposed?: boolean
  /**
   * Defaults to an introspecting `runCheck()` against `root`: every verify list opens with a
   * `codegen` that must pass first, so the entry imports by the time the check runs.
   */
  check?: () => Promise<CheckReport>
  /** Test files, absolute. Defaults to `discoverTestFiles(root)`. */
  testFiles?: () => Promise<string[]>
  /** The drizzle-kit `db:migrate` asks whether a migration covers the schema. Defaults to the one `root` installs. */
  drizzleKit?: () => Promise<AppDrizzleKit>
  now?: () => Date
}

type CommandOutcome = Omit<PlanCommandRecord, 'command' | 'durationMs'>

/**
 * Output that says the database, not the migration, is what failed. A migration that
 * fails for any other reason is a failed implementation, so the list stays short and
 * literal: a broader one would turn real failures into environment problems.
 */
const DATABASE_SIGNATURES = [
  /\bECONNREFUSED\b/u,
  /\bENOTFOUND\b/u,
  /\bEAI_AGAIN\b/u,
  /\bECONNRESET\b/u,
  /connection refused/iu,
  /could not connect/iu,
  /password authentication failed/iu,
  /\bSQLITE_CANTOPEN\b/u,
  /drizzle-kit[^\n]*not (?:found|installed)/iu,
]

/** A shell's "command not found", which every script-backed command may hit: the tool, not the code, is missing. */
const MISSING_TOOL_EXIT_CODE = 127
const MISSING_TOOL_PATTERN = /command not found/iu

const TYPECHECK_PATTERN = /error TS\d+/u

/** What `drizzle-kit generate --explain --output json` prints (measured against 1.0.0-rc.4). */
interface ExplainedMigration {
  status: string
  statements?: Array<Record<string, unknown>>
  unresolved?: Array<{ type?: string; kind?: string; entity?: string[] }>
  /** `{ code, ...meta }`; only an `internal_error` carries a `message`. */
  error?: { code?: string; message?: string }
  /** Set by a plain `generate`, which wrote this migration: drizzle-kit ignored `--explain`. */
  migration_path?: string
}

/** The last stdout line that parses as an object with a `status`: drizzle-kit may print progress before it. */
function explainedMigration(stdout: string): ExplainedMigration | undefined {
  for (const line of stdout.split('\n').reverse()) {
    try {
      const parsed = JSON.parse(line) as unknown
      if (parsed !== null && typeof parsed === 'object' && typeof (parsed as ExplainedMigration).status === 'string') return parsed as ExplainedMigration
    } catch {
      // Not the JSON line.
    }
  }
  return undefined
}

/** `create_table comments`, `add_column comments.edited_at`: the statement's type and what it names. */
function describeStatement(statement: Record<string, unknown>): string {
  const named = (value: unknown): { name?: unknown; table?: unknown } | undefined => (value !== null && typeof value === 'object' ? (value as { name?: unknown; table?: unknown }) : undefined)
  const column = named(statement.column)
  const table = named(statement.table)?.name ?? statement.table ?? column?.table ?? named(statement.index)?.table
  const target = [table, column?.name].filter((part) => typeof part === 'string').join('.')
  return `${String(statement.type)}${target ? ` ${target}` : ''}`
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function currentEnvironment(): PlanFingerprint['environment'] {
  return {
    runtime: process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.versions.node}`,
    platform: process.platform,
    arch: process.arch,
    hostname: hostname(),
  }
}

/** Each of `ids` → the test files, app-relative, whose source carries it as a literal bracketed token. */
async function acceptanceCarriers(root: string, files: readonly string[], ids: readonly string[]): Promise<Map<string, string[]>> {
  const wanted = new Set(ids)
  return wanted.size === 0 ? new Map() : readBracketedTokenFiles(root, files, (token) => wanted.has(token))
}

function carrierFiles(carriers: ReadonlyMap<string, readonly string[]>): string[] {
  return [...new Set([...carriers.values()].flat())].sort()
}

/** The test files, app-relative, whose source carries any of `ids` as a literal bracketed token. */
export async function acceptanceTestFiles(root: string, files: readonly string[], ids: readonly string[]): Promise<string[]> {
  return carrierFiles(await acceptanceCarriers(root, files, ids))
}

/**
 * What a proposed plan's application holds beyond its screens task (RFC 0040 §5): an added element another task completes
 * that exists, or a route the screens task creates that is served by anything but the prototype handler. Before approval only work
 * that cannot run in production is built, so a full implementation cannot pass as screens.
 */
export function beyondScreens(derivation: PlanTaskDerivation, elements: ReadonlyMap<string, PlanElementStatus>): string[] {
  const screens = derivation.tasks.find((task) => task.id === SCREENS_TASK_ID)
  if (!screens) return []
  const created = new Set(screens.steps.flatMap((step) => step.creates ?? []))
  const own = new Set([...created, ...screens.steps.flatMap((step) => step.elementIds)])
  const found: string[] = []
  for (const element of elements.values()) {
    if (created.has(element.id) && element.section === 'routes' && element.state !== 'planned') {
      // Only the fixture reads as a differ naming the prototype handler; an inline handler reads as unknown, with no actual.
      const action = element.properties.find((property) => property.property === 'action')
      if (action?.verdict !== 'differ' || action.actual !== PROTOTYPE_HANDLER) found.push(`${element.id}: served by ${action?.actual ?? 'an inline handler'}, off its prototype fixture`)
      continue
    }
    if (own.has(element.id) || element.change !== 'add') continue
    // An `unjudged` element a reader found files for exists with properties nobody could read; `blocked` and a file-less `unjudged` say nothing.
    const exists = element.state === 'present' || element.state === 'wired' || element.state === 'drifted' || (element.state === 'unjudged' && element.files.length > 0)
    if (exists) found.push(`${element.id}: ${element.state}`)
  }
  return found
}

/** A failed command leaves the implementation something to fix whatever else was blocked, so it names the outcome. */
function stepOutcome(commands: readonly PlanCommandRecord[], incomplete: readonly string[]): PlanStepRecord['outcome'] {
  if (commands.some((command) => command.status === 'fail')) return 'failed'
  if (commands.some((command) => command.status === 'blocked')) return 'blocked'
  return incomplete.length > 0 ? 'incomplete' : 'verified'
}

function describeCases(cases: ReadonlyArray<{ title: string; outcome: string }>): string {
  if (cases.length === 0) return ''
  return `: ${cases.map((entry) => `${entry.outcome} "${entry.title}"`).join('; ')}`
}

function describeAcceptanceError(error: AcceptanceError): string {
  if (error.kind === 'id-in-several-files') return `[${error.id}] is carried by ${error.files.join(' and ')}`
  return `[${error.id}] in ${error.file} ("${error.title}") is not a behaviour of the plan`
}

/** `tests`: every behaviour of the step must be `passing`. */
function notPassing(ids: readonly string[], behaviours: readonly AcceptanceBehaviourStatus[]): string[] {
  const findings: string[] = []
  for (const id of ids) {
    const behaviour = behaviours.find((candidate) => candidate.id === id)
    if (!behaviour) findings.push(`[${id}] is pending`)
    else if (behaviour.status !== 'passing') findings.push(`[${id}] is ${behaviour.status}${describeCases(behaviour.cases)}`)
  }
  return findings
}

/** Every case of the behaviour ran and failed; a skipped case is not a run. */
function seenFailing(behaviour: AcceptanceBehaviourStatus | undefined): boolean {
  return behaviour !== undefined && behaviour.cases.length > 0 && behaviour.cases.every((entry) => entry.outcome === 'failed')
}

/**
 * `tests:fail`: every behaviour must have a case, and each case must have failed. An `exempt` one,
 * seen failing before its implementation or marked `alreadyHolds`, is asked for its case only.
 */
function notFailing(ids: readonly string[], behaviours: readonly AcceptanceBehaviourStatus[], exempt: ReadonlySet<string>): string[] {
  const findings: string[] = []
  for (const id of ids) {
    const behaviour = behaviours.find((candidate) => candidate.id === id)
    if (!behaviour || behaviour.cases.length === 0) findings.push(`[${id}] has no test`)
    else if (!exempt.has(id) && !seenFailing(behaviour)) {
      findings.push(`[${id}] must fail before its implementation exists${describeCases(behaviour.cases)}`)
    }
  }
  return findings
}

/** Why a judgement without a run fails: `recheckTests()` and a `tests:fail` step whose every behaviour is carried share it. */
const NOT_CARRIED = 'the test files no longer carry the behaviours the step saw fail'
const NOT_CARRIED_ONCE = 'a behaviour is carried by no test file, or by several'

/** Each id carried by no selected test file, or by more than one: what a judgement without a run reads instead. */
function carrierFindings(ids: readonly string[], carriers: ReadonlyMap<string, readonly string[]>): { missing: string[]; findings: string[] } {
  const missing = ids.filter((id) => !carriers.has(id))
  const doubled = ids.flatMap((id) => {
    const carrying = carriers.get(id) ?? []
    return carrying.length > 1 ? [describeAcceptanceError({ kind: 'id-in-several-files', id, files: [...carrying] })] : []
  })
  return { missing, findings: [...missing.map((id) => `[${id}] is carried by no test file`), ...doubled] }
}

/** One key per set of acceptance ids, whatever their order: what a test run and the steps sharing it are keyed by. */
export function acceptanceKey(ids: readonly string[]): string {
  return [...ids].sort().join('\0')
}

function memoized<T>(store: Map<string, Promise<T>>, key: string, create: () => Promise<T>): Promise<T> {
  let pending = store.get(key)
  if (!pending) {
    pending = create()
    store.set(key, pending)
  }
  return pending
}

interface TestSelection {
  /** App-relative, sorted: what `bun test` is given. */
  files: string[]
  /** Each acceptance id of the step → the files carrying it, which `files` is the union of. */
  carriers: Map<string, string[]>
  label: string
  /** Why the test files could not be listed: the environment's, so the commands reading them are `blocked`. */
  unreadable?: string
}

interface TestOutcome extends TestSelection {
  result: CapturedRun
  /** Absent when the run timed out. */
  report?: AcceptanceReport
}

/**
 * Runs steps of one plan against one application. A command runs once per verifier and
 * its result is reused, since a verifier lives for one invocation and every step's list
 * opens with `codegen`, so nothing is judged before the generated files exist. One
 * `bun test` runs per acceptance-id set; `tests` and `tests:fail` judge the same run.
 */
export class PlanVerifier {
  private readonly commands = new Map<string, Promise<PlanCommandRecord>>()
  private readonly selections = new Map<string, Promise<TestSelection>>()
  private readonly outcomes = new Map<string, Promise<TestOutcome>>()
  private readonly requestChecks = new Map<string, Promise<ReturnType<typeof behaviourRequestFailure>>>()
  private readonly declaredIds: string[]
  private readonly holding: Set<string>
  private readonly check: () => Promise<CheckReport>
  private readonly testFiles: () => Promise<string[]>
  private readonly drizzleKit: () => Promise<AppDrizzleKit>
  private readonly now: () => Date
  private judged: Promise<{ status: PlanStatus; elements: Map<string, PlanElementStatus> }> | undefined
  private testFilesPromise: Promise<string[] | PlanAppUnreadable> | undefined

  constructor(
    private readonly plan: PlanDraft | Plan,
    private readonly derivation: PlanTaskDerivation,
    private readonly options: PlanVerifierOptions,
  ) {
    this.declaredIds = planAcceptanceIds(plan)
    this.holding = alreadyHoldingIds(plan)
    this.check = options.check ?? (() => runCheck({ cwd: options.root, json: true, introspect: true }))
    this.testFiles = options.testFiles ?? (() => discoverTestFiles(options.root))
    this.drizzleKit = options.drizzleKit ?? (() => resolveAppDrizzleKit(options.root))
    this.now = options.now ?? (() => new Date())
  }

  /** The status the steps were judged against, or one judged now, after a `codegen` of its own when no step ran one. */
  status(): Promise<PlanStatus> {
    return this.load().then((judged) => judged.status)
  }

  private load(): Promise<{ status: PlanStatus; elements: Map<string, PlanElementStatus> }> {
    this.judged ??= memoized(this.commands, 'codegen', () => this.runCommand('codegen'))
      .then(() => this.options.status())
      .then((status) => ({ status, elements: new Map(status.elements.map((element) => [element.id, element])) }))
    return this.judged
  }

  async verify(stepId: string): Promise<PlanStepVerification> {
    const found = findPlanStep(this.derivation, stepId)
    if (!found) throw new Error(`no step ${stepId} is derived from this plan`)
    const started = performance.now()
    const ranAt = this.now().toISOString()
    const run = await this.runStep(found.step, ranAt, found.task)
    return {
      stepId,
      taskId: found.task.id,
      record: { planDigest: this.options.planDigest, ranAt, durationMs: Math.round(performance.now() - started), ...run },
    }
  }

  /**
   * A `tests:fail` step whose verified record drifted, judged without a run: `tests:fail` cannot
   * pass once the implementation exists, and its red run was observed when it verified. It stays
   * verified while one test file still carries each behaviour's id as a bracketed token and a
   * case titled with the id still requests the behaviour's route, as {@link requestCheck} reads it.
   */
  async recheckTests(stepId: string, previous: PlanStepRecord): Promise<PlanStepVerification> {
    const found = findPlanStep(this.derivation, stepId)
    if (!found) throw new Error(`no step ${stepId} is derived from this plan`)
    const started = performance.now()
    const ranAt = this.now().toISOString()
    const label = 'not run: a re-check that one test file still carries each behaviour'
    const { files, carriers, unreadable } = await this.selection(found.step)
    if (unreadable !== undefined) {
      const command: PlanCommandRecord = { command: 'tests:fail', label, status: 'blocked', durationMs: 0, reason: `the test files could not be listed: ${unreadable}`, findings: [] }
      return {
        stepId,
        taskId: found.task.id,
        record: {
          outcome: 'blocked',
          planDigest: this.options.planDigest,
          ranAt,
          durationMs: Math.round(performance.now() - started),
          commands: [command],
          acceptance: previous.acceptance,
          incomplete: [],
          waived: [],
          fingerprint: { files: {}, environment: currentEnvironment() },
        },
      }
    }
    const { missing, findings: carried } = carrierFindings(found.step.acceptanceIds, carriers)
    // A test rewritten to request nothing still fails, so the red run it verified on proves nothing about it now.
    const requests = await this.requestCheck(found.step, false)
    const findings = [...carried, ...capFindings(requests?.findings ?? [])]
    const reason = carried.length > 0 ? NOT_CARRIED : requests?.reason
    const beyond = await this.beyond(found.task)
    const command: PlanCommandRecord = {
      command: 'tests:fail',
      label,
      status: findings.length > 0 ? 'fail' : 'pass',
      durationMs: 0,
      ...(reason === undefined ? {} : { reason }),
      findings,
    }
    return {
      stepId,
      taskId: found.task.id,
      record: {
        outcome: findings.length > 0 || beyond.length > 0 ? 'failed' : 'verified',
        planDigest: this.options.planDigest,
        ranAt,
        durationMs: Math.round(performance.now() - started),
        commands: [command],
        acceptance: previous.acceptance.map((behaviour) => (missing.includes(behaviour.id) ? { id: behaviour.id, status: 'pending' as const, ...(behaviour.red ? { red: behaviour.red } : {}) } : behaviour)),
        incomplete: [],
        waived: [],
        fingerprint: { files: Object.fromEntries(await hashFiles(this.options.root, files)), environment: currentEnvironment() },
        ...(beyond.length > 0 ? { beyondScreens: beyond } : {}),
      },
    }
  }

  /** Under a proposal, what the application holds beyond the screens task, judged for a step of that task alone. */
  private async beyond(task: PlanDerivedTask): Promise<string[]> {
    if (this.options.proposed !== true || task.id !== SCREENS_TASK_ID) return []
    return beyondScreens(this.derivation, (await this.load()).elements)
  }

  private async runStep(step: PlanDerivedStep, ranAt: string, task: PlanDerivedTask): Promise<Omit<PlanStepRecord, 'planDigest' | 'ranAt' | 'durationMs'>> {
    const commands = await this.runCommands(step)
    const { elements } = await this.load()

    // An owned id the status did not judge can never verify: listing it keeps a new section from reading as green.
    // A waiver outranks both, since a person's decision does not wait on what a reader found.
    const incomplete: string[] = []
    const waived: string[] = []
    const owned: PlanElementStatus[] = []
    for (const id of step.elementIds) {
      const element = elements.get(id)
      if (this.options.waived?.has(id)) waived.push(id)
      else if (!element) incomplete.push(`${id}: not judged by plan:status`)
      else if (!awaitsVerification(element)) incomplete.push(`${id}: ${element.state}`)
      else owned.push(element)
    }
    // Created here and completed later: fingerprinted, so a change to the page or route expires this record, and never lifted by it.
    for (const id of step.creates ?? []) {
      const element = elements.get(id)
      if (this.options.waived?.has(id)) waived.push(id)
      else if (!element) incomplete.push(`${id}: not judged by plan:status`)
      else if (!createdByStep(element)) incomplete.push(`${id}: ${element.state}`)
      else owned.push(element)
    }

    const selection = await this.selection(step)
    const files = [...new Set([...owned.flatMap((element) => element.files), ...selection.files])].sort()
    const hashes = await hashFiles(this.options.root, files)
    // The screens a person walks are served from the fixture, so editing it expires what this step verified.
    // Absent, it is left out: a file recorded unreadable never matches, and the record would never stand.
    if (step.creates !== undefined) {
      const [fixture] = await hashFiles(this.options.root, [PROTOTYPE_FIXTURE_FILE])
      if (fixture?.[1]) hashes.set(...fixture)
    }
    const fingerprint: PlanFingerprint = {
      files: Object.fromEntries([...hashes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
      environment: currentEnvironment(),
    }

    // Peeked, never asked for: asking would spawn `bun test` for a step whose tests command was blocked.
    const report = (await this.outcomes.get(this.testKey(step))?.catch(() => undefined))?.report
    const behaviours = report?.state === 'judged' ? report.behaviours : []
    const judged = stepOutcome(commands, incomplete)
    const beyond = judged === 'blocked' ? [] : await this.beyond(task)
    const outcome = beyond.length > 0 ? 'failed' : judged
    // Kept whatever the outcome: a run that fails on another behaviour must not lose the one observation no run can make again.
    const carried = this.carried(step)
    const seenRed = outcome === 'verified' && step.verify.includes('tests:fail')
    const acceptance = step.acceptanceIds.map((id): PlanStepRecord['acceptance'][number] => {
      const behaviour = behaviours.find((candidate) => candidate.id === id)
      // A carried red run keeps this run's failure details beside it, so a fresh failure is still shown.
      const order = behaviour?.order && { ...behaviour.order, rows: [...behaviour.order.rows] }
      const rows = behaviour?.rows && copyRowsReport(behaviour.rows)
      const red = carried.get(id)
      if (red) return { id, status: 'failing', red, ...(order ? { order } : {}), ...(rows ? { rows } : {}) }
      // A marked behaviour was not asked to fail, so a verified run saw its red run only if it saw it fail.
      const observed = seenRed && (!this.holding.has(id) || seenFailing(behaviour))
      const shape = observed ? behaviourShape(this.plan, id) : undefined
      return { id, status: behaviour?.status ?? 'pending', ...(shape === undefined ? {} : { red: { shape, ranAt } }), ...(order ? { order } : {}), ...(rows ? { rows } : {}) }
    })
    // Only a run whose tests command read the assertions may lift what its behaviours expect (RFC 0044 §4).
    const asserted = outcome === 'verified' && step.verify.includes('tests') ? assertedSideEffectIds(this.plan, step.acceptanceIds) : []
    // A status judged behind a failed command would blame the code for what that command left unwritten.
    return {
      outcome,
      commands,
      acceptance,
      incomplete: judged === 'failed' || judged === 'blocked' ? [] : incomplete,
      waived,
      fingerprint,
      ...(asserted.length > 0 ? { assertedSideEffects: asserted } : {}),
      ...(beyond.length > 0 ? { beyondScreens: beyond } : {}),
    }
  }

  /**
   * Sequential on purpose: codegen writes what typecheck, check and the tests read. Once
   * codegen has not passed, the rest is not run: its findings would blame the code for
   * the generated files it lacks.
   */
  private async runCommands(step: PlanDerivedStep): Promise<PlanCommandRecord[]> {
    const commands: PlanCommandRecord[] = []
    let stoppedBy: string | undefined
    for (const command of step.verify) {
      if (stoppedBy !== undefined) {
        commands.push({ command, label: 'not run', status: 'blocked', reason: `\`${stoppedBy}\` did not pass, so this did not run`, durationMs: 0, findings: [] })
        continue
      }
      const record = await this.command(command, step)
      commands.push(record)
      if (command === 'codegen' && record.status !== 'pass') stoppedBy = record.label
    }
    return commands
  }

  private command(command: PlanVerifyCommand, step: PlanDerivedStep): Promise<PlanCommandRecord> {
    const key = command === 'tests' || command === 'tests:fail' ? `${command}:${this.testKey(step)}` : command
    return memoized(this.commands, key, () => this.runCommand(command, step))
  }

  private async runCommand(command: PlanVerifyCommand, step?: PlanDerivedStep): Promise<PlanCommandRecord> {
    const started = performance.now()
    let outcome: CommandOutcome
    try {
      outcome = await this.dispatch(command, step)
    } catch (error) {
      outcome = { label: command, status: 'blocked', reason: `could not run: ${reasonOf(error)}`, findings: [] }
    }
    return { command, durationMs: Math.round(performance.now() - started), ...outcome }
  }

  private dispatch(command: PlanVerifyCommand, step?: PlanDerivedStep): Promise<CommandOutcome> {
    switch (command) {
      case 'codegen':
        return this.script('codegen', codegenFallback(), OUTPUT_ERROR_PATTERN)
      case 'typecheck':
        return this.script('typecheck', null, TYPECHECK_PATTERN)
      case 'db:migrate':
        return this.migrate()
      case 'check':
        return this.runCheck()
      case 'build:prototype':
        return this.script('build:prototype', null, OUTPUT_ERROR_PATTERN)
      case 'tests':
      case 'tests:fail':
        if (!step) throw new Error(`${command} runs for a step`)
        return this.tests(command, step)
    }
  }

  private exec(command: string[]): Promise<CapturedRun> {
    return this.options.exec(command, this.options.root, { timeoutMs: this.options.timeoutMs })
  }

  /**
   * A command backed by the app's own script, else `fallback`, else `blocked`: a missing
   * script is the environment's to fix, as is a tool the shell cannot find and any
   * output matching `blockedWhen`.
   */
  private async script(script: string, fallback: [label: string, command: string[]] | null, pattern: RegExp, blockedWhen: readonly RegExp[] = []): Promise<CommandOutcome> {
    const resolved = resolveScriptCommand(this.options.scripts, script, fallback)
    if (!resolved) return { label: `bun run ${script}`, status: 'blocked', reason: `no "${script}" script in package.json`, findings: [] }
    const { label } = resolved
    const result = await this.exec(resolved.command)
    if (result.timedOut) return this.timedOut(label)
    if (result.exitCode === 0) return { label, status: 'pass', findings: [] }
    const output = `${result.stdout}\n${result.stderr}`
    const findings = outputFindings(output, pattern)
    if (result.exitCode === MISSING_TOOL_EXIT_CODE || MISSING_TOOL_PATTERN.test(output)) {
      return { label, status: 'blocked', reason: `\`${label}\` exited ${result.exitCode}: a tool it needs is not installed`, findings }
    }
    if (blockedWhen.some((signature) => signature.test(output))) {
      return { label, status: 'blocked', reason: `\`${label}\` exited ${result.exitCode} on what reads as an unreachable database`, findings }
    }
    return { label, status: 'fail', reason: `\`${label}\` exited ${result.exitCode}`, findings }
  }

  /**
   * The app's `db:migrate`, once drizzle-kit says the migrations cover the schema: with nothing
   * generated the migrate applies nothing and passes, so a table the step adds would verify with
   * no migration behind it. Uncovered changes fail the command; drizzle-kit that cannot answer
   * blocks it.
   */
  private async migrate(): Promise<CommandOutcome> {
    if (resolveScriptCommand(this.options.scripts, 'db:migrate', null)) {
      const refused = await this.migrationCoverage()
      if (refused) return refused
    }
    return this.script('db:migrate', null, OUTPUT_ERROR_PATTERN, DATABASE_SIGNATURES)
  }

  private timedOut(label: string): CommandOutcome {
    return { label, status: 'blocked', reason: `\`${label}\` timed out after ${this.options.timeoutMs} ms`, findings: [] }
  }

  private async migrationCoverage(): Promise<CommandOutcome | undefined> {
    const label = 'drizzle-kit generate --explain'
    const kit = await this.drizzleKit()
    if ('missing' in kit) return { label, status: 'blocked', reason: `cannot tell whether a migration covers the schema: ${kit.missing}`, findings: [] }
    const result = await this.exec([bunExecutable(), kit.bin, 'generate', '--config', kit.config, '--explain', '--output', 'json'])
    if (result.timedOut) return this.timedOut(label)
    const explained = explainedMigration(result.stdout)
    // An `ok` with no statement list says nothing either way, so it falls through to blocked.
    const statements = explained?.status === 'ok' && Array.isArray(explained.statements) ? explained.statements : undefined
    if (explained?.status === 'no_changes' || statements?.length === 0) return undefined
    const fix = 'generate one with `guren make:migration`'
    if (statements) return { label, status: 'fail', reason: `the schema has changes no migration covers: ${fix}`, findings: capFindings(statements.map(describeStatement)) }
    if (explained?.status === 'missing_hints') {
      const findings = (explained.unresolved ?? []).map((entry) => `${entry.type ?? 'unresolved'}: ${entry.kind ?? ''} ${(entry.entity ?? []).join('.')}`.trim())
      return { label, status: 'fail', reason: `the schema has changes no migration covers, and drizzle-kit asks whether each is a rename: ${fix}`, findings: capFindings(findings) }
    }
    const said = [explained?.error?.code, explained?.error?.message, explained?.migration_path && `it wrote ${explained.migration_path}`].filter(Boolean).map((part) => `: ${part}`).join('')
    return { label, status: 'blocked', reason: `\`${label}\` exited ${result.exitCode} without saying whether a migration covers the schema${said}`, findings: outputTail(`${result.stdout}\n${result.stderr}`) }
  }

  private async runCheck(): Promise<CommandOutcome> {
    const label = 'guren check'
    let report: CheckReport
    try {
      report = await this.check()
    } catch (error) {
      return { label, status: 'blocked', reason: `could not run: ${reasonOf(error)}`, findings: [] }
    }
    const failing = gatingResults(report)
    // After the cap, as in the gate: forty gating findings must not hide why the app went unread.
    const advisory = advisoryCheckResults(report).map(formatAdvisoryFinding)
    return { label, status: failing.length > 0 ? 'fail' : 'pass', findings: [...capFindings(failing.map(formatFinding)), ...advisory] }
  }

  private testKey(step: PlanDerivedStep): string {
    return acceptanceKey(step.acceptanceIds)
  }

  /** A `tests:fail` step's behaviours whose red run a previous record carries to this plan; none for any other step. */
  private carried(step: PlanDerivedStep): Map<string, PlanRedRun> {
    if (!step.verify.includes('tests:fail')) return new Map()
    return carriedRedRuns(Object.values(this.options.previous ?? {}), this.plan, step.acceptanceIds)
  }

  private selection(step: PlanDerivedStep): Promise<TestSelection> {
    return memoized(this.selections, this.testKey(step), () => this.selectTests(step))
  }

  private async selectTests(step: PlanDerivedStep): Promise<TestSelection> {
    this.testFilesPromise ??= discoverSectionFiles(this.options.root, () => this.testFiles()).catch((): string[] => [])
    const listed = await this.testFilesPromise
    if (isUnreadable(listed)) return { files: [], carriers: new Map(), label: 'bun test', unreadable: listed.unreadable }
    const carriers = await acceptanceCarriers(this.options.root, listed, step.acceptanceIds)
    const files = carrierFiles(carriers)
    return { files, carriers, label: `bun test ${files.join(' ')}`.trimEnd() }
  }

  /**
   * Whether each behaviour's test still requests its route or runs its command and asserts its order, and with
   * `sideEffects` asserts what it expects on a fake, read once per test-file set: `undefined` when all do. Only
   * `tests` asks for the fakes' assertions (RFC 0044 §4).
   */
  private requestCheck(step: PlanDerivedStep, sideEffects: boolean): Promise<ReturnType<typeof behaviourRequestFailure>> {
    return memoized(this.requestChecks, `${this.testKey(step)}\0${sideEffects}`, async () =>
      behaviourRequestFailure(await readBehaviourRequests(this.options.root, this.plan, step.acceptanceIds, await this.selection(step), { sideEffects })))
  }

  /** The one run over the step's files, memoized as a promise so two commands on one key share it. */
  private outcome(step: PlanDerivedStep): Promise<TestOutcome> {
    return memoized(this.outcomes, this.testKey(step), () => this.selection(step).then((selection) => this.runTests(selection)))
  }

  /**
   * `bun test` on the selected files, never `-t`: a filtered-out case is written as
   * skipped, which reads as failing. The junit report is read before the outfile goes.
   */
  private async runTests(selection: TestSelection): Promise<TestOutcome> {
    const outfile = join(tmpdir(), `guren-plan-verify-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.xml`)
    try {
      const result = await this.exec([bunExecutable(), 'test', ...selection.files, '--reporter=junit', `--reporter-outfile=${outfile}`])
      const junit = await readFile(outfile, 'utf8').catch(() => undefined)
      return { ...selection, result, ...(result.timedOut ? {} : { report: acceptanceStatus(junit, this.declaredIds) }) }
    } finally {
      await rm(outfile, { force: true })
    }
  }

  /**
   * `tests` passes when every behaviour passes and the run exits 0, since a file that
   * fails to load and a throwing `beforeAll` show only there; `tests:fail` when every
   * behaviour has a case and each case failed, of one seen failing before or marked
   * `alreadyHolds` its case alone. An id the plan does not declare fails the command:
   * the test, not the environment, is wrong.
   */
  private async tests(command: 'tests' | 'tests:fail', step: PlanDerivedStep): Promise<CommandOutcome> {
    const ids = step.acceptanceIds
    // Derivation lists `tests` only where behaviours are judged; `bun test` with no file would run the whole suite.
    if (ids.length === 0) throw new Error(`${command} runs for a step with acceptance behaviours`)
    const { files, carriers, unreadable } = await this.selection(step)
    if (unreadable !== undefined) return { label: 'bun test', status: 'blocked', reason: `the test files could not be listed: ${unreadable}`, findings: [] }
    if (files.length === 0) {
      return { label: 'bun test', status: 'fail', reason: `no test file carries ${ids.map((id) => `[${id}]`).join(', ')} as a literal token`, findings: [] }
    }
    // Before the run: a test emptied until it fails, or until it passes, is what this catches, and no run can.
    const requests = await this.requestCheck(step, command === 'tests')
    if (requests) return { label: `not run: the requests ${files.join(', ')} makes were read`, status: 'fail', reason: requests.reason, findings: capFindings(requests.findings) }
    const carried = command === 'tests:fail' ? this.carried(step) : new Map<string, PlanRedRun>()
    const holding = command === 'tests:fail' ? ids.filter((id) => this.holding.has(id) && !carried.has(id)) : []
    const exempt = new Set([...carried.keys(), ...holding])
    const bracketed = (list: readonly string[]): string => list.map((id) => `[${id}]`).join(', ')
    const notes = [
      ...(carried.size > 0 ? [`${bracketed([...carried.keys()])} seen failing before, at the test the plan still states, so not asked to fail again`] : []),
      ...(holding.length > 0 ? [`${bracketed(holding)} ${holding.length === 1 ? 'holds' : 'hold'} already, so not asked to fail`] : []),
    ]
    const exemptNote = notes.length > 0 ? notes.join('; ') : undefined
    // Nothing left to see fail: a run would only show the implementation passing, which the later step judges.
    if (exempt.size === ids.length) {
      const { findings } = carrierFindings(ids, carriers)
      return {
        label: holding.length === 0 ? 'not run: every behaviour was seen failing before its implementation existed' : 'not run: no behaviour is left to see fail before its implementation exists',
        status: findings.length > 0 ? 'fail' : 'pass',
        reason: findings.length > 0 ? (holding.length === 0 ? NOT_CARRIED : NOT_CARRIED_ONCE) : exemptNote,
        findings,
      }
    }

    const { label, result, report } = await this.outcome(step)
    if (!report) return this.timedOut(label)
    const tail = outputTail(`${result.stdout}\n${result.stderr}`)
    if (report.state === 'blocked') return { label, status: 'blocked', reason: report.reason, findings: tail }
    if (report.state === 'invalid') {
      return { label, status: 'fail', reason: 'the test report names behaviours the plan does not, or one behaviour in several files', findings: capFindings(report.errors.map(describeAcceptanceError)) }
    }

    // Bun 1.3.x writes no failure message into the junit report, so the boot failure is read from an `error:` line: Bun's for a
    // case that rethrew it, or the skeleton's beforeAll's, which prints it whatever the implementer's hooks do.
    if (command === 'tests:fail' && `${result.stdout}\n${result.stderr}`.split('\n').some((line) => line.startsWith(`error: ${SKELETON_BOOT_FAILED}`))) {
      return { label, status: 'blocked', reason: 'the application did not boot, so a case failed without reaching its route', findings: tail }
    }
    const findings = command === 'tests' ? notPassing(ids, report.behaviours) : notFailing(ids, report.behaviours, exempt)
    if (findings.length > 0) {
      return { label, status: 'fail', reason: command === 'tests' ? 'a behaviour is not passing' : 'a behaviour is not failing', findings: capFindings(findings) }
    }
    if (command === 'tests' && result.exitCode !== 0) {
      return { label, status: 'fail', reason: `\`${label}\` exited ${result.exitCode} with every behaviour passing: a test file failed to load, or a test outside the plan failed`, findings: tail }
    }
    return { label, status: 'pass', ...(exemptNote === undefined ? {} : { reason: exemptNote }), findings: [] }
  }
}
