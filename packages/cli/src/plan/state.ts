/**
 * `.guren/plans/<slug>.state.json` (RFC 0030 §6): what `plan:verify` records and a fresh
 * clone lacks, one result per step at the fingerprint it ran at. It is git-ignored through
 * a `.gitignore` written beside it, since a committed "verified" is a claim nobody on the
 * new machine has checked. A record names the digest of the plan it ran against, which is
 * how a result from another plan or revision is told apart from a drifted one. It also
 * carries the step the loop is on (§7). Writes are read-modify-write with no lock: two runs
 * over one slug lose each other's records.
 */

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { z } from 'zod'

import { formatSchemaIssues } from '../cli-error'
import { planDigest } from './identity'
import { PLAN_VERIFY_COMMANDS } from './tasks'

// What keys a record, exported beside the records so their readers and tests import one module.
export { planDigest }
export { planSlug } from './beside'

export const PLAN_STATE_VERSION = 1

/** Where state lives under the application root. `plan:verify` writes the `.gitignore` there. */
export const PLAN_STATE_DIR = '.guren/plans'
const STATE_SUFFIX = '.state.json'
// `.*.tmp` is `writeFileAtomic()`'s temporary file, which a write killed before its rename leaves behind.
export const PLAN_STATE_GITIGNORE = '*.state.json\n*.feedback.json\n*.merge-approval.json\n.*.tmp\n.gitignore\n'

const PlanCommandRecordSchema = z.object({
  command: z.enum(PLAN_VERIFY_COMMANDS),
  /** What ran, e.g. `bun run typecheck`, `bun test tests/a.test.ts`. */
  label: z.string(),
  status: z.enum(['pass', 'fail', 'blocked']),
  durationMs: z.number().int().nonnegative(),
  reason: z.string().optional(),
  findings: z.array(z.string()),
})

const PlanFingerprintSchema = z.object({
  /** App-relative path → SHA-256 of the file's bytes, or `null` for a file that could not be read, which never matches. */
  files: z.record(z.string(), z.string().nullable()),
  environment: z.object({
    runtime: z.string(),
    platform: z.string(),
    arch: z.string(),
    hostname: z.string(),
  }),
})

const PlanStepWorkFileSchema = z.object({
  /** App-relative, POSIX separators. */
  path: z.string(),
  /** `null` for a binary file, which `git diff --numstat` prints as `-`. */
  added: z.number().int().nonnegative().nullable(),
  removed: z.number().int().nonnegative().nullable(),
})

/**
 * Files touched and lines changed by the work that implemented a step (RFC 0030 §7), from the
 * commit the step's mark names to the working tree. `settled` once a run of the step verified:
 * later runs, a drift re-check among them, carry it unchanged. See `plan/work.ts`.
 */
export const PlanStepWorkSchema = z.discriminatedUnion('measured', [
  z.object({
    measured: z.literal(true),
    from: z.string(),
    files: z.array(PlanStepWorkFileSchema),
    /** Summed over the text files. */
    added: z.number().int().nonnegative(),
    removed: z.number().int().nonnegative(),
    settled: z.boolean(),
  }),
  z.object({ measured: z.literal(false), reason: z.string(), settled: z.boolean() }),
])

/**
 * A behaviour's test seen failing in a verified `tests:fail` run, before its implementation existed,
 * at `shape` (`behaviourShape()`). No later run can see it again, so a record of the step carries it
 * forward, across revisions that leave the shape as it was. See `carriedRedRuns()`.
 */
const PlanRedRunSchema = z.object({ shape: z.string(), ranAt: z.string() })

/**
 * The order failure a failed case's junit message carried (RFC 0046 §4, `readOrderPayload()`).
 * Absent where Bun wrote no message (1.3.x).
 */
const PlanOrderFailureSchema = z.object({
  outcome: z.enum(['violated', 'unexercised', 'unreadable']),
  key: z.string().optional(),
  direction: z.enum(['asc', 'desc']).optional(),
  at: z.number().int().positive().optional(),
  rows: z.array(z.string()),
  reason: z.string().optional(),
})

