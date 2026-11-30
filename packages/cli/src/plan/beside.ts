/**
 * What a plan keeps beside itself (RFC 0030 §9): its committed decision log, approvals and
 * revisions, and the page `plan:render` writes. `docs/plans/<slug>/plan.json` keeps the records
 * as `<record>.json` and `revisions/` in its directory; a plan named for its slug keeps
 * `<slug>.<record>.json` and `<slug>.revisions/`, so two plans in one directory do not share one.
 * Also the `git status` exclusions for those files, and who `git config` says is acting.
 */

import { chmod, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import type { z } from 'zod'

import { CliError, formatSchemaIssues } from '../cli-error'
import { toPosixRelative } from '../discovery'
import type { CapturedExec } from '../subprocess'
import { planDigest } from './identity'
import type { Plan, PlanDraft } from './schema'

export function planSiblingPath(planPath: string, record: 'decisions' | 'approvals' | 'proposal'): string {
  return besidePlan(planPath, `${record}.json`)
}

/**
 * The directory `plan:revise` records a plan's revisions in, one `<n>.json` each. Its name never
 * matches `plan.json` or `*.plan.json`, and plan discovery skips it by {@link isPlanRevisionsDirName}.
 */
export function planRevisionsDir(planPath: string): string {
  return besidePlan(planPath, 'revisions')
}

export function isPlanRevisionsDirName(name: string): boolean {
  return name === 'revisions' || name.endsWith('.revisions')
}

/** `comments.plan.json` and `comments.json` are both `comments`: the slug of a plan not named `plan.json`. */
export function planFileStem(name: string): string {
  return name.replace(/(\.plan)?\.json$/u, '')
}

/**
 * The plan file's slug: `comments.plan.json` and `comments.json` are both `comments`, and
 * `docs/plans/comments/plan.json` (the §9 layout) is named by its directory, as its sibling
 * records are. A handle, never an identity: two plans of one slug share a state file and a
 * step-id namespace, so the later run overwrites the earlier one's records.
 */
export function planSlug(planPath: string): string {
  const name = basename(planPath)
  if (name === 'plan.json') return basename(dirname(planPath))
  return planFileStem(name)
}

/** `name` beside a `plan.json`, `<stem>.<name>` beside any other plan. */
function besidePlan(planPath: string, name: string): string {
  const file = basename(planPath)
  return join(dirname(planPath), file === 'plan.json' ? name : `${planFileStem(file)}.${name}`)
}

/** A hidden temporary beside `target`. The `*.tmp` pathspecs of {@link planBesideExclusions} match this shape. */
export function temporaryBeside(target: string): string {
  return join(dirname(target), `.${basename(target)}.${process.pid}.${Date.now()}.tmp`)
}

/** The page `plan:render` writes when no `--output` is given. */
export function planOutputPath(planPath: string): string {
  return planPath.endsWith('.json') ? `${planPath.slice(0, -'.json'.length)}.html` : `${planPath}.html`
}

/**
 * `git status` pathspecs excluding what the plan commands write beside a plan: its page and,
 * with `records`, the plan, its approvals, proposal, decision log and revisions directory, plus a leftover
 * {@link writeFileAtomic} temporary of each file. `plan:next` never passes `records`: they are
 * committed, and a waiver in the log steers it. Relative to `root`; both paths must be real,
 * or a symlinked temp directory makes every one miss.
 */
export function planBesideExclusions(root: string, planPath: string, options: { records: boolean }): string[] {
  const own = [planOutputPath(planPath), ...(options.records ? [planPath, planSiblingPath(planPath, 'approvals'), planSiblingPath(planPath, 'decisions'), planSiblingPath(planPath, 'proposal')] : [])]
  const inside = (file: string): string | undefined => {
    const relative = toPosixRelative(root, file)
    return relative.startsWith('../') ? undefined : relative
  }
  const files = own.flatMap((file) => {
    const relative = inside(file)
    if (relative === undefined) return []
    const temporary = inside(join(dirname(file), `.${basename(file)}.`))!
    return [`:(exclude,literal)${relative}`, `:(exclude,glob)${globEscape(temporary)}*.tmp`]
  })
  // A literal pathspec naming a directory excludes everything under it, temporaries included.
  const revisions = options.records ? inside(planRevisionsDir(planPath)) : undefined
  return revisions === undefined ? files : [...files, `:(exclude,literal)${revisions}`]
}

function globEscape(path: string): string {
  return path.replace(/[*?[\]\\]/gu, (character) => `\\${character}`)
}

/** `git config` on a machine with no identity answers nothing, which the record simply omits. */
export async function gitAuthor(cwd: string, exec: CapturedExec): Promise<string | undefined> {
  const value = async (key: string): Promise<string | undefined> => {
    try {
      const run = await exec(['git', 'config', '--get', key], cwd)
      const text = run.stdout.trim()
      return run.exitCode === 0 && text.length > 0 ? text : undefined
    } catch {
      return undefined
    }
  }
  const name = await value('user.name')
  const email = await value('user.email')
  if (name && email) return `${name} <${email}>`
  return name ?? email
}

export interface BesideRecordRead<T> {
  value: T | undefined
  /** Set when a file exists and would not read; `value` is then `undefined`. */
  unreadable?: string
}

/** Absent is `value: undefined` with no reason; a file that exists and does not parse says why. */
export async function readBesideRecord<T>(path: string, schema: z.ZodType<T>, what: string): Promise<BesideRecordRead<T>> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { value: undefined }
    return { value: undefined, unreadable: `${path} could not be read: ${(error as Error).message}` }
  }
  let document: unknown
  try {
    document = JSON.parse(raw)
  } catch (error) {
    return { value: undefined, unreadable: `${path} is not valid JSON: ${(error as Error).message}` }
  }
  const parsed = schema.safeParse(document)
  if (!parsed.success) return { value: undefined, unreadable: `${path} does not match the ${what} schema:\n${formatSchemaIssues(parsed.error)}` }
  return { value: parsed.data }
}

