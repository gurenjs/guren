import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { formatPlanScaffold, PLAN_SCAFFOLD_REPORT_VERSION, type PlanScaffoldTestsReport } from '../src/plan-scaffold'
import { readPlanTables } from '../src/plan/app-state'
import { emitPlanTests } from '../src/plan/scaffold-tests'
import { seedModelFacts, type SeedModelFacts } from '../src/plan/seed-attributes'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { derivePlanTasks, listPlanSteps } from '../src/plan/tasks'
import { writeWorkspaceFiles } from './helpers'
import { loadCommentsPlan } from './plan-fixture'

/** Seeded rows with fixed values in a unique column collide with what an earlier case or run left (RFC 0048 §3). */
const value = (name: string, json: string): { name: string; json: string } => ({ name, json })

function seeded(seeds: unknown[][], edit: (plan: Record<string, any>) => void = () => {}): PlanDraft {
  const plan = { ...structuredClone(loadCommentsPlan()), planVersion: 7 } as Record<string, any>
  const first = plan.tasks[0].acceptance[0]
  plan.tasks[0].acceptance = seeds.map((seed, index) => ({ ...structuredClone(first), id: `AC-comments-${index + 1}`, seed }))
  edit(plan)
  return PlanDraftSchema.parse(plan)
}

const MODEL_FILES = { Comment: 'app/Models/Comment.ts', Post: 'app/Models/Post.ts' }
const POST_FACTS: SeedModelFacts = { required: [], literals: { id: 'number', title: 'string', slug: 'string', userId: 'number', subtitle: 'string' }, nullable: ['subtitle'], returnsRow: true, unique: [['id'], ['slug'], ['subtitle'], ['userId', 'title']] }
const COMMENT_FACTS: SeedModelFacts = { required: [], literals: { body: 'string', postId: 'number' }, nullable: [], returnsRow: true, unique: [['postId']] }

function emit(plan: PlanDraft, facts: Record<string, SeedModelFacts> = { 'model.post': POST_FACTS, 'model.comment': COMMENT_FACTS }) {
  const derivation = derivePlanTasks(plan)
  const found = listPlanSteps(derivation).find(({ step }) => step.kind === 'tests' && step.acceptanceIds.includes('AC-comments-1'))!
  return emitPlanTests(plan, derivation, found.task, found.step, { slug: 'comments', planFile: 'comments.plan.json' }, { entry: 'src/app.ts', modelFiles: MODEL_FILES, seedModels: facts })
}

describe('the unique sets a table states', () => {
  let cwd: string

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'guren-seed-unique-'))
  })

  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true })
  })

  test('should read the key apart, and a unique column or constraint, but not an index, a partial index or a constraint over an expression', async () => {
    await writeWorkspaceFiles(cwd, {
      'db/schema.ts': `import { sql } from 'drizzle-orm'
import { index, integer, pgTable, serial, text, unique, uniqueIndex } from 'drizzle-orm/pg-core'

export const accounts = pgTable('accounts', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  handle: text('handle').notNull(),
  teamId: integer('team_id').notNull(),
  name: text('name').notNull(),
  nickname: text('nickname'),
}, (t) => [
  uniqueIndex('accounts_handle_idx').on(t.handle),
  unique('accounts_team_name').on(t.teamId, t.name),
  index('accounts_nickname_idx').on(t.nickname),
  uniqueIndex('accounts_lower_name').on(sql\`lower(\${t.name})\`),
  uniqueIndex('accounts_active_nickname').on(t.nickname).where(sql\`\${t.nickname} is not null\`),
])
`,
    })

    const tables = await readPlanTables(cwd)

    expect(tables).toMatchObject([{ identifier: 'accounts', primaryKey: ['id'], unique: [['email'], ['handle'], ['teamId', 'name']] }])
  })
})

