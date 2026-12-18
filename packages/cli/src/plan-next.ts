/**
 * `guren plan:next` (RFC 0030 §7): the next step of a plan to implement, with what that step
 * needs and nothing of the rest, and the mark the Stop hook reads to know which step a
 * session is on. It spawns no command: the records under `.guren/plans/` say what is
 * verified, the plan says what the step covers. A plan with a baseline also has the app read
 * (the routes file is imported), so a step on stale context (§4) is held and named.
 * A dirty tree is refused unless it is the marked step's own work: one step is one commit, and a
 * plan with a baseline no approval names is refused before anything is read or marked (§4).
 */

import { realpath } from 'node:fs/promises'
import { basename, relative, resolve } from 'node:path'

import { isConfirmedApiOnlyApp } from './app-surface'
import { runGit } from './changed-files'
import { CliError } from './cli-error'
import { devCenterPlanLine, planPagePath } from './dev-center-links'
import { toPosixRelative } from './discovery'
import { refuseSharedPlanSlug } from './plan-check'
import { readPlanFile } from './plan-render'
import { planScaffoldEntriesWork, planScaffoldTargets, planScreensPromotion, type PlanScaffoldTargets, type PlanScreensPromotion } from './plan-scaffold'
import { planStatusFile } from './plan-status'
import { loadPlanAppState, type PlanAppState } from './plan/app-state'
import { approvedAcceptance, requirePlanWork, workedWhileProposed, type PlanApprovedStanding } from './plan/approvals'
import { behaviourSetup } from './plan/seed-rows'
import { planBesideExclusions } from './plan/beside'
import { describeCloseBlockers, formatCloseBlocker, type CloseBlocker } from './plan/close-remedy'
import { PLAN_COMMAND_FORM, refusedPlanCommands } from './plan/command-allowlist'
import { planDecisionsPath, type PlanWaiver } from './plan/decisions'
import { judgeFreshness } from './plan/freshness'
import { hasBaseline } from './plan/render'
import { listPlanElements, type PlanAcceptance, type PlanDraft, type PlanElementSection, type PlanOrder } from './plan/schema'
import { describeDependency, HELD_STEP_REMEDY, judgeStepContext, stepInProgress, type PlanStepContext, type PlanStepContextElement } from './plan/step-context'
import { ensurePlanStateIgnored, PLAN_STATE_DIR, planDigest, planSlug, planStatePath, readPlanState, writePlanActiveStep, type PlanActiveStep, type PlanStall, type PlanStepRecord } from './plan/state'
import { planScaffoldCommandLine, planScaffoldCoverage, planScaffoldEntriesCommandLine, planScaffoldMountCommandLine, planScaffoldMounts, emitScreensScaffold } from './plan/scaffold'
import { closesPlan } from './plan/status'
import { readPlanConsoleCommand } from './plan/console-command'
import { derivePlanTasks, describePlanTask, listPlanSteps, SCREENS_TASK_ID, planCommandPlacements, planLaterRelationships, planScreensWrites, type PlanDerivedStep, type PlanLaterRelationship, type PlanDerivedTask, type PlanTaskDerivation, type PlanTaskTitle } from './plan/tasks'
import { validatePlan, type PlanCheckResult } from './plan/validate'
import { hashFiles, readPlanWaivers, recordDrift, recordStillHolds, type PlanWaiversRead } from './plan/verification'
import { readStepStart } from './plan/work'
import { NAVIGATION_CONFIG_FILE, readNavigationEntries } from './navigation-file'
import { planNavigationWork, type PlanNavigationWork } from './plan/navigation-commands'
import { isRoutesFileMounted } from './routes-check'
import { pathExists } from './utils'

export const PLAN_NEXT_REPORT_VERSION = 1

export interface PlanNextElement {
  id: string
  section: PlanElementSection
  /** The plan's element, verbatim. */
  element: unknown
  /** Set where the decision log waives this element at the plan's hash: it is nobody's work. */
  waived?: { reason: string; at: string; by?: string }
}

/** A relationship by the plan's ids: the declaring model, its name and type, and its target. */
export interface PlanNextRelationship {
  model: string
  name: string
  type: PlanLaterRelationship['relationship']['type']
  target: string
}

export interface PlanNextStep extends Pick<PlanDerivedStep, 'id' | 'kind' | 'verify' | 'generates' | 'part'> {
  taskId: string
  task: PlanTaskTitle
  /** The elements the step completes. */
  elements: PlanNextElement[]
  /** The screens task's (RFC 0040 §5): the pages it writes and the routes it registers on their prototype fixtures, which later steps complete. */
  creates?: PlanNextElement[]
  /**
   * Relationships an earlier task's model declares that wait on this step's work (RFC 0030 §5,
   * Order): written in the declaring model's file, judged here.
   */
  relationships?: PlanNextRelationship[]
  /** The behaviours the step writes or must see pass. */
  acceptance: PlanAcceptance[]
  /** A commands step's: the commands a behaviour of its task runs (RFC 0046 §3), whose `handle()` is due where those behaviours must pass. */
  runCommands?: string[]
  /** Commands generated in an earlier step of the task whose `handle()` is this step's work, since its behaviours are judged here. */
  handleDue?: string[]
  /** Per command a behaviour of the step runs, the name its test passes to `TestApp.console()`; absent where the call names none. */
  consoleNames?: Record<string, string>
  /** Where the Stop hook gave up on this step; cleared by this call, so the next run of the loop is asked again. */
  stalled?: PlanStall
  /** What the step depends on whose freshness is unstamped or unjudged (§4); it holds nothing. */
  unconfirmed?: PlanStepContextElement[]
  /** Set where the step was verified and only these fingerprinted files changed since: it is re-checked, not re-implemented. */
  drifted?: string[]
  /**
   * The plan hash the step was verified against, where that is not this one: after a revision,
   * the step is re-checked with `plan:verify` before anything is implemented.
   */
  verifiedAt?: string
  /**
   * A scaffold or tests step of an approved plan with targets on disk, which plan:scaffold refuses:
   * `plan:verify` is what it needs, and `missing` is written by hand. `earlier` is its record where
   * that names another plan hash: built under an earlier version of the plan. Leaves out `scaffold`.
   */
  /** `command` is set for a tests or screens pages step that plan:scaffold adds the `missing` targets to. */
  scaffolded?: PlanScaffoldTargets & { command?: string; earlier?: { planHash: string; outcome: PlanStepRecord['outcome'] } }
  /** A scaffold step's: the command that writes it, the `generates` it writes, and those the `http` step writes by hand. A tests step's `writes` are its behaviours, one test skeleton each. */
  scaffold?: { command: string; writes: string[]; leaves: string[] }
  /**
   * The http step holding the routes a scaffold step wrote: the command that mounts their file,
   * the step's elements that scaffold wrote as stubs, and those it left to write by hand.
   */
  mount?: { command: string; file: string; scaffolded: string[]; byHand: string[] }
  /**
   * An http step of an entity whose routes file the screens task wrote (RFC 0040 §5): the step's routes in it on their
   * fixtures, the file once every route names its action, binds and declares its tool, and what the step writes by hand.
   */
  promote?: PlanScreensPromotion
  /**
   * An http step of an approved plan owning added providers or env keys still missing: the command that writes
   * them (each provider an empty shell registered in `createApp()`, each key in `config/env.ts`), and what it writes.
   */
  entries?: { command: string; providers: string[]; env: string[] }
  /**
   * A step of an approved plan owning navigation entries still to write (RFC 0040 §5): per element the `nav:add` or
   * `nav:remove` command, and what the commands cannot say, written by hand. `blocked` says why no command is named:
   * the file is absent or the writer cannot read it.
   */
  navigation?: { work: PlanNavigationWork[]; blocked?: string }
  /**
   * An http step's: the added or renamed views its actions render. `pages.gen.ts` names a page only once
   * its file exists, and the task's last http step typechecks, so each is written here as a stub the pages step completes.
   */
  pageStubs?: Array<{ view: string; page: string }>
}

