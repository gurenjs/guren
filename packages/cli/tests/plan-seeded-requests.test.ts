import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ParseCache } from '../src/parse-cache'
import { emitPlanTests, planMayPassNow, type PlanTestsOutput } from '../src/plan/scaffold-tests'
import { seedModelFacts, type SeedModelFacts } from '../src/plan/seed-attributes'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { derivePlanTasks, listPlanSteps } from '../src/plan/tasks'
import { scanTestRequests, testCoverage } from '../src/test-requests'
import { writeWorkspaceFiles } from './helpers'
import { loadCommentsPlan } from './plan-fixture'

/** What a scaffolded request takes from the plan: who asks, and the record its path names (RFC 0048 §3). */
const ID = 'AC-comments-1'
const value = (name: string, json: string): { name: string; json: string } => ({ name, json })
const POST = { as: 'post', model: 'model.post', values: [value('title', '"First"')] }
const FACTS: Record<string, SeedModelFacts> = {
  'model.post': { required: [], literals: { id: 'number', title: 'string', slug: 'string', subtitle: 'string', publishedAt: 'Date' }, nullable: ['subtitle'], returnsRow: true },
  'model.comment': { required: [], literals: { id: 'number', body: 'string', postId: 'number' }, nullable: [], returnsRow: true },
}

interface Edit {
  behaviour?: Record<string, unknown>
  /** Leaves the route with nothing that asks for a signed-in user. */
  open?: boolean
  route?: Record<string, unknown>
}

/** The fixture's `POST /posts/:postId/comments`, which binds `postId` to Post, with its first behaviour and route edited. */
function plan({ behaviour = {}, open = false, route = {} }: Edit = {}): PlanDraft {
  const document = { ...structuredClone(loadCommentsPlan()), planVersion: 7 } as Record<string, any>
  Object.assign(document.tasks[0].acceptance[0], behaviour)
  const store = document.routes.find((candidate: { id: string }) => candidate.id === 'route.comments.store')
  if (open) {
    store.middleware = []
    for (const controller of document.controllers) for (const action of controller.actions) action.authorization = { middleware: [] }
  }
  Object.assign(store, route)
  return PlanDraftSchema.parse(document)
}

function emit(draft: PlanDraft, seedModels: Record<string, SeedModelFacts> = FACTS): PlanTestsOutput {
  const derivation = derivePlanTasks(draft)
  const found = listPlanSteps(derivation).find(({ step }) => step.kind === 'tests' && step.acceptanceIds.includes(ID))!
  return emitPlanTests(draft, derivation, found.task, found.step, { slug: 'comments', planFile: 'comments.plan.json' }, {
    entry: 'src/app.ts',
    modelFiles: { Comment: 'app/Models/Comment.ts', Post: 'app/Models/Post.ts' },
    seedModels,
  })
}

/** The body of the first behaviour's test. */
function body(draft: PlanDraft, seedModels?: Record<string, SeedModelFacts>): string {
  const contents = emit(draft, seedModels).file.contents
  const start = contents.indexOf(`[${ID}]`)
  return contents.slice(start, contents.indexOf('\n  })', start))
}

const mayPass = (draft: PlanDraft): string[] => planMayPassNow(draft, derivePlanTasks(draft), ['Post', 'Comment'], FACTS).map((entry) => entry.id)

describe('the actor no seeded row names', () => {
  test('should ask for the actor on a route that needs no user, where undefined requests as a guest', () => {
    const written = body(plan({ open: true, behaviour: { actor: 'author' } }))

    expect(written).toContain("const actor = given<object | undefined>('the actor: author (undefined requests as a guest)')")
    expect(written).toContain('await client(actor)')
  })

  test('should ask for a signed-in user, never a guest, for the actor `user` on a route that needs none', () => {
    const edit = { open: true, behaviour: { actor: 'user', kind: 'not-found', description: 'Another signed-in user gets 404.', expect: { status: 404 } } } as const
    const written = body(plan(edit))

    expect(written).toContain("const actor = given<object>('the actor: user')")
    expect(written).not.toContain('requests as a guest')
    expect(written).toContain('await client(actor)')
  })

  test('should keep asking for a signed-in actor where the route needs a user', () => {
    const written = body(plan())

    expect(written).toContain("const actor = given<object>('the actor: user')")
    expect(written).not.toContain('requests as a guest')
  })

  test('should request as nobody for a guest and for an unauthenticated behaviour', () => {
    for (const behaviour of [{ actor: 'guest' }, { actor: 'visitor', kind: 'unauthenticated' }]) {
      const written = body(plan({ open: true, behaviour }))

      expect(written).not.toContain('the actor:')
      expect(written).toContain('await client()')
    }
  })

  test('should still list the behaviour as one that may pass now, since who asks sets nothing up', () => {
    const edit = { open: true, route: { change: { kind: 'existing' } } } as const
    const listed = plan({ ...edit, behaviour: { actor: 'visitor', given: [], seed: [POST] } })

    expect(emit(listed).mayPassNow).toEqual([ID])
    expect(mayPass(listed)).toContain(ID)
    expect(mayPass(plan({ ...edit, behaviour: { actor: 'user', given: [], seed: [POST] } }))).toContain(ID)
    expect(mayPass(plan({ ...edit, behaviour: { actor: 'visitor', given: ['a post exists'], seed: [POST] } }))).not.toContain(ID)
  })
})

