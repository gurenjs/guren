import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { formatPlanNext, planNextFile } from '../src/plan-next'
import { parsePlanDocument } from '../src/plan-render'
import { planScaffoldFile } from '../src/plan-scaffold'
import { planStopHookFindings } from '../src/plan-stop-hook'
import { formatPlanStatus, planStatusFile, PLAN_STATUS_REPORT_VERSION } from '../src/plan-status'
import { planVerifyFile, type PlanVerifyReport } from '../src/plan-verify'
import { PROTOTYPE_FIXTURE_FILE } from '../src/prototype-check'
import { planHash } from '../src/plan/identity'
import { writePlanProposal } from '../src/plan/proposal'
import { PlanSchema } from '../src/plan/schema'
import { planDigest, PLAN_STATE_VERSION, type PlanState, type PlanStepRecord } from '../src/plan/state'
import { PROTOTYPE_HANDLER, summarize, type PlanElementStatus, type PlanStatus } from '../src/plan/status'
import { derivePlanTasks, findPlanStep, planStepIds, SCREENS_TASK_ID, type PlanDerivedStep, type PlanTaskDerivation } from '../src/plan/tasks'
import { beyondScreens, PlanVerifier } from '../src/plan/verify'
import type { CapturedExec } from '../src/subprocess'
import { writeWorkspaceFiles } from './helpers'
import { approvedAgainst, loadCommentsPlan, planAppState } from './plan-fixture'

// RFC 0040 §5: under a screens-first plan's proposal its screens task alone is worked, and nothing beyond it is built.
const SCREENS_DRAFT = { ...loadCommentsPlan(), planVersion: 5, screens: 'first' }
const DOCUMENT = approvedAgainst(SCREENS_DRAFT)
const PLAN = parsePlanDocument(DOCUMENT)
const HASH = planHash(PlanSchema.parse(DOCUMENT))
const DERIVATION = derivePlanTasks(PLAN)
const STEPS = planStepIds(DERIVATION)
const inScreens = (id: string): boolean => findPlanStep(DERIVATION, id)?.task.id === SCREENS_TASK_ID
const SCREENS_STEPS = STEPS.filter(inScreens)
const OTHER_STEPS = STEPS.filter((id) => !inScreens(id))
const NOW = () => new Date('2026-12-08T10:00:00.000Z')

let ROOT: string

beforeAll(async () => {
  ROOT = await mkdtemp(join(tmpdir(), 'guren-plan-screens-proposed-'))
})

afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
})

/** A fullstack app holding `document`, proposed at its hash unless `propose` is false. */
async function createApp(name: string, document: Record<string, unknown> = DOCUMENT, { propose = true, state }: { propose?: boolean; state?: Partial<PlanState> } = {}): Promise<{ app: string; plan: string }> {
  const app = join(ROOT, name)
  await writeWorkspaceFiles(app, {
    'package.json': JSON.stringify({ name, type: 'module', dependencies: { '@guren/inertia-client': '*' } }),
    'lib.ts': 'export const a = 1\n',
    'comments.plan.json': JSON.stringify(document),
    ...(state ? { '.guren/plans/comments.state.json': JSON.stringify({ stateVersion: PLAN_STATE_VERSION, steps: {}, ...state }) } : {}),
  })
  const plan = join(app, 'comments.plan.json')
  if (propose) await writePlanProposal(plan, { hash: planHash(PlanSchema.parse(document)), proposedAt: NOW().toISOString() })
  return { app, plan }
}

/** A verified record that stands on the plan digest alone: nothing fingerprinted. */
function standing(): PlanStepRecord {
  return {
    outcome: 'verified',
    planDigest: planDigest(PLAN),
    ranAt: '2026-12-08T09:00:00.000Z',
    durationMs: 1,
    commands: [],
    acceptance: [],
    incomplete: [],
    waived: [],
    fingerprint: { files: {}, environment: { runtime: 'bun', platform: 'darwin', arch: 'arm64', hostname: 'h' } },
  }
}