export interface PlanNextStaleElement extends PlanStepContextElement {
  /** The §2 checks re-run for the element against the application as it reads now; passes left out. */
  checks: Array<Pick<PlanCheckResult, 'key' | 'status' | 'message'>>
}

/** A step held because what it depends on changed since approval (RFC 0030 §4). */
export interface PlanNextHeldStep {
  id: string
  taskId: string
  stale: PlanNextStaleElement[]
  /** The Stop hook's stall on this step, reported here since the step is not returned. */
  stalled?: PlanStall
}

/** What `--json` prints. */
export interface PlanNextReport {
  reportVersion: typeof PLAN_NEXT_REPORT_VERSION
  plan: { file: string; title: string; hash: string | null }
  /** The Dev Center page of this plan, for the person deciding what the agent cannot. */
  devCenter: string
  /** Steps whose record still holds, in task order. */
  verified: string[]
  /** The verified steps whose record fingerprinted nothing: done on their commands, their elements never lifted by `plan:status`. */
  onCommandsAlone: string[]
  /** `null` when every step is verified, or every one left is held or waits on one that is. */
  step: PlanNextStep | null
  /** In task order; always empty for a draft, which has no baseline to be stale against. */
  held: PlanNextHeldStep[]
  /** Steps behind a held one: later in its task, or in a task waiting for it. */
  waiting: Array<{ id: string; on: string[]; stalled?: PlanStall }>
  /** Relative to the application root, POSIX separators. */
  stateFile: string
  /** The decision log beside the plan, relative to the application root; it need not exist. */
  decisionsFile: string
  /** Set when a decision log exists and would not read, so no waiver was applied to this report. */
  decisionsUnreadable?: string
  /** Set when the application could not be read for a plan with a baseline, so no step was held. */
  freshnessUnreadable?: string
  /**
   * With every step verified: the elements `plan:status` still does not count as verified or
   * waived, which `plan:close` refuses, each as its refusal prints it. Absent while a step is left.
   */
  unverified?: CloseBlocker[]
  /** Set when every step is verified and the application could not be read to list `unverified`. */
  unverifiedUnreadable?: string
  /**
   * A proposed screens-first plan's steps outside its screens task, in task order, which wait for the approval
   * (RFC 0040 §5); a step of the screens task waiting on one of them is in `waiting`.
   */
  awaitingApproval?: string[]
}

export interface PlanNextFileOptions {
  appRoot: string
  /** Read only for a plan with a baseline. Defaults to {@link loadPlanAppState} without `detail`. */
  app?: PlanAppState | (() => Promise<PlanAppState>)
  cwd?: string
  now?: () => Date
  /** Read once every step is verified, for `unverified`. Defaults to {@link loadPlanAppState} with `detail`. */
  statusApp?: PlanAppState | (() => Promise<PlanAppState>)
}

/** The items a section holds; some sections are nested inside another's items. */
function sectionItems(plan: PlanDraft, section: PlanElementSection): ReadonlyArray<{ id: string }> {
  switch (section) {
    case 'columns':
      return plan.models.flatMap((model) => model.columns)
    case 'actions':
      return plan.controllers.flatMap((controller) => controller.actions)
    case 'acceptance':
      return plan.tasks.flatMap((task) => task.acceptance)
    default:
      return plan[section] ?? []
  }
}

function relationshipsOf(plan: PlanDraft, derivation: PlanTaskDerivation, stepId: string): Pick<PlanNextStep, 'relationships'> {
  const relationships = planLaterRelationships(plan, derivation)
    .filter((later) => later.stepId === stepId)
    .map((later) => ({ model: later.model.id, name: later.relationship.name, type: later.relationship.type, target: later.relationship.target }))
  return relationships.length > 0 ? { relationships } : {}
}

function elementsOf(plan: PlanDraft, ids: readonly string[], waivers: ReadonlyMap<string, PlanWaiver>): PlanNextElement[] {
  const wanted = new Set(ids)
  const found: PlanNextElement[] = []
  for (const { id, section } of listPlanElements(plan)) {
    if (!wanted.has(id)) continue
    const waiver = waivers.get(id)
    found.push({
      id,
      section,
      element: sectionItems(plan, section).find((item) => item.id === id),
      ...(waiver ? { waived: { reason: waiver.reason, at: waiver.at, ...(waiver.by ? { by: waiver.by } : {}) } } : {}),
    })
  }
  return found
}

/**
 * The steps of a plan with a baseline that depend on a non-fresh element, keyed by step id.
 * A load that throws holds nothing: it is not evidence that anything changed.
 */
async function stepContexts(
  plan: PlanDraft,
  derivation: PlanTaskDerivation,
  options: PlanNextFileOptions,
  inProgress: string | undefined,
): Promise<{ contexts: Map<string, PlanStepContext>; app?: PlanAppState; unreadable?: string }> {
  if (!hasBaseline(plan)) return { contexts: new Map() }
  let app: PlanAppState
  try {
    const source = options.app ?? (() => loadPlanAppState(options.appRoot))
    app = typeof source === 'function' ? await source() : source
  } catch (error) {
    return { contexts: new Map(), unreadable: error instanceof Error ? error.message : String(error) }
  }
  return { contexts: judgeStepContext(plan, judgeFreshness(plan, app), derivation, { inProgress }), app }
}

