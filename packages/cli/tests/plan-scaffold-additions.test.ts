import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { formatPlanScaffold, planScaffoldFile, planScaffoldTargets, type PlanScaffoldScreensReport } from '../src/plan-scaffold'
import { parsePlanDocument } from '../src/plan-render'
import { exportedBindings, mergeExportsSource, mergeRoutesSource, mergeTypeMembers, registeredRouteNames, typeMembers } from '../src/plan/scaffold-additions'
import { composeScreensFixture } from '../src/plan/screens-fixture'
import { writePlanActiveStep } from '../src/plan/state'
import { derivePlanTasks, findPlanStep, planScreensWrites } from '../src/plan/tasks'
import { writeWorkspaceFiles } from './helpers'
import { approvedAgainst, approvePlanFile, loadCommentsPlan, PLAN_APP_FILES, refusal } from './plan-fixture'

// oxlint-disable-next-line typescript/no-explicit-any -- the fixture is extended section by section
type Loose = any

const TEMPLATE = readFileSync(join(import.meta.dir, '../templates/scaffold/prototype/resources/js/prototype/index.ts'), 'utf8')
const PLAN_FILE = 'comments.plan.json'
const PAGES = 'task/screens/pages'
const ROUTES = 'routes/comments.ts'

const EXISTING_ROUTES = `import { prototype, type Router } from '@guren/core'

export function registerCommentRoutes(router: Router): void {
  router.get('/comments', { name: 'comments.index' }, prototype)
  router.delete('/comments/:id', { name: 'comments.destroy' }, prototype)
}
`

const ADDED_ROUTES = `import { prototype, requireAuthenticated, type Router } from '@guren/core'
import { CommentValidator } from '../app/Http/Validators/CommentValidator'

export function registerCommentRoutes(router: Router): void {
  const authRouter = router.aliasMiddleware('auth', requireAuthenticated({ redirectTo: '/login' }))
  authRouter.post('/comments', { name: 'comments.store', body: CommentValidator }, prototype).middleware('auth')
}
`

describe('what plan:scaffold adds to a file it wrote before (RFC 0030 §5)', () => {
  test('should read the route names a routes file registers, and none from a file that does not parse', () => {
    expect([...registeredRouteNames(EXISTING_ROUTES, ROUTES)!]).toEqual(['comments.index', 'comments.destroy'])
    expect(registeredRouteNames('export function (', ROUTES)).toBeUndefined()
  })

  test('should place an added route before the first one the plan lists after it, with the alias and imports it needs', () => {
    const merged = mergeRoutesSource(EXISTING_ROUTES, ADDED_ROUTES, ROUTES, 'registerCommentRoutes', ['comments.index', 'comments.store', 'comments.destroy'])

    expect(merged).toEqual({
      content: `import { prototype, requireAuthenticated, type Router } from '@guren/core'
import { CommentValidator } from '../app/Http/Validators/CommentValidator'

export function registerCommentRoutes(router: Router): void {
  const authRouter = router.aliasMiddleware('auth', requireAuthenticated({ redirectTo: '/login' }))
  router.get('/comments', { name: 'comments.index' }, prototype)
  authRouter.post('/comments', { name: 'comments.store', body: CommentValidator }, prototype).middleware('auth')
  router.delete('/comments/:id', { name: 'comments.destroy' }, prototype)
}
`,
    })
  })

  test('should place a route the plan lists last at the end, and not declare an alias the file has', () => {
    const merged = mergeRoutesSource(ADDED_ROUTES, ADDED_ROUTES.replace("'/comments', { name: 'comments.store'", "'/comments/:id/read', { name: 'comments.read'"), ROUTES, 'registerCommentRoutes', ['comments.store', 'comments.read'])

    expect('content' in merged && merged.content.match(/aliasMiddleware/gu)?.length).toBe(1)
    expect('content' in merged && merged.content.trimEnd().split('\n').slice(-2)).toEqual([
      "  authRouter.post('/comments/:id/read', { name: 'comments.read', body: CommentValidator }, prototype).middleware('auth')",
      '}',
    ])
  })

  test('should say why it cannot place routes, writing nothing', () => {
    expect(mergeRoutesSource(EXISTING_ROUTES, ADDED_ROUTES, ROUTES, 'registerOtherRoutes', [])).toEqual({ reason: `${ROUTES} declares no function registerOtherRoutes to register the routes in` })
    expect(mergeRoutesSource('export function (', ADDED_ROUTES, ROUTES, 'registerCommentRoutes', [])).toEqual({ reason: `${ROUTES} does not parse` })
  })

  test('should append the added validators after the ones the file exports', () => {
    const existing = "import { z } from 'zod'\n\nexport const CommentValidator = z.object({ body: z.string() })\n"
    const added = "import { z } from 'zod'\n\nexport const CommentQueryValidator = z.object({ q: z.string().optional() })\n"

    expect([...exportedBindings(existing, 'v.ts')!]).toEqual(['CommentValidator'])
    expect(mergeExportsSource(existing, added, 'v.ts')).toEqual({ content: `${existing}\nexport const CommentQueryValidator = z.object({ q: z.string().optional() })\n` })
  })

  test('should add only the fields a data type lacks, at the end of its body', () => {
    const existing = 'export interface CommentData extends Record<string, unknown> {\n  id: number\n  body: string\n}\n'
    const planned = 'export interface CommentData extends Record<string, unknown> {\n  id: number\n  body: string\n  read: boolean\n}\n'

    expect([...typeMembers(existing, 't.ts', 'CommentData')!]).toEqual(['id', 'body'])
    expect(mergeTypeMembers(existing, planned, 't.ts', 'CommentData')).toEqual({ content: planned, added: ['read'] })
    expect(mergeTypeMembers(planned, planned, 't.ts', 'CommentData')).toEqual({ content: planned, added: [] })
    expect(mergeTypeMembers(existing, planned, 't.ts', 'PostData')).toEqual({ reason: 't.ts declares no interface or object type PostData to add the fields to' })
  })
})

