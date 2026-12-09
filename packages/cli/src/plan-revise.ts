/**
 * `guren plan:revise` (RFC 0030 §4, Part 3): a revision with no model call. The plan file as it
 * stands is the parent; the change arrives separately, as ops (`--ops`) or as an edited copy whose
 * ops `diffPlans()` derives (`--edited`). `createPlanRevision()` stamps them, the record is written
 * beside the plan, then the plan file becomes the result. Feedback (`--feedback`) supplies the locks
 * and answered questions that function enforces; turning comments into ops is `plan --revise`'s.
 * A proposed parent's revision stamps what it adds or renames beside the baseline (RFC 0040 §5).
 */

import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'

import { CliError, formatSchemaIssues } from './cli-error'
import { toPosixRelative } from './discovery'
import { plansSharingSlug, sharedSlugReason } from './plan-check'
import { readPlanFile } from './plan-render'
import { loadPlanAppState, type PlanAppState } from './plan/app-state'
import { approvalAt, describeUnapproved, PLAN_APPROVAL_GATED_COMMANDS, readPlanApprovals, readPlanApprovalStanding } from './plan/approvals'
import { writeFileAtomic } from './plan/beside'
import { readPlanDecisions } from './plan/decisions'
import { revisionStampsNeeded, takeRevisionStamps } from './plan/freshness'
import { FEEDBACK_STDIN, readJsonWithinLimit, readPlanFeedback, recoverStdinDash, type PlanFeedback } from './plan/feedback'
import { canonicalJson, planDigest } from './plan/identity'
import { readPlanProposal } from './plan/proposal'
import { readPlanRevisionRecords, writePlanRevisionRecord } from './plan/revision-records'
import { readSavedPlanFeedback, savedFeedbackFile } from './plan/saved-feedback'
import { createPlanRevision, diffPlans, type PlanReopenedElement, type PlanRevisionRejection, type PlanRevisionOp } from './plan/revision'
import { hasBaseline, planBaseline, PlanDraftSchema, planSchemaFor, planStamps, type Plan, type PlanDraft } from './plan/schema'
import { versionFor } from './plan/version'
import { planSlug } from './plan/state'

export const PLAN_REVISE_REPORT_VERSION = 1

/** What `--json` prints. */
export interface PlanReviseReport {
  reportVersion: typeof PLAN_REVISE_REPORT_VERSION
  /** `hash` is the result's; for a draft it is `planDigest()`, which names the draft's records and no approval. */
  plan: { file: string; title: string; hash: string; draft: boolean; screensFirst?: true }
  parent: string
  /** The revision record, relative to the application root, POSIX separators. */
  revisionFile: string
  ops: number
  /** Elements the feedback approved that an op changed with `reopens`. */
  reopened: PlanReopenedElement[]
  /** Questions the feedback answered, which the revision removed. */
  answered: string[]
  /** The review the Dev Center saved, read because `--feedback` was omitted: the file, or why it was left out. */
  savedFeedback?: { used: string } | { skipped: string }
  /** The plan has a baseline, so the new hash needs `plan:approve` before the gated commands accept it. */
  approvalNeeded: boolean
  /** The parent was proposed, so `plan:approve --propose` proposes the new hash. */
  proposed?: true
  /** Elements this revision of a proposed plan stamped beside the baseline (RFC 0040 §5). */
  stamped?: string[]
  /** Elements the decision log waived at the parent hash: a waiver names its hash, so the result inherits none. */
  waiversLeft: string[]
  decisionsUnreadable?: string
}