/** What `plan:close` would still refuse once every step is verified; a load that throws is reported, never fatal. */
async function unverifiedElements(
  path: string,
  plan: PlanDraft,
  derivation: PlanTaskDerivation,
  root: string,
  options: PlanNextFileOptions & { planArgument: string },
  waivers: PlanWaiversRead,
  approval: PlanApprovedStanding | undefined,
): Promise<Pick<PlanNextReport, 'unverified' | 'unverifiedUnreadable'>> {
  try {
    const status = await planStatusFile(path, { app: options.statusApp ?? (() => loadPlanAppState(root, { detail: true })), appRoot: root, read: { path, plan }, waivers, approval })
    const open = status.elements.filter((element) => !closesPlan(element))
    return { unverified: describeCloseBlockers(plan, derivation, open, options.planArgument, approvedAcceptance(approval)) }
  } catch (error) {
    return { unverifiedUnreadable: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * A draft is never scaffolded (plan:scaffold refuses it). A scan that throws leaves the step one to
 * scaffold, and plan:scaffold's own refusal then names the way on.
 */
async function scaffoldedAlready(
  root: string,
  path: string,
  plan: PlanDraft,
  next: { task: PlanDerivedTask; step: PlanDerivedStep },
  earlier: PlanStepRecord | undefined,
  planArgument: string,
): Promise<PlanNextStep['scaffolded']> {
  if (!hasBaseline(plan)) return undefined
  const targets = await planScaffoldTargets(root, path, plan, next.task, next.step).catch(() => undefined)
  if (!targets || targets.existing.length === 0) return undefined
  // A tests or screens pages step is added to: plan:scaffold writes what a revision added beside what is there.
  const adds = targets.missing.length > 0 && (next.step.kind === 'tests' || (next.step.kind === 'pages' && next.task.title.kind === 'screens'))
  return {
    ...targets,
    ...(adds ? { command: planScaffoldCommandLine(planArgument, next.step.id) } : {}),
    ...(earlier ? { earlier: { planHash: earlier.planDigest, outcome: earlier.outcome } } : {}),
  }
}

/** The step hands a plan's commands to the implementing agent as written, so one the allowlist refuses stops the whole plan (§8). */
function refuseDisallowedCommands(path: string, plan: PlanDraft): void {
  const refused = refusedPlanCommands(plan.commands).map(({ id, quoted, reason }) => `  ${id}: ${quoted} is refused: ${reason}`)
  if (refused.length === 0) return
  throw new CliError(
    `${basename(path)} carries commands the implementing agent would run as written, so no step of it is handed out:\n${refused.join('\n')}\n`
      + `A plan's commands are ${PLAN_COMMAND_FORM} naming a generator; fix them in the plan (plan:render shows each finding), and approve it again if it was approved.`,
  )
}

export async function planNextFile(planPath: string, options: PlanNextFileOptions): Promise<PlanNextReport> {
  const { path, plan } = await readPlanFile(planPath, options.cwd)
  // Before the tree is read or a step marked: an unapproved plan hands out no work, whatever else is wrong.
  const standing = await requirePlanWork(path, plan, 'no step of it is handed out')
  const approval = standing?.state === 'approved' ? standing : undefined
  const proposed = standing?.state === 'proposed'
  // A draft passes the gate above without §2 having run, and an approval may predate the allowlist.
  refuseDisallowedCommands(path, plan)
  const root = options.appRoot
  await refuseSharedPlanSlug(root, path, 'no step of it is handed out')
  const derivation = derivePlanTasks(plan, { apiOnly: await isConfirmedApiOnlyApp(root).catch(() => false) })
  const digest = planDigest(plan)
  const slug = planSlug(path)
  const state = (await readPlanState(root, slug)).state
  const records = state?.steps ?? {}
  // A stall the approval gate recorded is answered by passing that gate, which this run just did:
  // it is not reported, and the step starts over on a fresh mark like any other stall's.
  const marked = state?.active
  const answered = marked?.stalled?.cause === 'approval'
  const previous = answered ? { ...marked, stalled: undefined } : marked
  const hashes = await hashFiles(root, Object.values(records).flatMap((record) => Object.keys(record.fingerprint.files)))
  const log = await readPlanWaivers(path, plan)
  // With every record standing nothing can be held, and the one read left is the detail load below.
  const allStand = listPlanSteps(derivation).every(({ step }) => {
    const record = records[step.id]
    return record !== undefined && recordStillHolds(record, digest, hashes, log.waived)
  })
  const judged = allStand ? { contexts: new Map<string, PlanStepContext>() } : await stepContexts(plan, derivation, options, stepInProgress(previous))
  const stallOf = (stepId: string): { stalled?: PlanStall } => (previous?.step === stepId && previous.stalled ? { stalled: previous.stalled } : {})

  const verified: string[] = []
  const onCommandsAlone: string[] = []
  const held: PlanNextHeldStep[] = []
  const waiting: PlanNextReport['waiting'] = []
  const awaitingApproval: string[] = []
  // A held step holds the rest of its task and every task waiting for it: a step depends on the ones before it.
  const heldBy = new Map<string, Set<string>>()
  // The tasks a held step of a task they depend on holds, as against a step held earlier in their own task.
  const behindDependency = new Set<string>()
  let next: { task: PlanDerivedTask; step: PlanDerivedStep } | undefined
  for (const entry of listPlanSteps(derivation)) {
    const { task, step } = entry
    let behind = heldBy.get(task.id)
    if (!behind) {
      behind = new Set(task.dependsOn.flatMap((id) => [...(heldBy.get(id) ?? [])]))
      heldBy.set(task.id, behind)
      if (behind.size > 0) behindDependency.add(task.id)
    }
    const record = records[step.id]
    if (record && recordStillHolds(record, digest, hashes, log.waived)) {
      verified.push(step.id)
      if (Object.keys(record.fingerprint.files).length === 0) onCommandsAlone.push(step.id)
      continue
    }
    // Under a proposal the foundation's work, which the screens task waits for, runs in production and so waits too,
    // and so does a screens task depending on it whose foundation steps stand from an earlier approval.
    if (proposed && (task.id !== SCREENS_TASK_ID || (!workedWhileProposed(standing, task) && !behindDependency.has(task.id)))) {
      awaitingApproval.push(step.id)
      behind.add(step.id)
      continue
    }
    const stale = judged.contexts.get(step.id)?.stale ?? []
    if (stale.length > 0) {
      held.push({
        id: step.id,
        taskId: task.id,
        stale: stale.map((element) => ({ ...element, checks: [] })),
        ...stallOf(step.id),
      })
      behind.add(step.id)
    } else if (behind.size > 0) {
      waiting.push({ id: step.id, on: [...behind], ...stallOf(step.id) })
    } else {
      next ??= entry
    }
  }

  // Re-run only when something is held, on the load the holds were judged on.
  if (held.length > 0 && judged.app) {
    const checks = validatePlan(plan, judged.app).filter((result) => result.status !== 'pass')
    for (const element of held.flatMap((step) => step.stale)) {
      element.checks = checks.filter((result) => result.elementId === element.id).map(({ key, status, message }) => ({ key, status, message }))
    }
  }

  const head = {
    reportVersion: PLAN_NEXT_REPORT_VERSION,
    plan: { file: basename(path), title: plan.title, hash: standing?.hash ?? null },
    devCenter: planPagePath(slug),
    verified,
    onCommandsAlone,
    held,
    waiting,
    stateFile: toPosixRelative(root, planStatePath(root, slug)),
    decisionsFile: toPosixRelative(root, planDecisionsPath(path)),
    ...(log.unreadable ? { decisionsUnreadable: log.unreadable } : {}),
    ...(judged.unreadable ? { freshnessUnreadable: judged.unreadable } : {}),
    ...(proposed ? { awaitingApproval } : {}),
  } satisfies Omit<PlanNextReport, 'step'>
  if (next === undefined) {
    // A stall sticks until a plan:next returns its step (§7); only a mark with nothing to report goes.
    const reported = [...held, ...waiting].some((step) => step.stalled !== undefined)
    if (previous && !reported) await writePlanActiveStep(root, slug, undefined)
    if (held.length > 0 || waiting.length > 0 || proposed) return { ...head, step: null }
    return { ...head, step: null, ...(await unverifiedElements(path, plan, derivation, root, { ...options, planArgument: planPath }, log, approval)) }
  }
  const { task, step } = next

  // The state files are git-ignored before the tree is read, and excluded from the reading for a
  // checkout that tracked them before, so neither an earlier run's write nor the mark makes it
  // dirty; so is the page `plan:render` writes beside the plan, with its temporaries. The plan and
  // its records, revisions included, are not: a waiver steers which step is returned. Excluded
  // by pathspec, since porcelain paths are relative to the repository root, not to `root`.
  await ensurePlanStateIgnored(root)
  const [realRoot, realPlan] = await Promise.all([realpath(root), realpath(path)])
  const dirty =
    (await runGit(realRoot, [
      'status',
      '--porcelain',
      '--untracked-files=all',
      '--',
      '.',
      ...planBesideExclusions(realRoot, realPlan, { records: false }),
      `:(exclude,glob)${PLAN_STATE_DIR}/*.state.json`,
      `:(exclude)${PLAN_STATE_DIR}/.gitignore`,
    ])) ?? []
  if (dirty.length > 0 && previous?.step !== step.id) {
    const markedHeld = held.some((entry) => entry.id === previous?.step)
    throw new CliError(
      `The working tree under ${root} has uncommitted changes (paths relative to the repository root), and one step is one commit. Commit or discard them first:\n${dirty
        .slice(0, 10)
        .map((line) => `  ${line}`)
        .join('\n')}${dirty.length > 10 ? `\n  … and ${dirty.length - 10} more` : ''}${
        markedHeld ? `\nThe marked step ${previous!.step} is held: what it depends on changed since the plan was approved (plan:status names it).` : ''
      }`,
    )
  }

  const behaviours = new Set(step.acceptanceIds)
  // A stall is what the last session ended on: reported once, then the hook is asked again.
  const resumed = previous && previous.step === step.id && !previous.stalled && !answered ? previous : undefined
  // The step's work is measured from here (plan/work.ts), so marking the same step again keeps where it started.
  const from = previous?.step === step.id ? previous.from : ((await readStepStart(realRoot)) ?? null)
  const active: PlanActiveStep = resumed ?? {
    plan: toPosixRelative(root, path),
    step: step.id,
    startedAt: (options.now ?? (() => new Date()))().toISOString(),
    continuations: 0,
    ...(from !== undefined ? { from } : {}),
  }
  await writePlanActiveStep(root, slug, active)
  const unconfirmed = judged.contexts.get(step.id)?.unconfirmed ?? []
  const record = records[step.id]
  const drifted = record ? recordDrift(record, digest, hashes, log.waived) : []
  const earlier = record && record.planDigest !== digest ? record : undefined
  const verifiedAt = earlier?.outcome === 'verified' ? earlier.planDigest : undefined
  const scaffolded = await scaffoldedAlready(root, path, plan, next, earlier, planPath)
  // Named only while there is something to mount: a slice an older CLI scaffolded has no routes file.
  const mount = mountOf(plan, derivation, task, step, planPath)
  const mountable = mount && (await pathExists(resolve(root, mount.file))) && !(await isRoutesFileMounted(root, mount.file)) ? { mount } : {}
  const promote = approval ? await planScreensPromotion(root, plan, derivation, step).catch(() => undefined) : undefined
  // Named only while something is missing: a provider a command wrote, or a key it declared, is left to plan:status.
  const entries = approval ? await entriesOf(root, plan, step, planPath) : undefined
  // As the entries' command, named for an approved plan only: a draft's entry may yet fail the plan's checks.
  // A proposal passed the same checks, and its screens task completes the entries with no `can` (RFC 0040 §5).
  const navigation = approval || proposed ? await navigationOf(root, plan, step, log.waived) : undefined

  return {
    ...head,
    step: {
      id: step.id,
      kind: step.kind,
      verify: step.verify,
      generates: step.generates,
      ...(step.part ? { part: step.part } : {}),
      taskId: task.id,
      task: task.title,
      elements: elementsOf(plan, step.elementIds, log.waivers),
      ...(step.creates && step.creates.length > 0 ? { creates: elementsOf(plan, step.creates, log.waivers) } : {}),
      ...relationshipsOf(plan, derivation, step.id),
      acceptance: plan.tasks.flatMap((intent) => intent.acceptance).filter((behaviour) => behaviours.has(behaviour.id)),
      ...consoleNamesOf(plan, behaviours),
      // A step verified before is re-checked, not built again: the generator would refuse the class, or overwrite its handle().
      ...(drifted.length > 0 || verifiedAt !== undefined ? {} : planStepCommandWork(plan, task, step, log.waived)),
      ...stallOf(step.id),
      ...(unconfirmed.length > 0 ? { unconfirmed } : {}),
      ...(drifted.length > 0 ? { drifted } : {}),
      ...(verifiedAt === undefined ? {} : { verifiedAt }),
      ...(scaffolded ? { scaffolded } : scaffoldOf(plan, derivation, task, step, planPath)),
      ...mountable,
      ...(promote ? { promote } : {}),
      ...(entries ? { entries } : {}),
      ...(navigation ? { navigation } : {}),
      ...pageStubsOf(plan, derivation, step),
    },
  }
}

function consoleNamesOf(plan: PlanDraft, behaviours: ReadonlySet<string>): Pick<PlanNextStep, 'consoleNames'> {
  const run = new Set(plan.tasks.flatMap((intent) => intent.acceptance).flatMap((behaviour) => (behaviours.has(behaviour.id) && behaviour.command !== undefined ? [behaviour.command] : [])))
  const names = plan.commands.flatMap((command): Array<[string, string]> => {
    const call = run.has(command.id) ? readPlanConsoleCommand(command.command) : undefined
    return call !== undefined && 'name' in call ? [[command.id, call.name]] : []
  })
  return names.length > 0 ? { consoleNames: Object.fromEntries(names) } : {}
}

/** The generators the step runs for its task's behaviours, and the commands generated in an earlier step whose `handle()` this step owes. */
export function planStepCommandWork(plan: PlanDraft, task: PlanDerivedTask, step: PlanDerivedStep, waived: ReadonlySet<string>): Pick<PlanNextStep, 'runCommands' | 'handleDue'> {
  const placed = [...planCommandPlacements(plan)].filter(([id, taskId]) => taskId === task.id && !waived.has(id)).map(([id]) => id)
  const runCommands = step.kind === 'commands' ? placed.filter((id) => step.elementIds.includes(id)) : []
  // Its behaviours are judged in the task's last step that carries them, and never in the `tests` step.
  const judges = step.kind !== 'tests' && step.acceptanceIds.length > 0
  const handleDue = judges ? placed.filter((id) => !runCommands.includes(id)) : []
  return { ...(runCommands.length > 0 ? { runCommands } : {}), ...(handleDue.length > 0 ? { handleDue } : {}) }
}

function pageStubsOf(plan: PlanDraft, derivation: PlanTaskDerivation, step: PlanDerivedStep): Pick<PlanNextStep, 'pageStubs'> {
  if (step.kind !== 'http') return {}
  const owned = new Set(step.elementIds)
  // A page the screens task wrote is no stub to write.
  const written = new Set(listPlanSteps(derivation).flatMap(({ step: other }) => other.creates ?? []))
  const views = new Set<string>()
  for (const controller of plan.controllers) {
    for (const action of controller.actions) {
      if (owned.has(action.id) && action.response.kind === 'inertia') views.add(action.response.view)
    }
  }
  const pageStubs = plan.views
    .filter((view) => views.has(view.id) && !written.has(view.id) && (view.change.kind === 'add' || view.change.kind === 'rename'))
    .map((view) => ({ view: view.id, page: view.page }))
  return pageStubs.length > 0 ? { pageStubs } : {}
}

/** A scaffold or tests step's command, and the screens task's pages step's while it has anything to write. */
function scaffoldOf(plan: PlanDraft, derivation: PlanTaskDerivation, task: PlanDerivedTask, step: PlanDerivedStep, planArgument: string): Pick<PlanNextStep, 'scaffold'> {
  const command = planScaffoldCommandLine(planArgument, step.id)
  if (step.kind === 'tests') return { scaffold: { command, writes: [...step.acceptanceIds], leaves: [] } }
  if (step.kind === 'pages' && task.title.kind === 'screens') {
    const writes = planScreensWrites(plan, derivation)
    const output = writes ? emitScreensScaffold(plan, writes, { validators: [], validatorFiles: {}, modelFiles: {}, docs: [] }) : undefined
    // With nothing to write, plan:scaffold leaves no file that would read the step as scaffolded, and would be named forever.
    if (!output || output.files.length === 0) return {}
    return { scaffold: { command, writes: output.emitted, leaves: output.left.map((element) => element.id) } }
  }
  if (step.kind !== 'scaffold') return {}
  const { emitted, left } = planScaffoldCoverage(plan, step)
  return { scaffold: { command, writes: emitted, leaves: left.map((element) => element.id) } }
}

function mountOf(plan: PlanDraft, derivation: PlanTaskDerivation, task: PlanDerivedTask, step: PlanDerivedStep, planArgument: string): PlanNextStep['mount'] {
  const mount = planScaffoldMounts(plan, derivation).find((candidate) => candidate.httpStep === step.id)
  const scaffold = task.steps.find((candidate) => candidate.id === mount?.scaffoldStep)
  if (!mount || !scaffold) return undefined
  const written = new Set(planScaffoldCoverage(plan, scaffold).emitted)
  return {
    command: planScaffoldMountCommandLine(planArgument, step.id),
    file: mount.path,
    scaffolded: step.elementIds.filter((id) => written.has(id)),
    byHand: step.elementIds.filter((id) => !written.has(id)),
  }
}

async function navigationOf(root: string, plan: PlanDraft, step: PlanDerivedStep, waived: ReadonlySet<string>): Promise<PlanNextStep['navigation']> {
  const ids = step.elementIds.filter((id) => !waived.has(id))
  if (!(plan.navigation ?? []).some((entry) => ids.includes(entry.id))) return undefined
  if (!(await pathExists(resolve(root, NAVIGATION_CONFIG_FILE)))) {
    return { work: [], blocked: `${NAVIGATION_CONFIG_FILE} does not exist: run bunx guren add navigation first, then plan:next again` }
  }
  const entries = await readNavigationEntries(root)
  if (!Array.isArray(entries)) return { work: [], blocked: `${entries.unreadable}, which the writer refuses too: make it readable first` }
  // The writer edits the app it runs in, so a command for another app's file goes there first.
  const from = relative(await realpath(process.cwd()).catch(() => process.cwd()), await realpath(root).catch(() => root))
  const cd = from === '' ? '' : `cd ${/^[A-Za-z0-9_./-]+$/u.test(from) ? from : `'${from.replaceAll("'", "'\\''")}'`} && `
  const work = planNavigationWork(plan, ids, entries, { cd })
  return work.length > 0 ? { work } : undefined
}

async function entriesOf(root: string, plan: PlanDraft, step: PlanDerivedStep, planArgument: string): Promise<PlanNextStep['entries']> {
  if (step.kind !== 'http') return undefined
  const work = await planScaffoldEntriesWork(root, plan, step)
  if (work.providers.length === 0 && work.env.length === 0) return undefined
  return { command: planScaffoldEntriesCommandLine(planArgument, step.id), providers: work.providers.map((provider) => provider.id), env: work.env.map((entry) => entry.id) }
}

function entriesLines(step: PlanNextStep, entries: NonNullable<PlanNextStep['entries']>, planArgument: string): string[] {
  return [
    `Write the providers and env keys the plan adds that the task's commands did not, with \`${planScaffoldEntriesCommandLine(planArgument, step.id)}\`, not by hand.`,
    ...(entries.providers.length > 0 ? [`  Each provider as an empty shell under app/Providers/, registered in createApp(): ${entries.providers.join(', ')}. Write its register() and boot() after.`] : []),
    ...(entries.env.length > 0 ? [`  Each key declared in config/env.ts as the plan states it, and listed in .env.example: ${entries.env.join(', ')}.`] : []),
  ]
}

function promoteLines(promote: PlanScreensPromotion): string[] {
  const lines: string[] = []
  if (promote.routes.length > 0) {
    lines.push(
      `Promote ${promote.routes.join(', ')} in ${promote.file}, which the screens task wrote on their fixtures: replace \`prototype\` with the action, add the planned \`bind\` and \`agent\` options, and import what they name.`,
      promote.promoted === undefined
        ? '  The change lane lowers a promoted route to its plan element, and drops the routes file edit when it holds nothing else. The file was edited since the screens task wrote it, so change only those registrations and keep the rest as it is.'
        : '  The change lane lowers a promoted route to its plan element, and drops the routes file edit when it holds nothing else. Once every route is promoted, the file reads:',
      ...(promote.promoted === undefined ? [] : promote.promoted.trimEnd().split('\n').map((line) => (line ? `    ${line}` : ''))),
    )
  }
  if (promote.byHand.length > 0) {
    lines.push(
      `${lines.length > 0 ? '  ' : ''}The screens task wrote this entity's routes or validator file, so the scaffold step left these to write here by hand: ${promote.byHand.join(', ')}.`,
      '  An edit adding them is more than a promotion, so the routes file edit stays with a person, at medium.',
    )
  }
  return lines
}

/** The command is spelled with the plan argument the text is formatted for, as the scaffold step's is. */
function mountLines(step: PlanNextStep, mount: NonNullable<PlanNextStep['mount']>, planArgument: string): string[] {
  return [
    `Mount the routes the scaffold step wrote first, with \`${planScaffoldMountCommandLine(planArgument, step.id)}\`, not by hand: it calls ${mount.file} from the entry registrar.`,
    ...(mount.scaffolded.length > 0 ? [`  Written as stubs by plan:scaffold, to finish: ${mount.scaffolded.join(', ')}. Each action validates and authorizes as planned and answers 501; write its body and response.`] : []),
    ...(mount.byHand.length > 0 ? [`  Not written by plan:scaffold, to write by hand: ${mount.byHand.join(', ')}.`] : []),
  ]
}

/** A multi-line text under a line that already carries its first line. */
function indent(text: string, pad: string): string {
  return text.split('\n').join(`\n${pad}`)
}

function describeRowsSource(rows: PlanOrder['rows']): string {
  return 'lines' in rows ? `the printed lines (${rows.lines.fields.join(', ')}, split on ${rows.lines.separator})` : 'prop' in rows ? `the prop ${rows.prop}` : rows.json === '' ? 'the JSON body' : `the JSON body at ${rows.json}`
}

function describeOrder(order: PlanOrder): string {
  const rows = describeRowsSource(order.rows)
  return `rows of ${rows} ordered by ${order.by.map((entry) => `${entry.key} ${entry.direction}${entry.as === undefined ? '' : ` as a ${entry.as}`}`).join(', then ')}`
}

function describeExpectation(behaviour: PlanAcceptance): string {
  const parts: string[] = []
  if (behaviour.expect.status !== undefined) parts.push(`status ${behaviour.expect.status}`)
  if (behaviour.expect.redirect !== undefined) parts.push(`redirect ${behaviour.expect.redirect}`)
  if (behaviour.expect.inertia !== undefined) parts.push(`renders ${behaviour.expect.inertia}`)
  if (behaviour.expect.errors?.length) parts.push(`errors on ${behaviour.expect.errors.join(', ')}`)
  for (const row of behaviour.expect.database ?? []) {
    if (row.has?.length) parts.push(`${row.table} has ${row.has.length} row(s)`)
    if (row.missing?.length) parts.push(`${row.table} lacks ${row.missing.length} row(s)`)
  }
  for (const effect of behaviour.expect.sideEffects ?? []) {
    parts.push(effect.times === undefined ? `${effect.element} happens` : effect.times === 0 ? `${effect.element} does not happen` : `${effect.element} happens ${effect.times} time(s)`)
  }
  if (behaviour.expect.exitCode !== undefined) parts.push(`exit code ${behaviour.expect.exitCode}`)
  for (const entry of behaviour.expect.rows ?? []) {
    const row = (pairs: ReadonlyArray<{ name: string; json: string }>): string => pairs.map((pair) => `${pair.name} = ${pair.json}`).join(', ')
    if (entry.has) parts.push(`${describeRowsSource(entry.rows)} holds a row with ${row(entry.has)}`)
    if (entry.missing) parts.push(`${describeRowsSource(entry.rows)} leaves out the row with ${row(entry.missing)}`)
  }
  if (behaviour.expect.order !== undefined) parts.push(describeOrder(behaviour.expect.order))
  return parts.join('; ')
}

/** A proposed screens-first plan with no screens step to return (RFC 0040 §5): the screens are done, or wait on the foundation. */
function proposedLines(report: PlanNextReport, planArgument: string): string[] {
  const approve = `Merging its pull request with an approving review approves it; then run bunx guren plan:approve ${planArgument} --from-merge.`
  const foundation = [...new Set(report.waiting.flatMap((entry) => entry.on))]
  const screens = (id: string): boolean => id.startsWith(`${SCREENS_TASK_ID}/`)
  const first = foundation.length > 0
    ? `The plan is proposed, and its screens task waits for ${foundation.join(', ')}: the foundation's work runs in production, so it waits for the approval, and the screens with it.`
    : (report.awaitingApproval ?? []).some(screens)
      ? 'The plan is proposed, and its screens task depends on the foundation, whose work runs in production, so it waits for the approval, and the screens with it.'
      : report.verified.some(screens)
        ? 'The screens task is verified. The plan is proposed, so the rest of it waits for the approval: walk the screens in the Dev Center and revise the plan from what the walk finds.'
        : 'The plan is proposed and adds no screens, so all of it waits for the approval.'
  return [first, approve, `Waiting for the approval: ${(report.awaitingApproval ?? []).join(', ')}`]
}

function heldLines(report: PlanNextReport, planArgument: string): string[] {
  if (report.held.length === 0) return []
  const lines = ['', 'Held, since what they depend on changed after the plan was approved:']
  for (const held of report.held) {
    lines.push(`  ${held.id}`)
    for (const element of held.stale) {
      lines.push(`    ${element.id} (${element.section}, ${element.change}), ${describeDependency(element)}: ${element.reason ?? 'stale'}`)
      if (element.checks.length === 0) lines.push('      the reference checks pass for it against the application as it reads now')
      for (const check of element.checks) lines.push(`      ${check.status}  ${check.message}`)
    }
    if (held.stalled) lines.push(`    stalled ${held.stalled.at}: ${indent(held.stalled.reason, '      ')}`)
  }
  if (report.waiting.length > 0) {
    lines.push('', 'Waiting on a held step:')
    for (const entry of report.waiting) {
      lines.push(`  ${entry.id} (on ${entry.on.join(', ')})`)
      if (entry.stalled) lines.push(`    stalled ${entry.stalled.at}: ${indent(entry.stalled.reason, '      ')}`)
    }
  }
  lines.push(
    '',
    `A held step is a person\u2019s decision: ${HELD_STEP_REMEDY}:`,
    `  bunx guren plan:approve ${planArgument}`,
    '  Approval keeps the baseline the plan was first stamped with. Commit the edited plan and its approvals file before the next plan:next, which refuses them uncommitted.',
  )
  return lines
}

/** plan:scaffold refuses a draft, so a draft's step names the approval first. */
function scaffoldLines(step: PlanNextStep, scaffold: NonNullable<PlanNextStep['scaffold']>, draft: boolean, planArgument: string): string[] {
  const command = planScaffoldCommandLine(planArgument, step.id)
  const lines = draft
    ? [`Approve the plan first (bunx guren plan:approve ${planArgument}): plan:scaffold writes this step from an approved plan only, as`, `  ${command}`]
    : [step.kind === 'tests' ? `Write this step\u2019s test skeletons with \`${command}\`, not by hand, then fill them in.` : `Write this step with \`${command}\`, not by hand.`]
  if (step.kind === 'tests') {
    lines.push(
      `  It writes one TestApp test per behaviour (${scaffold.writes.join(', ')}), with its request and the expectations the plan states, into one file.`,
      '  Each fails at a given() call until the setup it names is written (records, the signed-in actor, path parameters); replace every call, and keep each title\u2019s id and its request.',
    )
    return lines
  }
  if (step.kind === 'pages') {
    lines.push(
      `  It writes each entity's routes file with the routes this step creates on the prototype handler, calls it first from the entry registrar, writes the validators those routes and forms name${scaffold.writes.length > 0 ? ` (${scaffold.writes.join(', ')})` : ''}, a data type under resources/js/types/ per resource a page's prop names, and the fixture's seed and an entry per route in resources/js/prototype/index.ts.`,
      '  Then write the pages, typing such a prop with its data type rather than Data.<Name>, which exists once the resource does, and replace each unwritten() call the fixture entries make.',
    )
    if (scaffold.leaves.length > 0) lines.push(`  It does not write ${scaffold.leaves.join(', ')}; write them by hand in this step.`)
    return lines
  }
  if (scaffold.writes.length > 0) {
    lines.push(
      `  It writes each added model (table and class), its validators and resources, each policy with a provider registering it, each added controller with its actions as stubs, the routes to them in a file of their own that the http step mounts, and the side-effect classes: ${scaffold.writes.join(', ')}`,
    )
  }
  if (scaffold.leaves.length > 0) lines.push(`  It does not write ${scaffold.leaves.join(', ')}; the http step implements them by hand.`)
  return lines
}

export function formatPlanNext(report: PlanNextReport, planArgument: string): string {
  const lines = [`${report.plan.title} (${report.plan.file})`, '']
  if (report.verified.length > 0) lines.push(`Verified: ${report.verified.join(', ')}`, '')
  const step = report.step
  if (step === null && report.held.length > 0) {
    lines.push('No step can be returned: every step left is held, or waits on one that is. A person decides how the plan meets the application now.')
  } else if (step === null && report.awaitingApproval) {
    lines.push(...proposedLines(report, planArgument))
  } else if (step === null) {
    const open = report.unverified ?? []
    if (report.unverifiedUnreadable) {
      lines.push(`Every step is verified. The elements were not judged, so plan:status may still list some that plan:close refuses: ${report.unverifiedUnreadable}`)
    } else if (open.length > 0) {
      lines.push('Every step is verified, and these elements are not: plan:close refuses the plan until each is verified, accepted at approval, or waived.')
      lines.push(...open.map(formatCloseBlocker))
    } else {
      lines.push('Every step is verified. Nothing is left to implement.')
    }
    if (report.onCommandsAlone.length > 0) {
      lines.push(`${report.onCommandsAlone.join(', ')}: verified on the commands alone, nothing fingerprinted; plan:status shows what their elements are at.`)
    }
  } else {
    const part = step.part ? ` (part ${step.part.index} of ${step.part.of})` : ''
    lines.push(`Next: ${step.id}${part}`, `  task: ${describePlanTask(step.task)} (${step.taskId})`, `  verify: ${step.verify.join(' → ')}`)
    const toImplement = step.elements.filter((element) => !element.waived)
    const waived = step.elements.flatMap((element) => (element.waived ? [`  ${element.id} (${element.section}): ${element.waived.reason} (${element.waived.at})`] : []))
    if (toImplement.length > 0) {
      lines.push('', 'Elements the step completes:')
      for (const element of toImplement) lines.push(`  ${element.id} (${element.section})`)
    }
    if (step.runCommands) {
      const judgedHere = step.acceptance.length > 0
      lines.push(
        '',
        `Behaviours of this task run ${step.runCommands.join(', ')}: run the generator, which registers the command in src/console.ts, and ${
          judgedHere ? 'write its handle() in this step, where those behaviours must pass.' : 'leave handle() as generated. It is due in the step of this task where those behaviours must pass.'
        }`,
      )
    }
    if (step.handleDue) {
      lines.push('', `Also this step's work: handle() of ${step.handleDue.join(', ')}, generated in an earlier step of this task, which the behaviours below run.`)
    }
    if (step.creates) {
      lines.push('', 'Pages to write and routes to register on their prototype fixtures, which later steps complete:')
      for (const element of step.creates) lines.push(`  ${element.id} (${element.section})${element.waived ? ', waived' : ''}`)
    }
    if (step.relationships) {
      lines.push('', 'Relationships of earlier models the step completes, declared in those models\u2019 files:')
      for (const relationship of step.relationships) lines.push(`  ${relationship.model} ${relationship.name} (${relationship.type} ${relationship.target})`)
    }
    if (waived.length > 0) {
      lines.push('', 'Waived, not to be implemented:', ...waived, '  The step verifies without them; a waiver is the person\u2019s decision, not yours to take or to undo.')
    }
    // A step verified before the revision was scaffolded then, and plan:scaffold refuses targets that exist.
    if (step.scaffold && !step.verifiedAt) {
      lines.push('', ...scaffoldLines(step, step.scaffold, report.plan.hash === null, planArgument))
    }
    // A draft is never scaffolded (plan:scaffold refuses it), so it has nothing to mount.
    if (step.mount && report.plan.hash !== null) lines.push('', ...mountLines(step, step.mount, planArgument))
    if (step.promote) lines.push('', ...promoteLines(step.promote))
    if (step.entries) lines.push('', ...entriesLines(step, step.entries, planArgument))
    if (step.navigation?.blocked) {
      lines.push('', `The layout links of this step go through the navigation writer, which cannot run yet: ${step.navigation.blocked}.`)
    } else if (step.navigation) {
      lines.push('', 'Write the layout links with these commands, and by hand only what a line says to:')
      for (const work of step.navigation.work) {
        if (work.command) lines.push(`  ${work.id}: ${work.command}`)
        if (work.byHand) lines.push(`  ${work.command ? ' '.repeat(work.id.length + 2) : `${work.id}: `}${work.byHand}`)
      }
    }
    if (step.pageStubs) {
      lines.push(
        '',
        'Pages its actions render, which the pages step writes: create each now as a stub with a default export and the plan\u2019s Props, so codegen names it in .guren/pages.gen.ts and the typecheck passes. Leave the rest of the page to the pages step.',
        ...step.pageStubs.map((stub) => `  ${stub.page} (${stub.view})`),
      )
    }
    if (step.acceptance.length > 0) {
      const heading = step.kind !== 'tests' ? ' that must pass' : step.scaffolded ? ' its tests carry' : ' to write, as test titles `[<id>] <description>`, failing'
      lines.push('', `Behaviours${heading}:`)
      for (const behaviour of step.acceptance) {
        lines.push(`  [${behaviour.id}] ${behaviour.description}`)
        lines.push(`      ${behaviour.kind}${behaviour.alreadyHolds ? ' (holds already)' : ''}; actor ${behaviour.actor}; ${behaviour.command === undefined ? `route ${behaviour.route}` : `command ${behaviour.command}`}${behaviourSetup(behaviour).length ? `; given ${behaviourSetup(behaviour).join(', ')}` : ''}; expect ${describeExpectation(behaviour)}`)
      }
      if (step.kind === 'tests') {
        if (step.acceptance.some((behaviour) => behaviour.route !== undefined)) {
          lines.push('  Each test requests its route through a TestApp, in its body or a function of its file it calls: plan:verify reads the requests before it runs them.')
        }
        for (const [command, name] of Object.entries(step.consoleNames ?? {})) {
          lines.push(`  A test of ${command} runs it through TestApp.console() by name, console(<kernel>, '${name}'), in its body or a function of its file it calls: plan:verify reads the call before it runs the test.`)
        }
        if (step.acceptance.some((behaviour) => behaviour.expect.order !== undefined)) {
          lines.push('  An order is asserted with assertOrdered() on the result of that request or command, chained on the call or on a const bound to it, with expect.order written as a literal: plan:verify reads it too.')
        }
        if (step.acceptance.some((behaviour) => behaviour.expect.rows !== undefined)) {
          lines.push('  Each expect.rows entry is asserted with its own assertRows() on the result of that request or command, before any assertOrdered(), its has and missing written as objects of the names and their values: plan:verify reads it too.')
        }
        if (step.verify.includes('tests:fail') && step.acceptance.some((behaviour) => behaviour.alreadyHolds)) {
          lines.push('  A behaviour that holds already guards what the application does today: tests:fail does not ask it to fail, and the step that runs the tests needs it to pass.')
        }
      }
    }
    if (step.stalled) {
      lines.push(
        '',
        `Stalled ${step.stalled.at}: ${indent(step.stalled.reason, '  ')}`,
        ...(step.stalled.output ? [`  ${indent(step.stalled.output, '  ')}`] : []),
        'A stall is a person\u2019s decision: fix the environment, edit the plan (and approve it), or accept an element incomplete with',
        `  bunx guren plan:waive ${planArgument} <element-id> --reason "<why>"`,
      )
    }
    if (step.unconfirmed) {
      lines.push('', 'Depends on elements whose freshness is not confirmed, which holds nothing:')
      for (const element of step.unconfirmed) lines.push(`  ${element.verdict}  ${element.id}${element.reason ? `: ${element.reason}` : ''}`)
    }
    const verify = `bunx guren plan:verify ${planArgument} --step ${step.id}`
    if (step.drifted) {
      lines.push('', `Verified before; files it was verified at have changed since: ${step.drifted.join(', ')}.`, `Re-check it with \`${verify}\` rather than re-implementing it, fix only what that run reports, and commit once it is verified.`)
    } else if (step.scaffolded) {
      const { existing, missing, earlier, command } = step.scaffolded
      const built = earlier ? `Built under an earlier version of the plan (recorded ${earlier.outcome} against plan hash ${earlier.planHash.slice(0, 12)})` : 'Scaffolded already'
      if (command) {
        lines.push(
          '',
          `${built}: ${existing.join(', ')} ${existing.length === 1 ? 'is on disk, and the plan adds what it does' : 'are on disk, and the plan adds what they do'} not hold: ${missing.join(', ')}.`,
          `Run \`${command}\` first: it writes only those, beside what is there, and lists anything left to write by hand.`,
          `Then run \`${verify}\`: implement only what that run reports, and commit once it is verified.`,
        )
      } else {
        lines.push(
          '',
          `${built}: ${existing.join(', ')} ${existing.length === 1 ? 'is' : 'are'} on disk, and plan:scaffold writes nothing for a step any of whose targets exist.`,
          ...(missing.length > 0 ? [`Not there yet, to write by hand: ${missing.join(', ')}.`] : []),
          `Run \`${verify}\` rather than plan:scaffold: implement only what that run reports, and commit once it is verified.`,
        )
      }
    } else if (step.verifiedAt) {
      lines.push(
        '',
        `Verified against plan hash ${step.verifiedAt.slice(0, 12)}, before the plan changed to this one.`,
        `Re-check it with \`${verify}\` before implementing anything: implement only what that run reports against the revised plan, and commit once it is verified.`,
      )
    } else {
      lines.push('', `Implement this step only, then run \`${verify}\` and commit once it is verified.`)
    }
    lines.push(`Marked in ${report.stateFile}`)
  }
  lines.push(...heldLines(report, planArgument))
  if (report.freshnessUnreadable) {
    lines.push('', `The application could not be read, so no step was held: ${report.freshnessUnreadable}`, 'On a fresh clone, run `bunx guren codegen` first: the routes file imports the generated files.')
  }
  if (report.decisionsUnreadable) lines.push('', `Decision log not read, so no waiver was applied: ${report.decisionsUnreadable}`)
  lines.push('', devCenterPlanLine(report.devCenter))
  return lines.join('\n')
}
