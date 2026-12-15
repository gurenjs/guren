import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { listPlanReferences } from '../src/plan/references'
import { ParseCache } from '../src/parse-cache'
import { readModelCreateOptions } from '../src/plan/model-create-options'
import { emitPlanTests, planMayPassNow, type PlanTestsApp } from '../src/plan/scaffold-tests'
import { seedAttributes, seedModelFacts, type SeedModelFacts } from '../src/plan/seed-attributes'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { derivePlanTasks, listPlanSteps } from '../src/plan/tasks'
import { validatePlan } from '../src/plan/validate'
import { versionFor } from '../src/plan/version'
import { loadCommentsPlan, planAppState, type PlanAppStateInput } from './plan-fixture'

/** The rows a behaviour seeds (RFC 0048 §1): plan version 7. */
const value = (name: string, json: string): { name: string; json: string } => ({ name, json })
const POST = { as: 'post', model: 'model.post', values: [value('title', '"First"')] }
const COMMENT = { as: 'note', model: 'model.comment', values: [value('body', '"Hello"')], refs: [{ name: 'postId', row: 'post' }] }

/** The comments fixture at `version`, its first behaviour seeding `seed` (none for `null`), and whatever `edit` changes. */
function document(version: number, seed: unknown[] | null = [POST, COMMENT], edit: (plan: Record<string, any>) => void = () => {}): Record<string, any> {
  const plan = { ...structuredClone(loadCommentsPlan()), planVersion: version } as Record<string, any>
  if (seed !== null) plan.tasks[0].acceptance[0].seed = seed
  edit(plan)
  return plan
}

/** The first behaviour expecting the comments of the post page in `by` order, with `seed`. */
function ordered(seed: unknown[] | null, by: unknown[], given: string[] = []): Record<string, any> {
  return document(7, seed, (plan) => {
    const behaviour = plan.tasks[0].acceptance[0]
    behaviour.given = given
    behaviour.route = 'route.posts.show'
    behaviour.input = undefined
    behaviour.expect = { status: 200, inertia: 'view.posts.show', order: { rows: { prop: 'comments' }, by } }
  })
}

const parse = (input: Record<string, unknown>): PlanDraft => PlanDraftSchema.parse(input)
const issues = (input: Record<string, unknown>): string[] => {
  const parsed = PlanDraftSchema.safeParse(input)
  return parsed.success ? [] : parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
}
const findings = (input: Record<string, unknown>, keys: string[], app: PlanAppStateInput = {}): Array<[string, string, string]> =>
  validatePlan(parse(input), planAppState(app))
    .filter((result) => keys.includes(result.key))
    .map((result) => [result.key, result.status, result.message])
const SEED_KEYS = ['plan:seed-model', 'plan:seed-row', 'plan:seed-values', 'plan:seed-required']

describe('the plan schema at version 7', () => {
  test('should refuse seed below version 7, naming what needs it', () => {
    expect(issues(document(6))).toEqual(['tasks.acceptance.seed: needs planVersion 7'])
  })

  test('should read a version 7 plan, and leave a behaviour that seeds nothing without the member', () => {
    expect(parse(document(7)).tasks[0]?.acceptance[0]?.seed).toEqual([POST, COMMENT])
    expect('seed' in (parse(document(7, null)).tasks[0]?.acceptance[0] ?? {})).toBe(false)
  })

  test('should refuse an empty seed, a row name that is no identifier, and empty values', () => {
    expect(issues(document(7, [])).length).toBeGreaterThan(0)
    expect(issues(document(7, [{ ...POST, as: 'the post' }])).length).toBeGreaterThan(0)
    expect(issues(document(7, [{ ...POST, values: [] }])).length).toBeGreaterThan(0)
    expect(issues(document(7, [{ ...POST, values: [value('title', 'not json')] }])).length).toBeGreaterThan(0)
  })

  test('should move a plan up to version 7 for seed, never down', () => {
    expect(versionFor({ tasks: [{ acceptance: [{ seed: [POST], expect: {} }] }] }, 1)).toBe(7)
    expect(versionFor({ tasks: [{ acceptance: [{ expect: { rows: [] } }] }] }, 1)).toBe(6)
  })
})

