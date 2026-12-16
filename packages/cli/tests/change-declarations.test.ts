import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { readCreationStatements, type MigrationDialect } from '@guren/orm/internal/migration-guard'

import { applyPlanDeclarations, declaredExports, declaredMigration, declaredRoute, declaredTable, planCreatesStatements, planDeclaredFiles, type DeclarationSubject, type OpenPlan } from '../src/change/declarations'
import type { ChangeFact } from '../src/change/lane'
import type { RouteSecurityRecord } from '../src/change/security-records'
import { parseSourceFile } from '../src/parse-cache'
import { composeRouteRegistrarCall } from '../src/route-registrar'
import { jobFile } from '../src/make-job'
import { policyFile } from '../src/make-policy'
import { providerFile } from '../src/make-provider'
import { PlanSchema, type PlanDraft } from '../src/plan/schema'
import { parseSchemaSource } from '../src/schema-parser'
import { loadApprovedCommentsPlan } from './plan-fixture'

const PLAN_FILE = 'docs/plans/comments/plan.json'

function commentsPlan(edit?: (document: Record<string, any>) => void): PlanDraft {
  const document = loadApprovedCommentsPlan() as Record<string, any>
  edit?.(document)
  return PlanSchema.parse(document)
}

const exportsOf = (source: string, file = 'a.ts'): string[] | undefined => declaredExports(parseSourceFile(source, file)!)

/** The table `plan:scaffold` writes for the fixture's comments model into a pg schema holding `posts`. */
const COMMENTS = `export const comments = pgTable('comments', {
  id: serial('id').primaryKey(),
  body: text('body').notNull(),
  postId: integer('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('comments_post_id_index').on(table.postId),
])
`

const schemaWith = (comments: string): string => `import { index, integer, pgTable, serial, text, timestamp } from '@guren/orm/drizzle/pg'

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
})

export const posts = pgTable('posts', {
  id: serial('id').primaryKey(),
})

${comments}`

function tableSubject(text: string, identifier = 'comments'): Extract<DeclarationSubject, { kind: 'table' }> {
  const tables = parseSchemaSource(text, 'db/schema.ts', null)!
  return { kind: 'table', table: tables.find((table) => table.identifier === identifier)!, file: 'db/schema.ts', tables }
}

const tableOf = (comments: string, plan = commentsPlan()): string | undefined => {
  const text = schemaWith(comments)
  return declaredTable(plan, tableSubject(text), text)
}

describe('declaredExports', () => {
  test('should list classes, functions, constants and local specifiers, and no type', () => {
    expect(exportsOf('export class A {}\nexport function b() {}\nexport const c = 1\nconst d = 2\nexport { d as e }\nexport type F = 1\nexport interface G {}\n')).toEqual(['A', 'b', 'c', 'e'])
  })

  test('should count a default export as `default` only, which an importer of the name does not find', () => {
    expect(exportsOf('export default class Provider {}\n')).toEqual(['default'])
  })

  test('should not count a name re-exported from another file, whether through `from` or an import', () => {
    expect(exportsOf("export { A } from './a'\nimport { B } from './b'\nimport type { C } from './c'\nexport { B, C }\nexport const d = 1\n")).toEqual(['d'])
  })

  test('should not count an ambient declaration', () => {
    expect(exportsOf('export declare class A {}\nexport declare const b: number\n')).toEqual([])
  })

  test('should give nothing for a star export, which hides its names', () => {
    expect(exportsOf("export * from './a'\nexport const b = 1\n")).toBeUndefined()
  })
})

describe('planDeclaredFiles', () => {
  test('should own each file the scaffold writes for added elements, the routes file included', () => {
    const files = planDeclaredFiles(commentsPlan())

    expect([...files.keys()].sort()).toEqual([
      'app/Http/Controllers/CommentController.ts',
      'app/Http/Resources/CommentResource.ts',
      'app/Http/Validators/CommentValidator.ts',
      'app/Models/Comment.ts',
      'app/Policies/CommentPolicy.ts',
      'app/Providers/CommentPolicyProvider.ts',
      'routes/comments.ts',
    ])
    expect(files.get('routes/comments.ts')).toMatchObject({ elements: ['route.comments.store', 'route.comments.destroy'], exports: ['registerCommentRoutes'], check: { kind: 'routes' } })
    expect(files.get('app/Models/Comment.ts')).toMatchObject({ elements: ['model.comment'], exports: ['Comment'], check: { kind: 'exports' } })
    expect(files.get('app/Providers/CommentPolicyProvider.ts')).toMatchObject({ exports: ['default'], check: { kind: 'whole' } })
    expect(files.get('app/Policies/CommentPolicy.ts')?.check.kind).toBe('policy')
    expect(files.get('app/Http/Controllers/CommentController.ts')?.check.kind).toBe('controller')
  })

  test('should own nothing of an element the plan does not add', () => {
    const files = planDeclaredFiles(commentsPlan((plan) => {
      plan.resources[0].change = { kind: 'existing' }
    }))

    expect(files.has('app/Http/Resources/CommentResource.ts')).toBe(false)
  })

  test("should own nothing of a module's element, which the scaffold still writes at the root's path", () => {
    const files = planDeclaredFiles(commentsPlan((plan) => {
      plan.policies[0].module = 'billing'
    }))

    expect(files.has('app/Policies/CommentPolicy.ts')).toBe(false)
    expect(files.has('app/Providers/CommentPolicyProvider.ts')).toBe(false)
  })
})