/** The rows failure a failed case's junit message carried (RFC 0047 §3, `readRowsPayload()`); absent as an order failure is. */
const PlanRowsFailureSchema = z.object({
  outcome: z.enum(['violated', 'unexercised', 'unreadable']),
  expected: z.enum(['has', 'missing']),
  pattern: z.record(z.string(), z.unknown()),
  at: z.number().int().positive().optional(),
  count: z.number().int().nonnegative().optional(),
  rows: z.array(z.string()),
  reason: z.string().optional(),
})

export const PlanStepRecordSchema = z.object({
  outcome: z.enum(['verified', 'failed', 'blocked', 'incomplete']),
  /** {@link planDigest} of the plan the step was verified against. */
  planDigest: z.string(),
  ranAt: z.string(),
  durationMs: z.number().int().nonnegative(),
  commands: z.array(PlanCommandRecordSchema),
  acceptance: z.array(
    z.object({ id: z.string(), status: z.enum(['pending', 'failing', 'passing']), red: PlanRedRunSchema.optional(), order: PlanOrderFailureSchema.optional(), rows: PlanRowsFailureSchema.optional() }),
  ),
  /** Elements the step owns that were not at their completion state, `id: state`; empty when a command failed or was blocked. */
  incomplete: z.array(z.string()),
  /**
   * Elements the step owns that a waiver covered, so they were neither judged nor fingerprinted
   * (RFC 0030 §6). Defaulted: a state file written before the field existed is still a state file.
   */
  waived: z.array(z.string()).default([]),
  fingerprint: PlanFingerprintSchema,
  /** Absent on a record written before the field existed. */
  work: PlanStepWorkSchema.optional(),
  /**
   * The side effects this step's verified `tests` run held its behaviours to asserting on a fake (RFC 0044 §4),
   * the only reach to one a record carries: a record written before the check lifts none.
   */
  assertedSideEffects: z.array(z.string()).optional(),
  /**
   * Under a proposal, a screens step's run that found work beyond the screens (RFC 0040 §5): an added element of another
   * task built, or a route the screens create taken off its fixture. Each fails the step until it is undone or approved.
   */
  beyondScreens: z.array(z.string()).optional(),
})

const PlanStallSchema = z.object({
  at: z.string(),
  reason: z.string(),
  /** The last failing verification, as the hook printed it; absent where the hook verified nothing. */
  output: z.string().optional(),
  /** `approval` where no approval named the plan's hash, a stall `plan:next` drops once one does. */
  cause: z.literal('approval').optional(),
})

/**
 * The step the implementation loop is on (RFC 0030 §7): `plan:next` marks it, the Stop hook
 * verifies it on every stop and counts its continuations here, and `stalled` is where the
 * hook gave up, which the next `plan:next` reports and clears.
 */
const PlanActiveStepSchema = z.object({
  /** The plan file, relative to the application root, POSIX separators. */
  plan: z.string(),
  step: z.string(),
  startedAt: z.string(),
  /**
   * The commit HEAD named when the step was first marked, kept when it is marked again. `null`
   * where git could not read HEAD; absent on a mark written before the field existed.
   */
  from: z.string().nullable().optional(),
  /** Stops the hook has blocked on this step since it was marked. */
  continuations: z.number().int().nonnegative(),
  /** A digest of the record the last continuation was blocked on; the same one again is no progress. */
  lastSignature: z.string().optional(),
  stalled: PlanStallSchema.optional(),
})

export const PlanStateSchema = z.object({
  stateVersion: z.literal(PLAN_STATE_VERSION),
  steps: z.record(z.string(), PlanStepRecordSchema),
  active: PlanActiveStepSchema.optional(),
})

export type PlanCommandRecord = z.infer<typeof PlanCommandRecordSchema>
export type PlanFingerprint = z.infer<typeof PlanFingerprintSchema>
export type PlanRedRun = z.infer<typeof PlanRedRunSchema>
export type PlanStepRecord = z.infer<typeof PlanStepRecordSchema>
export type PlanStepWork = z.infer<typeof PlanStepWorkSchema>
export type PlanStepWorkFile = z.infer<typeof PlanStepWorkFileSchema>
export type PlanStall = z.infer<typeof PlanStallSchema>
export type PlanActiveStep = z.infer<typeof PlanActiveStepSchema>
export type PlanState = z.infer<typeof PlanStateSchema>

