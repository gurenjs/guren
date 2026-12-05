import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { applyPlanDeclarations, type DeclarationSubject, type OpenPlan } from '../src/change/declarations'
import type { ChangeFact } from '../src/change/lane'
import { routePromotions } from '../src/change/route-promotion'
import { compareSecurityRecords, SECURITY_RECORD_VERSION, type RouteSecurityRecord } from '../src/change/security-records'
import { PlanSchema, type PlanDraft } from '../src/plan/schema'
import { loadApprovedCommentsPlan } from './plan-fixture'

const PLAN_FILE = 'docs/plans/comments/plan.json'
const FIXTURE = join(import.meta.dir, 'fixtures/change-routes')
const ROUTES_PATH = 'routes/comments.ts'
const HEAD_FILE = readFileSync(join(FIXTURE, 'comments.ts.txt'), 'utf8')
const CONTROLLER = readFileSync(join(FIXTURE, 'CommentController.ts.txt'), 'utf8')
const POST_MODEL = "import { defineModel } from '@guren/core'\nimport { posts } from '@/db/schema'\n\nexport class Post extends defineModel(posts) {}\n"
const RECORDS = JSON.parse(readFileSync(join(FIXTURE, 'records.json'), 'utf8')) as Record<'mount', { routes: RouteSecurityRecord[] }>
const [STORE, DESTROY, HOME] = RECORDS.mount.routes as [RouteSecurityRecord, RouteSecurityRecord, RouteSecurityRecord]

/** The comments routes file as the screens task left it: both routes on their fixture, no binding, no controller import. */
const BASE_FILE = HEAD_FILE
  .replace("import { Router, requireAuthenticated } from '@guren/core'", "import { Router, prototype, requireAuthenticated } from '@guren/core'")
  .replace("import CommentController from '../app/Http/Controllers/CommentController.js'\n", '')
  .replace("import { Post } from '../app/Models/Post.js'\nimport { Comment } from '../app/Models/Comment.js'\n", '')
  .replace(", bind: { postId: Post } }, [CommentController, 'store'])", ' }, prototype)')
  .replace(", bind: { id: Comment } }, [CommentController, 'destroy'])", ' }, prototype)')

/** A route record as the reader gives a route on the `prototype` handler: no action, no binding, an action that checks nothing. */
function onFixture({ action: _action, bindings: _bindings, ...route }: RouteSecurityRecord): RouteSecurityRecord {
  return { ...route, prototype: true, handler: { authenticates: false, authorizes: [], validates: [] } }
}

const records = (...routes: RouteSecurityRecord[]) => ({ recordVersion: SECURITY_RECORD_VERSION, routes })

function commentsPlan(edit?: (document: Record<string, any>) => void): PlanDraft {
  const document = loadApprovedCommentsPlan() as Record<string, any>
  edit?.(document)
  return PlanSchema.parse(document)
}