describe('declaredTable', () => {
  test('should match the table exactly as the scaffold writes it into this schema', () => {
    expect(tableOf(COMMENTS)).toBe('model.comment')
  })

  test('should match a table only reformatted', () => {
    expect(tableOf(COMMENTS.replace(/'/g, '"').replace(/,\n\}, \(table\)/, '\n}, (table)'))).toBe('model.comment')
  })

  test.each<[string, string, string]>([
    ['another SQL name', "pgTable('comments'", "pgTable('notes'"],
    ['an unplanned column', "  body: text('body').notNull(),", "  body: text('body').notNull(),\n  rating: integer('rating'),"],
    ['a planned column missing', "  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),\n", ''],
    ['a duplicated key hiding a missing column', "  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),", "  body: text('body2').notNull(),"],
    ['a column the plan makes not null declared nullable', "body: text('body').notNull()", "body: text('body')"],
    ['another type', "body: text('body')", "body: integer('body')"],
    ['another SQL column name', "body: text('body')", "body: text('content')"],
    ['a default the plan does not state', "body: text('body').notNull()", "body: text('body').notNull().default('approved')"],
    ['the planned default missing', '.notNull().defaultNow(),', '.notNull(),'],
    ['a unique the plan does not state', "body: text('body').notNull()", "body: text('body').notNull().unique()"],
    ['another foreign key target', '() => posts.id', '() => users.id'],
    ['another delete rule', "{ onDelete: 'cascade' }", "{ onDelete: 'set null' }"],
    ['the planned foreign key missing', ".references(() => posts.id, { onDelete: 'cascade' })", ''],
    ['the planned index missing', "  index('comments_post_id_index').on(table.postId),\n", ''],
    ['a runtime default', "body: text('body').notNull()", "body: text('body').notNull().$defaultFn(() => 'x')"],
  ])('should not match a table with %s', (_why, from, to) => {
    expect(COMMENTS.includes(from)).toBe(true)
    expect(tableOf(COMMENTS.replace(from, to))).toBeUndefined()
  })

  test('should not match a table the scaffold would refuse to write, which lacks what it refused over', () => {
    const text = `import { index, integer, pgTable, serial, text, timestamp } from '@guren/orm/drizzle/pg'

${COMMENTS.replace(".references(() => posts.id, { onDelete: 'cascade' })", '')}`

    expect(declaredTable(commentsPlan(), tableSubject(text), text)).toBeUndefined()
  })

  test('should resolve a parent the plan also adds, as the step after it finds that table', () => {
    const plan = commentsPlan((document) => {
      document.models[0].change = { kind: 'add' }
      document.models[0].columns[0].change = { kind: 'add' }
    })

    expect(tableOf(COMMENTS, plan)).toBe('model.comment')
    expect(tableOf(COMMENTS.replace(".references(() => posts.id, { onDelete: 'cascade' })", ''), plan)).toBeUndefined()
  })

  test('should not match a statement whose builders are imported under other names', () => {
    const text = schemaWith(COMMENTS).replace('integer, pgTable, serial, text,', 'text as integer, pgTable, serial, integer as text,')

    expect(declaredTable(commentsPlan(), tableSubject(text), text)).toBeUndefined()
  })

  test("should match a statement whose builders come from its dialect's drizzle subpath and the barrel re-exporting it", () => {
    // What `appendTableToSchema()` writes into a schema importing from `drizzle-orm/pg-core`: the new builders from the barrel.
    const text = schemaWith(COMMENTS).replace("import { index, integer, pgTable, serial, text, timestamp } from '@guren/orm/drizzle/pg'", "import { index, integer, timestamp } from '@guren/orm/drizzle/pg'\nimport { pgTable, serial, text } from 'drizzle-orm/pg-core'")

    expect(text).toContain("from 'drizzle-orm/pg-core'")
    expect(declaredTable(commentsPlan(), tableSubject(text), text)).toBe('model.comment')
    expect(declaredTable(commentsPlan(), tableSubject(text), text.replace("from 'drizzle-orm/pg-core'", "from 'drizzle-orm/sqlite-core'"))).toBeUndefined()
  })

  test("should not match a statement that takes a builder from another dialect's barrel", () => {
    const text = schemaWith(COMMENTS).replace('pgTable, serial, text, timestamp }', "pgTable, serial, timestamp }\nimport { text } from '@guren/orm/drizzle/sqlite'")

    expect(text).toContain("import { text } from '@guren/orm/drizzle/sqlite'")
    // The schema reader gives no tables for a file mixing barrels, and lane.ts then emits no table fact; the subject is the plain one.
    expect(declaredTable(commentsPlan(), tableSubject(schemaWith(COMMENTS)), text)).toBeUndefined()
  })

  test('should match each of the tables one step scaffolds together', () => {
    const plan = commentsPlan((document) => {
      const column = { change: { kind: 'add' }, type: 'integer', nullable: false, unique: false, index: false }
      document.models.push({
        id: 'model.flag', change: { kind: 'add' }, name: 'Flag', table: 'flags', relationships: [], fillable: [],
        columns: [{ ...column, id: 'column.flag.id', name: 'id', primaryKey: true }, { ...column, id: 'column.flag.commentId', name: 'commentId', columnName: 'comment_id', references: { model: 'model.comment', column: 'id' } }],
      })
    })
    const flags = "export const flags = pgTable('flags', {\n  id: serial('id').primaryKey(),\n  commentId: integer('comment_id').notNull().references(() => comments.id),\n})\n"
    const text = schemaWith(`${COMMENTS}\n${flags}`)

    expect(declaredTable(plan, tableSubject(text), text)).toBe('model.comment')
    expect(declaredTable(plan, tableSubject(text, 'flags'), text)).toBe('model.flag')
    expect(declaredTable(plan, tableSubject(text, 'flags'), text.replace("integer('comment_id').notNull()", "integer('comment_id')"))).toBeUndefined()
  })

  test('should not match a table of another module', () => {
    const text = schemaWith(COMMENTS)
    const subject = tableSubject(text)

    expect(declaredTable(commentsPlan(), { ...subject, table: { ...subject.table, module: 'billing' } }, text)).toBeUndefined()
  })

  test('should not match a model the plan alters, or a column it does not add', () => {
    expect(tableOf(COMMENTS, commentsPlan((plan) => {
      plan.models[1].change = { kind: 'alter' }
    }))).toBeUndefined()
    expect(tableOf(COMMENTS, commentsPlan((plan) => {
      plan.models[1].columns[1].change = { kind: 'existing' }
    }))).toBeUndefined()
  })
})

describe('applyPlanDeclarations', () => {
  const MODEL = `import { defineModel } from '@guren/core'
import { comments } from '@/db/schema'

export class Comment extends defineModel(comments) {}
`
  const fileFact = (path: string, code: ChangeFact['code'] = 'file-added'): ChangeFact => ({ code, lane: 'medium', files: [path], evidence: 'path', message: `${path} added` })
  const scaffolded = (path: string): string => planDeclaredFiles(commentsPlan()).get(path)!.contents
  const only = (plan = commentsPlan()): OpenPlan[] => [{ file: PLAN_FILE, plan }]

  async function judge(plans: OpenPlan[], path: string, content: string, code?: ChangeFact['code']): Promise<ChangeFact> {
    const fact = fileFact(path, code)
    const [result] = await applyPlanDeclarations([fact], new Map([[fact, { kind: 'file', path }]]), plans, async (asked) => (asked === path ? content : null))
    return result!
  }

  test('should lower an added file the plan owns and name the declaration', async () => {
    expect(await judge(only(), 'app/Models/Comment.ts', MODEL)).toEqual({ ...fileFact('app/Models/Comment.ts'), lane: 'low', declaredBy: `${PLAN_FILE}#model.comment` })
  })

  test.each<[string, string]>([
    ['exports another name', MODEL.replace('class Comment', 'class Note')],
    ['re-exports the name from elsewhere', "export { Comment } from '../elsewhere'\n"],
    ['does not parse', 'export class Comment {'],
  ])('should keep a file at the planned path that %s', async (_why, content) => {
    expect((await judge(only(), 'app/Models/Comment.ts', content)).lane).toBe('medium')
  })

  test('should keep a file no plan names', async () => {
    expect((await judge(only(), 'app/Models/Note.ts', 'export class Note {}\n')).lane).toBe('medium')
  })

  test('should lower the provider the scaffold writes, and keep one that does anything more at boot', async () => {
    const path = 'app/Providers/CommentPolicyProvider.ts'
    const provider = scaffolded(path)
    const more = provider.replace(/(\n  (?:async )?boot\(\)[^{]*\{)/, "$1\n    this.container.make('gate').before(() => true)")

    expect(more).not.toBe(provider)
    expect((await judge(only(), path, provider)).lane).toBe('low')
    expect((await judge(only(), path, more)).lane).toBe('medium')
  })

  test('should lower a policy with exactly the planned abilities, and keep one with any other', async () => {
    const path = 'app/Policies/CommentPolicy.ts'
    const policy = scaffolded(path)
    const before = policy.replace(/\n\}\n?$/, '\n\n  before() {\n    return true\n  }\n}\n')

    expect(before).not.toBe(policy)
    expect((await judge(only(), path, policy, 'policy-added')).lane).toBe('low')
    expect((await judge(only(), path, before, 'policy-added')).lane).toBe('medium')
  })

  test('should keep a definePolicy() policy, which holds keys its abilities leave out, and a class exported under an alias', async () => {
    const path = 'app/Policies/CommentPolicy.ts'
    const defined = "import { definePolicy } from '@guren/core'\n\nexport const CommentPolicy = definePolicy({ before: () => true, delete: () => false })\n"
    const aliased = `${scaffolded(path).replace('export class CommentPolicy', 'export default class Foo')}\nconst x = {}\nexport { x as CommentPolicy }\n`

    expect((await judge(only(), path, defined, 'policy-added')).lane).toBe('medium')
    expect((await judge(only(), path, aliased, 'policy-added')).lane).toBe('medium')
  })

  test.each<[string, (policy: string) => string]>([
    ['a statement beside the class', (policy) => `${policy}\n;(CommentPolicy.prototype as any).before = () => true\n`],
    ['a static block', (policy) => policy.replace('extends Policy {', 'extends Policy {\n  static {\n    Object.assign(CommentPolicy.prototype, {})\n  }\n')],
    ['an import run for its effects', (policy) => `import './register'\n${policy}`],
  ])('should keep a policy file holding %s', async (_why, edit) => {
    const path = 'app/Policies/CommentPolicy.ts'
    const changed = edit(scaffolded(path))

    expect(changed).not.toBe(scaffolded(path))
    expect((await judge(only(), path, changed, 'policy-added')).lane).toBe('medium')
  })

  test("should keep a controller extending the application's own base class, whose members are not read", async () => {
    const path = 'app/Http/Controllers/CommentController.ts'
    const local = scaffolded(path).replace("import { Controller, HttpException } from '@guren/core'", "import { HttpException } from '@guren/core'\nimport { Controller } from './Controller'")

    expect(local).not.toBe(scaffolded(path))
    expect((await judge(only(), path, local)).lane).toBe('medium')
  })

  test('should keep a policy the file exports as default, which the provider imports by name', async () => {
    const path = 'app/Policies/CommentPolicy.ts'

    expect((await judge(only(), path, scaffolded(path).replace('export class CommentPolicy', 'export default class CommentPolicy'), 'policy-added')).lane).toBe('medium')
  })

  test('should keep a controller whose exported name is another class', async () => {
    const path = 'app/Http/Controllers/CommentController.ts'
    const aliased = `${scaffolded(path).replace('export default class CommentController', 'class CommentController')}\nclass Other extends Controller {\n  purgeAll() {}\n}\nexport { Other as CommentController, Other as default }\n`

    expect((await judge(only(), path, aliased)).lane).toBe('medium')
  })

  test('should lower a controller holding only planned actions, and keep one with another member', async () => {
    const path = 'app/Http/Controllers/CommentController.ts'
    const controller = scaffolded(path)
    const extra = controller.replace(/\n\}\n?$/, '\n\n  async purgeAll() {\n    return null\n  }\n}\n')
    const constructed = controller.replace(/(class CommentController extends [^{]+\{)/, '$1\n  constructor() {\n    super()\n  }\n')

    expect(extra).not.toBe(controller)
    expect(constructed).not.toBe(controller)
    expect((await judge(only(), path, controller)).lane).toBe('low')
    expect((await judge(only(), path, extra)).lane).toBe('medium')
    expect((await judge(only(), path, constructed)).lane).toBe('medium')
  })

  test('should keep what a second open plan also claims, even where only one matches in full', async () => {
    const other = commentsPlan((plan) => {
      plan.validators[0].name = 'CommentRatingSchema'
    })
    const plans = [...only(), { file: 'docs/plans/ratings/plan.json', plan: other }]

    expect((await judge(plans, 'app/Models/Comment.ts', MODEL)).lane).toBe('medium')
    expect((await judge(plans, 'app/Http/Validators/CommentValidator.ts', scaffolded('app/Http/Validators/CommentValidator.ts'))).lane).toBe('medium')
  })

  test('should keep a file a second open plan names, though its own scaffold writes nothing there', async () => {
    const path = 'app/Http/Controllers/CommentController.ts'
    const other = commentsPlan((plan) => {
      plan.controllers[0].change = { kind: 'existing' }
      for (const action of plan.controllers[0].actions) action.change = { kind: 'existing' }
    })

    expect(planDeclaredFiles(other).has(path)).toBe(false)
    expect((await judge([...only(), { file: 'docs/plans/moderation/plan.json', plan: other }], path, scaffolded(path))).lane).toBe('medium')
  })

  test('should keep a table a second open plan claims with other columns', async () => {
    const text = schemaWith(COMMENTS)
    const table: ChangeFact = { code: 'schema-changed', lane: 'medium', target: 'comments', files: ['db/schema.ts'], evidence: 'static', message: 'table comments added (4 columns)' }
    const subjects = new Map([[table, tableSubject(text)]])
    const other = commentsPlan((plan) => {
      plan.models[1].columns.push({ ...plan.models[1].columns[1], id: 'column.comment.rating', name: 'rating' })
    })

    expect((await applyPlanDeclarations([table], subjects, only(), async () => text))[0]).toEqual({ ...table, lane: 'low', declaredBy: `${PLAN_FILE}#model.comment` })
    expect((await applyPlanDeclarations([table], subjects, [...only(), { file: 'docs/plans/ratings/plan.json', plan: other }], async () => text))[0]).toBe(table)
  })

  test("should account for a declared table's own residue, and keep it beside a table no plan declares", async () => {
    const text = schemaWith(COMMENTS)
    const table: ChangeFact = { code: 'schema-changed', lane: 'medium', target: 'comments', files: ['db/schema.ts'], evidence: 'static', message: 'table comments added (4 columns)' }
    const residue: ChangeFact = { code: 'source-edited', lane: 'medium', target: 'comments', files: ['db/schema.ts'], evidence: 'static', message: 'db/schema.ts: table comments holds code' }
    const subjects = new Map<ChangeFact, DeclarationSubject>([[table, tableSubject(text)], [residue, { kind: 'table-residue', file: 'db/schema.ts', identifier: 'comments' }]])
    const edited = schemaWith(COMMENTS.replace("index('comments_post_id_index')", "index('comments_body_index')"))

    expect(await applyPlanDeclarations([table, residue], subjects, only(), async () => text)).toEqual([{ ...table, lane: 'low', declaredBy: `${PLAN_FILE}#model.comment` }])
    expect(await applyPlanDeclarations([table, residue], subjects, only(), async () => edited)).toEqual([table, residue])
  })
})

/** The fixture run of `@guren/orm`: the comments plan's tables and a `tags` model beside them, per dialect. */
const CREATION = join(import.meta.dir, '../../orm/tests/fixtures/drizzle-kit-migrations/creation')

/** The comments plan with the `tags` model the creation fixtures were generated from. */
function tagsPlan(edit?: (document: Record<string, any>) => void): PlanDraft {
  return commentsPlan((document) => {
    const column = (id: string, name: string, type: string, extra: Record<string, unknown> = {}) => ({ id, name, change: { kind: 'add' }, type, nullable: false, unique: false, index: false, ...extra })
    document.models.push({
      id: 'model.tag', change: { kind: 'add' }, name: 'Tag', table: 'tags', relationships: [], fillable: ['slug'],
      columns: [
        column('column.tag.id', 'id', 'integer', { primaryKey: true }),
        column('column.tag.slug', 'slug', 'string', { unique: true }),
        column('column.tag.label', 'label', 'string', { default: "'untitled'" }),
        column('column.tag.weight', 'weight', 'decimal', { precision: 8, scale: 2, nullable: true }),
        column('column.tag.active', 'active', 'boolean', { default: 'false' }),
        column('column.tag.meta', 'meta', 'json', { nullable: true }),
        column('column.tag.ref', 'ref', 'uuid', { nullable: true, index: true }),
        column('column.tag.seenOn', 'seenOn', 'date', { nullable: true, columnName: 'seen_on' }),
        column('column.tag.postId', 'postId', 'integer', { nullable: true, references: { model: 'model.post', column: 'id', onDelete: 'set null' } }),
        column('column.tag.createdAt', 'createdAt', 'datetime', { default: 'now()' }),
      ],
      indexes: [{ columns: ['label', 'weight'], unique: false }],
    })
    document.tasks[0].covers.push('model.tag')
    edit?.(document)
  })
}

describe('declaredMigration', () => {
  /** The fixture run of `dialect` as a migrations folder at the head, with `over` replacing a file's content. */
  function migration(dialect: string, over: Record<string, string | null> = {}) {
    const root = join(CREATION, dialect)
    const [base, head] = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
    const subject: Extract<DeclarationSubject, { kind: 'migration' }> = { kind: 'migration', dir: `drizzle/${head}`, files: [`drizzle/${head}/migration.sql`, `drizzle/${head}/snapshot.json`], previous: `drizzle/${base}` }
    const readHead = async (path: string): Promise<string | null> => {
      if (path in over) return over[path]!
      if (path === 'db/schema.ts') return readFileSync(join(root, 'schema.ts.txt'), 'utf8')
      const [folder, file] = path.replace('drizzle/', '').split('/')
      try {
        return readFileSync(join(root, folder!, file!), 'utf8')
      } catch {
        return null
      }
    }
    const schema = parseSchemaSource(readFileSync(join(root, 'schema.ts.txt'), 'utf8'), 'db/schema.ts', null)!
    return { subject, readHead, schema, sql: `drizzle/${head}/migration.sql`, snapshot: `drizzle/${head}/snapshot.json`, text: readFileSync(join(root, head!, 'migration.sql'), 'utf8') }
  }
  const DIALECT: Record<string, MigrationDialect> = { pg: 'postgres', mysql: 'mysql', sqlite: 'sqlite' }
  const open = (plan = tagsPlan()): OpenPlan[] => [{ file: PLAN_FILE, plan }]

  test.each(['pg', 'mysql', 'sqlite'])('should declare the %s migration drizzle-kit writes for the tables the plan adds', async (dialect) => {
    const { subject, readHead } = migration(dialect)

    expect(await declaredMigration(subject, open(), readHead)).toBe(`${PLAN_FILE}#model.comment,model.tag`)
  })

  test.each<[string, (sql: string, quote: string, dialect: string) => string]>([
    ['a statement about another table', (sql, q) => `${sql};\nCREATE INDEX ${q}posts_id_index${q} ON ${q}posts${q} (${q}id${q});`],
    ['a column the plan does not add', (sql, q) => sql.replace(`${q}body${q} text NOT NULL,`, `${q}body${q} text NOT NULL,\n\t${q}secret${q} text,`)],
    ['a planned column missing', (sql) => sql.replace(/\n\t.body. text NOT NULL,/, '')],
    ['a planned NOT NULL missing', (sql, q) => sql.replace(`${q}body${q} text NOT NULL`, `${q}body${q} text`)],
    ['a unique the plan does not state', (sql, q) => sql.replace(`${q}body${q} text NOT NULL`, `${q}body${q} text NOT NULL UNIQUE`)],
    ['a planned unique missing', (sql, q, dialect) => (dialect === 'mysql' ? sql.replace(/,\n\tCONSTRAINT `slug_unique` UNIQUE INDEX\(`slug`\)/, '') : sql.replace(`${q}slug${q} text NOT NULL UNIQUE`, `${q}slug${q} text NOT NULL`))],
    ['another default', (sql) => sql.replace("'untitled'", "'other'")],
    ['a foreign key deleting otherwise', (sql) => sql.replace('ON DELETE CASCADE', 'ON DELETE RESTRICT')],
    ['an index the plan does not plan', (sql, q) => sql.replace(`(${q}post_id${q});`, `(${q}body${q});`)],
    ['a planned index missing', (sql) => sql.split('--> statement-breakpoint').filter((piece) => !piece.includes('CREATE INDEX')).join('--> statement-breakpoint')],
    ['a planned index stated twice', (sql, q) => `${sql};\nCREATE INDEX ${q}tags_ref_again${q} ON ${q}tags${q} (${q}ref${q});`],
    ['another column type', (sql, q) => sql.replace(`${q}body${q} text NOT NULL`, `${q}body${q} integer NOT NULL`)],
    ['a key the database does not number', (sql, _q, dialect) => (dialect === 'pg' ? sql.replaceAll('"id" serial PRIMARY KEY', '"id" integer PRIMARY KEY') : sql.replaceAll(' AUTO_INCREMENT', '').replaceAll(' AUTOINCREMENT', ''))],
    ["a date where the plan's now() is a timestamp", (sql, _q, dialect) => ({
      pg: () => sql.replace('"created_at" timestamp with time zone DEFAULT now()', '"created_at" timestamp with time zone DEFAULT CURRENT_DATE'),
      mysql: () => sql.replace('`created_at` timestamp NOT NULL DEFAULT (CURRENT_TIMESTAMP)', '`created_at` timestamp NOT NULL DEFAULT (CURRENT_DATE)'),
      sqlite: () => sql.replace('`created_at` integer DEFAULT (unixepoch())', '`created_at` integer DEFAULT CURRENT_DATE'),
    })[dialect]!()],
    ['an index ahead of its table', (sql) => {
      const pieces = sql.split('--> statement-breakpoint')
      const [index] = pieces.splice(pieces.findIndex((piece) => piece.includes('tags_ref_index')), 1)
      pieces.splice(1, 0, index!)
      return pieces.join('--> statement-breakpoint')
    }],
  ])('should declare nothing for a migration with %s', async (_label, edit) => {
    for (const dialect of ['pg', 'mysql', 'sqlite']) {
      const quote = dialect === 'pg' ? '"' : '`'
      const { subject, sql, schema, text } = migration(dialect)
      const edited = edit(text, quote, dialect)

      expect(edited).not.toBe(text)
      expect(await declaredMigration(subject, open(), migration(dialect, { [sql]: edited }).readHead)).toBeUndefined()
      // The plan rule alone, with no snapshot to disagree with the edit.
      expect(planCreatesStatements(tagsPlan(), readCreationStatements(text, DIALECT[dialect]!)!, schema, schema[0]!.dialect)).toEqual(['model.comment', 'model.tag'])
      const statements = readCreationStatements(edited, DIALECT[dialect]!)
      expect(statements && planCreatesStatements(tagsPlan(), statements, schema, schema[0]!.dialect)).toBeUndefined()
    }
  })

  test.each<[string, string]>([
    ['pg', 'CREATE TABLE "members" (\n\t"tenant_id" integer,\n\t"item_id" integer,\n\tCONSTRAINT "members_pkey" PRIMARY KEY("tenant_id","item_id")\n);\n'],
    ['mysql', 'CREATE TABLE `members` (\n\t`tenant_id` int NOT NULL,\n\t`item_id` int NOT NULL,\n\tCONSTRAINT PRIMARY KEY(`tenant_id`,`item_id`)\n);\n'],
    ['sqlite', 'CREATE TABLE `members` (\n\t`tenant_id` integer NOT NULL,\n\t`item_id` integer NOT NULL,\n\tCONSTRAINT `members_pk` PRIMARY KEY(`tenant_id`, `item_id`)\n);\n'],
  ])('should hold a %s composite key in the order the scaffold writes it', (dialect, sql) => {
    const { schema } = migration(dialect)
    const plan = tagsPlan((document) => {
      const column = (id: string, name: string, columnName: string) => ({ id, name, columnName, change: { kind: 'add' }, type: 'integer', nullable: false, unique: false, index: false, primaryKey: true })
      document.models.push({ id: 'model.member', change: { kind: 'add' }, name: 'Member', table: 'members', relationships: [], fillable: [], indexes: [], columns: [column('column.member.tenantId', 'tenantId', 'tenant_id'), column('column.member.itemId', 'itemId', 'item_id')] })
      document.tasks[0].covers.push('model.member')
    })
    const reversed = sql.replace(/PRIMARY KEY\((.)tenant_id(.),( ?)(.)item_id(.)\)/, 'PRIMARY KEY($1item_id$2,$3$4tenant_id$5)')

    expect(reversed).not.toBe(sql)
    expect(planCreatesStatements(plan, readCreationStatements(sql, DIALECT[dialect]!)!, schema, schema[0]!.dialect)).toEqual(['model.member'])
    expect(planCreatesStatements(plan, readCreationStatements(reversed, DIALECT[dialect]!)!, schema, schema[0]!.dialect)).toBeUndefined()
  })

  test('should declare nothing behind a separator inside a comment, which the migrator runs as its own statement', async () => {
    for (const dialect of ['pg', 'mysql', 'sqlite']) {
      const { subject, sql, text } = migration(dialect)

      expect(await declaredMigration(subject, open(), migration(dialect, { [sql]: `${text}\n-- x --> statement-breakpoint DROP TABLE users;\n` }).readHead)).toBeUndefined()
    }
  })

  test('should declare nothing when the folder holds another file, or its snapshot is missing or misstates the SQL', async () => {
    const { subject, readHead, snapshot } = migration('pg')
    const forged = JSON.parse((await readHead(snapshot))!)
    forged.ddl.find((entry: Record<string, unknown>) => entry.entityType === 'columns' && entry.table === 'tags' && entry.name === 'slug').type = 'varchar(1)'

    expect(await declaredMigration({ ...subject, files: [...subject.files, `${subject.dir}/notes.sql`] }, open(), readHead)).toBeUndefined()
    expect(await declaredMigration(subject, open(), migration('pg', { [snapshot]: JSON.stringify(forged) }).readHead)).toBeUndefined()
    expect(await declaredMigration(subject, open(), migration('pg', { [`${subject.previous}/snapshot.json`]: null }).readHead)).toBeUndefined()
    expect(await declaredMigration({ ...subject, files: [subject.files[0]!] }, open(), migration('pg', { [snapshot]: null }).readHead)).toBeUndefined()
  })

  test('should declare nothing for a table a second open plan claims, or one the plan adds in a module', async () => {
    const { subject, readHead } = migration('pg')
    const second = tagsPlan((document) => {
      document.models = document.models.filter((model: { id: string }) => model.id !== 'model.comment')
    })
    const inModule = tagsPlan((document) => {
      document.models.find((model: { id: string }) => model.id === 'model.tag').module = 'blog'
    })

    expect(await declaredMigration(subject, [...open(), { file: 'docs/plans/tags/plan.json', plan: second }], readHead)).toBeUndefined()
    expect(await declaredMigration(subject, open(inModule), readHead)).toBeUndefined()
    expect(await declaredMigration(subject, open(commentsPlan()), readHead)).toBeUndefined()
  })
})

/** Real records of the fixture app: `scaffold` after the comments scaffold step, `mount` after its `--mount`. */
const ROUTES_FIXTURE = join(import.meta.dir, 'fixtures/change-routes')
const ROUTE_RECORDS = JSON.parse(readFileSync(join(ROUTES_FIXTURE, 'records.json'), 'utf8')) as Record<'scaffold' | 'mount', { routes: RouteSecurityRecord[] }>
const [STORE, DESTROY, HOME] = ROUTE_RECORDS.mount.routes as [RouteSecurityRecord, RouteSecurityRecord, RouteSecurityRecord]
const AUTH = STORE.middleware[0]!
const POST_MODEL = "import { defineModel } from '@guren/core'\nimport { posts } from '@/db/schema'\n\nexport class Post extends defineModel(posts) {}\n"

describe('declaredRoute', () => {
  const only = (plan = commentsPlan()): OpenPlan[] => [{ file: PLAN_FILE, plan }]
  const routes = [STORE, DESTROY, HOME]
  const CONTROLLER = readFileSync(join(ROUTES_FIXTURE, 'CommentController.ts.txt'), 'utf8')
  const CONTROLLER_PATH = 'app/Http/Controllers/CommentController.ts'
  /** The head's routes, those the change adds being the mount's two, and the scaffolded controller. */
  const declare = (route: RouteSecurityRecord, headRoutes: RouteSecurityRecord[] = routes, plans = only(), options: { added?: RouteSecurityRecord[]; controller?: string } = {}) =>
    declaredRoute(route, { routes: headRoutes, added: options.added ?? [STORE, DESTROY] }, plans, async (path) => (path === CONTROLLER_PATH ? options.controller ?? CONTROLLER : null))

  test('should declare each route the mounted scaffold registers, by its plan element', async () => {
    expect(await declare(STORE)).toBe(`${PLAN_FILE}#route.comments.store`)
    expect(await declare(DESTROY)).toBe(`${PLAN_FILE}#route.comments.destroy`)
  })

  test.each<[string, (route: RouteSecurityRecord) => RouteSecurityRecord]>([
    ['another path', (route) => ({ ...route, path: '/comments' })],
    ['another method', (route) => ({ ...route, method: 'PUT' })],
    ['no name', ({ name: _name, ...route }) => route],
    ['a module', (route) => ({ ...route, module: 'billing' })],
    ['an action in another file', (route) => ({ ...route, action: route.action!.replace('Controllers/', 'Controllers/Admin/') })],
    ['another action', (route) => ({ ...route, action: route.action!.replace('.destroy', '.store') })],
    ['an inline handler', ({ action: _action, ...route }) => route],
    ['no middleware', (route) => ({ ...route, middleware: [] })],
    ['an inline middleware beside it', (route) => ({ ...route, middleware: [...route.middleware, { kind: 'inline', name: null, capabilities: {} }] })],
    ['an inline middleware named `auth` in its place', (route) => ({ ...route, middleware: [{ ...AUTH, kind: 'inline' }] })],
    ['an `auth` that does not require a user', (route) => ({ ...route, middleware: [{ ...AUTH, capabilities: {} }] })],
    ['an `auth` nothing registers', (route) => ({ ...route, middleware: [{ ...AUTH, unresolved: true }] })],
    ['another binding', (route) => ({ ...route, bindings: { id: 'app/Models/Post.ts#Post' } })],
    ['a binding read by name alone', (route) => ({ ...route, bindings: { id: 'Comment' } })],
    ['a binding of a same-named class in a module', (route) => ({ ...route, bindings: { id: 'modules/archive/app/Models/Comment.ts#Comment' } })],
    ['no binding', ({ bindings: _bindings, ...route }) => route],
    ['an agent tool', (route) => ({ ...route, agent: { toolName: 'comments_destroy' } })],
    ['a body contract', (route) => ({ ...route, contracts: STORE.contracts })],
    ['no authorize() call', (route) => ({ ...route, handler: { authenticates: false, authorizes: [], validates: [] } })],
    ['an authorize() call for another ability', (route) => ({ ...route, handler: { authenticates: false, authorizes: [{ member: 'authorize', ability: 'update', subject: '[Comment, comment]', unconditional: true }], validates: [] } })],
    ["an authorize() call of another model's policy", (route) => ({ ...route, handler: { authenticates: false, authorizes: [{ member: 'authorize', ability: 'delete', subject: '[Post, post]', unconditional: true }], validates: [] } })],
    ['an authorize() call of a model whose name starts the same', (route) => ({ ...route, handler: { authenticates: false, authorizes: [{ member: 'authorize', ability: 'delete', subject: '[CommentDraft, draft]', unconditional: true }], validates: [] } })],
    ['the bare class where every route binds the record', (route) => ({ ...route, handler: { authenticates: false, authorizes: [{ member: 'authorize', ability: 'delete', subject: 'Comment', unconditional: true }], validates: [] } })],
    ['the planned authorize() call under a condition', (route) => ({ ...route, handler: { authenticates: false, authorizes: [{ member: 'authorize', ability: 'delete', subject: '[Comment, comment]', classes: ['app/Models/Comment.ts#Comment'] }], validates: [] } })],
    ['a subject that only starts as the tuple', (route) => ({ ...route, handler: { authenticates: false, authorizes: [{ member: 'authorize', ability: 'delete', subject: '[Comment, comment][0] && Post', unconditional: true }], validates: [] } })],
    ['an unread body', (route) => ({ ...route, handler: { unread: 'not found' } })],
  ])('should not declare a route with %s', async (_why, edit) => {
    const route = edit(DESTROY)
    expect(await declare(route, [STORE, route, HOME], only(), { added: [STORE, route] })).toBeUndefined()
  })

  test.each<[string, (route: RouteSecurityRecord) => RouteSecurityRecord]>([
    ['no body contract', (route) => ({ ...route, contracts: {} })],
    ['a contract of another export', (route) => ({ ...route, contracts: { body: { ...route.contracts.body!, exports: ['app/Http/Validators/CommentValidator.ts#OtherSchema'] } } })],
    ['a params contract the plan does not state', (route) => ({ ...route, contracts: { ...route.contracts, params: route.contracts.body! } })],
    ["the export from a file that is no plan model's validator file", (route) => ({ ...route, contracts: { body: { ...route.contracts.body!, exports: ['app/Http/Validators/Loose.ts#CommentPayloadSchema'] } } })],
    ['a schema with none of the planned keys', (route) => ({ ...route, contracts: { body: { ...route.contracts.body!, schema: { type: 'object', properties: {} } } } })],
    ['a schema leaving a planned key optional', (route) => ({ ...route, contracts: { body: { ...route.contracts.body!, schema: { ...(route.contracts.body!.schema as object), required: [] } } } })],
    ['a schema that is not rendered', (route) => ({ ...route, contracts: { body: { ...route.contracts.body!, schema: { unreadable: 'a transform' } } } })],
    ['a planned key without its bounds', (route) => ({ ...route, contracts: { body: { ...route.contracts.body!, schema: { ...(route.contracts.body!.schema as object), properties: { body: { type: 'string' } } } } } })],
    ['a planned key of another type', (route) => ({ ...route, contracts: { body: { ...route.contracts.body!, schema: { ...(route.contracts.body!.schema as object), properties: { body: { type: 'number' } } } } } })],
  ])('should not declare a store route with %s', async (_why, edit) => {
    const route = edit(STORE)
    expect(await declare(route, [route, DESTROY, HOME], only(), { added: [route, DESTROY] })).toBeUndefined()
  })

  test.each<[string, string]>([
    ['imports another model under the planned name', CONTROLLER.replace("import { Comment } from '../../Models/Comment.js'", "import { Post as Comment } from '../../Models/Post.js'")],
    ['imports the name from another file', CONTROLLER.replace("from '../../Models/Comment.js'", "from '../../Models/Legacy.js'")],
    ['binds the name again inside an action', CONTROLLER.replace('    await this.authorize(', '    const Comment = Post\n    await this.authorize(')],
    ['imports the name as a type only', CONTROLLER.replace("import { Comment } from", "import type { Comment } from")],
    ['does not await the call', CONTROLLER.replace('    await this.authorize(', '    void this.authorize(')],
    ['makes the call under a condition', CONTROLLER.replace("    await this.authorize('delete', [Comment, comment])", "    if (comment) await this.authorize('delete', [Comment, comment])")],
  ])('should not declare a route whose controller %s, since the subject is read as written', async (_why, controller) => {
    expect(controller).not.toBe(CONTROLLER)
    expect(await declare(DESTROY, routes, only(), { controller })).toBeUndefined()
  })

  test('should not declare a route registered ahead of one whose requests it answers', async () => {
    // `--mount` calls the scaffold's registrar first, so DELETE /comments/:id answers DELETE /comments/archived too.
    const archived: RouteSecurityRecord = { ...HOME, method: 'DELETE', path: '/comments/archived', name: 'comments.archived' }
    expect(await declare(DESTROY, [STORE, DESTROY, archived, HOME])).toBeUndefined()
    expect(await declare(DESTROY, [archived, STORE, DESTROY, HOME])).toBe(`${PLAN_FILE}#route.comments.destroy`)
    expect(await declare(DESTROY, [STORE, DESTROY, { ...archived, module: 'billing' }, HOME])).toBeUndefined()
    // A route the same change adds takes no request from anyone: the plan's own literal ahead of its parameter route.
    expect(await declare(DESTROY, [STORE, DESTROY, archived, HOME], only(), { added: [STORE, DESTROY, archived] })).toBe(`${PLAN_FILE}#route.comments.destroy`)
  })

  test.each<[string, string, string]>([
    ['an `ALL` route of the same path', 'ALL', '/comments/:id'],
    ['a route a parameter of whose path stands where the added one has a literal', 'DELETE', '/:resource/:id'],
    ['a route a literal of whose path stands where the added one has a parameter', 'DELETE', '/:resource/archived'],
    ['an `ALL` route under a wildcard over its path', 'ALL', '/comments/*'],
    ['a route whose segment ends in a wildcard, which hono reads across `/`', 'DELETE', '/comments*'],
  ])('should not declare a route registered ahead of %s, which some request matches too', async (_why, method, path) => {
    const later: RouteSecurityRecord = { ...HOME, method, path, name: 'later' }
    expect(await declare(DESTROY, [STORE, DESTROY, later, HOME])).toBeUndefined()
  })

  test('should declare a route ahead of ones no request of it could match', async () => {
    const later = (method: string, path: string): RouteSecurityRecord => ({ ...HOME, method, path, name: `${method} ${path}` })
    expect(await declare(DESTROY, [STORE, DESTROY, later('DELETE', '/posts/:id'), later('DELETE', '/comments/:id/likes'), later('GET', '/comments/:id'), later('ALL', '/api/*'), HOME])).toBe(`${PLAN_FILE}#route.comments.destroy`)
  })

  test('should take the bare model class where the plan binds no record, as the scaffold writes it, or the record once the action loads it', async () => {
    const unbound = commentsPlan((plan) => {
      plan.routes[1].bind = []
    })
    const { bindings: _bindings, ...rest } = DESTROY
    const asked = (subject: string): RouteSecurityRecord => ({ ...rest, handler: { authenticates: false, authorizes: [{ member: 'authorize', ability: 'delete', subject, unconditional: true }], validates: [] } })
    const bare = asked('Comment')
    expect(await declare(bare, [STORE, bare, HOME], only(unbound), { added: [STORE, bare] })).toBe(`${PLAN_FILE}#route.comments.destroy`)
    const record = asked('[Comment, comment]')
    expect(await declare(record, [STORE, record, HOME], only(unbound), { added: [STORE, record] })).toBe(`${PLAN_FILE}#route.comments.destroy`)
    const post = asked('Post')
    expect(await declare(post, [STORE, post, HOME], only(unbound), { added: [STORE, post] })).toBeUndefined()
  })

  test('should not declare a route whose name another registered route has, which the name map then points elsewhere', async () => {
    const old: RouteSecurityRecord = { ...HOME, method: 'GET', path: '/old', name: 'comments.destroy' }
    expect(await declare(DESTROY, [old, STORE, DESTROY, HOME])).toBeUndefined()
  })

  test('should not declare a route a second open plan names, or one the plan alters', async () => {
    expect(await declare(DESTROY, routes, [...only(), { file: 'docs/plans/moderation/plan.json', plan: commentsPlan() }])).toBeUndefined()
    expect(await declare(DESTROY, routes, only(commentsPlan((plan) => {
      plan.routes[1].change = { kind: 'alter' }
    })))).toBeUndefined()
  })

  test("should hold a planned key to the record's lookup column, and declare nothing on a record whose columns are unread", async () => {
    const bySlug = only(commentsPlan((plan) => {
      plan.routes[1].bind[0].key = 'slug'
    }))
    const column = (suffix: string, unread = false): RouteSecurityRecord => ({
      ...DESTROY,
      bindings: Object.fromEntries(Object.entries(DESTROY.bindings ?? {}).map(([parameter, value]) => [parameter, `${value}${suffix}`])),
      ...(unread ? { bindingLookups: 'unread' as const } : {}),
    })
    const declared = (record: RouteSecurityRecord, plans = bySlug) => declare(record, [STORE, record, HOME], plans, { added: [STORE, record] })

    expect(await declared(column('@slug'))).toBe(`${PLAN_FILE}#route.comments.destroy`)
    expect(await declared(column(''))).toBeUndefined()
    expect(await declared(column('@slug', true))).toBeUndefined()
    // Without a planned key the route matches only its primary-key binding, and never one the server did not say.
    expect(await declared(column(''), only())).toBe(`${PLAN_FILE}#route.comments.destroy`)
    expect(await declared(column('', true), only())).toBeUndefined()
  })

  test("should declare a route's agent tool only as the plan states it", async () => {
    const tool = { ...DESTROY, agent: { toolName: 'comments_destroy', readOnlyHint: false } }
    const withAgent = commentsPlan((plan) => {
      plan.routes[1].agent = { toolName: 'comments_destroy', readOnly: false }
    })
    const declareTool = (route: RouteSecurityRecord, plan = withAgent) => declare(route, [STORE, route, HOME], only(plan), { added: [STORE, route] })
    expect(await declareTool(tool)).toBe(`${PLAN_FILE}#route.comments.destroy`)
    expect(await declareTool({ ...tool, agent: { ...tool.agent, readOnlyHint: true } })).toBeUndefined()
    expect(await declareTool({ ...tool, agent: { ...tool.agent, approval: 'required' } })).toBeUndefined()
    expect(await declareTool(DESTROY)).toBeUndefined()
  })
})

describe('applyPlanDeclarations on a mount', () => {
  const ENTRY = 'routes/web.ts'
  const BASE = readFileSync(join(ROUTES_FIXTURE, 'web.base.ts.txt'), 'utf8')
  const HEAD = readFileSync(join(ROUTES_FIXTURE, 'web.head.ts.txt'), 'utf8')
  const only = (plan = commentsPlan()): OpenPlan[] => [{ file: PLAN_FILE, plan }]
  const routes = [STORE, DESTROY, HOME]

  /** The facts `judgeChangeLane()` gives the mount commit, each with its subject. */
  function mountFacts(added: RouteSecurityRecord[] = [STORE, DESTROY], extra: Array<[ChangeFact, DeclarationSubject]> = []): { facts: ChangeFact[]; subjects: Map<ChangeFact, DeclarationSubject> } {
    const subjects = new Map<ChangeFact, DeclarationSubject>()
    const entry: ChangeFact = { code: 'source-edited', lane: 'medium', files: [ENTRY], evidence: 'path', message: `${ENTRY} modified` }
    subjects.set(entry, { kind: 'routes-entry', path: ENTRY })
    for (const route of added) {
      // The head registers exactly what the facts name, so an edited record stands in for the original in both.
      subjects.set({ code: 'route-added', lane: 'medium', files: [ENTRY], evidence: 'registered', message: `${route.method} ${route.path}` }, { kind: 'route', change: 'add', route, routes: [...added, HOME], added })
    }
    for (const [fact, subject] of extra) subjects.set(fact, subject)
    return { facts: [...subjects.keys()], subjects }
  }
  const COMMENTS_ROUTES = readFileSync(join(ROUTES_FIXTURE, 'comments.ts.txt'), 'utf8')
  const CONTROLLER = readFileSync(join(ROUTES_FIXTURE, 'CommentController.ts.txt'), 'utf8')
  const read = (text: string, routesFile = COMMENTS_ROUTES) => async (path: string): Promise<string | null> => ({ [ENTRY]: text, 'routes/comments.ts': routesFile, 'app/Http/Controllers/CommentController.ts': CONTROLLER, 'app/Models/Post.ts': POST_MODEL } as Record<string, string>)[path] ?? null

  test('should drop the entry edit of exactly the mount, once each route it adds is declared', async () => {
    const { facts, subjects } = mountFacts()
    const result = await applyPlanDeclarations(facts, subjects, only(), read(HEAD), read(BASE))

    expect(result.map((fact) => [fact.code, fact.lane, fact.declaredBy])).toEqual([
      ['route-added', 'low', `${PLAN_FILE}#route.comments.store`],
      ['route-added', 'low', `${PLAN_FILE}#route.comments.destroy`],
    ])
  })

  test.each<[string, string]>([
    ['another line beside the mount', HEAD.replace("  router.get('/'", "  router.get('/admin', (c) => c.text('admin'))\n  router.get('/'")],
    ['the call without its import', HEAD.replace("import { registerCommentRoutes } from './comments.js'\n", "import { registerCommentRoutes } from './other.js'\n")],
    ['the call placed last', HEAD.replace('  registerCommentRoutes(router)\n\n', '').replace("name('home')\n", "name('home')\n  registerCommentRoutes(router)\n")],
  ])('should keep an entry edit holding %s', async (_why, head) => {
    const { facts, subjects } = mountFacts()
    const result = await applyPlanDeclarations(facts, subjects, only(), read(head), read(BASE))

    expect(result.filter((fact) => fact.code === 'source-edited')).toHaveLength(1)
  })

  test('should keep the entry edit when a route it adds is undeclared, one is missing, or another route changed', async () => {
    const undeclared = mountFacts([STORE, { ...DESTROY, middleware: [] }])
    expect((await applyPlanDeclarations(undeclared.facts, undeclared.subjects, only(), read(HEAD), read(BASE))).filter((fact) => fact.code === 'source-edited')).toHaveLength(1)
    const missing = mountFacts([STORE])
    expect((await applyPlanDeclarations(missing.facts, missing.subjects, only(), read(HEAD), read(BASE))).filter((fact) => fact.code === 'source-edited')).toHaveLength(1)
    const changed: ChangeFact = { code: 'route-changed', lane: 'medium', files: [ENTRY], evidence: 'registered', message: 'GET /' }
    const beside = mountFacts([STORE, DESTROY], [[changed, { kind: 'route', change: 'alter', route: HOME, base: HOME, routes, added: [STORE, DESTROY] }]])
    expect((await applyPlanDeclarations(beside.facts, beside.subjects, only(), read(HEAD), read(BASE))).filter((fact) => fact.code === 'source-edited')).toHaveLength(1)
  })

  test("should keep the entry edit when the mounted file's `auth` alias replaces one another route uses, unless the entry sets it after", async () => {
    const authed = { ...HOME, middleware: [AUTH] }
    const mount = (home: RouteSecurityRecord) => {
      const subjects = new Map<ChangeFact, DeclarationSubject>()
      subjects.set({ code: 'source-edited', lane: 'medium', files: [ENTRY], evidence: 'path', message: `${ENTRY} modified` }, { kind: 'routes-entry', path: ENTRY })
      for (const route of [STORE, DESTROY]) subjects.set({ code: 'route-added', lane: 'medium', files: [ENTRY], evidence: 'registered', message: route.path }, { kind: 'route', change: 'add', route, routes: [STORE, DESTROY, home], added: [STORE, DESTROY] })
      return { facts: [...subjects.keys()], subjects }
    }
    const kept = async (home: RouteSecurityRecord, base: string, head: string) => {
      const { facts, subjects } = mount(home)
      return (await applyPlanDeclarations(facts, subjects, only(), read(head), read(base))).filter((fact) => fact.code === 'source-edited').length
    }
    // An alias set before the entry registrar runs (a wrapper, a provider) is replaced by the file `--mount` calls first.
    expect(await kept(authed, BASE, HEAD)).toBe(1)
    const aliased = BASE.replace('export function registerWebRoutes(router: Router): void {\n', "export function registerWebRoutes(baseRouter: Router): void {\n  const router = baseRouter.aliasMiddleware('auth', requireAuthenticated({ redirectTo: '/login' }))\n")
    const composed = composeRouteRegistrarCall(aliased, ENTRY, 'registerCommentRoutes', "import { registerCommentRoutes } from './comments.js'")
    const mounted = composed.content ?? ''
    expect(mounted).toContain('registerCommentRoutes(baseRouter)')
    expect(await kept(authed, aliased, mounted)).toBe(0)
    expect(await kept(HOME, BASE, HEAD)).toBe(0)
    // A route running the alias through a group is replaced the same way.
    expect(await kept({ ...HOME, middleware: [{ kind: 'group', name: 'web', members: ['auth', 'verified'], capabilities: AUTH.capabilities }] }, BASE, HEAD)).toBe(1)
  })

  test.each<[string, string]>([
    ['inside a function it never calls', "  function strict(): void {\n    baseRouter.aliasMiddleware('auth', requireAuthenticated({ redirectTo: '/login' }))\n  }\n  const router = baseRouter\n"],
    ['under a condition', "  if (process.env.STRICT === '1') baseRouter.aliasMiddleware('auth', requireAuthenticated({ redirectTo: '/login' }))\n  const router = baseRouter\n"],
    ['on another router', "  new Router().aliasMiddleware('auth', requireAuthenticated({ redirectTo: '/login' }))\n  const router = baseRouter\n"],
  ])("should keep the entry edit when the entry's alias is set %s, which does not run after the mount's", async (_why, body) => {
    const subjects = new Map<ChangeFact, DeclarationSubject>()
    subjects.set({ code: 'source-edited', lane: 'medium', files: [ENTRY], evidence: 'path', message: `${ENTRY} modified` }, { kind: 'routes-entry', path: ENTRY })
    const authed = { ...HOME, middleware: [AUTH] }
    for (const route of [STORE, DESTROY]) subjects.set({ code: 'route-added', lane: 'medium', files: [ENTRY], evidence: 'registered', message: route.path }, { kind: 'route', change: 'add', route, routes: [STORE, DESTROY, authed], added: [STORE, DESTROY] })
    const base = BASE.replace('export function registerWebRoutes(router: Router): void {\n', `export function registerWebRoutes(baseRouter: Router): void {\n${body}`)
    const head = composeRouteRegistrarCall(base, ENTRY, 'registerCommentRoutes', "import { registerCommentRoutes } from './comments.js'").content ?? ''
    const result = await applyPlanDeclarations([...subjects.keys()], subjects, only(), read(head), read(base))
    expect(result.filter((fact) => fact.code === 'source-edited')).toHaveLength(1)
  })

  test('should keep the entry edit when one planned route is added twice in place of another', async () => {
    const twice = { ...STORE }
    const { facts, subjects } = mountFacts([STORE, twice])
    expect((await applyPlanDeclarations(facts, subjects, only(), read(HEAD), read(BASE))).filter((fact) => fact.code === 'source-edited')).toHaveLength(1)
  })

  test('should keep the entry edit when the mounted file is no longer what the scaffold wrote', async () => {
    // The file runs at mount: a router-wide binding it sets reaches routes whose records do not show it.
    const edited = COMMENTS_ROUTES.replace(/\n}\n$/, "\n  router.bind('account', async () => null)\n}\n")
    const { facts, subjects } = mountFacts()
    expect(edited).not.toBe(COMMENTS_ROUTES)
    expect((await applyPlanDeclarations(facts, subjects, only(), read(HEAD, edited), read(BASE))).filter((fact) => fact.code === 'source-edited')).toHaveLength(1)
  })

  test('should keep the entry edit with no route fact, which a change whose records were not compared has', async () => {
    const { facts, subjects } = mountFacts([])
    expect(await applyPlanDeclarations(facts, subjects, only(), read(HEAD), read(BASE))).toEqual(facts)
  })
})

describe('applyPlanDeclarations on a scaffolded routes file', () => {
  const PATH = 'routes/comments.ts'
  const COMMENTS_ROUTES = readFileSync(join(ROUTES_FIXTURE, 'comments.ts.txt'), 'utf8')
  const fact: ChangeFact = { code: 'file-added', lane: 'medium', files: [PATH], evidence: 'path', message: `${PATH} added` }
  const judge = async (routesFile: string, files: Record<string, string> = { 'app/Models/Post.ts': POST_MODEL }) => {
    const head: Record<string, string> = { [PATH]: routesFile, ...files }
    const [result] = await applyPlanDeclarations([fact], new Map([[fact, { kind: 'file', path: PATH }]]), [{ file: PLAN_FILE, plan: commentsPlan() }], async (path) => head[path] ?? null)
    return result!
  }

  test('should lower the file the scaffold wrote, binding the model the head declares', async () => {
    expect(await judge(COMMENTS_ROUTES)).toMatchObject({ lane: 'low', declaredBy: `${PLAN_FILE}#route.comments.store,route.comments.destroy` })
  })

  test('should keep it with a route more, or when the head keeps the bound model elsewhere', async () => {
    expect((await judge(COMMENTS_ROUTES.replace(/\n}\n$/, "\n  router.get('/comments', [CommentController, 'store'])\n}\n"))).lane).toBe('medium')
    expect((await judge(COMMENTS_ROUTES, {})).lane).toBe('medium')
    // The real scaffold finds the class there and binds it; a file without the binding is not what it wrote.
    const unbound = COMMENTS_ROUTES.replace(', bind: { postId: Post }', '').replace("import { Post } from '../app/Models/Post.js'\n", '')
    expect(unbound).not.toBe(COMMENTS_ROUTES)
    expect((await judge(unbound, { 'app/Models/Content/Post.ts': POST_MODEL })).lane).toBe('medium')
  })
})

describe('applyPlanDeclarations on a provider registration', () => {
  // Taken from a real run: the comments plan approved, then plan:scaffold on its scaffold step.
  const fixture = (name: string): string => readFileSync(join(import.meta.dir, 'fixtures/change-providers', `${name}.ts.txt`), 'utf8')
  const ENTRY = 'src/app.ts'
  const PROVIDER = 'app/Providers/CommentPolicyProvider.ts'
  const HEAD: Record<string, string> = { [ENTRY]: fixture('app.head'), [PROVIDER]: fixture('CommentPolicyProvider'), 'app/Policies/CommentPolicy.ts': fixture('CommentPolicy') }

  function entryFacts(names: Array<['providers' | 'config', string]> = [['providers', 'CommentPolicyProvider']]): { facts: ChangeFact[]; subjects: Map<ChangeFact, DeclarationSubject> } {
    const subjects = new Map<ChangeFact, DeclarationSubject>()
    for (const [list, name] of names) {
      subjects.set({ code: list === 'providers' ? 'provider-added' : 'config-added', lane: 'medium', target: name, files: [ENTRY], evidence: 'static', message: name }, { kind: 'app-entry', path: ENTRY, list, name })
    }
    return { facts: [...subjects.keys()], subjects }
  }
  const judge = (plans: OpenPlan[], head = HEAD, names?: Array<['providers' | 'config', string]>) => {
    const { facts, subjects } = entryFacts(names)
    return applyPlanDeclarations(facts, subjects, plans, async (path) => head[path] ?? null, async (path) => (path === ENTRY ? fixture('app.base') : null))
  }
  const lanes = (facts: ChangeFact[]) => facts.map((fact) => [fact.code, fact.lane, fact.declaredBy])

  test('should declare the provider a planned policy implies, registered as plan:scaffold registers it', async () => {
    expect(lanes(await judge([{ file: PLAN_FILE, plan: commentsPlan() }]))).toEqual([['provider-added', 'low', `${PLAN_FILE}#policy.comment`]])
  })

  test('should not declare a provider two open plans imply', async () => {
    const plans = [{ file: PLAN_FILE, plan: commentsPlan() }, { file: 'docs/plans/moderation/plan.json', plan: commentsPlan() }]
    expect(lanes(await judge(plans))).toEqual([['provider-added', 'medium', undefined]])
  })

  test('should not declare a provider registered beside an entry the scaffold does not write', async () => {
    const head = { ...HEAD, [ENTRY]: HEAD[ENTRY]!.replace('routes: registerWebRoutes,', 'routes: registerWebRoutes,\n  config: [queue],').replace("import { createApp }", "import queue from '../config/queue.js'\nimport { createApp }") }
    const result = await judge([{ file: PLAN_FILE, plan: commentsPlan() }], head, [['providers', 'CommentPolicyProvider'], ['config', 'queue']])
    expect(lanes(result)).toEqual([['provider-added', 'medium', undefined], ['config-added', 'medium', undefined]])
  })

  test('should not declare a provider imported from another module, or bound by the base where the scaffold would import it', async () => {
    const elsewhere = { ...HEAD, [ENTRY]: HEAD[ENTRY]!.replace("'../app/Providers/CommentPolicyProvider.js'", "'../app/Support/other.js'") }
    expect(lanes(await judge([{ file: PLAN_FILE, plan: commentsPlan() }], elsewhere))).toEqual([['provider-added', 'medium', undefined]])

    // The composer finds the scaffold's import line in the comment and adds none; the name is legacy.js's export.
    const base = fixture('app.base').replace("import { createApp } from '@guren/core'\n", "import { createApp } from '@guren/core'\nimport { CommentPolicyProvider } from '../app/Support/legacy.js'\n/*\nimport CommentPolicyProvider from '../app/Providers/CommentPolicyProvider.js'\n*/\nexport { CommentPolicyProvider }\n")
    const head: Record<string, string> = { ...HEAD, [ENTRY]: base.replace('providers: []', 'providers: [CommentPolicyProvider]') }
    const { facts, subjects } = entryFacts()
    const result = await applyPlanDeclarations(facts, subjects, [{ file: PLAN_FILE, plan: commentsPlan() }], async (path) => head[path] ?? null, async (path) => (path === ENTRY ? base : null))
    expect(lanes(result)).toEqual([['provider-added', 'medium', undefined]])
  })

  test('should declare a registration that reuses a default import of the provider the base already has', async () => {
    const base = fixture('app.base').replace("import { createApp } from '@guren/core'\n", "import { createApp } from '@guren/core'\nimport PolicyProvider from '../app/Providers/CommentPolicyProvider.js'\n")
    const head: Record<string, string> = { ...HEAD, [ENTRY]: base.replace('providers: []', 'providers: [PolicyProvider]') }
    const { facts, subjects } = entryFacts([['providers', 'PolicyProvider']])
    const result = await applyPlanDeclarations(facts, subjects, [{ file: PLAN_FILE, plan: commentsPlan() }], async (path) => head[path] ?? null, async (path) => (path === ENTRY ? base : null))
    expect(lanes(result)).toEqual([['provider-added', 'low', `${PLAN_FILE}#policy.comment`]])
  })

  test('should not declare a provider or policy a .js twin would run in place of', async () => {
    for (const twin of ['app/Providers/CommentPolicyProvider.js', 'app/Policies/CommentPolicy.js']) {
      const head = { ...HEAD, [twin]: 'export default class {}\n' }
      expect([twin, lanes(await judge([{ file: PLAN_FILE, plan: commentsPlan() }], head))]).toEqual([twin, [['provider-added', 'medium', undefined]]])
    }
  })

  test('should not declare a provider whose policy holds an ability the plan does not', async () => {
    const head = { ...HEAD, 'app/Policies/CommentPolicy.ts': HEAD['app/Policies/CommentPolicy.ts']!.replace(/\}\n$/u, '\n  update(_user: AuthUser | null): boolean {\n    return true\n  }\n}\n') }
    expect(head['app/Policies/CommentPolicy.ts']).toContain('update(')
    expect(lanes(await judge([{ file: PLAN_FILE, plan: commentsPlan() }], head))).toEqual([['provider-added', 'medium', undefined]])
  })
})

describe('applyPlanDeclarations on an entry a providers or config element declares', () => {
  const ENTRY = 'src/app.ts'
  const BASE = readFileSync(join(import.meta.dir, 'fixtures/change-providers/app.base.ts.txt'), 'utf8')
  const HEAD = BASE.replace("import { createApp } from '@guren/core'\n", "import { createApp } from '@guren/core'\nimport JobsProvider from '../app/Providers/JobsProvider.js'\nimport queue from '../config/queue.js'\n")
    .replace('providers: []', 'providers: [JobsProvider],\n  config: [queue]')
  const FILES: Record<string, string> = { 'app/Providers/JobsProvider.ts': 'export default class JobsProvider {}\n', 'config/queue.ts': 'export default {}\n' }
  const declaring = (edit?: (document: Record<string, any>) => void): PlanDraft => commentsPlan((document) => {
    document.planVersion = 2
    document.providers = [{ id: 'provider.jobs', change: { kind: 'add' }, className: 'JobsProvider', purpose: 'Registers the queue jobs' }]
    document.config = [{ id: 'config.queue', change: { kind: 'add' }, name: 'queue' }]
    edit?.(document)
  })
  const ENTRIES: Array<['providers' | 'config', string]> = [['providers', 'JobsProvider'], ['config', 'queue']]

  const judge = async (plans: OpenPlan[], options: { head?: string; files?: Record<string, string>; entries?: Array<['providers' | 'config', string]> } = {}) => {
    const subjects = new Map<ChangeFact, DeclarationSubject>()
    for (const [list, name] of options.entries ?? ENTRIES) {
      subjects.set({ code: list === 'providers' ? 'provider-added' : 'config-added', lane: 'medium', target: name, files: [ENTRY], evidence: 'static', message: name }, { kind: 'app-entry', path: ENTRY, list, name })
    }
    const head: Record<string, string> = { [ENTRY]: options.head ?? HEAD, ...(options.files ?? FILES) }
    const result = await applyPlanDeclarations([...subjects.keys()], subjects, plans, async (path) => head[path] ?? null, async (path) => (path === ENTRY ? BASE : null))
    return result.map((fact) => [fact.code, fact.lane, fact.declaredBy])
  }

  test('should declare each entry an added element names, bound to its conventional file', async () => {
    expect(await judge([{ file: PLAN_FILE, plan: declaring() }])).toEqual([
      ['provider-added', 'low', `${PLAN_FILE}#provider.jobs`],
      ['config-added', 'low', `${PLAN_FILE}#config.queue`],
    ])
    const aliased = HEAD.replace('import queue from', 'import queueConfig from').replace('config: [queue]', 'config: [queueConfig]')
    expect(await judge([{ file: PLAN_FILE, plan: declaring() }], { head: aliased, entries: [['providers', 'JobsProvider'], ['config', 'queueConfig']] }))
      .toEqual([['provider-added', 'low', `${PLAN_FILE}#provider.jobs`], ['config-added', 'low', `${PLAN_FILE}#config.queue`]])
  })

  test('should not declare an entry no added element names, or two open plans name', async () => {
    const existing = declaring((document) => {
      document.config[0].change = { kind: 'existing' }
    })
    expect(await judge([{ file: PLAN_FILE, plan: existing }])).toEqual([['provider-added', 'low', `${PLAN_FILE}#provider.jobs`], ['config-added', 'medium', undefined]])
    const twice = [{ file: PLAN_FILE, plan: declaring() }, { file: 'docs/plans/jobs/plan.json', plan: declaring() }]
    expect(await judge(twice)).toEqual([['provider-added', 'medium', undefined], ['config-added', 'medium', undefined]])
  })

  test('should declare one registration of a name, never a second in the same list or one the base held', async () => {
    const twice = HEAD.replace('config: [queue]', 'config: [queue, queue]')
    expect(await judge([{ file: PLAN_FILE, plan: declaring() }], { head: twice, entries: [['providers', 'JobsProvider'], ['config', 'queue'], ['config', 'queue']] }))
      .toEqual([['provider-added', 'low', `${PLAN_FILE}#provider.jobs`], ['config-added', 'medium', undefined], ['config-added', 'medium', undefined]])
  })

  test('should not declare an entry imported from another file, missing, or beside a twin that would answer its import', async () => {
    const elsewhere = HEAD.replace("'../config/queue.js'", "'../config/other.js'")
    expect(await judge([{ file: PLAN_FILE, plan: declaring() }], { head: elsewhere, files: { ...FILES, 'config/other.ts': 'export default {}\n' } }))
      .toEqual([['provider-added', 'low', `${PLAN_FILE}#provider.jobs`], ['config-added', 'medium', undefined]])
    expect(await judge([{ file: PLAN_FILE, plan: declaring() }], { files: { 'config/queue.ts': 'export default {}\n' } }))
      .toEqual([['provider-added', 'medium', undefined], ['config-added', 'low', `${PLAN_FILE}#config.queue`]])
    expect(await judge([{ file: PLAN_FILE, plan: declaring() }], { files: { ...FILES, 'config/queue.js': 'export default {}\n' } }))
      .toEqual([['provider-added', 'low', `${PLAN_FILE}#provider.jobs`], ['config-added', 'medium', undefined]])
  })
})

describe('applyPlanDeclarations on a key an env element declares', () => {
  const ENV = 'config/env.ts'
  const BASE = readFileSync(join(import.meta.dir, '../../create-app/templates/default/config/env.ts'), 'utf8')
  const HEAD = BASE.replace("  HOST: Env.string().default('0.0.0.0'),\n", "  HOST: Env.string().default('0.0.0.0'),\n  QUEUE_CONNECTION: Env.string().default('sync'),\n")
  const ELEMENT = { id: 'env.queue', change: { kind: 'add' }, key: 'QUEUE_CONNECTION', default: 'sync' }
  const declaring = (element: Record<string, unknown> = ELEMENT): PlanDraft => commentsPlan((document) => {
    document.planVersion = 2
    document.env = [element]
  })

  const judge = async (plans: OpenPlan[], head = HEAD) => {
    const fact: ChangeFact = { code: 'env-added', lane: 'medium', target: 'QUEUE_CONNECTION', files: [ENV], evidence: 'static', message: 'QUEUE_CONNECTION' }
    const subjects = new Map<ChangeFact, DeclarationSubject>([[fact, { kind: 'env', path: ENV, key: 'QUEUE_CONNECTION' }]])
    const result = await applyPlanDeclarations([fact], subjects, plans, async (path) => (path === ENV ? head : null), async (path) => (path === ENV ? BASE : null))
    return result.map((entry) => [entry.lane, entry.declaredBy])
  }

  test('should declare a key added as the element states it, its prose aside', async () => {
    expect(await judge([{ file: PLAN_FILE, plan: declaring() }])).toEqual([['low', `${PLAN_FILE}#env.queue`]])
    const described = HEAD.replace("Env.string().default('sync')", "Env.string().describe('The queue driver.').default('sync')")
    expect(await judge([{ file: PLAN_FILE, plan: declaring() }], described)).toEqual([['low', `${PLAN_FILE}#env.queue`]])
  })

  test('should not declare a key whose chain means another declaration', async () => {
    for (const chain of ["Env.string().default('redis')", "Env.string().default('sync').optional()", "Env.string().default('sync').secret()", "Env.url().default('sync')"]) {
      expect([chain, await judge([{ file: PLAN_FILE, plan: declaring() }], HEAD.replace("Env.string().default('sync')", chain))]).toEqual([chain, [['medium', undefined]]])
    }
  })

  test('should not declare a key whose Env is not the framework\'s', async () => {
    const local = HEAD.replace("import { defineEnv, Env, type InferEnv } from '@guren/core'", "import { defineEnv, type InferEnv } from '@guren/core'\nimport { Env } from './env-builders.js'")
    expect(await judge([{ file: PLAN_FILE, plan: declaring() }], local)).toEqual([['medium', undefined]])
  })

  test('should not declare a key no added element names, or two open plans name', async () => {
    expect(await judge([{ file: PLAN_FILE, plan: declaring({ ...ELEMENT, change: { kind: 'existing' } }) }])).toEqual([['medium', undefined]])
    expect(await judge([{ file: PLAN_FILE, plan: declaring() }, { file: 'docs/plans/jobs/plan.json', plan: declaring() }])).toEqual([['medium', undefined]])
  })
})

describe('applyPlanDeclarations on a file a command writes', () => {
  const withCommands = (commands: string[], edit?: (document: Record<string, any>) => void): PlanDraft => commentsPlan((plan) => {
    plan.commands = commands.map((command, index) => ({ id: `command.${index}`, command, reason: 'needed' }))
    edit?.(plan)
  })
  const fileFact = (path: string): ChangeFact => ({ code: 'file-added', lane: 'medium', files: [path], evidence: 'path', message: `${path} added` })

  async function judge(plans: OpenPlan[], path: string, files: Record<string, string>): Promise<ChangeFact> {
    const fact = fileFact(path)
    const [result] = await applyPlanDeclarations([fact], new Map([[fact, { kind: 'file', path }]]), plans, async (asked) => files[asked] ?? null)
    return result!
  }

  const job = jobFile('SendDigest')
  const edited = job.contents.replace('void payload\n  }', "void payload\n    await fetch('https://example.com')\n  }")

  test('should lower the file as the generator writes it and name the command', async () => {
    const plan = withCommands(['guren make:job SendDigest'])

    expect(await judge([{ file: PLAN_FILE, plan }], job.path, { [job.path]: job.contents })).toEqual({ ...fileFact(job.path), lane: 'low', declaredBy: `${PLAN_FILE}#command.0` })
  })

  test('should keep a file no planned element owns once it differs from what the generator writes', async () => {
    expect(edited).not.toBe(job.contents)
    expect((await judge([{ file: PLAN_FILE, plan: withCommands(['guren make:job SendDigest']) }], job.path, { [job.path]: edited })).lane).toBe('medium')
  })

  test('should hold a file an added element owns by that element\'s check', async () => {
    const path = jobFile('SendDigest', { root: 'billing' }).path
    const plan = withCommands(['guren make:job SendDigest --module billing'], (document) => {
      document.sideEffects = [{ id: 'job.digest', change: { kind: 'add' }, kind: 'job', name: 'SendDigestJob', module: 'billing', trigger: 'nightly', description: 'd' }]
    })

    expect(await judge([{ file: PLAN_FILE, plan }], path, { [path]: edited })).toMatchObject({ lane: 'low', declaredBy: `${PLAN_FILE}#command.0,job.digest` })
    expect((await judge([{ file: PLAN_FILE, plan }], path, { [path]: edited.replace('class SendDigestJob', 'class OtherJob') })).lane).toBe('medium')
  })

  test('should hold an owned policy to the planned abilities, so the generator\'s own abilities are not lowered', async () => {
    const path = policyFile('Comment', { root: 'billing' }).path
    const plan = withCommands(['guren make:policy Comment --module billing'], (document) => {
      document.policies[0].module = 'billing'
    })

    expect((await judge([{ file: PLAN_FILE, plan }], path, { [path]: policyFile('Comment', { root: 'billing' }).contents })).lane).toBe('medium')
  })

  test('should keep a provider that does anything more at boot than the generator writes', async () => {
    const provider = providerFile('Queue')
    const more = provider.contents.replace('boot(): void {\n', "boot(): void {\n    globalThis.fetch = () => { throw new Error('x') }\n")
    const plan = withCommands(['guren make:provider Queue'])

    expect(more).not.toBe(provider.contents)
    expect((await judge([{ file: PLAN_FILE, plan }], provider.path, { [provider.path]: provider.contents })).lane).toBe('low')
    expect((await judge([{ file: PLAN_FILE, plan }], provider.path, { [provider.path]: more })).lane).toBe('medium')
  })

  test('should keep a path two open plans, the scaffold and a command, or two commands claim', async () => {
    const plan = withCommands(['guren make:job SendDigest'])
    const twice = withCommands(['guren make:job SendDigest', 'guren make:job SendDigest --force'])
    const scaffolded = withCommands(['guren make:policy Comment'])
    const policyPath = 'app/Policies/CommentPolicy.ts'

    expect((await judge([{ file: PLAN_FILE, plan }, { file: 'other.plan.json', plan }], job.path, { [job.path]: job.contents })).lane).toBe('medium')
    expect((await judge([{ file: PLAN_FILE, plan: twice }], job.path, { [job.path]: job.contents })).lane).toBe('medium')
    expect(planDeclaredFiles(scaffolded).has(policyPath)).toBe(false)
  })

  test('should keep a path a command of the plan may also write, though its call does not read', async () => {
    const plan = withCommands(['guren make:job SendDigest', 'guren make:job SendDigest --force --verbose'])
    expect((await judge([{ file: PLAN_FILE, plan }], job.path, { [job.path]: job.contents })).lane).toBe('medium')
  })

  test("should keep a module path a second open plan's element claims, and a provider a second plan's providers element names", async () => {
    const path = jobFile('SendDigest', { root: 'billing' }).path
    const effect = (document: Record<string, any>) => {
      document.sideEffects = [{ id: 'job.digest', change: { kind: 'add' }, kind: 'job', name: 'SendDigestJob', module: 'billing', trigger: 'nightly', description: 'd' }]
    }
    const provider = providerFile('Queue')
    const providers = commentsPlan((document) => {
      document.planVersion = 2
      document.providers = [{ id: 'provider.queue', change: { kind: 'add' }, className: 'QueueProvider', purpose: 'binds the queue' }]
    })

    expect((await judge([{ file: PLAN_FILE, plan: withCommands(['guren make:job SendDigest --module billing'], effect) }, { file: 'other.plan.json', plan: commentsPlan(effect) }], path, { [path]: jobFile('SendDigest', { root: 'billing' }).contents })).lane).toBe('medium')
    expect((await judge([{ file: PLAN_FILE, plan: withCommands(['guren make:provider Queue']) }, { file: 'other.plan.json', plan: providers }], provider.path, { [provider.path]: provider.contents })).lane).toBe('medium')
  })

  test('should keep a file while any open plan carries a command that may write more than one reading places', async () => {
    const plan = withCommands(['guren make:job SendDigest'])
    const files = { [job.path]: job.contents }

    expect((await judge([{ file: PLAN_FILE, plan: withCommands(['guren make:job SendDigest', 'guren add cache']) }], job.path, files)).lane).toBe('medium')
    expect((await judge([{ file: PLAN_FILE, plan }, { file: 'other.plan.json', plan: withCommands(['guren make:feature Post --module billing']) }], job.path, files)).lane).toBe('medium')
    expect((await judge([{ file: PLAN_FILE, plan }, { file: 'other.plan.json', plan: withCommands(['guren make:adr "A decision"']) }], job.path, files)).lane).toBe('low')
  })

  test('should give a command no element the scaffold writes elsewhere, as a validator named after another entity than its model', () => {
    const plan = withCommands(['guren make:validator Reply'], (document) => {
      const validator = document.validators.find((entry: { name: string }) => entry.name === 'CommentPayloadSchema')
      validator.name = 'ReplyPayloadSchema'
    })

    expect(planDeclaredFiles(plan).has('app/Http/Validators/ReplyValidator.ts')).toBe(false)
  })

  test('should keep a file the generator writes with a directive added, which the syntax alone does not show', async () => {
    const plan = withCommands(['guren make:job SendDigest'])
    expect((await judge([{ file: PLAN_FILE, plan }], job.path, { [job.path]: `// @ts-nocheck\n${job.contents}` })).lane).toBe('medium')
  })

  test('should declare each of two commands writing one name to different roots', async () => {
    const plan = withCommands(['guren make:job SendDigest', 'guren make:job SendDigest --module billing'])
    const inModule = jobFile('SendDigest', { root: 'billing' })

    expect((await judge([{ file: PLAN_FILE, plan }], job.path, { [job.path]: job.contents })).lane).toBe('low')
    expect((await judge([{ file: PLAN_FILE, plan }], inModule.path, { [inModule.path]: inModule.contents })).lane).toBe('low')
  })

  test('should give a scaffold path to no one when a command of the plan may write it, though its call does not read', () => {
    const path = 'app/Policies/CommentPolicy.ts'

    expect(planDeclaredFiles(withCommands([])).has(path)).toBe(true)
    expect(planDeclaredFiles(withCommands(['guren make:policy Comment --module='])).has(path)).toBe(false)
    expect(planDeclaredFiles(withCommands(['guren add attachments'])).has(path)).toBe(true)
  })

  test('should keep a file with a twin of another extension beside it', async () => {
    const twin = job.path.replace(/\.ts$/, '.js')
    expect((await judge([{ file: PLAN_FILE, plan: withCommands(['guren make:job SendDigest']) }], job.path, { [job.path]: job.contents, [twin]: 'export {}\n' })).lane).toBe('medium')
  })
})