describe('a proposed screens-first plan (RFC 0040 §5)', () => {
  test('should derive a screens task ahead of the other tasks', () => {
    expect(SCREENS_STEPS.length).toBeGreaterThan(0)
    expect(OTHER_STEPS.length).toBeGreaterThan(0)
    expect(STEPS.indexOf(SCREENS_STEPS.at(-1)!)).toBeLessThan(STEPS.indexOf(OTHER_STEPS[0]!))
  })

  test('should say plan:status that its screens task is worked under the proposal', async () => {
    const { app, plan } = await createApp('status')

    const report = await planStatusFile(plan, { appRoot: app, app: planAppState() })

    expect(report.plan.screensFirst).toBe(true)
    expect(formatPlanStatus(report)).toContain('plan:next, plan:scaffold and plan:verify work its screens task alone unless it waits for a foundation task, and plan:waive and plan:close refuse the plan')
  })

  test('should hand out the screens task and say every other step waits for the approval', async () => {
    const { app, plan } = await createApp('next')

    const report = await planNextFile(plan, { appRoot: app, app: planAppState(), now: NOW })

    expect(report.plan.hash).toBe(HASH)
    expect(report.step).toMatchObject({ id: SCREENS_STEPS[0], taskId: SCREENS_TASK_ID })
    expect(report.awaitingApproval).toEqual(OTHER_STEPS)
  })

  test('should return no step once the screens task is verified, and name the approval as what comes next', async () => {
    const steps = Object.fromEntries(SCREENS_STEPS.map((id) => [id, standing()]))
    const { app, plan } = await createApp('screens-done', DOCUMENT, { state: { steps } })

    const report = await planNextFile(plan, { appRoot: app, app: planAppState(), now: NOW })
    const text = formatPlanNext(report, 'comments.plan.json')

    expect(report.step).toBeNull()
    expect(report.verified).toEqual(SCREENS_STEPS)
    expect(report.awaitingApproval).toEqual(OTHER_STEPS)
    expect(report.unverified).toBeUndefined()
    expect(text).toContain('The screens task is verified. The plan is proposed, so the rest of it waits for the approval')
    expect(text).toContain('bunx guren plan:approve comments.plan.json --from-merge')
    expect(text).toContain(`Waiting for the approval: ${OTHER_STEPS.join(', ')}`)
  })

  test('should hold the screens task behind a foundation with work, which waits for the approval too', async () => {
    const commands = [{ id: 'command.verified', command: 'guren make:middleware EnsureVerified', reason: 'A route checks the address is verified.' }]
    const document = approvedAgainst({ ...SCREENS_DRAFT, commands })
    const steps = planStepIds(derivePlanTasks(parsePlanDocument(document)))
    const foundation = steps.filter((id) => id.startsWith('task/foundation/'))
    const { app, plan } = await createApp('foundation', document)

    const report = await planNextFile(plan, { appRoot: app, app: planAppState(), now: NOW })
    const text = formatPlanNext(report, 'comments.plan.json')

    expect(foundation.length).toBeGreaterThan(0)
    expect(report.step).toBeNull()
    expect(report.waiting).toEqual(SCREENS_STEPS.map((id) => ({ id, on: foundation })))
    expect(report.awaitingApproval).toEqual(steps.filter((id) => !inScreens(id)))
    expect(text).toContain(`its screens task waits for ${foundation.join(', ')}: the foundation's work runs in production, so it waits for the approval`)
    // plan:verify takes no mark, so it holds the screens behind Foundation on its own.
    const waits = 'its screens task waits for task/foundation, whose work runs in production'
    await expect(planVerifyFile(plan, { appRoot: app, app: planAppState(), step: SCREENS_STEPS[0] })).rejects.toThrow(waits)
    await expect(planScaffoldFile(plan, { appRoot: app, step: SCREENS_STEPS[0]! })).rejects.toThrow(waits)
    await expect(planVerifyFile(plan, { appRoot: app, app: planAppState() })).rejects.toThrow(waits)
  })

  test('should not hand out the screens behind a foundation whose records stand from an earlier approval', async () => {
    const commands = [{ id: 'command.verified', command: 'guren make:middleware EnsureVerified', reason: 'A route checks the address is verified.' }]
    const document = approvedAgainst({ ...SCREENS_DRAFT, commands })
    const parsed = parsePlanDocument(document)
    const steps = planStepIds(derivePlanTasks(parsed))
    const foundation = steps.filter((id) => id.startsWith('task/foundation/'))
    const record = { ...standing(), planDigest: planDigest(parsed) }
    const { app, plan } = await createApp('foundation-done', document, { state: { steps: Object.fromEntries(foundation.map((id) => [id, record])) } })

    const report = await planNextFile(plan, { appRoot: app, app: planAppState(), now: NOW })

    expect(report.step).toBeNull()
    expect(report.awaitingApproval).toEqual(steps.filter((id) => !foundation.includes(id)))
    expect(formatPlanNext(report, 'comments.plan.json')).toContain('its screens task depends on the foundation, whose work runs in production')
  })

  test('should refuse a screens-first draft until it is proposed, in every command that works a step', async () => {
    const { app, plan } = await createApp('draft', SCREENS_DRAFT, { propose: false })

    await expect(planNextFile(plan, { appRoot: app, now: NOW })).rejects.toThrow('builds its screens first and is a draft')
    await expect(planNextFile(plan, { appRoot: app, now: NOW })).rejects.toThrow('guren plan:approve')
    await expect(planVerifyFile(plan, { appRoot: app, app: planAppState(), step: SCREENS_STEPS[0] })).rejects.toThrow('builds its screens first and is a draft')
    await expect(planScaffoldFile(plan, { appRoot: app, step: SCREENS_STEPS[0]! })).rejects.toThrow('builds its screens first and is a draft')
  })

  test('should keep refusing a proposed plan that does not build its screens first', async () => {
    const { app, plan } = await createApp('proposed-plain', approvedAgainst(loadCommentsPlan()))

    await expect(planNextFile(plan, { appRoot: app, app: planAppState(), now: NOW })).rejects.toThrow('is proposed at its hash')
  })

  test('should refuse to scaffold or verify a step outside the screens task while proposed', async () => {
    const { app, plan } = await createApp('outside')
    const other = OTHER_STEPS[0]!

    await expect(planScaffoldFile(plan, { appRoot: app, step: other })).rejects.toThrow(`only its screens task (${SCREENS_TASK_ID}) is worked, and ${other} belongs to`)
    await expect(planVerifyFile(plan, { appRoot: app, app: planAppState(), step: other })).rejects.toThrow('only its screens task')
  })

  test('should refuse a fresh run of a proposed plan, even of its screens task', async () => {
    const { app, plan } = await createApp('fresh')

    await expect(planVerifyFile(plan, { appRoot: app, app: planAppState(), fresh: { steps: [SCREENS_STEPS[0]!], redRuns: [] } })).rejects.toThrow('is proposed at its hash')
  })
})