export interface PlanReviseFileOptions {
  /** A `{ "ops": [...] }` document, the shape a revising producer emits; `-` reads standard input. */
  ops?: string
  /** A full copy of the plan with the change made in it; `-` reads standard input. */
  edited?: string
  feedback?: string
  /** Every op derived from `edited` carries it as its `reason`. Required with `edited`. */
  message?: string
  /** Put on every op derived from `edited`; it only counts where the feedback approved the element. */
  reopens?: string
  /** What `revisionFile` is reported relative to. Defaults to `cwd`. */
  app?: string
  cwd?: string
  /** Test seam: where `-` reads from. */
  stdin?: () => AsyncIterable<Uint8Array>
  /** The application a proposed parent's revision stamps against; read from the app root by default, and only when an element needs a stamp. */
  appState?: (plan: Plan) => Promise<PlanAppState>
}

const DOCUMENT_FLAGS = ['ops', 'edited', 'feedback'] as const

export type PlanReviseDocumentFlags = Partial<Record<(typeof DOCUMENT_FLAGS)[number], string>>

/** The document flags with a `-` citty dropped read back ({@link recoverStdinDash}). */
export function withStdinDashes(args: PlanReviseDocumentFlags, rawArgs: readonly string[]): PlanReviseDocumentFlags {
  const recovered = { ...args }
  for (const flag of DOCUMENT_FLAGS) recovered[flag] = recoverStdinDash(recovered[flag], flag, rawArgs)
  return recovered
}

function refuseInputs(options: PlanReviseFileOptions): void {
  for (const flag of DOCUMENT_FLAGS) {
    if (options[flag] === '') throw new CliError(`--${flag} needs a file, or - for standard input.`)
  }
  if (options.ops === undefined && options.edited === undefined) {
    throw new CliError(
      `Pass the change as --ops <file> (a { "ops": [...] } document) or --edited <file> (a copy of the plan with the change made in it). ${
        options.feedback === undefined ? '' : 'Feedback alone changes nothing: plan:revise applies its approvals and answers to a change, and does not turn its comments into one.'
      }`.trim(),
    )
  }
  if (options.ops !== undefined && options.edited !== undefined) throw new CliError('Pass --ops or --edited, not both: a revision has one change.')
  const fromStdin = [options.ops, options.edited, options.feedback].filter((source) => source === FEEDBACK_STDIN)
  if (fromStdin.length > 1) throw new CliError('Only one of --ops, --edited and --feedback can read standard input (-); pass the others as files.')
  if (options.ops !== undefined && (options.message !== undefined || options.reopens !== undefined)) {
    throw new CliError('--message and --reopens apply to --edited. Each op in an --ops document carries its own reason and reopens.')
  }
  if (options.edited !== undefined && (options.message === undefined || options.message.trim() === '')) {
    throw new CliError('--edited needs --message: it is the reason every derived op records.')
  }
}

/**
 * The parent is the plan file as it stands, never a copy read from git. It is accepted as a draft
 * nobody approved, at an approved hash, or at the `result` a revision beside it records, so a plan
 * can be revised again before it is approved. This catches an edit made in place, not a forger:
 * the records are committed files anyone can write.
 */
async function requireRevisableParent(path: string, plan: PlanDraft | Plan): Promise<{ proposed: boolean }> {
  const standing = await readPlanApprovalStanding(path, plan)
  if (standing === undefined || standing.state === 'approved') return { proposed: false }
  if (standing.state === 'proposed') return { proposed: true }
  if (standing.state !== 'unapproved') throw new CliError(describeUnapproved(path, standing, 'it is not revised'))

  const read = await readPlanRevisionRecords(path)
  if (read.records.some((record) => record.revision.result === standing.hash)) return { proposed: await revisesProposal(path, standing.hash, read.records) }
  if (read.unreadable.length > 0) {
    throw new CliError(
      `${read.unreadable.join('\n')}\n${path} is not approved at its current hash ${standing.hash}, and a revision record that may name it will not read, so it is not revised. Fix the record, then run this again.`,
    )
  }
  throw new CliError(
    `${path} is not approved at its current hash ${standing.hash}, and no revision beside it names that hash: it was edited in place after approval, and the parent of a revision is a plan somebody approved or revised. Restore the approved plan (git checkout -- ${path}), keep the edit in a copy, and pass that copy as --edited <copy>.`,
  )
}

