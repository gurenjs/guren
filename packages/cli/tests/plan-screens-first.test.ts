import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { createPlanRevision, diffPlans } from '../src/plan/revision'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { summarize, type PlanElementStatus, type PlanStatus } from '../src/plan/status'
import { derivePlanTasks, SCREENS_TASK_ID, type PlanDerivedStep, type PlanDerivedTask, type PlanTaskDerivation } from '../src/plan/tasks'
import { applyVerification, hashFiles } from '../src/plan/verification'
import { PlanVerifier } from '../src/plan/verify'
import type { CapturedExec } from '../src/subprocess'
import { loadCommentsPlan } from './plan-fixture'

// oxlint-disable-next-line typescript/no-explicit-any -- the fixture is extended section by section
type Loose = any

/**
 * The comments fixture under screens first, with what it lacks: an added page and the action and route rendering it, a
 * route returning JSON, an entry linking the page, and one gated on the plan's policy.
 */
function screensPlan(screens: boolean): Loose {
  const plan: Loose = loadCommentsPlan()
  plan.planVersion = 5
  if (screens) plan.screens = 'first'
  const controller = plan.controllers[0]
  controller.actions.push(
    { id: 'action.comments.index', change: { kind: 'add' }, name: 'index', authorization: { middleware: [] }, response: { kind: 'inertia', view: 'view.comments.index' }, rules: [] },
    { id: 'action.comments.count', change: { kind: 'add' }, name: 'count', authorization: { middleware: [] }, response: { kind: 'json', description: 'The number of comments.' }, rules: [] },
  )
  plan.routes.push(
    { id: 'route.comments.index', change: { kind: 'add' }, method: 'GET', path: '/comments', name: 'comments.index', action: 'action.comments.index', middleware: [], bind: [] },
    { id: 'route.comments.count', change: { kind: 'add' }, method: 'GET', path: '/comments/count', name: 'comments.count', action: 'action.comments.count', middleware: [], bind: [] },
  )
  plan.views.push({ id: 'view.comments.index', change: { kind: 'add' }, page: 'comments/Index', purpose: 'Every comment.', props: [], actions: [], states: {} })
  plan.navigation = [
    { id: 'nav.comments', change: { kind: 'add' }, route: 'route.comments.index', label: 'Comments' },
    { id: 'nav.moderate', change: { kind: 'add' }, route: 'route.comments.index', label: 'Moderate', can: { ability: 'delete', policy: 'policy.comment' } },
  ]
  return plan
}

function parse(document: Loose): PlanDraft {
  return PlanDraftSchema.parse(document)
}

function task(derivation: PlanTaskDerivation, id: string): PlanDerivedTask {
  const found = derivation.tasks.find((candidate) => candidate.id === id)
  if (!found) throw new Error(`no task ${id}`)
  return found
}

function stepsOwning(derivation: PlanTaskDerivation, id: string): PlanDerivedStep[] {
  return derivation.tasks.flatMap((candidate) => candidate.steps).filter((step) => step.elementIds.includes(id))
}

const ENTITY = 'task/entity/model.comment'