describe('the seed reference', () => {
  test('should name each seeded row\'s model, and report one the plan does not declare', () => {
    const references = listPlanReferences(parse(document(7)))
      .filter((reference) => reference.field === 'acceptance.seed')
      .map((reference) => [reference.from.id, reference.to, reference.label])
    expect(references).toEqual([
      ['AC-comments-1', 'model.post', 'The model of seeded row "post"'],
      ['AC-comments-1', 'model.comment', 'The model of seeded row "note"'],
    ])
    const dangling = validatePlan(parse(document(7, [{ ...POST, model: 'model.ghost' }])), planAppState()).filter((result) => result.key === 'plan:reference')
    expect(dangling.map((result) => result.status)).toEqual(['fail'])
  })

  test('should leave the derived steps as they were without a seed', () => {
    const steps = (input: Record<string, unknown>): string[] => listPlanSteps(derivePlanTasks(parse(input))).map(({ step }) => step.id)
    expect(steps(document(7))).toEqual(steps(document(6, null)))
  })
})

describe('plan:seed-row', () => {
  test('should refuse a name seeded twice, a reference to a row seeded later, and an attribute set twice', () => {
    expect(findings(document(7, [POST, { ...POST, values: [value('title', '"Again"')] }]), SEED_KEYS)).toEqual([
      ['plan:seed-row', 'fail', 'Behaviour "AC-comments-1" seeds two rows named "post".'],
    ])
    expect(findings(document(7, [COMMENT, POST]), SEED_KEYS)).toEqual([
      ['plan:seed-row', 'fail', 'Behaviour "AC-comments-1" sets "postId" of the row "note" from the row "post", which is not seeded before it.'],
    ])
    expect(findings(document(7, [POST, { ...COMMENT, values: [value('body', '"Hi"'), value('postId', '1')] }]), SEED_KEYS)).toEqual([
      ['plan:seed-row', 'fail', 'Behaviour "AC-comments-1" sets "postId" of the row "note" twice.'],
    ])
  })
})

describe('plan:seed-model', () => {
  test('should refuse a row of a module\'s model', () => {
    const input = document(7, [POST], (plan) => { plan.models[0].module = 'billing' })
    expect(findings(input, ['plan:seed-model'])).toEqual([
      ['plan:seed-model', 'fail', 'Behaviour "AC-comments-1" seeds the row "post" of Post, a model of the module billing, and a seed names root models only.'],
    ])
  })
})

describe('plan:seed-values', () => {
  test('should pass attributes the plan declares or the application\'s table has', () => {
    expect(findings(document(7), ['plan:seed-values'])).toEqual([])
  })

  test('should refuse an attribute an added model does not plan, and suggest the attribute for an SQL name', () => {
    const result = validatePlan(parse(document(7, [POST, { ...COMMENT, values: [value('body', '"Hi"'), value('created_at', '"2099-01-01T00:00:00.000Z"')] }])), planAppState()).filter((entry) => entry.key === 'plan:seed-values')
    expect(result.map((entry) => [entry.status, entry.message, entry.suggestion])).toEqual([
      ['fail', 'Behaviour "AC-comments-1" sets "created_at" on the row "note", and Comment has no such attribute.', 'A seed names attributes, not SQL columns: write "createdAt".'],
    ])
  })

  test('should refuse an attribute an existing table lacks, and only warn when the reader could not see every column', () => {
    const extra = [{ ...POST, values: [value('subtitle', '"x"')] }]
    expect(findings(document(7, extra), ['plan:seed-values']).map(([, status]) => status)).toEqual(['fail'])
    const opaque = [{ identifier: 'posts', tableName: 'posts', columns: ['id', 'title'], opaqueColumns: true as const }]
    expect(findings(document(7, extra), ['plan:seed-values'], { tables: opaque }).map(([, status]) => status)).toEqual(['warn'])
  })

  test('should warn when the application\'s tables cannot be read or the table is not found', () => {
    expect(findings(document(7, [POST]), ['plan:seed-values'], { tables: { unreadable: 'no schema' } })).toEqual([
      ['plan:seed-values', 'warn', 'Behaviour "AC-comments-1" seeds the row "post" of Post, and the application\'s tables could not be read to check its attributes: no schema'],
    ])
    expect(findings(document(7, [POST]), ['plan:seed-values'], { tables: [] }).map(([, status]) => status)).toEqual(['warn'])
  })
})