/**
 * Whether the revisions leading to `hash` start from the plan's proposal, with no approval on the way:
 * a second revision before the plan is proposed again stamps what it renames as the first did (RFC 0040 §5).
 */
async function revisesProposal(path: string, hash: string, records: ReadonlyArray<{ revision: { parent: string; result: string } }>): Promise<boolean> {
  const proposal = (await readPlanProposal(path)).value
  if (proposal === undefined) return false
  const approvals = (await readPlanApprovals(path)).value
  const parentOf = new Map(records.map((record) => [record.revision.result, record.revision.parent]))
  const seen = new Set<string>()
  for (let at: string | undefined = hash; at !== undefined && !seen.has(at); at = parentOf.get(at)) {
    if (approvals !== undefined && approvalAt(approvals, at) !== undefined) return false
    if (at === proposal.hash) return true
    seen.add(at)
  }
  return false
}

/** Any stat failure answers no: the read that follows reports it as a CliError, where `plan-render.ts`'s copy would throw it raw. */
async function isSameFile(a: string, b: string): Promise<boolean> {
  try {
    const [left, right] = await Promise.all([stat(a), stat(b)])
    return left.dev === right.dev && left.ino === right.ino
  } catch {
    return false
  }
}

async function readEditedPlan(
  parentPath: string,
  parent: PlanDraft | Plan,
  source: string,
  cwd: string,
  stdin: PlanReviseFileOptions['stdin'],
): Promise<{ child: PlanDraft | Plan; raw: string }> {
  if (source !== FEEDBACK_STDIN && (await isSameFile(resolve(cwd, source), parentPath))) {
    throw new CliError(
      `--edited names ${parentPath} itself, which is the parent. Keep the edit in a copy, restore the plan (git checkout -- ${parentPath} if it was committed), and pass the copy as --edited.`,
    )
  }
  const { document, raw, origin } = await readJsonWithinLimit(source, { what: 'edited plan', cwd, stdin })
  const parsed = planSchemaFor(document).safeParse(document)
  if (!parsed.success) throw new CliError(`The edited plan on ${origin} does not match the plan schema:\n${formatSchemaIssues(parsed.error)}`)
  if (canonicalJson(planBaseline(parsed.data)) !== canonicalJson(planBaseline(parent))) {
    throw new CliError(
      `The edited plan on ${origin} has ${hasBaseline(parsed.data) ? 'a different baseline' : 'no baseline'} from ${parentPath}${hasBaseline(parent) ? '' : ', which is a draft'}. A revision carries the baseline over unchanged; copy the plan with its baseline as it stands and edit the copy.`,
    )
  }
  if (canonicalJson(planStamps(parsed.data)) !== canonicalJson(planStamps(parent))) {
    throw new CliError(
      `The edited plan on ${origin} has other stamps than ${parentPath}. plan:revise writes them itself; copy the plan with its stamps as they stand and edit the copy.`,
    )
  }
  // No op names `planVersion`: a revision moves it only to the lowest version that reads the content it adds.
  const version = versionFor(parsed.data, parent.planVersion)
  if (parsed.data.planVersion !== version) {
    throw new CliError(
      `The edited plan on ${origin} declares planVersion ${parsed.data.planVersion}, and the revision would give it ${version}. A revision moves planVersion only when it adds what a newer version reads (a providers, config, env or navigation entry; a side effect's triggeredBy, a flow's event node or a behaviour's expect.sideEffects); leave it as ${version}.`,
    )
  }
  return { child: parsed.data, raw }
}