describe('the Stop hook on a proposed screens-first plan', () => {
  function verifyReport(stepId: string): PlanVerifyReport {
    return {
      reportVersion: PLAN_STATUS_REPORT_VERSION,
      plan: { file: 'comments.plan.json', title: PLAN.title, hash: HASH },
      devCenter: '/_guren/plans/comments',
      elements: [],
      summary: summarize([]),
      verification: { stateFile: '.guren/plans/comments.state.json', staleSteps: [], decisionsFile: 'comments.decisions.json', staleWaivers: [] },
      steps: [{ stepId, taskId: SCREENS_TASK_ID, record: standing() }],
      skipped: [],
      reverified: [],
      recheckPending: [],
    }
  }

  test('should verify a marked screens step, and give up on a step of another task without verifying it', async () => {
    let verified = 0
    const verify = async (_plan: string, _root: string, stepId: string): Promise<PlanVerifyReport> => (verified++, verifyReport(stepId))
    const mark = (step: string) => ({ active: { plan: 'comments.plan.json', step, startedAt: '2026-12-08T08:00:00.000Z', continuations: 0 } })

    const screens = await createApp('hook-screens', DOCUMENT, { state: mark(SCREENS_STEPS[0]!) })
    const passed = await planStopHookFindings(screens.app, { stopHookActive: false }, { verify, now: NOW })
    expect(verified).toBe(1)
    expect(passed.block).toBe(false)

    const other = await createApp('hook-other', DOCUMENT, { state: mark(OTHER_STEPS[0]!) })
    const stalled = await planStopHookFindings(other.app, { stopHookActive: false }, { verify, now: NOW })
    expect(verified).toBe(1)
    expect(stalled.message).toContain('is proposed at its hash')
    const state = JSON.parse(await readFile(join(other.app, '.guren/plans/comments.state.json'), 'utf8')) as PlanState
    expect(state.active?.stalled).toMatchObject({ cause: 'approval' })
  })
})