describe('screens first in the task derivation (RFC 0040 §5)', () => {
  test('should derive a plan without screens the same at version 5 as at version 1', () => {
    const before = parse({ ...loadCommentsPlan(), planVersion: 1 })

    expect(derivePlanTasks(parse({ ...loadCommentsPlan(), planVersion: 5 }))).toEqual(derivePlanTasks(before))
    expect(derivePlanTasks(parse(screensPlan(false))).tasks.map((candidate) => candidate.id)).not.toContain(SCREENS_TASK_ID)
  })

  test('should refuse screens first below plan version 5', () => {
    expect(PlanDraftSchema.safeParse({ ...screensPlan(true), planVersion: 4 }).success).toBe(false)
    expect(PlanDraftSchema.safeParse(screensPlan(true)).success).toBe(true)
  })

  test('should put one screens task ahead of every other, waiting for nothing but Foundation', () => {
    const derivation = derivePlanTasks(parse(screensPlan(true)))

    expect(derivation.tasks[0]!.id).toBe(SCREENS_TASK_ID)
    expect(derivation.tasks[0]!.title).toEqual({ kind: 'screens' })
    expect(derivation.tasks[0]!.dependsOn).toEqual([])
    for (const other of derivation.tasks.slice(1)) expect(other.dependsOn).toContain(SCREENS_TASK_ID)
    expect(derivation.notes.filter((note) => note.kind === 'dependency-cycle')).toEqual([])
  })

  test('should create the added pages and the routes a fixture can answer, and leave a JSON route to its task', () => {
    const derivation = derivePlanTasks(parse(screensPlan(true)))
    const pages = task(derivation, SCREENS_TASK_ID).steps.at(-1)!

    expect(pages.kind).toBe('pages')
    expect([...(pages.creates ?? [])].sort()).toEqual(['route.comments.destroy', 'route.comments.index', 'route.comments.store', 'view.comments.index'])
    expect(pages.verify).toEqual(['codegen', 'typecheck', 'check', 'build:prototype', 'tests'])
    // Created there, completed by the http step of the task the action belongs to.
    expect(stepsOwning(derivation, 'route.comments.store').map((step) => step.kind)).toEqual(['http'])
    expect(stepsOwning(derivation, 'route.comments.store')[0]!.id.startsWith(ENTITY)).toBe(true)
    expect(stepsOwning(derivation, 'view.comments.index').map((step) => step.kind)).toEqual(['http'])
    expect(stepsOwning(derivation, 'route.comments.count').map((step) => step.kind)).toEqual(['http'])
    expect(derivation.tasks.flatMap((candidate) => candidate.steps).flatMap((step) => step.creates ?? [])).not.toContain('route.comments.count')
  })

  test('should leave an altered page in its task, completed by a pages step there', () => {
    const derivation = derivePlanTasks(parse(screensPlan(true)))

    expect(stepsOwning(derivation, 'view.posts.show').map((step) => step.kind)).toEqual(['pages'])
    expect(task(derivation, SCREENS_TASK_ID).steps.flatMap((step) => step.creates ?? [])).not.toContain('view.posts.show')
  })

  test('should complete in the screens task the validator a route contract names and the entry with no ability', () => {
    const derivation = derivePlanTasks(parse(screensPlan(true)))
    const screens = task(derivation, SCREENS_TASK_ID)

    expect(screens.steps.at(-1)!.elementIds).toEqual(expect.arrayContaining(['validator.comment', 'nav.comments']))
    expect(stepsOwning(derivation, 'validator.comment').map((step) => step.id)).toEqual([`${SCREENS_TASK_ID}/pages`])
    // Its `can` names a policy no task has written when the screens are built.
    expect(stepsOwning(derivation, 'nav.moderate').map((step) => step.kind)).toEqual(['http'])
    expect(stepsOwning(derivation, 'nav.moderate')[0]!.id.startsWith(ENTITY)).toBe(true)
  })

  test('should move to the screens task the behaviours a guard or a contract answers, and keep the rest in their task', () => {
    const derivation = derivePlanTasks(parse(screensPlan(true)))
    const screens = task(derivation, SCREENS_TASK_ID)

    expect(screens.steps[0]).toMatchObject({ kind: 'tests', acceptanceIds: ['AC-comments-2', 'AC-comments-3'], verify: ['codegen', 'tests:fail'] })
    expect(task(derivation, ENTITY).steps.find((step) => step.kind === 'tests')?.acceptanceIds).toEqual(['AC-comments-1', 'AC-comments-4'])
  })

  test('should keep in their task the behaviours that need the action: no auth guard, no schema of the request, a row expected', () => {
    const document = screensPlan(true)
    document.routes.find((route: Loose) => route.id === 'route.comments.index').middleware = ['throttle']
    const behaviour = (id: string, kind: string, route: string, expect: Loose) => ({ id, description: id, kind, actor: 'a guest', route, given: [], expect })
    document.tasks[0].acceptance.push(
      behaviour('AC-comments-5', 'unauthenticated', 'route.comments.index', { redirect: '/login' }),
      behaviour('AC-comments-6', 'validation', 'route.comments.destroy', { status: 422, errors: ['id'] }),
      behaviour('AC-comments-7', 'validation', 'route.comments.store', { status: 422, errors: ['body'], database: [{ table: 'comments', missing: [] }] }),
    )

    const derivation = derivePlanTasks(parse(document))

    expect(task(derivation, SCREENS_TASK_ID).steps[0]!.acceptanceIds).toEqual(['AC-comments-2', 'AC-comments-3'])
    expect(task(derivation, ENTITY).steps.find((step) => step.kind === 'tests')?.acceptanceIds).toEqual(expect.arrayContaining(['AC-comments-5', 'AC-comments-6', 'AC-comments-7']))
  })

  test('should leave to Foundation a route it owns, with its validator and behaviours, since Foundation comes first', () => {
    const document = screensPlan(true)
    document.validators.push({ id: 'validator.contact', change: { kind: 'add' }, name: 'ContactPayloadSchema', fields: [] })
    document.controllers.push({
      id: 'controller.contact',
      change: { kind: 'add' },
      className: 'ContactController',
      actions: [{ id: 'action.contact.send', change: { kind: 'add' }, name: 'send', body: 'validator.contact', authorization: { middleware: [] }, response: { kind: 'redirect', to: '/' }, rules: [] }],
    })
    document.routes.push({ id: 'route.contact.send', change: { kind: 'add' }, method: 'POST', path: '/contact', name: 'contact.send', action: 'action.contact.send', middleware: [], bind: [] })
    document.tasks.push({
      id: 'task.contact',
      entity: 'Contact',
      summary: 'Send a message.',
      covers: [],
      acceptance: [{ id: 'AC-contact-1', description: 'An empty message is refused.', kind: 'validation', actor: 'a guest', route: 'route.contact.send', given: [], expect: { status: 422, errors: ['body'] } }],
    })

    const derivation = derivePlanTasks(parse(document))
    const screens = task(derivation, SCREENS_TASK_ID)

    expect(stepsOwning(derivation, 'route.contact.send')[0]!.id.startsWith('task/foundation')).toBe(true)
    expect(screens.steps.flatMap((step) => step.creates ?? [])).not.toContain('route.contact.send')
    expect(stepsOwning(derivation, 'validator.contact')[0]!.id.startsWith('task/foundation')).toBe(true)
    expect(screens.steps.flatMap((step) => step.acceptanceIds)).not.toContain('AC-contact-1')
  })

  test('should complete in the screens task no validator of a form that posts to a JSON route', () => {
    const document = screensPlan(true)
    document.validators.push({ id: 'validator.count', change: { kind: 'add' }, name: 'CountQuerySchema', fields: [] })
    document.views.find((view: Loose) => view.id === 'view.comments.index').form = { validator: 'validator.count', submitsTo: 'route.comments.count', fields: [] }

    const derivation = derivePlanTasks(parse(document))

    expect(stepsOwning(derivation, 'validator.count').map((step) => step.id)).not.toContain(`${SCREENS_TASK_ID}/pages`)
  })

  test('should give an added page to the task of the action rendering it, whatever its props show', () => {
    const document = screensPlan(true)
    document.views.find((view: Loose) => view.id === 'view.comments.index').props = [{ name: 'comments', type: 'CommentData[]', resource: 'resource.comment' }]
    document.controllers.push({
      id: 'controller.dashboard',
      change: { kind: 'add' },
      className: 'DashboardController',
      actions: [{ id: 'action.dashboard.show', change: { kind: 'add' }, name: 'show', authorization: { middleware: [] }, response: { kind: 'inertia', view: 'view.dashboard' }, rules: [] }],
    })
    document.routes.push({ id: 'route.dashboard', change: { kind: 'add' }, method: 'GET', path: '/dashboard', name: 'dashboard', action: 'action.dashboard.show', middleware: [], bind: [] })
    document.views.push({ id: 'view.dashboard', change: { kind: 'add' }, page: 'dashboard/Show', purpose: 'The latest comments.', props: [{ name: 'comments', type: 'CommentData[]', resource: 'resource.comment' }], actions: [], states: {} })
    document.tasks.push({ id: 'task.dashboard', entity: 'Dashboard', summary: 'A dashboard.', covers: ['action.dashboard.show', 'route.dashboard'], acceptance: [] })

    const derivation = derivePlanTasks(parse(document))

    expect(stepsOwning(derivation, 'view.dashboard')[0]!.id).toBe(stepsOwning(derivation, 'action.dashboard.show')[0]!.id)
  })

  test('should not keep a task waiting on the route of a behaviour it gave to the screens task', () => {
    const document = screensPlan(true)
    document.tasks.push({
      id: 'task.audit',
      entity: 'Audit',
      summary: 'Who may comment.',
      covers: [],
      acceptance: [
        { id: 'AC-audit-1', description: 'A guest is sent to sign in.', kind: 'unauthenticated', actor: 'a guest', route: 'route.comments.store', given: [], expect: { redirect: '/login' } },
        { id: 'AC-audit-2', description: 'The home page answers.', kind: 'success', actor: 'a guest', route: 'home', given: [], expect: { status: 200 } },
      ],
    })

    const derivation = derivePlanTasks(parse(document))

    expect(task(derivation, 'task/story/task.audit').dependsOn).not.toContain(ENTITY)
  })
})