function describeRejections(rejections: PlanRevisionRejection[], edited: boolean): string {
  const lines = rejections.map((rejection) => `  ${rejection.message}`)
  const locked = [...new Set(rejections.filter((rejection) => rejection.kind === 'locked').map((rejection) => rejection.id))]
  if (locked.length > 0) {
    lines.push(
      edited
        ? `The feedback approved ${locked.join(', ')}. Say why they change with --reopens "<reason>" (every derived op carries it, and it counts only where an element was approved), or pass the ops with --ops to give each its own reopens.`
        : `The feedback approved ${locked.join(', ')}. Give each op on them a reopens reason.`,
    )
  }
  const kept = rejections.filter((rejection) => rejection.kind === 'answered-question-kept').map((rejection) => rejection.id)
  if (kept.length > 0) {
    lines.push(`Apply the answer to ${kept.join(', ')} to what it affects and remove the question${edited ? ' from the edited plan' : ' with a remove op'}.`)
  }
  if (rejections.some((rejection) => rejection.kind === 'feedback-mismatch')) {
    lines.push('Export the feedback again from the page plan:render writes for the plan as it stands.')
  }
  return lines.join('\n')
}

/** The result in the author's key order, leaving out a section the parent omitted and the result holds at its default. */
function revisedDocument(parentDocument: unknown, result: PlanDraft | Plan): Record<string, unknown> {
  const authored = typeof parentDocument === 'object' && parentDocument !== null ? (parentDocument as Record<string, unknown>) : {}
  const values = result as Record<string, unknown>
  const shape = PlanDraftSchema.shape as Record<string, { safeParse: (value: unknown) => { success: boolean; data?: unknown } }>
  const keys = [...Object.keys(authored).filter((key) => key in values), ...Object.keys(values).filter((key) => !(key in authored))]
  return Object.fromEntries(
    keys.flatMap((key) => {
      // A section absent when empty parses to an own key holding `undefined`, which no document writes.
      if (values[key] === undefined) return []
      if (!(key in authored) && key in shape) {
        const fallback = shape[key]!.safeParse(undefined)
        // A section with no default parses `undefined` to itself, and an entry it holds is no default.
        if (fallback.success && fallback.data !== undefined && canonicalJson(fallback.data) === canonicalJson(values[key])) return []
      }
      return [[key, values[key]]]
    }),
  )
}

/** The app root a discovered plan sits in, as `discoverPlanFiles()` finds plans: under `docs/plans/`, else beside it. */
function planAppRoot(path: string): string {
  const at = path.lastIndexOf(`${sep}docs${sep}plans${sep}`)
  return at >= 0 ? path.slice(0, at) : dirname(path)
}

/**
 * The review the Dev Center saved for this plan (RFC 0030 §8), applied only while it names the plan
 * as it stands: feedback on an earlier version would lock or answer elements the person never saw.
 */
async function savedFeedbackFor(root: string, path: string, plan: PlanDraft | Plan): Promise<{ feedback?: PlanFeedback; report: { used: string } | { skipped: string } } | undefined> {
  const slug = planSlug(path)
  const file = savedFeedbackFile(slug)
  const { saved, unreadable } = await readSavedPlanFeedback(root, slug)
  if (unreadable) return { report: { skipped: unreadable } }
  if (!saved) return undefined
  // As in the Dev Center overview: a review under a slug two plans share is attributed to neither.
  const shared = sharedSlugReason(path, await plansSharingSlug(root, path))
  if (shared !== undefined) return { report: { skipped: `${file} was not applied: ${shared}, so the review may be another plan's.` } }
  if (saved.planDigest !== planDigest(plan)) return { report: { skipped: `${file} was saved on another version of the plan, so it was not applied. Render the plan again and review it in the Dev Center.` } }
  return { feedback: saved.feedback, report: { used: file } }
}