describe('the path parameter bound to a seeded row', () => {
  test('should read the one seeded row of the bound model, in the request and in a redirect to the same parameter', () => {
    const written = body(plan({ behaviour: { seed: [POST], expect: { redirect: '/posts/:postId' } } }))

    expect(written).toContain("const post = await Post.forceCreate({ title: 'First' })")
    expect(written).toContain('.post(`/posts/${post.id}/comments`')
    expect(written).toContain('.assertRedirect(`/posts/${post.id}`)')
    expect(written).not.toContain('parameter')
  })

  test('should read the column the route looks the model up by', () => {
    const route = { bind: [{ param: 'postId', model: 'model.post', key: 'slug' }] }

    expect(body(plan({ route, behaviour: { seed: [{ ...POST, values: [value('slug', '"first-post"')] }] } }))).toContain('`/posts/${post.slug}/comments`')
  })

  test('should read the variable a row is renamed to', () => {
    expect(body(plan({ behaviour: { seed: [{ ...POST, as: 'http' }] } }))).toContain('`/posts/${httpRow.id}/comments`')
  })

  test('should keep a given() call where the plan does not make the row certain', () => {
    const bound = { param: 'postId', model: 'model.post' }
    const key = (name: string): Edit['route'] => ({ bind: [{ ...bound, key: name }] })
    const cases: Array<[string, Edit]> = [
      ['no row of the model', { behaviour: { seed: [{ as: 'note', model: 'model.comment', values: [value('body', '"Hi"')] }] } }],
      ['two rows of it', { behaviour: { seed: [POST, { ...POST, as: 'other' }] } }],
      ['no binding', { route: { bind: [] }, behaviour: { seed: [POST] } }],
      ['the row only signs the actor in', { behaviour: { seed: [POST], actor: 'post' } }],
      ['a model two parameters are bound to', { route: { path: '/posts/:postId/links/:otherId', bind: [bound, { ...bound, param: 'otherId' }] }, behaviour: { seed: [POST] } }],
      ['a key whose type did not read', { route: key('code'), behaviour: { seed: [POST] } }],
      ['a key no path spells', { route: key('publishedAt'), behaviour: { seed: [POST] } }],
      ['a key that may be null', { route: key('subtitle'), behaviour: { seed: [POST] } }],
      ['a stated key a segment cannot hold', { route: key('slug'), behaviour: { seed: [{ ...POST, values: [value('slug', '"a/b"')] }] } }],
    ]
    for (const [name, edit] of cases) expect(`${name}: ${body(plan(edit))}`).toContain("const postId = given<number | string>('the :postId parameter')")
  })

  test('should keep the insert and a given() parameter where the insert returns no row', () => {
    const written = body(plan({ behaviour: { seed: [POST] } }), { ...FACTS, 'model.post': { ...FACTS['model.post']!, returnsRow: false } })

    expect(written).toContain("    await Post.forceCreate({ title: 'First' })")
    expect(written).toContain("const postId = given<number | string>('the :postId parameter')")
  })

  test('should keep a given() parameter for a key only the create payload takes', () => {
    const draft = plan({ route: { bind: [{ param: 'postId', model: 'model.post', key: 'password' }] }, behaviour: { seed: [POST] } })
    const tables = [{ identifier: 'posts', tableName: 'posts', module: null, columns: ['id', 'title'], required: ['title'], dialect: 'sqlite' as const, literals: { id: 'number' as const, title: 'string' as const } }]
    const facts = seedModelFacts(draft, tables, { Post: { optional: [], require: [], fields: { password: 'string' } } })

    expect(facts['model.post']?.createOnly).toEqual(['password'])
    expect(body(draft, facts)).toContain("const postId = given<number | string>('the :postId parameter')")
  })

  test('should list a behaviour whose request the seed fills whole as one that may pass now', () => {
    const edit = { open: true, route: { change: { kind: 'existing' } } } as const

    expect(mayPass(plan({ ...edit, behaviour: { actor: 'guest', given: [], seed: [POST] } }))).toContain(ID)
    expect(mayPass(plan({ ...edit, behaviour: { actor: 'guest', given: [], seed: [POST, { ...POST, as: 'other' }] } }))).not.toContain(ID)
  })

  describe('read back by plan:verify', () => {
    let root: string

    beforeEach(async () => {
      root = await mkdtemp(join(tmpdir(), 'guren-seeded-requests-'))
    })

    afterEach(async () => {
      await rm(root, { recursive: true, force: true })
    })

    test('should resolve the request to the behaviour\'s route', async () => {
      const { path, contents } = emit(plan({ behaviour: { seed: [POST] } })).file
      expect(contents).toContain('`/posts/${post.id}/comments`')
      await writeWorkspaceFiles(root, { [path]: contents })

      const scan = await scanTestRequests(root, [join(root, path)], new ParseCache())
      const coverage = testCoverage(scan, [{ method: 'POST', path: '/posts/:postId/comments' }])

      expect(scan.unresolved).toEqual([])
      expect(coverage.byRoute.get(0)?.length).toBeGreaterThan(0)
    })
  })
})