describe('screens first in a revision', () => {
  test('should turn it on and off as a change to the plan head, moving the plan to version 5', () => {
    const parent = parse(loadCommentsPlan())
    const on = createPlanRevision(parent, { ops: diffPlans(parent, parse({ ...loadCommentsPlan(), planVersion: 5, screens: 'first' }), { reason: 'Walk the screens first.' }) })
    if (!on.ok) throw new Error('the revision was refused')

    expect(on.plan).toMatchObject({ screens: 'first', planVersion: 5 })

    const off = createPlanRevision(on.plan, { ops: diffPlans(on.plan, parent, { reason: 'Build in task order.' }) })
    if (!off.ok) throw new Error('the revision was refused')

    expect('screens' in off.plan).toBe(false)
  })
})

describe('plan:verify on a step that creates', () => {
  let root: string
  const FILES: Record<string, string> = {
    'routes/comments.ts': 'export function registerCommentRoutes() {}\n',
    'resources/js/pages/comments/Index.tsx': 'export default function Index() { return null }\n',
  }

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'guren-plan-screens-'))
    for (const [file, text] of Object.entries(FILES)) {
      await mkdir(dirname(join(root, file)), { recursive: true })
      await writeFile(join(root, file), text, 'utf8')
    }
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  const STEP: PlanDerivedStep = {
    id: `${SCREENS_TASK_ID}/pages`,
    kind: 'pages',
    elementIds: [],
    generates: [],
    acceptanceIds: [],
    verify: ['codegen', 'typecheck', 'check'],
    creates: ['route.comments.index', 'view.comments.index'],
  }
  const DERIVATION: PlanTaskDerivation = { tasks: [{ id: SCREENS_TASK_ID, title: { kind: 'screens' }, intentIds: [], dependsOn: [], steps: [STEP] }], notes: [] }

  // `present` completes neither here: a created element lifted by this step would read `verified`.
  function element(id: string, section: PlanElementStatus['section'], state: PlanElementStatus['state'], file: string): PlanElementStatus {
    return { id, section, change: 'add', label: id, state, properties: [{ property: 'method', verdict: 'match', planned: 'GET', actual: 'GET' }], notes: [], completesAt: 'present', files: [file] }
  }

  function status(routeState: PlanElementStatus['state']): PlanStatus {
    const elements = [
      element('route.comments.index', 'routes', routeState, 'routes/comments.ts'),
      element('view.comments.index', 'views', 'present', 'resources/js/pages/comments/Index.tsx'),
    ]
    return { elements, summary: summarize(elements) }
  }

  const passing: CapturedExec = async () => ({ exitCode: 0, stdout: '', stderr: '' })

  function optionsOf(judged: PlanStatus): ConstructorParameters<typeof PlanVerifier>[2] {
    return {
      root,
      planDigest: 'digest',
      status: async () => judged,
      exec: passing,
      timeoutMs: 1000,
      scripts: { codegen: 'guren codegen', typecheck: 'tsc --noEmit' },
      check: async () => ({ cwd: root, checks: [], passCount: 0, warnCount: 0, failCount: 0 }),
      drizzleKit: async () => ({ bin: 'drizzle-kit', config: 'drizzle.config.ts' }),
      now: () => new Date('2026-12-05T00:00:00Z'),
    }
  }

  function verifier(judged: PlanStatus): PlanVerifier {
    return new PlanVerifier(parse(screensPlan(true)), DERIVATION, optionsOf(judged))
  }

  test('should verify once what it creates is present', async () => {
    const step = await verifier(status('present')).verify(STEP.id)

    expect(step.record.outcome).toBe('verified')
    expect(step.record.incomplete).toEqual([])
    expect(Object.keys(step.record.fingerprint.files).sort()).toEqual(['resources/js/pages/comments/Index.tsx', 'resources/js/prototype/index.ts', 'routes/comments.ts'])
  })

  test('should record a waived creation, so withdrawing the waiver expires the record', async () => {
    const judged = status('planned')
    const verifying = new PlanVerifier(parse(screensPlan(true)), DERIVATION, { ...optionsOf(judged), waived: new Set(['route.comments.index']) })

    const step = await verifying.verify(STEP.id)

    expect(step.record.outcome).toBe('verified')
    expect(step.record.waived).toEqual(['route.comments.index'])
  })

  test('should not verify while what it creates is missing', async () => {
    const step = await verifier(status('planned')).verify(STEP.id)

    expect(step.record.outcome).not.toBe('verified')
    expect(step.record.incomplete).toEqual(['route.comments.index: planned'])
  })

  test('should never lift what it creates, which another step completes', async () => {
    const judged = status('present')
    const { record } = await verifier(judged).verify(STEP.id)
    const hashes = await hashFiles(root, Object.keys(record.fingerprint.files))

    const lifted = applyVerification(judged, DERIVATION, { [STEP.id]: record }, 'digest', hashes, parse(screensPlan(true))).status

    expect(lifted.elements.map((candidate) => candidate.state)).toEqual(['present', 'present'])
  })
})