describe('plan:seed-required', () => {
  test('should name an added model\'s column with no null and no default the row leaves out, but not a generated key', () => {
    expect(findings(document(7, [POST, { as: 'note', model: 'model.comment', refs: [{ name: 'postId', row: 'post' }] }]), ['plan:seed-required'])).toEqual([
      ['plan:seed-required', 'warn', 'Behaviour "AC-comments-1" seeds the row "note" without "body", which Comment cannot be inserted without; its scaffolded test leaves the value to be written.'],
    ])
  })

  test('should name a column the application\'s table requires', () => {
    const tables = [{ identifier: 'posts', tableName: 'posts', columns: ['id', 'title', 'slug'], required: ['title', 'slug'] }]
    expect(findings(document(7, [POST]), ['plan:seed-required'], { tables }).map(([, , message]) => message)).toEqual([
      'Behaviour "AC-comments-1" seeds the row "post" without "slug", which Post cannot be inserted without; its scaffolded test leaves the value to be written.',
    ])
  })
})

describe('the seed read against the plan\'s end state', () => {
  test('should read a renamed column by its new name, for the attribute and for the required column', () => {
    const tables = [{ identifier: 'posts', tableName: 'posts', columns: ['id', 'content'], required: ['content'] }]
    const rename = (plan: Record<string, any>): void => {
      plan.models[0].columns.push({ id: 'column.post.body', name: 'body', type: 'text', nullable: false, unique: false, index: false, change: { kind: 'rename', from: 'content' } })
    }
    expect(findings(document(7, [{ as: 'post', model: 'model.post', values: [value('body', '"x"')] }], rename), SEED_KEYS, { tables })).toEqual([])
    expect(findings(document(7, [{ as: 'post', model: 'model.post', values: [value('content', '"x"')] }], rename), SEED_KEYS, { tables }).map(([key, status]) => [key, status])).toEqual([
      ['plan:seed-values', 'fail'],
      ['plan:seed-required', 'warn'],
    ])
  })

  test('should require a column the plan adds to an existing table with no null and no default', () => {
    const input = document(7, [POST], (plan) => { plan.models[0].columns.push({ id: 'column.post.slug', name: 'slug', type: 'string', nullable: false, unique: false, index: false, change: { kind: 'add' } }) })
    expect(findings(input, ['plan:seed-required']).map(([, , message]) => message)).toEqual([
      'Behaviour "AC-comments-1" seeds the row "post" without "slug", which Post cannot be inserted without; its scaffolded test leaves the value to be written.',
    ])
  })

  test('should require a column the plan alters to no null and no default', () => {
    const tables = [{ identifier: 'posts', tableName: 'posts', columns: ['id', 'title', 'body'] }]
    const input = document(7, [POST], (plan) => { plan.models[0].columns.push({ id: 'column.post.body', name: 'body', type: 'text', nullable: false, unique: false, index: false, change: { kind: 'alter' } }) })
    expect(findings(input, ['plan:seed-required'], { tables }).map(([, , message]) => message)).toEqual([
      'Behaviour "AC-comments-1" seeds the row "post" without "body", which Post cannot be inserted without; its scaffolded test leaves the value to be written.',
    ])
  })

  test('should leave a renamed column filled on insert out of the required columns', () => {
    const tables = [{ identifier: 'posts', tableName: 'posts', columns: ['id', 'title', 'slug'], required: ['title'] }]
    const input = document(7, [POST], (plan) => {
      plan.models[0].columns.push({ id: 'column.post.handle', name: 'handle', type: 'string', nullable: false, unique: false, index: false, change: { kind: 'rename', from: 'slug' } })
    })
    expect(findings(input, SEED_KEYS, { tables })).toEqual([])
  })

  test('should read a table the implementation has already renamed under its new name', () => {
    const tables = [{ identifier: 'articles', tableName: 'articles', columns: ['id', 'title'], required: ['title'] }]
    const input = document(7, [{ ...POST, values: [value('titlle', '"x"')] }], (plan) => {
      plan.models[0].table = 'articles'
      plan.models[0].tableRenamedFrom = 'posts'
    })
    expect(findings(input, SEED_KEYS, { tables }).map(([key, status]) => [key, status])).toEqual([
      ['plan:seed-values', 'fail'],
      ['plan:seed-required', 'warn'],
    ])
  })

  test('should check a reference with no column against the earlier row\'s id', () => {
    const tables = [{ identifier: 'posts', tableName: 'posts', columns: ['code', 'title'] }]
    expect(findings(document(7, [POST, COMMENT], (plan) => { plan.models[0].columns = [] }), ['plan:seed-values'], { tables }).map(([, , message]) => message)).toEqual([
      'Behaviour "AC-comments-1" sets "postId" of the row "note" from "id" of the row "post", and Post has no such attribute.',
    ])
  })

  test('should refuse a reference to a column the earlier row\'s model lacks', () => {
    const seed = [POST, { ...COMMENT, refs: [{ name: 'postId', row: 'post', column: 'slug' }] }]
    expect(findings(document(7, seed), SEED_KEYS)).toEqual([
      ['plan:seed-values', 'fail', 'Behaviour "AC-comments-1" sets "postId" of the row "note" from "slug" of the row "post", and Post has no such attribute.'],
    ])
  })
})

