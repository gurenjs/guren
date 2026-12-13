import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { isUnreadable, loadPlanAppState } from '../src/plan/app-state'
import { writeWorkspaceFiles } from './helpers'

const CONTROLLER = `import { Controller } from '@guren/core'

export class PostController extends Controller {
  async index() {}
  store = async () => {}
}
`

const MODEL = `import { defineModel } from '@guren/core'
import { posts } from '@/db/schema'

export class Post extends defineModel(posts) {}
`

const SCHEMA = `import { pgTable, serial, text } from 'drizzle-orm/pg-core'

export const posts = pgTable('posts', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
})
`

describe('loadPlanAppState', () => {
  let cwd: string

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'guren-plan-state-'))
  })

  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true })
  })

  test('should read controller classes and their actions', async () => {
    await writeWorkspaceFiles(cwd, { 'app/Http/Controllers/PostController.ts': CONTROLLER })

    const state = await loadPlanAppState(cwd)

    expect(state.controllers).toEqual([{ name: 'PostController', module: null }])
    // A class-field action dispatches like a method, so both forms must be listed.
    expect(state.actions).toEqual([
      { name: 'PostController.index', module: null },
      { name: 'PostController.store', module: null },
    ])
  })

  test("should tag each name with the app root its file sits in", async () => {
    await writeWorkspaceFiles(cwd, {
      'app/Models/Post.ts': MODEL,
      'app/Http/Controllers/PostController.ts': CONTROLLER,
      'modules/billing/index.ts': 'export default {}\n',
      'modules/billing/app/Models/Invoice.ts': MODEL.replace(/Post/g, 'Invoice').replace(/posts/g, 'invoices'),
      'modules/billing/app/Http/Controllers/InvoiceController.ts': CONTROLLER.replace(/PostController/, 'InvoiceController'),
      'modules/billing/app/Policies/InvoicePolicy.ts': 'export class InvoicePolicy {}\n',
    })

    const state = await loadPlanAppState(cwd)

    expect(state.models).toEqual([
      { name: 'Invoice', module: 'billing' },
      { name: 'Post', module: null },
    ])
    expect(state.controllers).toContainEqual({ name: 'InvoiceController', module: 'billing' })
    expect(state.actions).toContainEqual({ name: 'InvoiceController.index', module: 'billing' })
    expect(state.policies).toEqual([{ name: 'InvoicePolicy', module: 'billing' }])
  })

  test('should report controllers and actions as unreadable when a file does not parse', async () => {
    await writeWorkspaceFiles(cwd, {
      'app/Http/Controllers/PostController.ts': CONTROLLER,
      'app/Http/Controllers/BrokenController.ts': 'export class Broken extends {{{',
    })

    const state = await loadPlanAppState(cwd)

    expect(isUnreadable(state.controllers)).toBe(true)
    expect(isUnreadable(state.actions)).toBe(true)
    expect(state.controllers).toMatchObject({ unreadable: expect.stringContaining('BrokenController.ts') })
  })

  test('should read a declared table with its columns', async () => {
    await writeWorkspaceFiles(cwd, { 'db/schema.ts': SCHEMA })

    const state = await loadPlanAppState(cwd)

    expect(state.tables).toEqual([{ identifier: 'posts', tableName: 'posts', module: null, columns: ['id', 'title'], required: ['title'], dialect: 'pg', literals: { id: 'number', title: 'string' }, primaryKey: ['id'] }])
  })

  test('should list as required only the columns an insert has no value for', async () => {
    await writeWorkspaceFiles(cwd, {
      'db/schema.ts': `import { pgTable, integer, text, timestamp } from 'drizzle-orm/pg-core'

export const posts = pgTable('posts', {
  id: integer('id').primaryKey(),
  seq: integer('seq').notNull().generatedAlwaysAsIdentity(),
  updatedAt: timestamp('updated_at').notNull().$onUpdate(() => new Date()),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  title: text('title').notNull(),
})
`,
    })

    const state = await loadPlanAppState(cwd)

    expect(state.tables).toMatchObject([{ identifier: 'posts', required: ['id', 'title'] }])
  })

  test('should read a serial under another name, a table-level primary key, and a column whose options hide nothing an insert needs', async () => {
    await writeWorkspaceFiles(cwd, {
      'db/schema.ts': `import { pgTable, integer, primaryKey, serial as autoId, varchar } from 'drizzle-orm/pg-core'

const opts = { length: 80 }

export const posts = pgTable('posts', {
  id: autoId('id').primaryKey(),
  title: varchar('title', opts).notNull(),
})

export const tags = pgTable('tags', {
  tenantId: integer('tenant_id'),
  code: integer('code'),
  label: varchar('label', opts),
}, (t) => [primaryKey({ columns: [t.tenantId, t.code] })])
`,
    })

    const state = await loadPlanAppState(cwd)

    expect(state.tables).toEqual([
      { identifier: 'posts', tableName: 'posts', module: null, columns: ['id', 'title'], required: ['title'], dialect: 'pg', literals: { id: 'number' }, primaryKey: ['id'] },
      { identifier: 'tags', tableName: 'tags', module: null, columns: ['tenantId', 'code', 'label'], required: ['tenantId', 'code'], dialect: 'pg', literals: { tenantId: 'number', code: 'number' }, nullable: ['label'], primaryKey: ['tenantId', 'code'] },
    ])
  })

  test("should leave SQLite's sole integer primary key out of the required columns, as the rowid", async () => {
    await writeWorkspaceFiles(cwd, {
      'db/schema.ts': `import { sqliteTable, int, text } from 'drizzle-orm/sqlite-core'

export const items = sqliteTable('items', {
  id: int('id').primaryKey(),
  name: text('name').notNull(),
})
`,
    })

    const state = await loadPlanAppState(cwd)

    expect(state.tables).toMatchObject([{ identifier: 'items', required: ['name'] }])
  })

  test('should read the literal each column takes from its builder and mode, and none where either does not read', async () => {
    await writeWorkspaceFiles(cwd, {
      'db/schema.ts': `import { pgTable, bigint, boolean, date, integer, jsonb, numeric, text, timestamp, varchar } from 'drizzle-orm/pg-core'

const opts = { mode: 'string' as const }

export const events = pgTable('events', {
  id: integer('id').primaryKey(),
  at: timestamp('at').notNull(),
  atText: timestamp('at_text', { mode: 'string' }),
  day: date('day'),
  dayDate: date('day_date', { mode: 'date' }),
  price: numeric('price'),
  big: bigint('big', { mode: 'bigint' }),
  done: boolean('done'),
  data: jsonb('data'),
  hidden: timestamp('hidden', opts),
  note: text('note'),
  status: varchar('status', { enum: ['draft', 'published'] }),
  kind: text('kind').$type<'a' | 'b'>(),
  stamp: timestamp('stamp', { ['mode']: 'string' }),
})
`,
    })

    const state = await loadPlanAppState(cwd)

    expect(state.tables).toMatchObject([{
      identifier: 'events',
      literals: { id: 'number', at: 'Date', atText: 'string', day: 'string', dayDate: 'Date', price: 'string', done: 'boolean', data: 'json', note: 'string' },
    }])
    expect(Object.keys((state.tables as Array<{ literals: object }>)[0]!.literals)).not.toContain('big')
    expect(Object.keys((state.tables as Array<{ literals: object }>)[0]!.literals)).not.toContain('hidden')
    // An enum, a $type<…>() or a computed option key may narrow the type a value is written as.
    for (const name of ['status', 'kind', 'stamp']) expect(Object.keys((state.tables as Array<{ literals: object }>)[0]!.literals)).not.toContain(name)
  })

  test("should tag a module's table with the module that declares it", async () => {
    await writeWorkspaceFiles(cwd, {
      'modules/billing/index.ts': 'export default {}\n',
      'modules/billing/db/schema.ts': SCHEMA.replace(/posts/g, 'invoices'),
    })

    const state = await loadPlanAppState(cwd)

    expect(state.tables).toEqual([{ identifier: 'invoices', tableName: 'invoices', module: 'billing', columns: ['id', 'title'], required: ['title'], dialect: 'pg', literals: { id: 'number', title: 'string' }, primaryKey: ['id'] }])
  })

  test('should report tables as unreadable when a present schema yields none', async () => {
    await writeWorkspaceFiles(cwd, { 'db/schema.ts': 'export const nothing = 1\n' })

    const state = await loadPlanAppState(cwd)

    expect(state.tables).toMatchObject({ unreadable: expect.stringContaining('db/schema.ts') })
  })

  test('should report a module schema that yields nothing even when the root one parses', async () => {
    await writeWorkspaceFiles(cwd, {
      'db/schema.ts': SCHEMA,
      'modules/billing/db/schema.ts': 'export const nothing = 1\n',
      'modules/billing/index.ts': 'export default {}\n',
    })

    const state = await loadPlanAppState(cwd)

    expect(state.tables).toMatchObject({ unreadable: expect.stringContaining('modules/billing/db/schema.ts') })
  })

  test('should read an app with no schema file as having no table', async () => {
    const state = await loadPlanAppState(cwd)

    expect(state.tables).toEqual([])
  })

  test('should report routes as unreadable when the routes file throws without a message', async () => {
    await writeWorkspaceFiles(cwd, {
      'package.json': '{ "name": "empty-error", "type": "module" }\n',
      'routes/web.ts': 'throw new Error()\n',
    })

    const state = await loadPlanAppState(cwd)

    // An error with an empty message must not read as an app that has no routes.
    expect(isUnreadable(state.routes)).toBe(true)
  })

  test('should read validators by the schema symbols their files export, tagged with their app root', async () => {
    await writeWorkspaceFiles(cwd, {
      'app/Http/Validators/PostValidator.ts': [
        "import { z } from 'zod'",
        'export const PostPayloadSchema = z.object({ title: z.string() })',
        'const PostIdParams = z.object({ id: z.coerce.number() })',
        'export { PostIdParams as PostParamsSchema }',
        "export { SharedSchema } from '../../shared'",
        'export default PostPayloadSchema',
        '',
      ].join('\n'),
      'app/Http/Validators/index.ts': "export * from './PostValidator'\n",
      'modules/billing/index.ts': 'export default {}\n',
      'modules/billing/app/Http/Validators/InvoiceValidator.ts': 'export const InvoicePayloadSchema = {}\n',
    })

    const state = await loadPlanAppState(cwd)

    // A plan names a validator by its exported symbol: a file name, a default export, a barrel
    // and a re-export declared elsewhere name none.
    expect(state.validators).toEqual([
      { name: 'InvoicePayloadSchema', module: 'billing' },
      { name: 'PostParamsSchema', module: null },
      { name: 'PostPayloadSchema', module: null },
    ])
  })

  test('should read an app with no validator directory as having no validator', async () => {
    const state = await loadPlanAppState(cwd)

    expect(state.validators).toEqual([])
  })

  test('should report validators as unreadable when a validator file hides its exports', async () => {
    await writeWorkspaceFiles(cwd, {
      'app/Http/Validators/PostValidator.ts': 'export const PostPayloadSchema = {}\n',
      'app/Http/Validators/SharedValidator.ts': "export * from '../../shared'\n",
    })

    const state = await loadPlanAppState(cwd)

    // Any name the star export carries could be the one a plan names, so no absence is provable.
    expect(state.validators).toEqual({ unreadable: 'app/Http/Validators/SharedValidator.ts could not be read for its exported schemas' })
  })

  test('should report validators as unreadable when a validator file does not parse', async () => {
    await writeWorkspaceFiles(cwd, { 'app/Http/Validators/PostValidator.ts': 'export const PostPayloadSchema = {{{\n' })

    const state = await loadPlanAppState(cwd)

    expect(isUnreadable(state.validators)).toBe(true)
  })

  test('should read validators as the detail loader does, so plan:render and plan:status agree', async () => {
    await writeWorkspaceFiles(cwd, {
      'app/Http/Validators/PostValidator.ts': 'export const PostPayloadSchema = {}\nexport const PostQuerySchema = {}\n',
    })

    const state = await loadPlanAppState(cwd, { detail: true })

    const detail = state.detail!.validators
    expect(isUnreadable(detail)).toBe(false)
    expect(state.validators).toEqual(
      (detail as Array<{ name: string; module: string | null }>).map(({ name, module }) => ({ name, module })).sort((a, b) => a.name.localeCompare(b.name)),
    )
  })
})