export async function planReviseFile(planPath: string, options: PlanReviseFileOptions): Promise<PlanReviseReport> {
  refuseInputs(options)
  const cwd = options.cwd ?? process.cwd()
  const { path, plan, document } = await readPlanFile(planPath, cwd)
  const root = resolve(options.app ?? cwd)
  const { proposed } = await requireRevisableParent(path, plan)
  // The dev server writes the review under the app root, which a run from elsewhere without --app does not name.
  const saved = options.feedback === undefined ? await savedFeedbackFor(options.app ? root : planAppRoot(path), path, plan) : undefined
  const feedback = options.feedback === undefined ? saved?.feedback : await readPlanFeedback(options.feedback, { cwd, stdin: options.stdin })

  let edited: { child: PlanDraft | Plan; raw: string } | undefined
  let opsDocument: unknown
  if (options.ops !== undefined) {
    opsDocument = (await readJsonWithinLimit(options.ops, { what: 'ops', cwd, stdin: options.stdin })).document
  } else {
    edited = await readEditedPlan(path, plan, options.edited as string, cwd, options.stdin)
    let ops: PlanRevisionOp[]
    try {
      ops = diffPlans(plan, edited.child, { reason: options.message as string, ...(options.reopens === undefined ? {} : { reopens: options.reopens }) })
    } catch (error) {
      throw new CliError(`The edited plan cannot be expressed as ops on ${path}: ${(error as Error).message}`)
    }
    if (ops.length === 0) throw new CliError(`The edited plan is ${path} as it stands, so there is nothing to revise.`)
    opsDocument = { ops }
  }

  let created = createPlanRevision(plan, opsDocument, feedback ? { feedback } : {})
  if (!created.ok) {
    throw new CliError(`The revision of ${path} is refused, and nothing was written:\n${describeRejections(created.rejections, edited !== undefined)}`)
  }
  let stamped: string[] = []
  if (hasBaseline(plan)) {
    const needed = proposed ? revisionStampsNeeded(plan, created.plan) : []
    // The root plan:approve reads, so a stamp and the approval it settles judge one application.
    const load =
      options.appState ??
      (() => {
        if (!existsSync(join(root, 'package.json'))) {
          throw new CliError(`${path} is proposed, and ${root} holds no package.json to read the application from before its elements are stamped. Run plan:revise from the application root, as plan:approve is run, or pass --app.`)
        }
        return loadPlanAppState(root)
      })
    const app = needed.length > 0 ? await load(created.plan as Plan) : undefined
    const taken = takeRevisionStamps(plan, planStamps(plan), created.plan, app)
    if (taken.refused.length > 0) {
      throw new CliError(
        `The revision of ${path} is refused, and nothing was written. ${path} is proposed, so each element a revision adds or renames is stamped beside the baseline, and these could not be:\n${taken.refused.map((entry) => `  ${entry.id}: ${entry.reason}`).join('\n')}\nUnder a proposal a plan is revised before it is built: undo the work on these elements (or move what holds the name), run plan:revise again, then build them.`,
      )
    }
    if (canonicalJson(taken.stamps) !== canonicalJson(planStamps(plan))) {
      created = createPlanRevision(plan, opsDocument, { ...(feedback ? { feedback } : {}), stamps: taken.stamps })
      if (!created.ok) {
        throw new CliError(`The revision of ${path} is refused, and nothing was written:\n${describeRejections(created.rejections, edited !== undefined)}`)
      }
      stamped = needed.filter((id) => Object.hasOwn(taken.stamps, id))
    }
  }
  const { revision } = created
  // For a copy this is also where an edit no op expresses would show: writing it would miss the record, writing the result would drop the edit.
  const content =
    edited && revision.stamps === undefined
      ? edited.raw
      : `${JSON.stringify(revisedDocument(edited ? JSON.parse(edited.raw) : document, created.plan), null, 2)}\n`
  const reread = planSchemaFor(plan).safeParse(JSON.parse(content))
  if (!reread.success || planDigest(reread.data) !== revision.result) {
    throw new Error(
      `plan:revise would write a plan that does not read back as ${revision.result}; nothing was written.${edited ? ' Pass the change as --ops instead.' : ''}`,
    )
  }

  // The record first: a plan written without one would sit at a hash nothing names, and the next revise would refuse it.
  const recordPath = await writePlanRevisionRecord(path, revision)
  try {
    await writeFileAtomic(path, content)
  } catch (error) {
    throw new CliError(
      `The revision was recorded in ${recordPath}, but ${path} could not be written (${(error as Error).message}), so the plan is still at ${revision.parent}. Leave the record, which names a result the plan never reached, and run the command again.`,
    )
  }

  const decisions = await readPlanDecisions(path)
  const waiversLeft = (decisions.decisions?.waivers ?? []).filter((waiver) => waiver.planHash === revision.parent).map((waiver) => waiver.elementId)
  return {
    reportVersion: PLAN_REVISE_REPORT_VERSION,
    plan: {
      file: basename(path),
      title: created.plan.title,
      hash: revision.result,
      draft: !hasBaseline(created.plan),
      ...(created.plan.screens === 'first' ? { screensFirst: true as const } : {}),
    },
    parent: revision.parent,
    revisionFile: toPosixRelative(root, recordPath),
    ops: revision.ops.length,
    reopened: created.reopened,
    answered: (feedback?.answers ?? []).map((answer) => answer.questionId),
    ...(saved ? { savedFeedback: saved.report } : {}),
    approvalNeeded: hasBaseline(created.plan),
    ...(proposed ? { proposed: true as const } : {}),
    ...(stamped.length > 0 ? { stamped } : {}),
    waiversLeft,
    ...(decisions.unreadable ? { decisionsUnreadable: decisions.unreadable } : {}),
  }
}

