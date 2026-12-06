import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { applyPlanDeclarations, type DeclarationSubject, planDeclaredFiles } from '../src/change/declarations'
import type { ChangeFact } from '../src/change/lane'
import { routePromotions } from '../src/change/route-promotion'
import type { RouteSecurityRecord } from '../src/change/security-records'
import { planScreensPromotion } from '../src/plan-scaffold'
import { planCommandTargets } from '../src/plan/command-targets'
import { emitScreensScaffold, planScaffoldCoverage, planScreensFilePaths, promotedScreensRoutes } from '../src/plan/scaffold'
import { PlanSchema, type PlanDraft } from '../src/plan/schema'
import { derivePlanTasks, planScreensWrites, SCREENS_TASK_ID, type PlanDerivedStep, type PlanTaskDerivation } from '../src/plan/tasks'
import { loadApprovedCommentsPlan } from './plan-fixture'

// oxlint-disable-next-line typescript/no-explicit-any -- the fixture is extended section by section
type Loose = any

const PLAN_FILE = 'docs/plans/comments/plan.json'
const ROUTES_PATH = 'routes/comments.ts'
const FIXTURE = join(import.meta.dir, 'fixtures/change-routes')
const CONTROLLER = readFileSync(join(FIXTURE, 'CommentController.ts.txt'), 'utf8')
const POST_MODEL = "import { defineModel } from '@guren/core'\nimport { posts } from '@/db/schema'\n\nexport class Post extends defineModel(posts) {}\n"
const RECORDS = JSON.parse(readFileSync(join(FIXTURE, 'records.json'), 'utf8')) as Record<'mount', { routes: RouteSecurityRecord[] }>
const [STORE, DESTROY, HOME] = RECORDS.mount.routes as [RouteSecurityRecord, RouteSecurityRecord, RouteSecurityRecord]
const APP = { validators: [], validatorFiles: {}, modelFiles: { Post: 'app/Models/Post.ts' }, docs: [] }

/** The approved comments fixture under screens first, with a JSON route the screens task leaves to its task. */
function screensPlan(screens = true): PlanDraft {
  const document: Loose = { ...loadApprovedCommentsPlan(), planVersion: 5 }
  if (screens) document.screens = 'first'
  document.controllers[0].actions.push({ id: 'action.comments.count', change: { kind: 'add' }, name: 'count', authorization: { middleware: [] }, response: { kind: 'json', description: 'The number of comments.' }, rules: [] })
  document.routes.push({ id: 'route.comments.count', change: { kind: 'add' }, method: 'GET', path: '/comments/count', name: 'comments.count', action: 'action.comments.count', middleware: [], bind: [] })
  return PlanSchema.parse(document)
}

function entityScaffold(derivation: PlanTaskDerivation): PlanDerivedStep {
  const step = derivation.tasks.flatMap((task) => task.steps).find((candidate) => candidate.kind === 'scaffold')
  if (!step) throw new Error('no scaffold step')
  return step
}

function screensOutput(plan = screensPlan()) {
  const writes = planScreensWrites(plan, derivePlanTasks(plan))
  if (!writes) throw new Error('no screens task')
  return { writes, output: emitScreensScaffold(plan, writes, APP) }
}