describe('the unique sets a seeded model is written with', () => {
  test("should read an added model's key, unique columns and unique indexes from the plan", () => {
    const plan = seeded([[{ as: 'note', model: 'model.comment', values: [value('body', '"Hi"')] }]], (input) => {
      const comment = input.models.find((model: { id: string }) => model.id === 'model.comment')
      comment.columns.find((column: { name: string }) => column.name === 'body').unique = true
      comment.indexes = [{ columns: ['postId', 'createdAt'], unique: true }, { columns: ['body', 'createdAt'], unique: false }]
    })

    expect(seedModelFacts(plan, [], undefined)['model.comment']?.unique).toEqual([['id'], ['body'], ['postId', 'createdAt']])
  })

  test("should map an existing table's sets through a rename, drop a set losing a column, and let a changed column's flag replace its own", () => {
    const plan = seeded([[{ as: 'post', model: 'model.post', values: [value('title', '"First"')] }]], (input) => {
      const post = input.models.find((model: { id: string }) => model.id === 'model.post')
      post.columns.push(
        { id: 'column.post.headline', name: 'headline', change: { kind: 'rename', from: 'title' }, type: 'string', nullable: false, unique: false, index: false },
        { id: 'column.post.code', name: 'code', change: { kind: 'drop', reason: 'codes are retired' }, type: 'string', nullable: true, unique: false, index: false },
        { id: 'column.post.slug', name: 'slug', change: { kind: 'alter' }, type: 'string', nullable: false, unique: false, index: false },
        { id: 'column.post.ref', name: 'ref', change: { kind: 'add' }, type: 'string', nullable: true, unique: true, index: false },
      )
    })
    const tables = [{
      identifier: 'posts',
      tableName: 'posts',
      module: null,
      columns: ['id', 'title', 'code', 'slug', 'userId'],
      dialect: 'pg' as const,
      literals: {},
      primaryKey: ['id'],
      unique: [['title'], ['code', 'userId'], ['slug'], ['userId', 'title']],
    }]

    expect(seedModelFacts(plan, tables, { Post: { optional: [], require: [] } })['model.post']?.unique).toEqual([['id'], ['headline'], ['userId', 'headline'], ['ref']])
  })

  test("should keep a composite key member's own unique column apart from the key", () => {
    const plan = seeded([[{ as: 'note', model: 'model.comment', values: [value('body', '"Hi"')] }]], (input) => {
      const columns = input.models.find((model: { id: string }) => model.id === 'model.comment').columns
      Object.assign(columns.find((column: { name: string }) => column.name === 'postId'), { primaryKey: true, unique: true })
    })

    expect(seedModelFacts(plan, [], undefined)['model.comment']?.unique).toEqual([['id', 'postId'], ['postId']])
  })

  test("should keep an existing key an altered column does not restate, and follow a stated one", () => {
    const facts = (edit: (columns: Array<Record<string, unknown>>) => void) => {
      const plan = seeded([[{ as: 'post', model: 'model.post', values: [value('title', '"First"')] }]], (input) => {
        const columns = input.models.find((model: { id: string }) => model.id === 'model.post').columns
        edit(columns)
      })
      const tables = [{ identifier: 'posts', tableName: 'posts', module: null, columns: ['id', 'slug'], dialect: 'pg' as const, literals: {}, primaryKey: ['id'] }]
      return seedModelFacts(plan, tables, { Post: { optional: [], require: [] } })['model.post']?.unique
    }
    const slug = (primaryKey?: boolean) => ({ id: 'column.post.slug', name: 'slug', change: { kind: 'alter' }, type: 'string', nullable: false, unique: false, index: false, ...(primaryKey === undefined ? {} : { primaryKey }) })

    expect(facts((columns) => {
      Object.assign(columns[0]!, { change: { kind: 'alter' }, primaryKey: undefined })
    })).toEqual([['id']])
    expect(facts((columns) => {
      Object.assign(columns[0]!, { change: { kind: 'alter' }, primaryKey: false })
      columns.push(slug(true))
    })).toEqual([['slug']])
    expect(facts((columns) => {
      columns.push(slug(true))
    })).toEqual([['id', 'slug']])
  })

  test('should leave the member out where no set is known', () => {
    const plan = seeded([[{ as: 'post', model: 'model.post', values: [value('title', '"First"')] }]])
    const tables = [{ identifier: 'posts', tableName: 'posts', module: null, columns: ['id', 'title'], dialect: 'pg' as const, literals: {} }]

    expect(seedModelFacts(plan, tables, { Post: { optional: [], require: [] } })['model.post']).not.toHaveProperty('unique')
  })
})