/** Set on the Dev Center's readiness children (RFC 0030 §8), so a dropped `--dry-run` still writes nothing. */
export const PLAN_DRY_RUN_ENV = 'GUREN_PLAN_DRY_RUN'

/** Set by the Dev Center's decisions listener (RFC 0040 §12) to the digest the person confirmed. */
export const PLAN_EXPECT_DIGEST_ENV = 'GUREN_PLAN_EXPECT_DIGEST'

/**
 * Under {@link PLAN_EXPECT_DIGEST_ENV}, refuses a plan read as anything but the confirmed one, checked by the
 * command on the plan it acts on: the listener's own check ends before the child opens the file.
 */
export function requireConfirmedPlan(path: string, plan: PlanDraft | Plan): void {
  const expected = process.env[PLAN_EXPECT_DIGEST_ENV]
  if (expected === undefined || expected === '') return
  if (planDigest(plan) !== expected) throw new CliError(`${path} is not the plan that was confirmed: it changed after the confirmation was shown, so nothing was written.`)
}

/** Every plan writer calls this first: under {@link PLAN_DRY_RUN_ENV} a run may only check. */
export function refuseWriteInDryRun(path: string): void {
  if (process.env[PLAN_DRY_RUN_ENV] === '1') {
    throw new CliError(`Refusing to write ${path}: ${PLAN_DRY_RUN_ENV}=1 is set, so this run may only check.`)
  }
}

/**
 * Through a hidden temporary file beside the target, so a reader never sees half a record.
 * A symlinked target is written through to the file it names, and an existing file keeps its mode.
 */
export async function writeFileAtomic(path: string, content: string): Promise<void> {
  refuseWriteInDryRun(path)
  let target = path
  let mode: number | undefined
  try {
    target = await realpath(path)
    mode = (await stat(target)).mode & 0o7777
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const temporary = temporaryBeside(target)
  try {
    await writeFile(temporary, content, 'utf8')
    if (mode !== undefined) await chmod(temporary, mode)
    await rename(temporary, target)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}