export function formatPlanRevise(report: PlanReviseReport, planArgument: string): string {
  const named = report.plan.draft ? 'draft digest' : 'hash'
  const lines = [
    `${report.plan.title} (${report.plan.file})`,
    '',
    `Revised ${named} ${report.parent} into ${report.plan.hash}: ${report.ops} op(s), recorded in ${report.revisionFile}.`,
  ]
  if (report.reopened.length > 0) {
    lines.push('Reopened, though the feedback approved them:', ...report.reopened.map((entry) => `  ${entry.id} (ops[${entry.op}]): ${entry.reason}`))
  }
  if (report.savedFeedback && 'used' in report.savedFeedback) lines.push(`Applied the review saved in ${report.savedFeedback.used}.`)
  if (report.savedFeedback && 'skipped' in report.savedFeedback) lines.push(`Warning: ${report.savedFeedback.skipped}`)
  if (report.answered.length > 0) lines.push(`Answered and removed: ${report.answered.join(', ')}`)
  if (report.waiversLeft.length > 0) {
    lines.push(
      `Warning: the decision log waived ${report.waiversLeft.join(', ')} at the parent hash, and a waiver does not carry over to a revision. Waive them again with plan:waive once the revision is approved, or withdraw them with plan:waive --remove.`,
    )
  }
  if (report.stamped) lines.push(`Stamped beside the baseline, as the application reads before they are built: ${report.stamped.join(', ')}`)
  if (report.decisionsUnreadable) lines.push(`Warning: the decision log could not be read, so its waivers were not compared: ${report.decisionsUnreadable}`)
  const proposeHint = report.plan.screensFirst
    ? ` Its screens are built first: guren plan:approve ${planArgument} --propose proposes it instead, and its screens task is worked from the proposal.`
    : ''
  lines.push(
    '',
    report.proposed
      ? `Next: guren plan:approve ${planArgument} --propose. The proposal names the parent hash, so propose the plan again at the new one${report.plan.screensFirst ? '; a screens step verified at the old hash is verified again' : ''}.`
      : report.approvalNeeded
      ? `Next: guren plan:approve ${planArgument}. No approval names the new hash yet, so ${PLAN_APPROVAL_GATED_COMMANDS.join(', ')} refuse the plan until then.${proposeHint}`
      : `Next: guren plan:render ${planArgument} to review the revised draft, then guren plan:approve ${planArgument}.${proposeHint}`,
  )
  return lines.join('\n')
}