/** The comments fixture under screens first, with a page showing one comment, stamped as approved. */
function screensDocument(edit: (document: Loose) => void = () => {}): Record<string, unknown> {
  const document: Loose = { ...loadCommentsPlan(), planVersion: 5, screens: 'first' }
  document.views.push({ id: 'view.comments.show', change: { kind: 'add' }, page: 'comments/Show', purpose: 'One comment.', props: [{ name: 'comment', type: 'CommentData', resource: 'resource.comment' }], actions: [], states: {} })
  document.controllers[0].actions.push({ id: 'action.comments.show', change: { kind: 'add' }, name: 'show', authorization: { middleware: [] }, response: { kind: 'inertia', view: 'view.comments.show' }, rules: [] })
  document.routes.push({ id: 'route.comments.show', change: { kind: 'add' }, method: 'GET', path: '/comments/:id', name: 'comments.show', action: 'action.comments.show', middleware: [], bind: [] })
  edit(document)
  return approvedAgainst(document)
}

/** A revision: an `edited` field on the comment's data type, and a page of a comment's edits on a route the plan lists last. */
function revised(document: Loose): void {
  document.resources[0].fields.push({ name: 'edited', type: 'boolean' })
  document.views.push({ id: 'view.comments.history', change: { kind: 'add' }, page: 'comments/History', purpose: 'A comment and its edits.', props: [{ name: 'comment', type: 'CommentData', resource: 'resource.comment' }], actions: [], states: {} })
  document.controllers[0].actions.push({ id: 'action.comments.history', change: { kind: 'add' }, name: 'history', authorization: { middleware: [] }, response: { kind: 'inertia', view: 'view.comments.history' }, rules: [] })
  document.routes.push({ id: 'route.comments.history', change: { kind: 'add' }, method: 'GET', path: '/comments/:id/history', name: 'comments.history', action: 'action.comments.history', middleware: [], bind: [] })
}