describe('the tests skeleton of rows seeded with fixed unique values', () => {
  test('should name each row that fixes every attribute of a unique set, in the output and the file', () => {
    const post = { as: 'post', model: 'model.post', values: [value('title', '"First"'), value('slug', '"first"')] }
    const output = emit(seeded([[post], [post]]))

    expect(output.fixedUnique).toEqual([
      { element: 'AC-comments-1', row: 'post', model: 'Post', attributes: ['slug'] },
      { element: 'AC-comments-2', row: 'post', model: 'Post', attributes: ['slug'] },
    ])
    expect(output.file.contents).toContain('// Seeds below write fixed values into columns two rows may not share (Post.slug). Rows stay in the')
    expect(output.file.contents).toContain('resetDatabase() from config/database.ts')
  })

  test('should not name a null, a reference, a value left unwritten, or a set the row fixes only in part', () => {
    const post = { as: 'post', model: 'model.post', values: [value('title', '"First"'), value('subtitle', 'null'), value('slug', '42')] }
    const note = { as: 'note', model: 'model.comment', values: [value('body', '"Hi"')], refs: [{ name: 'postId', row: 'post' }] }
    const output = emit(seeded([[post, note]]))

    expect(output.fixedUnique).toEqual([])
    expect(output.file.contents).not.toContain('Seeds below write fixed values')
  })

  test('should name a set of several attributes once every one is fixed, and a stated key', () => {
    const post = { as: 'post', model: 'model.post', values: [value('id', '7'), value('title', '"First"'), value('userId', '3')] }
    const output = emit(seeded([[post]]))

    expect(output.fixedUnique.map((entry) => entry.attributes)).toEqual([['id'], ['userId', 'title']])
    expect(output.file.contents).toContain('(Post.id, Post(userId, title))')
  })

  test('should keep a name holding a line break inside the comment', () => {
    const facts = { 'model.post': { required: [], literals: { 'ext\ncode': 'string' as const }, nullable: [], returnsRow: true, unique: [['ext\ncode']] } }
    const output = emit(seeded([[{ as: 'post', model: 'model.post', values: [value('ext\ncode', '"A1"')] }]]), facts)

    expect(output.fixedUnique.map((entry) => entry.attributes)).toEqual([['ext\ncode']])
    expect(output.file.contents).toContain('(Post.ext code)')
  })

  test('should list the rows in the scaffold report with what to do about them', () => {
    const report: PlanScaffoldTestsReport = {
      reportVersion: PLAN_SCAFFOLD_REPORT_VERSION,
      plan: { file: 'comments.plan.json', title: 'Comments', hash: 'abc' },
      step: 'task/entity/model.comment/tests',
      kind: 'tests',
      carried: [],
      created: ['tests/plans/comments/comments.test.ts'],
      emitted: ['AC-comments-1'],
      unwritten: [],
      mayPassNow: [],
      fixedUnique: [{ element: 'AC-comments-1', row: 'post', model: 'Post', attributes: ['slug'] }],
    }

    const text = formatPlanScaffold(report, 'comments.plan.json')

    expect(text).toContain('  AC-comments-1 post: Post.slug')
    expect(text).toContain('Reset the test database before each case')
  })
})