describe('the order checks with a seed', () => {
  const comment = (as: string, at: string): Record<string, unknown> => ({ as, model: 'model.comment', values: [value('body', `"${as}"`), value('createdAt', `"${at}"`)], refs: [{ name: 'postId', row: 'post' }] })
  const BY = [{ key: 'createdAt', direction: 'asc' }, { key: 'id', direction: 'asc', as: 'number' }]
  const KEYS = ['plan:order-given', 'plan:order-storage']

  test('should pass rows seeded out of the expected order with a tie on the first key', () => {
    const seed = [POST, comment('late', '2099-03-02T00:00:00.000Z'), comment('earlyA', '2099-03-01T00:00:00.000Z'), comment('earlyB', '2099-03-01T00:00:00.000Z')]
    expect(findings(ordered(seed, BY), KEYS)).toEqual([])
  })

  test('should warn about rows seeded in the expected order, and about a key no tie exercises', () => {
    const seed = [POST, comment('first', '2099-03-01T00:00:00.000Z'), comment('second', '2099-03-02T00:00:00.000Z')]
    expect(findings(ordered(seed, BY), KEYS).map(([key, , message]) => [key, message])).toEqual([
      ['plan:order-given', 'Behaviour "AC-comments-1" seeds the rows of the ordered model already in the expected order, so its test passes with the sort removed.'],
      ['plan:order-given', 'Behaviour "AC-comments-1" seeds no two rows equal on createdAt and different on "id", so the key "id" decides nothing in its test.'],
    ])
  })

  test('should warn about a single row of the ordered model', () => {
    expect(findings(ordered([POST, comment('only', '2099-03-01T00:00:00.000Z')], BY), KEYS).map(([, , message]) => message)).toEqual([
      'Behaviour "AC-comments-1" seeds one row of the ordered model, and an order shows only between two.',
    ])
  })

  test('should warn about an order by id ascending, which SQLite returns with no sort, and read unstated ids as the insertion order', () => {
    const seed = [POST, comment('a', '2099-03-01T00:00:00.000Z'), comment('b', '2099-03-02T00:00:00.000Z')]
    expect(findings(ordered(seed, [{ key: 'id', direction: 'asc', as: 'number' }]), KEYS).map(([key]) => key)).toEqual(['plan:order-storage', 'plan:order-given'])
    expect(findings(ordered(seed, [{ key: 'id', direction: 'desc', as: 'number' }]), KEYS)).toEqual([])
  })

  test('should judge the rows of the listed model, not another model seeded with the same key', () => {
    const post = { as: 'post', model: 'model.post', values: [value('title', '"P"'), value('createdAt', '"2099-01-01T00:00:00.000Z"')] }
    const seed = [post, comment('late', '2099-03-02T00:00:00.000Z'), comment('earlyA', '2099-03-01T00:00:00.000Z'), comment('earlyB', '2099-03-01T00:00:00.000Z')]
    expect(findings(ordered(seed, BY), KEYS)).toEqual([])
  })

  test('should warn about ids that put the rows in the expected order, which SQLite returns with no sort', () => {
    const withId = (row: Record<string, any>, id: number): Record<string, unknown> => ({ ...row, values: [...row.values, value('id', String(id))] })
    const seed = [POST, withId(comment('late', '2099-03-02T00:00:00.000Z'), 2), withId(comment('early', '2099-03-01T00:00:00.000Z'), 1)]
    expect(findings(ordered(seed, [{ key: 'createdAt', direction: 'asc' }]), KEYS).map(([, , message]) => message)).toEqual([
      'Behaviour "AC-comments-1" states ids that put the rows of the ordered model in the expected order, the order SQLite returns them in with no sort, so its test passes with the sort removed.',
    ])
  })

  test('should judge a stated order when only some rows state an id and the order does not read id', () => {
    const seed = [POST, { ...comment('first', '2099-03-01T00:00:00.000Z'), values: [value('body', '"first"'), value('createdAt', '"2099-03-01T00:00:00.000Z"'), value('id', '1')] }, comment('second', '2099-03-02T00:00:00.000Z')]
    expect(findings(ordered(seed, [{ key: 'createdAt', direction: 'asc' }]), KEYS).map(([, , message]) => message)).toEqual([
      'Behaviour "AC-comments-1" seeds the rows of the ordered model already in the expected order, so its test passes with the sort removed.',
    ])
  })

  test('should not read ids that are no numbers as an order', () => {
    const withId = (row: Record<string, any>, id: string): Record<string, unknown> => ({ ...row, values: [...row.values, value('id', id)] })
    const seed = [POST, withId(comment('late', '2099-03-02T00:00:00.000Z'), '{"toString":null}'), withId(comment('early', '2099-03-01T00:00:00.000Z'), '{"toString":1}')]
    expect(findings(ordered(seed, [{ key: 'createdAt', direction: 'asc' }]), KEYS)).toEqual([])
  })

  test('should warn about a tie whose rows are equal on the next key too, and about a first key every row shares', () => {
    const SECOND = [{ key: 'createdAt', direction: 'asc' }, { key: 'body', direction: 'asc' }]
    const same = (as: string): Record<string, unknown> => ({ as, model: 'model.comment', values: [value('body', '"same"'), value('createdAt', '"2099-03-01T00:00:00.000Z"')], refs: [{ name: 'postId', row: 'post' }] })
    const seed = [POST, comment('late', '2099-03-02T00:00:00.000Z'), same('a'), same('b')]
    expect(findings(ordered(seed, SECOND), KEYS).map(([, , message]) => message)).toEqual([
      'Behaviour "AC-comments-1" seeds no two rows equal on createdAt and different on "body", so the key "body" decides nothing in its test.',
    ])
    const shared = [POST, comment('b', '2099-03-01T00:00:00.000Z'), comment('a', '2099-03-01T00:00:00.000Z')]
    expect(findings(ordered(shared, SECOND), KEYS).map(([, , message]) => message)).toEqual([
      'Behaviour "AC-comments-1" seeds no two rows that differ on "createdAt", so the key decides nothing in its test.',
    ])
  })

  test('should keep the prose rule when the seed holds no row of the ordered model', () => {
    expect(findings(ordered([POST], BY), KEYS).map(([key, , message]) => [key, message.includes('gives no rows')])).toEqual([['plan:order-given', true]])
  })

  test('should name no ordered model for a prop with no resource', () => {
    const seed = [POST, comment('a', '2099-03-01T00:00:00.000Z'), comment('b', '2099-03-02T00:00:00.000Z')]
    const input = ordered(seed, BY)
    input.views[0].props[0].resource = undefined
    expect(findings(input, KEYS).map(([key, , message]) => [key, message.includes('gives no rows')])).toEqual([['plan:order-given', true]])
  })

  test('should keep the prose rule for a behaviour with no seed', () => {
    expect(findings(ordered(null, BY), KEYS).map(([key]) => key)).toEqual(['plan:order-given'])
    expect(findings(ordered(null, BY, ['comments out of order']), KEYS)).toEqual([])
  })
})