export interface PlanStateRead {
  state: PlanState | undefined
  /** Set when a file exists and would not read; `state` is then `undefined`. */
  unreadable?: string
}

export function planStatePath(appRoot: string, slug: string): string {
  return join(appRoot, PLAN_STATE_DIR, `${slug}${STATE_SUFFIX}`)
}

/** Absent is `state: undefined` with no reason; a file that exists and does not parse says why. */
export async function readPlanState(appRoot: string, slug: string): Promise<PlanStateRead> {
  const path = planStatePath(appRoot, slug)
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { state: undefined }
    return { state: undefined, unreadable: `${path} could not be read: ${(error as Error).message}` }
  }
  let document: unknown
  try {
    document = JSON.parse(raw)
  } catch (error) {
    return { state: undefined, unreadable: `${path} is not valid JSON: ${(error as Error).message}` }
  }
  const parsed = PlanStateSchema.safeParse(document)
  if (!parsed.success) return { state: undefined, unreadable: `${path} does not match the state schema:\n${formatSchemaIssues(parsed.error)}` }
  return { state: parsed.data }
}

/** Every state file under the application root, by slug; an app with none has none. */
export async function listPlanStates(appRoot: string): Promise<Array<PlanStateRead & { slug: string }>> {
  let names: string[]
  try {
    names = await readdir(join(appRoot, PLAN_STATE_DIR))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const states: Array<PlanStateRead & { slug: string }> = []
  for (const name of names.filter((candidate) => candidate.endsWith(STATE_SUFFIX)).sort()) {
    const slug = name.slice(0, -STATE_SUFFIX.length)
    states.push({ slug, ...(await readPlanState(appRoot, slug)) })
  }
  return states
}

/**
 * The state directory with a `.gitignore` that ignores the state files and itself, so nothing
 * here is ever untracked: a file that does not ignore itself reads as a dirty tree. The line is
 * appended to one that lacks it, exact-line matching, so a pattern someone added beside it stays.
 */
export async function ensurePlanStateIgnored(appRoot: string): Promise<void> {
  const dir = join(appRoot, PLAN_STATE_DIR)
  await mkdir(dir, { recursive: true })
  const ignore = join(dir, '.gitignore')
  const current = await readFile(ignore, 'utf8').catch(() => undefined)
  if (current === undefined) {
    await writeFile(ignore, PLAN_STATE_GITIGNORE, 'utf8')
    return
  }
  const lines = current.split('\n')
  const missing = PLAN_STATE_GITIGNORE.split('\n').filter((line) => line !== '' && !lines.includes(line))
  if (missing.length > 0) await writeFile(ignore, `${current.replace(/\n?$/u, '\n')}${missing.join('\n')}\n`, 'utf8')
}

/**
 * Read-modify-write of one slug's state. A state file that would not read is replaced
 * whole: its records were written against other code, and keeping them beside a fresh one
 * would let the unreadable half pass for verified on a later read.
 */
async function updatePlanState(appRoot: string, slug: string, mutate: (state: PlanState) => void): Promise<string> {
  const read = await readPlanState(appRoot, slug)
  const state: PlanState = read.state ?? { stateVersion: PLAN_STATE_VERSION, steps: {} }
  mutate(state)

  await ensurePlanStateIgnored(appRoot)
  const path = planStatePath(appRoot, slug)
  await writeFile(path, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  return path
}

/** Replaces one step's record, keeping the others. */
export function writePlanStepRecord(appRoot: string, slug: string, stepId: string, record: PlanStepRecord): Promise<string> {
  return updatePlanState(appRoot, slug, (state) => {
    state.steps[stepId] = record
  })
}

/** Marks the step the loop is on, or with `undefined` that it is on none. */
export function writePlanActiveStep(appRoot: string, slug: string, active: PlanActiveStep | undefined): Promise<string> {
  return updatePlanState(appRoot, slug, (state) => {
    if (active === undefined) delete state.active
    else state.active = active
  })
}