describe('beyondScreens', () => {
  const pages = DERIVATION.tasks.find((task) => task.id === SCREENS_TASK_ID)!.steps.find((step) => step.kind === 'pages')!
  const createdRoute = PLAN.routes.find((route) => pages.creates?.includes(route.id))!
  const otherAdd = PLAN.models.find((model) => model.change.kind === 'add')!

  function element(id: string, section: PlanElementStatus['section'], state: PlanElementStatus['state'], properties: PlanElementStatus['properties'] = [], change: PlanElementStatus['change'] = 'add'): PlanElementStatus {
    return { id, section, change, label: id, state, properties, notes: [], completesAt: 'present', files: [] }
  }
  const elements = (...list: PlanElementStatus[]) => new Map(list.map((entry) => [entry.id, entry]))

  test('should find an added element of another task that exists, and a created route off its fixture', () => {
    expect(createdRoute).toBeDefined()
    const onFixture = element(createdRoute.id, 'routes', 'present', [{ property: 'action', verdict: 'differ', planned: 'CommentController.store', actual: PROTOTYPE_HANDLER }])
    const promoted = element(createdRoute.id, 'routes', 'wired', [{ property: 'action', verdict: 'match', planned: 'CommentController.store', actual: 'CommentController.store' }])

    expect(beyondScreens(DERIVATION, elements(onFixture, element(otherAdd.id, 'models', 'planned')))).toEqual([])
    expect(beyondScreens(DERIVATION, elements(promoted))).toEqual([`${createdRoute.id}: served by CommentController.store, off its prototype fixture`])
    expect(beyondScreens(DERIVATION, elements(element(otherAdd.id, 'models', 'present')))).toEqual([`${otherAdd.id}: present`])
  })

  test('should find a created route an inline handler serves, and an addition found with properties nobody could read', () => {
    const inline = element(createdRoute.id, 'routes', 'present', [{ property: 'action', verdict: 'unknown', planned: 'CommentController.store', reason: 'the route is served by an inline handler' }])
    const unread = { ...element(otherAdd.id, 'models', 'unjudged'), files: ['app/Models/Comment.ts'] }

    expect(beyondScreens(DERIVATION, elements(inline))).toEqual([`${createdRoute.id}: served by an inline handler, off its prototype fixture`])
    expect(beyondScreens(DERIVATION, elements(unread))).toEqual([`${otherAdd.id}: unjudged`])
  })

  test('should pass what a reader could not tell, an element that is no addition, and a plan with no screens task', () => {
    expect(beyondScreens(DERIVATION, elements(element(otherAdd.id, 'models', 'unjudged')))).toEqual([])
    expect(beyondScreens(DERIVATION, elements(element(otherAdd.id, 'models', 'blocked')))).toEqual([])
    expect(beyondScreens(DERIVATION, elements(element('model.post', 'models', 'present', [], 'existing')))).toEqual([])
    expect(beyondScreens(derivePlanTasks(parsePlanDocument(approvedAgainst(loadCommentsPlan()))), elements(element(otherAdd.id, 'models', 'present')))).toEqual([])
  })
})