describe('what the screens pages step writes (RFC 0040 §5)', () => {
  test('should give the entity routes file the created routes and its validator file the validators they name', () => {
    const { writes } = screensOutput()

    expect(writes.step.id).toBe(`${SCREENS_TASK_ID}/pages`)
    expect(writes.files.map((file) => [file.model.id, file.routes.map((route) => route.id), file.validators.map((validator) => validator.id)])).toEqual([
      ['model.comment', ['route.comments.store', 'route.comments.destroy'], ['validator.comment']],
    ])
    expect(writes.left).toEqual([])
    expect(planScreensFilePaths(writes)).toEqual(['app/Http/Validators/CommentValidator.ts', ROUTES_PATH])
  })

  test('should keep the entity scaffold off the routes and validator files the screens task writes', () => {
    const plan = screensPlan()
    const scaffold = entityScaffold(derivePlanTasks(plan))

    expect(scaffold.generates).not.toContain('route.comments.store')
    expect(scaffold.generates).not.toContain('route.comments.count')
    expect(scaffold.generates).toContain('controller.comments')
    expect(planScaffoldCoverage(plan, scaffold).emitted).not.toContain('route.comments.store')
  })

  test('should leave the entity scaffold as it was in a plan without screens first', () => {
    const plan = screensPlan(false)
    const scaffold = entityScaffold(derivePlanTasks(plan))

    expect(planScreensWrites(plan, derivePlanTasks(plan))).toBeUndefined()
    expect(scaffold.generates).toEqual(expect.arrayContaining(['route.comments.store', 'route.comments.destroy', 'route.comments.count', 'validator.comment']))
  })

  test('should write each route on the prototype handler with its contract and middleware, and no binding or tool', () => {
    const { output } = screensOutput()
    const routes = output.files.find((file) => file.path === ROUTES_PATH)?.contents ?? ''

    expect(routes).toContain("import { Router, prototype, requireAuthenticated } from '@guren/core'")
    expect(routes).toContain("authRouter.post('/posts/:postId/comments', { name: 'comments.store', body: CommentPayloadSchema }, prototype).middleware('auth')")
    expect(routes).toContain("authRouter.delete('/comments/:id', { name: 'comments.destroy' }, prototype).middleware('auth')")
    expect(routes).not.toContain('CommentController')
    expect(routes).not.toContain('bind:')
    expect(output.mounts).toEqual([{ path: ROUTES_PATH, registrar: 'registerCommentRoutes' }])
    expect(output.unwritten.map((entry) => [entry.element, entry.detail])).toEqual([['route.comments.store', 'handler'], ['route.comments.destroy', 'handler']])
    expect(output.refusals).toEqual([])
  })

  test('should refuse a validator name a validator file exports already', () => {
    const plan = screensPlan()
    const writes = planScreensWrites(plan, derivePlanTasks(plan))!
    const output = emitScreensScaffold(plan, writes, { ...APP, validators: ['CommentPayloadSchema'] })

    expect(output.refusals).toEqual(['validator.comment: a validator file already exports CommentPayloadSchema.'])
  })
})

describe('the promotion of a screens routes file', () => {
  const plan = screensPlan()
  const { writes, output } = screensOutput(plan)
  const screens = output.files.find((file) => file.path === ROUTES_PATH)!.contents
  const promoted = promotedScreensRoutes(plan, writes.files[0]!, APP)
  const read = (files: Record<string, string>) => async (path: string): Promise<string | null> => files[path] ?? null

  test('should read every route of the promoted file as a promotion of the file the screens task wrote', () => {
    expect(routePromotions(screens, promoted, ROUTES_PATH)).toEqual([
      { method: 'POST', path: '/posts/:postId/comments', controller: 'CommentController', action: 'store' },
      { method: 'DELETE', path: '/comments/:id', controller: 'CommentController', action: 'destroy' },
    ])
  })

  test('should lower the promoted routes to their plan elements and drop the routes file edit', async () => {
    const onFixture = ({ action: _action, bindings: _bindings, ...route }: RouteSecurityRecord): RouteSecurityRecord => ({ ...route, prototype: true, handler: { authenticates: false, authorizes: [], validates: [] } })
    const base = [onFixture(STORE), onFixture(DESTROY), HOME]
    const head = [STORE, DESTROY, HOME]
    const subjects = new Map<ChangeFact, DeclarationSubject>()
    subjects.set({ code: 'source-edited', lane: 'medium', files: [ROUTES_PATH], evidence: 'path', message: `${ROUTES_PATH} modified` }, { kind: 'file', path: ROUTES_PATH, edited: true })
    for (const [index, route] of head.entries()) {
      if (base[index] === route) continue
      subjects.set({ code: 'route-changed', lane: 'medium', files: [ROUTES_PATH], evidence: 'registered', message: `${route.method} ${route.path}` }, { kind: 'route', change: 'alter', route, base: base[index], routes: head, added: [], baseRoutes: base })
    }
    const heads = read({ [ROUTES_PATH]: promoted, 'app/Http/Controllers/CommentController.ts': CONTROLLER, 'app/Models/Post.ts': POST_MODEL })
    const result = await applyPlanDeclarations([...subjects.keys()], subjects, [{ file: PLAN_FILE, plan }], heads, read({ [ROUTES_PATH]: screens }))

    expect(result.map((fact) => [fact.code, fact.lane, fact.declaredBy])).toEqual([
      ['route-changed', 'low', `${PLAN_FILE}#route.comments.store`],
      ['route-changed', 'low', `${PLAN_FILE}#route.comments.destroy`],
    ])
  })
})