describe('plan:rows-missing with a seed', () => {
  test('should accept a left-out row the behaviour seeds, without a database row', () => {
    const input = document(7, [POST, { ...COMMENT, values: [value('body', '"Spam"')] }], (plan) => {
      const behaviour = plan.tasks[0].acceptance[0]
      behaviour.route = 'route.posts.show'
      behaviour.input = undefined
      behaviour.expect = { status: 200, inertia: 'view.posts.show', rows: [{ rows: { prop: 'comments' }, missing: [value('body', '"Spam"')] }] }
    })
    expect(findings(input, ['plan:rows-missing', 'plan:rows-given'])).toEqual([])
    const unseeded = structuredClone(input)
    unseeded.tasks[0].acceptance[0].seed = [POST]
    expect(findings(unseeded, ['plan:rows-missing']).map(([, status]) => status)).toEqual(['fail'])
  })

  test('should follow a reference to the value the earlier row states', () => {
    const post = { ...POST, values: [value('title', '"P"'), value('id', '42')] }
    const input = document(7, [post, { ...COMMENT, values: [value('body', '"Spam"')] }], (plan) => {
      const behaviour = plan.tasks[0].acceptance[0]
      behaviour.route = 'route.posts.show'
      behaviour.input = undefined
      behaviour.expect = { status: 200, inertia: 'view.posts.show', rows: [{ rows: { prop: 'comments' }, missing: [value('postId', '42')] }] }
    })
    expect(findings(input, ['plan:rows-missing'])).toEqual([])
  })

  test('should count any seed as setup for a prop with no resource', () => {
    const input = document(7, [POST, { ...COMMENT, values: [value('body', '"Hello"')] }], (plan) => {
      const behaviour = plan.tasks[0].acceptance[0]
      behaviour.given = []
      behaviour.route = 'route.posts.show'
      behaviour.input = undefined
      behaviour.expect = { status: 200, inertia: 'view.posts.show', rows: [{ rows: { prop: 'comments' }, has: [value('body', '"Hello"')] }] }
      plan.views[0].props[0].resource = undefined
    })
    expect(findings(input, ['plan:rows-given'])).toEqual([])
  })

  test('should not accept a seeded row of another model for a left-out comment', () => {
    const input = document(7, [{ ...POST, values: [value('title', '"P"'), value('body', '"Spam"')] }, { ...COMMENT, values: [value('body', '"ok"')] }], (plan) => {
      const behaviour = plan.tasks[0].acceptance[0]
      behaviour.route = 'route.posts.show'
      behaviour.input = undefined
      behaviour.expect = { status: 200, inertia: 'view.posts.show', rows: [{ rows: { prop: 'comments' }, missing: [value('body', '"Spam"')] }] }
    })
    expect(findings(input, ['plan:rows-missing']).map(([, status]) => status)).toEqual(['fail'])
  })
})