describe('composeScreensFixture over a fixture a run wrote before', () => {
  test('should keep a state key it holds, seeding nothing, and still answer each new route', () => {
    const plan = parsePlanDocument(screensDocument())
    const writes = planScreensWrites(plan, derivePlanTasks(plan))!
    const fixture = TEMPLATE.replace('  state: () => ({\n', '  state: () => ({\n    comments: [] as CommentData[],\n')

    const edit = composeScreensFixture(plan, writes, fixture, [], { keepState: true })

    expect(edit.refusals).toEqual([])
    expect(edit.content).toContain("    'comments.show': ")
    expect(edit.content?.match(/comments: \[/gu)?.length).toBe(1)
    expect(edit.content).not.toContain("import type { CommentData }")
  })
})

describe('plan:scaffold of the screens pages step after a revision', () => {
  let ROOT: string

  beforeAll(async () => {
    ROOT = await mkdtemp(join(tmpdir(), 'guren-plan-scaffold-additions-'))
  })

  afterAll(async () => {
    await rm(ROOT, { recursive: true, force: true })
  })

  async function scaffoldedOnce(name: string): Promise<{ dir: string; plan: string }> {
    const dir = join(ROOT, name)
    await writeWorkspaceFiles(dir, {
      ...PLAN_APP_FILES,
      'package.json': JSON.stringify({ name, type: 'module', dependencies: { '@guren/inertia-client': '*' } }),
      'src/app.ts': "import { createApp } from '@guren/core'\nimport { registerWebRoutes } from '../routes/web'\n\nexport default createApp({ routes: registerWebRoutes, prototype: () => import('../resources/js/prototype') })\n",
      'routes/web.ts': "import type { Router } from '@guren/core'\n\nexport function registerWebRoutes(router: Router): void {\n  router.get('/', (c) => c.text('ok')).name('home')\n}\n",
      'resources/js/prototype/index.ts': TEMPLATE,
      [PLAN_FILE]: JSON.stringify(screensDocument()),
    })
    const plan = join(dir, PLAN_FILE)
    await approvePlanFile(plan)
    await mark(dir)
    await planScaffoldFile(plan, { appRoot: dir, step: PAGES })
    return { dir, plan }
  }

  function mark(dir: string): Promise<string> {
    return writePlanActiveStep(dir, 'comments', { plan: PLAN_FILE, step: PAGES, startedAt: '2026-12-16T00:00:00.000Z', continuations: 0 })
  }

  async function revise(dir: string, plan: string): Promise<void> {
    await writeFile(plan, JSON.stringify(screensDocument(revised)))
    await approvePlanFile(plan)
    await mark(dir)
  }

  test('should write only what the revision added, beside what the first run wrote', async () => {
    const { dir, plan } = await scaffoldedOnce('revised')
    const before = await readFile(join(dir, ROUTES), 'utf8')
    const entry = await readFile(join(dir, 'routes/web.ts'), 'utf8')
    await revise(dir, plan)

    const report = (await planScaffoldFile(plan, { appRoot: dir, step: PAGES })) as PlanScaffoldScreensReport

    expect(report.created).toEqual([])
    expect(report.edited).toEqual([ROUTES, 'resources/js/types/Comment.ts'])
    expect(report.emitted).toEqual(['route.comments.history'])
    expect(report.mounted).toEqual({ entry: null, registrars: [] })
    expect(report.unwritten).toContainEqual({ element: 'resource.comment', detail: 'seed comments', reason: 'the rows were written before edited joined CommentData: give a value to each seed row and to each row a fixture entry adds' })
    expect(await readFile(join(dir, ROUTES), 'utf8')).toBe(before.replace(/\n\}\n$/u, "\n  router.get('/comments/:id/history', { name: 'comments.history' }, prototype)\n}\n"))
    expect(await readFile(join(dir, 'routes/web.ts'), 'utf8')).toBe(entry)
    expect(await readFile(join(dir, 'resources/js/types/Comment.ts'), 'utf8')).toContain('  createdAt: string\n  edited: boolean\n}')
    const fixture = await readFile(join(dir, 'resources/js/prototype/index.ts'), 'utf8')
    expect(fixture).toContain("    'comments.history': ")
    expect(fixture.match(/\n {4}comments: \[/gu)?.length).toBe(1)
    expect(formatPlanScaffold(report, PLAN_FILE)).toContain(`Added to, after what a run wrote before:\n  ${ROUTES}\n  resources/js/types/Comment.ts`)
  })

  test('should name the additions as missing, and refuse a run with nothing left to write', async () => {
    const { dir, plan } = await scaffoldedOnce('nothing-left')
    await revise(dir, plan)
    const parsed = parsePlanDocument(screensDocument(revised))
    const found = findPlanStep(derivePlanTasks(parsed), PAGES)!

    expect(await planScaffoldTargets(dir, plan, parsed, found.task, found.step)).toEqual({ existing: ['app/Http/Validators/CommentValidator.ts', ROUTES], missing: ['route.comments.history', 'CommentData.edited'] })
    await planScaffoldFile(plan, { appRoot: dir, step: PAGES })
    expect((await planScaffoldTargets(dir, plan, parsed, found.task, found.step)).missing).toEqual([])
    await mark(dir)
    expect(await refusal(() => planScaffoldFile(plan, { appRoot: dir, step: PAGES }))).toContain('Every route, validator, data type field and fixture entry it writes is on disk already.')
  })
})