describe('plan:verify on a screens step of a proposed plan', () => {
  let root: string

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'guren-plan-screens-beyond-'))
    for (const [file, text] of Object.entries({ 'routes/comments.ts': 'export function registerCommentRoutes() {}\n', [PROTOTYPE_FIXTURE_FILE]: 'export default {}\n' })) {
      await mkdir(dirname(join(root, file)), { recursive: true })
      await writeFile(join(root, file), text, 'utf8')
    }
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  const STEP: PlanDerivedStep = { id: `${SCREENS_TASK_ID}/pages`, kind: 'pages', elementIds: [], generates: [], acceptanceIds: [], verify: ['codegen'], creates: ['route.comments.index'] }
  const ENTITY: PlanDerivedStep = { id: 'task/entity/model.comment/scaffold', kind: 'scaffold', elementIds: ['model.comment'], generates: [], acceptanceIds: [], verify: ['codegen'] }
  const DERIVED: PlanTaskDerivation = {
    tasks: [
      { id: SCREENS_TASK_ID, title: { kind: 'screens' }, intentIds: [], dependsOn: [], steps: [STEP] },
      { id: 'task/entity/model.comment', title: { kind: 'entity', model: 'model.comment', name: 'Comment' }, intentIds: [], dependsOn: [SCREENS_TASK_ID], steps: [ENTITY] },
    ],
    notes: [],
  }
  const route: PlanElementStatus = {
    id: 'route.comments.index', section: 'routes', change: 'add', label: 'comments.index', state: 'present',
    properties: [{ property: 'action', verdict: 'differ', planned: 'CommentController.index', actual: PROTOTYPE_HANDLER }], notes: [], completesAt: 'wired', files: ['routes/comments.ts'],
  }
  const model: PlanElementStatus = { id: 'model.comment', section: 'models', change: 'add', label: 'Comment', state: 'present', properties: [], notes: [], completesAt: 'present', files: [] }
  const status = (list: PlanElementStatus[]): PlanStatus => ({ elements: list, summary: summarize(list) })

  function verifier(judged: PlanStatus, proposed: boolean): PlanVerifier {
    const exec: CapturedExec = async () => ({ exitCode: 0, stdout: '', stderr: '' })
    return new PlanVerifier(PLAN, DERIVED, {
      root,
      planDigest: 'digest',
      status: async () => judged,
      exec,
      timeoutMs: 1000,
      scripts: { codegen: 'guren codegen' },
      proposed,
      now: () => new Date('2026-12-08T00:00:00Z'),
    })
  }

  test('should fail the step over an entity built before approval, and verify it once only the screens exist', async () => {
    const beyond = await verifier(status([route, model]), true).verify(STEP.id)
    expect(beyond.record.outcome).toBe('failed')
    expect(beyond.record.beyondScreens).toEqual(['model.comment: present'])

    const screensOnly = await verifier(status([route, { ...model, state: 'planned' }]), true).verify(STEP.id)
    expect(screensOnly.record.outcome).toBe('verified')
    expect(screensOnly.record.beyondScreens).toBeUndefined()
  })

  test('should not judge what lies beyond the screens once the plan is approved', async () => {
    const approved = await verifier(status([route, model]), false).verify(STEP.id)

    expect(approved.record.outcome).toBe('verified')
  })
})