describe('the tests skeleton of a seeded behaviour', () => {
  const MODEL_FILES = { Comment: 'app/Models/Comment.ts', Post: 'app/Models/Post.ts' }
  const POST_FACTS: SeedModelFacts = { required: [], literals: { id: 'number', title: 'string', slug: 'string' }, nullable: [], returnsRow: true }
  const COMMENT_FACTS: SeedModelFacts = { required: [], literals: { body: 'string', createdAt: 'Date', postId: 'number', note: 'string' }, nullable: ['note'], returnsRow: true }
  const FACTS: Record<string, SeedModelFacts> = { 'model.post': POST_FACTS, 'model.comment': COMMENT_FACTS }
  const skeleton = (input: Record<string, unknown>, app: Partial<PlanTestsApp> = {}, id = 'AC-comments-1') => {
    const plan = parse(input)
    const derivation = derivePlanTasks(plan)
    const found = listPlanSteps(derivation).find(({ step }) => step.kind === 'tests' && step.acceptanceIds.includes(id))!
    return emitPlanTests(plan, derivation, found.task, found.step, { slug: 'comments', planFile: 'comments.plan.json' }, { entry: 'src/app.ts', modelFiles: MODEL_FILES, seedModels: FACTS, ...app })
  }

  test('should insert each seeded row through its model in the listed order, a reference read from the earlier row', () => {
    const contents = skeleton(document(7)).file.contents
    const post = contents.indexOf("const post = await Post.forceCreate({ title: 'First' })")
    const note = contents.indexOf("await Comment.forceCreate({ body: 'Hello', postId: post.id })")
    expect(post).toBeGreaterThan(-1)
    expect(note).toBeGreaterThan(post)
    expect(contents).toContain("import { Post } from '../../../app/Models/Post.js'")
    expect(contents).not.toContain('the model.post row')
    // Nothing reads the comment row, so it is inserted without a variable.
    expect(contents).not.toContain('const note =')
  })

  test('should write a time the model types as a Date as one, and other values as their JSON literal', () => {
    const note = { ...COMMENT, values: [value('body', '"A  [B]"'), value('createdAt', '"2099-03-01T00:00:00.000Z"')] }
    expect(skeleton(document(7, [POST, note])).file.contents).toContain(
      "await Comment.forceCreate({ body: 'A  [B]', createdAt: new Date('2099-03-01T00:00:00.000Z'), postId: post.id })",
    )
  })

  test('should leave an attribute the insert needs and the seed leaves out to an unwritten() value', () => {
    const output = skeleton(document(7), { seedModels: { ...FACTS, 'model.post': { ...POST_FACTS, required: ['title', 'slug'] } } })
    expect(output.file.contents).toContain("const post = await Post.forceCreate({ title: 'First', slug: unwritten('seed post.slug: the seed gives Post.slug no value, and an insert needs one') })")
    expect(output.file.contents).toContain('function unwritten(expectation: string): never {')
    expect(output.unwritten).toEqual([{ element: 'AC-comments-1', detail: 'seed post.slug', reason: 'the seed gives Post.slug no value, and an insert needs one' }])
  })

  test('should sign in as the seeded row the actor names, and keep a given() for an actor no row names', () => {
    const contents = skeleton(document(7, [POST, COMMENT], (plan) => { plan.tasks[0].acceptance[0].actor = 'note' })).file.contents
    const signedIn = contents.slice(contents.indexOf('[AC-comments-1]'), contents.indexOf('\n  })', contents.indexOf('[AC-comments-1]')))
    expect(signedIn).toContain("const note = await Comment.forceCreate({ body: 'Hello', postId: post.id })")
    expect(signedIn).toContain('await client(note)')
    expect(signedIn).not.toContain('the actor:')
    expect(skeleton(document(7)).file.contents).toContain("const actor = given<object>('the actor: user')")
  })

  test('should leave a value whose type did not read, or that is no literal of it, to an unwritten() value', () => {
    const post = { ...POST, values: [value('title', '42'), value('subtitle', '"x"'), value('slug', 'null')] }
    const output = skeleton(document(7, [post]))
    expect(output.file.contents).toContain("await Post.forceCreate({ title: unwritten('seed post.title: 42 is no literal of the string Post.title reads back as'), subtitle: unwritten('seed post.subtitle: the type Post.subtitle reads back as did not read, so \"x\" is not written'), slug: unwritten('seed post.slug: Post.slug is not known to take null') })")
    expect(output.unwritten.map((entry) => entry.detail)).toEqual(['seed post.title', 'seed post.subtitle', 'seed post.slug'])
    const note = { ...COMMENT, values: [value('body', '"Hello"'), value('note', 'null')] }
    expect(skeleton(document(7, [POST, note])).file.contents).toContain("await Comment.forceCreate({ body: 'Hello', note: null, postId: post.id })")
  })

  test('should give a row of a model whose attributes did not read to a given() call', () => {
    const contents = skeleton(document(7), { seedModels: { 'model.comment': COMMENT_FACTS } }).file.contents
    expect(contents).toContain("const post = given<{ id: never }>('the model.post row \"post\" with title = \"First\"')")
    expect(contents).toContain("await Comment.forceCreate({ body: 'Hello', postId: post.id })")
  })

  test('should give a row a later row or the sign-in reads to a given() call where the insert returns no row', () => {
    const mysql = { 'model.post': { ...POST_FACTS, returnsRow: false }, 'model.comment': { ...COMMENT_FACTS, returnsRow: false } }
    const contents = skeleton(document(7, [POST, COMMENT], (plan) => { plan.tasks[0].acceptance[0].actor = 'guest' }), { seedModels: mysql }).file.contents
    expect(contents).toContain("const post = given<{ id: never }>('the model.post row \"post\" with title = \"First\"')")
    expect(contents).toContain("await Comment.forceCreate({ body: 'Hello', postId: post.id })")
  })

  test('should leave a reference to a column of another type, or one that may be null, to an unwritten() value', () => {
    const slug = { ...COMMENT, refs: [{ name: 'postId', row: 'post', column: 'slug' }] }
    expect(skeleton(document(7, [POST, slug])).file.contents).toContain("postId: unwritten('seed note.postId: post.slug is not known to read back as the type Comment.postId takes')")
    const nullable = { 'model.post': { ...POST_FACTS, nullable: ['id'] }, 'model.comment': COMMENT_FACTS }
    expect(skeleton(document(7), { seedModels: nullable }).file.contents).toContain("postId: unwritten('seed note.postId: post.id may be null, and Comment.postId is not known to take null')")
  })

  test('should not name a row as a global or a side effect class the file reads', () => {
    const contents = skeleton(document(7, [{ ...POST, as: 'Date' }, { ...COMMENT, refs: [{ name: 'postId', row: 'Date' }] }])).file.contents
    expect(contents).toContain("const DateRow = await Post.forceCreate({ title: 'First' })")
    expect(contents).toContain('postId: DateRow.id')
  })

  test('should give a row whose model the root lacks to a given() call, and rename a row named as the file names a variable', () => {
    const contents = skeleton(document(7, [{ ...POST, as: 'http' }, { ...COMMENT, refs: [{ name: 'postId', row: 'http' }] }]), { modelFiles: { Comment: 'app/Models/Comment.ts' } }).file.contents
    expect(contents).toContain("const httpRow = given<{ id: never }>('the model.post row \"http\" with title = \"First\"')")
    expect(contents).toContain("await Comment.forceCreate({ body: 'Hello', postId: httpRow.id })")
  })

  test('should read what an insert needs through an existing model\'s create options, and no facts where they do not read', () => {
    const plan = parse(document(7))
    const tables = [{ identifier: 'posts', tableName: 'posts', module: null, columns: ['id', 'title', 'passwordHash'], required: ['title', 'passwordHash'], dialect: 'mysql' as const, literals: { id: 'number' as const, title: 'string' as const } }]
    const facts = seedModelFacts(plan, tables, { Post: { optional: ['passwordHash'], require: ['password'] } })
    expect(facts['model.post']).toEqual({ required: ['title', 'password'], literals: { id: 'number', title: 'string' }, nullable: [], returnsRow: false })
    expect(seedModelFacts(plan, tables, { Post: { unreadable: "Post's base may require fields of its own" } })['model.post']).toBeUndefined()
    expect(seedModelFacts(plan, tables, undefined)['model.post']).toBeUndefined()
    // plan:seed-values and plan:seed-required read the same reshaping: the virtual field is known, the column the model fills is not required.
    const read = seedAttributes(plan.models.find((model) => model.id === 'model.post')!, tables, { optional: ['passwordHash'], require: ['password'] })
    expect('known' in read && [read.known.has('password'), read.required]).toEqual([true, ['title', 'password']])
  })

  test('should write a value of a field the model\'s base adds to the create payload, as the literal that field takes', () => {
    const plan = parse(document(7, [{ ...POST, values: [value('title', '"First"'), value('password', '"secret"')] }, COMMENT]))
    const tables = [{ identifier: 'posts', tableName: 'posts', module: null, columns: ['id', 'title', 'passwordHash'], required: ['title', 'passwordHash'], dialect: 'sqlite' as const, literals: { id: 'number' as const, title: 'string' as const } }]
    const facts = seedModelFacts(plan, tables, { Post: { optional: ['passwordHash'], require: ['password'], fields: { password: 'string' } } })
    expect(facts['model.post']?.literals).toEqual({ password: 'string', id: 'number', title: 'string' })
    const contents = skeleton(plan, { seedModels: { ...FACTS, 'model.post': facts['model.post']! } }).file.contents
    expect(contents).toContain("const post = await Post.forceCreate({ title: 'First', password: 'secret' })")
    expect(contents).not.toContain('unwritten(')
  })

  test('should read the fields AuthenticatableModel adds, and leave a model on another base unread', async () => {
    const root = mkdtempSync(join(tmpdir(), 'guren-create-options-'))
    try {
      mkdirSync(join(root, 'app/Models'), { recursive: true })
      writeFileSync(join(root, 'app/Models/User.ts'), "import { AuthenticatableModel, defineModel } from '@guren/core'\nimport { users } from '../../db/schema.js'\n\nexport class User extends defineModel(users, { base: AuthenticatableModel, optionalOnCreate: ['passwordHash'], requireOnCreate: ['password'] }) {}\n")
      writeFileSync(join(root, 'app/Models/Admin.ts'), "import { defineModel } from '@guren/core'\nimport { users } from '../../db/schema.js'\nimport { StaffModel } from './StaffModel.js'\n\nexport class Admin extends defineModel(users, { base: StaffModel }) {}\n")
      writeFileSync(join(root, 'app/Models/Post.ts'), "import { defineModel } from '@guren/core'\nimport { posts } from '../../db/schema.js'\n\nexport class Post extends defineModel(posts) {}\n")
      const options = await readModelCreateOptions(root, new ParseCache())
      expect(options.User).toEqual({ optional: ['passwordHash'], require: ['password'], fields: { password: 'string' } })
      expect(options.Post).toEqual({ optional: [], require: [] })
      expect(options.Admin).toEqual({ unreadable: "Admin's base may require fields of its own" })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('should list a seeded behaviour on a route that answers already as one that may pass now, unless an insert is left unwritten', () => {
    const input = document(7, [POST, COMMENT], (plan) => {
      plan.routes.push({ ...structuredClone(plan.routes[0]), id: 'route.comments.index', method: 'GET', path: '/comments', name: 'comments.index', middleware: [], change: { kind: 'existing' } })
      const behaviour = plan.tasks[0].acceptance[0]
      Object.assign(behaviour, { actor: 'guest', given: [], route: 'route.comments.index', input: undefined, expect: { status: 200 } })
    })
    const plan = parse(input)
    const derivation = derivePlanTasks(plan)
    expect(planMayPassNow(plan, derivation, ['Post', 'Comment'], FACTS).map((entry) => entry.id)).toContain('AC-comments-1')
    const slug = { ...FACTS, 'model.post': { ...POST_FACTS, required: ['slug'] } }
    expect(planMayPassNow(plan, derivation, ['Post', 'Comment'], slug).map((entry) => entry.id)).not.toContain('AC-comments-1')
  })
})