describe('planScreensPromotion', () => {
  test('should name the routes to promote, and the JSON route the entity scaffold left to write by hand', async () => {
    const plan = screensPlan()
    const derivation = derivePlanTasks(plan)
    const { output } = screensOutput(plan)
    const root = await mkdtemp(join(tmpdir(), 'guren-screens-promotion-'))
    try {
      for (const file of output.files) {
        await mkdir(dirname(join(root, file.path)), { recursive: true })
        await writeFile(join(root, file.path), file.contents)
      }
      const http = derivation.tasks.flatMap((task) => task.steps).find((step) => step.kind === 'http' && step.elementIds.includes('route.comments.store'))!
      const promotion = await planScreensPromotion(root, plan, derivation, http)

      expect(promotion?.file).toBe(ROUTES_PATH)
      expect(promotion?.routes).toEqual(['route.comments.store', 'route.comments.destroy'])
      expect(promotion?.byHand).toEqual(['route.comments.count'])
      expect(routePromotions(output.files.find((file) => file.path === ROUTES_PATH)!.contents, promotion!.promoted!, ROUTES_PATH)).toHaveLength(2)

      const routesFile = join(root, ROUTES_PATH)
      await writeFile(routesFile, (await readFile(routesFile, 'utf8')).replace(".middleware('auth')", ".middleware('auth').middleware('verified')"))
      const edited = await planScreensPromotion(root, plan, derivation, http)
      expect(edited?.routes).toEqual(['route.comments.store', 'route.comments.destroy'])
      expect(edited?.promoted).toBeUndefined()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('the screens pages step beside the rest of the plan', () => {
  test('should leave a module validator out of the root validator file', () => {
    const document: Loose = { ...loadApprovedCommentsPlan(), planVersion: 5, screens: 'first' }
    document.validators[0].module = 'billing'
    const plan = PlanSchema.parse(document)

    expect(planScreensWrites(plan, derivePlanTasks(plan))?.left).toEqual([
      { id: 'validator.comment', section: 'validators', reason: 'it sits in module "billing", and plan:scaffold writes to the project root only' },
    ])
  })

  test('should report a generator writing the validator file the screens step writes', () => {
    const plan = PlanSchema.parse({ ...screensPlan(), commands: [{ id: 'command.validator', command: 'bunx guren make:validator Comment', reason: 'a validator first' }] })
    const targets = planCommandTargets(plan, { tables: [], pages: [], apiOnly: false }, () => derivePlanTasks(plan))

    expect(targets.flatMap((target) => target.hits.map((hit) => [hit.elementId, hit.problem.kind, hit.step?.id]))).toEqual([['validator.comment', 'scaffold', `${SCREENS_TASK_ID}/pages`]])
  })

  test('should declare the validator file the screens step writes, and not its routes file', () => {
    const declared = planDeclaredFiles(screensPlan())

    expect(declared.get('app/Http/Validators/CommentValidator.ts')?.elements).toEqual(['validator.comment'])
    expect(declared.has(ROUTES_PATH)).toBe(false)
  })
})