describe('routePromotions', () => {
  test('should start from a base holding both routes on their fixture', () => {
    expect(BASE_FILE).toContain(' }, prototype).middleware')
    expect(BASE_FILE).not.toContain('CommentController')
  })

  test('should read each fixture handler replaced by its action, with the binding and the imports it names', () => {
    expect(routePromotions(BASE_FILE, HEAD_FILE, ROUTES_PATH)).toEqual([
      { method: 'POST', path: '/posts/:postId/comments', controller: 'CommentController', action: 'store' },
      { method: 'DELETE', path: '/comments/:id', controller: 'CommentController', action: 'destroy' },
    ])
  })

  test('should read one route promoted while another stays on its fixture, keeping the `prototype` import', () => {
    const partial = HEAD_FILE
      .replace("import { Router, requireAuthenticated } from '@guren/core'", "import { Router, prototype, requireAuthenticated } from '@guren/core'")
      .replace(", bind: { id: Comment } }, [CommentController, 'destroy'])", ' }, prototype)')
      .replace("import { Comment } from '../app/Models/Comment.js'\n", '')
    expect(routePromotions(BASE_FILE, partial, ROUTES_PATH)).toEqual([{ method: 'POST', path: '/posts/:postId/comments', controller: 'CommentController', action: 'store' }])
  })

  test('should take an `.agent()` call off a promoted route on either side, which the route record compares', () => {
    const withAgent = HEAD_FILE.replace(".middleware('auth')\n  authRouter.delete", ".middleware('auth').agent({ description: 'Comment on a post' })\n  authRouter.delete")
    expect(withAgent).not.toBe(HEAD_FILE)
    expect(routePromotions(BASE_FILE, withAgent, ROUTES_PATH)).toHaveLength(2)
  })

  test('should read a keyed binding and a planned agent option as the scaffold writes them', () => {
    const keyed = HEAD_FILE
      .replace('bind: { id: Comment }', "bind: { id: [Comment, 'slug'] }, agent: { toolName: 'comments_destroy', readOnlyHint: false }")
    expect(keyed).not.toBe(HEAD_FILE)
    expect(routePromotions(BASE_FILE, keyed, ROUTES_PATH)).toHaveLength(2)
  })

  test.each<[string, string]>([
    ['a binding under a computed key', HEAD_FILE.replace('bind: { id: Comment }', 'bind: { [paramName()]: Comment }')],
    ['an agent option that runs code', HEAD_FILE.replace('bind: { id: Comment }', 'bind: { id: Comment }, agent: describeTool()')],
    ['an `.agent()` call that runs code', HEAD_FILE.replace(".middleware('auth')\n  authRouter.delete", ".middleware('auth').agent(describeTool())\n  authRouter.delete")],
    ['an import that leaves the models directory', HEAD_FILE.replace("from '../app/Models/Post.js'", "from '../app/Models/../Support/Post.js'")],
    ['an import from outside the application', HEAD_FILE.replace("from '../app/Models/Post.js'", "from '../../other/app/Models/Post.js'")],
    ['a registration through a computed member', HEAD_FILE.replace(/\n\}\n$/u, "\n  router['get']('/comments', (c) => c.text('all'))\n}\n")],
    ['another route name', HEAD_FILE.replace("name: 'comments.destroy'", "name: 'comments.remove'")],
    ['another path', HEAD_FILE.replace("'/comments/:id'", "'/comments/:comment'")],
    ['a route more', HEAD_FILE.replace(/\n\}\n$/u, "\n  router.get('/comments', [CommentController, 'store'])\n}\n")],
    ['a comment more', HEAD_FILE.replace('export function', '// Comments.\nexport function')],
    ['another middleware', HEAD_FILE.replace(".middleware('auth')\n  authRouter.delete", ".middleware('verified')\n  authRouter.delete")],
    ['an import of a package', HEAD_FILE.replace("from '../app/Models/Post.js'", "from 'some-package'")],
    ['an import from a file outside the controllers and models', HEAD_FILE.replace("from '../app/Models/Post.js'", "from '../app/Support/Post.js'")],
    ['a type-only import of a bound model', HEAD_FILE.replace("import { Post } from", 'import type { Post } from')],
    ['a namespace import', HEAD_FILE.replace("import { Post } from '../app/Models/Post.js'", "import * as Post from '../app/Models/Post.js'")],
    ['an import of a name the handlers do not use', HEAD_FILE.replace("import { Post } from '../app/Models/Post.js'", "import { Post, Draft } from '../app/Models/Post.js'")],
    ['another name from the framework', HEAD_FILE.replace("import { Router, requireAuthenticated } from '@guren/core'", "import { Router, defer, requireAuthenticated } from '@guren/core'")],
    ['a handler that is no `[Controller, action]` pair', HEAD_FILE.replace("[CommentController, 'destroy']", "(c) => c.text('gone')")],
    ['a binding to something other than a name', HEAD_FILE.replace('bind: { id: Comment }', "bind: { id: models['Comment'] }")],
  ])('should read nothing for a head with %s', (_why, head) => {
    expect(head).not.toBe(HEAD_FILE)
    expect(routePromotions(BASE_FILE, head, ROUTES_PATH)).toBeUndefined()
  })

  test('should read nothing when an `.agent()` call comes off a route that stays where it was', () => {
    const route = "\n  router.get('/health', [HealthController, 'show']).name('health')"
    const base = BASE_FILE.replace(/\n\}\n$/u, `${route}.agent({ toolName: 'health' })\n}\n`)
    const head = HEAD_FILE.replace(/\n\}\n$/u, `${route}\n}\n`)
    expect(routePromotions(base, HEAD_FILE.replace(/\n\}\n$/u, `${route}.agent({ toolName: 'health' })\n}\n`), ROUTES_PATH)).toHaveLength(2)
    expect(routePromotions(base, head, ROUTES_PATH)).toBeUndefined()
  })

  test('should read nothing where the base imports no `prototype`, or nothing moved off it', () => {
    expect(routePromotions(HEAD_FILE, HEAD_FILE, ROUTES_PATH)).toBeUndefined()
    expect(routePromotions(BASE_FILE, BASE_FILE, ROUTES_PATH)).toBeUndefined()
  })

  test('should read nothing for an added import of a name the base already reads', () => {
    const base = BASE_FILE.replace(/\n\}\n$/u, '\n  void Post\n}\n')
    const head = HEAD_FILE.replace(/\n\}\n$/u, '\n  void Post\n}\n')
    expect(routePromotions(base, head, ROUTES_PATH)).toBeUndefined()
  })
})

describe('the record of a route on its fixture', () => {
  test('should compare a promotion as a changed route, and the way back as authorization and validation removed', () => {
    const promoted = compareSecurityRecords(records(onFixture(STORE), onFixture(DESTROY), HOME), records(STORE, DESTROY, HOME))
    expect(promoted.facts).toEqual([])
    expect(promoted.incomparable).toEqual([])
    expect(promoted.changed).toHaveLength(2)

    const demoted = compareSecurityRecords(records(STORE, DESTROY, HOME), records(onFixture(STORE), onFixture(DESTROY), HOME))
    expect(demoted.facts.map((fact) => [fact.code, fact.lane])).toEqual(expect.arrayContaining([['authorization-removed', 'high'], ['validation-removed', 'high']]))
  })
})

describe('applyPlanDeclarations on a promotion', () => {
  const only = (plan = commentsPlan()): OpenPlan[] => [{ file: PLAN_FILE, plan }]
  const read = (files: Record<string, string>) => async (path: string): Promise<string | null> => files[path] ?? null
  const heads = (routesFile = HEAD_FILE) => read({ [ROUTES_PATH]: routesFile, 'app/Http/Controllers/CommentController.ts': CONTROLLER, 'app/Models/Post.ts': POST_MODEL })
  const bases = (routesFile = BASE_FILE) => read({ [ROUTES_PATH]: routesFile })

  /** The facts `judgeChangeLane()` gives the commit promoting both routes, each with its subject. */
  function promotionFacts(head: RouteSecurityRecord[] = [STORE, DESTROY, HOME], base: RouteSecurityRecord[] = [onFixture(STORE), onFixture(DESTROY), HOME]): { facts: ChangeFact[]; subjects: Map<ChangeFact, DeclarationSubject> } {
    const subjects = new Map<ChangeFact, DeclarationSubject>()
    subjects.set({ code: 'source-edited', lane: 'medium', files: [ROUTES_PATH], evidence: 'path', message: `${ROUTES_PATH} modified` }, { kind: 'file', path: ROUTES_PATH, edited: true })
    for (const [index, route] of head.entries()) {
      const was = base[index]!
      if (was === route) continue
      subjects.set({ code: 'route-changed', lane: 'medium', files: [ROUTES_PATH], evidence: 'registered', message: `${route.method} ${route.path}` }, { kind: 'route', change: 'alter', route, base: was, routes: head, added: [], baseRoutes: base })
    }
    return { facts: [...subjects.keys()], subjects }
  }

  test('should lower each promoted route to its plan element and drop the routes file edit that only promotes them', async () => {
    const { facts, subjects } = promotionFacts()
    const result = await applyPlanDeclarations(facts, subjects, only(), heads(), bases())

    expect(result.map((fact) => [fact.code, fact.lane, fact.declaredBy])).toEqual([
      ['route-changed', 'low', `${PLAN_FILE}#route.comments.store`],
      ['route-changed', 'low', `${PLAN_FILE}#route.comments.destroy`],
    ])
  })

  test('should keep the routes file edit when it holds anything beside the promotions', async () => {
    const { facts, subjects } = promotionFacts()
    const head = HEAD_FILE.replace(/\n\}\n$/u, "\n  router.get('/admin', (c) => c.text('admin'))\n}\n")
    const result = await applyPlanDeclarations(facts, subjects, only(), heads(head), bases())

    expect(result.filter((fact) => fact.code === 'source-edited')).toHaveLength(1)
  })

  test('should keep a promoted route the head does not hold as planned, and with it the routes file edit', async () => {
    const unguarded = { ...DESTROY, middleware: [] }
    const { facts, subjects } = promotionFacts([STORE, unguarded, HOME])
    const result = await applyPlanDeclarations(facts, subjects, only(), heads(), bases())

    expect(result.map((fact) => [fact.code, fact.lane])).toEqual([['source-edited', 'medium'], ['route-changed', 'low'], ['route-changed', 'medium']])
  })

  test.each<[string, (route: RouteSecurityRecord) => RouteSecurityRecord]>([
    ['moves it', (route) => ({ ...route, path: '/comments/:id/delete' })],
    ['renames it', (route) => ({ ...route, name: 'comments.remove' })],
    ['leaves it on its fixture', (route) => onFixture(route)],
  ])('should not declare a change that %s', async (_why, edit) => {
    const changed = edit(DESTROY)
    const { facts, subjects } = promotionFacts([STORE, changed, HOME])
    const result = await applyPlanDeclarations(facts, subjects, only(), heads(), bases())

    const destroy = result.find((fact) => fact.code === 'route-changed' && fact.message.includes('DELETE'))
    expect(destroy).toBeDefined()
    expect(destroy!.lane).toBe('medium')
    expect(result.filter((fact) => fact.code === 'source-edited')).toHaveLength(1)
  })

  test('should not declare a promotion when the base registered the name twice', async () => {
    const twice = { ...onFixture(DESTROY), path: '/comments/:id/archive' }
    const base = [onFixture(STORE), onFixture(DESTROY), twice, HOME]
    const { facts, subjects } = promotionFacts([STORE, DESTROY, twice, HOME], base)
    const result = await applyPlanDeclarations(facts, subjects, only(), heads(), bases())

    expect(result.find((fact) => fact.message === 'DELETE /comments/:id')?.lane).toBe('medium')
  })

  test('should not read a change off a route that was never on its fixture as a promotion', async () => {
    const { facts, subjects } = promotionFacts([STORE, DESTROY, HOME], [{ ...STORE, handler: { authenticates: false, authorizes: [], validates: [] } }, DESTROY, HOME])
    const result = await applyPlanDeclarations(facts, subjects, only(), heads(), bases())

    expect(result.map((fact) => [fact.code, fact.lane])).toEqual([['source-edited', 'medium'], ['route-changed', 'medium']])
  })

  test('should lower the agent tool a promoted route gains with it, where the plan states that tool', async () => {
    const plan = commentsPlan((document) => {
      document.routes.find((route: { id: string }) => route.id === 'route.comments.destroy').agent = { toolName: 'comments_destroy', readOnly: false }
    })
    const exposed: RouteSecurityRecord = { ...DESTROY, agent: { toolName: 'comments_destroy', readOnlyHint: false } }
    const { facts, subjects } = promotionFacts([STORE, exposed, HOME])
    const fixture = [...subjects.values()].find((subject) => subject.kind === 'route' && subject.route === exposed)
    const agent: ChangeFact = { code: 'agent-tool', lane: 'medium', files: [ROUTES_PATH], evidence: 'registered', message: 'DELETE /comments/:id is exposed as an agent tool' }
    subjects.set(agent, { kind: 'agent', route: exposed, base: fixture?.kind === 'route' ? fixture.base : undefined })
    const result = await applyPlanDeclarations([...facts, agent], subjects, only(plan), heads(), bases())

    expect(result.map((fact) => [fact.code, fact.lane, fact.declaredBy])).toEqual([
      ['route-changed', 'low', `${PLAN_FILE}#route.comments.store`],
      ['route-changed', 'low', `${PLAN_FILE}#route.comments.destroy`],
      ['agent-tool', 'low', `${PLAN_FILE}#route.comments.destroy`],
    ])
    // Without the tool in the plan, the route and its tool stay with a person.
    const unplanned = await applyPlanDeclarations([...facts, agent], subjects, only(), heads(), bases())
    expect(unplanned.filter((fact) => fact.lane === 'medium').map((fact) => fact.code)).toEqual(['source-edited', 'route-changed', 'agent-tool'])
  })

  test('should keep two routes files that promote the same registration, since one route record answers for one', async () => {
    const LEGACY = 'routes/legacy.ts'
    const { facts, subjects } = promotionFacts()
    const legacy: ChangeFact = { code: 'source-edited', lane: 'medium', files: [LEGACY], evidence: 'path', message: `${LEGACY} modified` }
    subjects.set(legacy, { kind: 'file', path: LEGACY, edited: true })
    const head = read({ [ROUTES_PATH]: HEAD_FILE, [LEGACY]: HEAD_FILE, 'app/Http/Controllers/CommentController.ts': CONTROLLER, 'app/Models/Post.ts': POST_MODEL })
    const result = await applyPlanDeclarations([...facts, legacy], subjects, only(), head, read({ [ROUTES_PATH]: BASE_FILE, [LEGACY]: BASE_FILE }))

    expect(result.filter((fact) => fact.code === 'source-edited').flatMap((fact) => fact.files)).toEqual([ROUTES_PATH, LEGACY])
  })
})
