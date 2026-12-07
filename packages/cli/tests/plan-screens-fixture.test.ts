import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { buildRouteModuleContent } from '../src/routes-types'
import { emitScreensScaffold, planScaffoldOutput } from '../src/plan/scaffold'
import { composeScreensFixture, readRouteManifest } from '../src/plan/screens-fixture'
import { PlanSchema, type PlanDraft } from '../src/plan/schema'
import { derivePlanTasks, planScreensWrites, type PlanTaskDerivation } from '../src/plan/tasks'
import { loadApprovedCommentsPlan } from './plan-fixture'

// oxlint-disable-next-line typescript/no-explicit-any -- the fixture is extended section by section
type Loose = any

const TEMPLATE = readFileSync(join(import.meta.dir, '../templates/scaffold/prototype/resources/js/prototype/index.ts'), 'utf8')
const APP = { validators: [], validatorFiles: {}, modelFiles: { Post: 'app/Models/Post.ts' }, docs: [] }

/** The approved comments fixture under screens first, with a created page showing one comment. */
function screensPlan(edit: (document: Loose) => void = () => {}): PlanDraft {
  const document: Loose = { ...loadApprovedCommentsPlan(), planVersion: 5, screens: 'first' }
  document.views.push({
    id: 'view.comments.show',
    change: { kind: 'add' },
    page: 'comments/Show',
    purpose: 'One comment.',
    props: [{ name: 'comment', type: 'CommentData', resource: 'resource.comment' }, { name: 'title', type: 'string' }],
    actions: [],
    states: {},
  })
  document.controllers[0].actions.push({ id: 'action.comments.show', change: { kind: 'add' }, name: 'show', authorization: { middleware: [] }, response: { kind: 'inertia', view: 'view.comments.show' }, rules: [] })
  document.routes.push({ id: 'route.comments.show', change: { kind: 'add' }, method: 'GET', path: '/comments/:id', name: 'comments.show', action: 'action.comments.show', middleware: [], bind: [] })
  edit(document)
  return PlanSchema.parse(document)
}

function writesOf(plan: PlanDraft) {
  const writes = planScreensWrites(plan, derivePlanTasks(plan))
  if (!writes) throw new Error('no screens task')
  return writes
}

function entityScaffoldResource(plan: PlanDraft, derivation: PlanTaskDerivation = derivePlanTasks(plan)): string {
  const step = derivation.tasks.flatMap((task) => task.steps).find((candidate) => candidate.kind === 'scaffold')!
  return planScaffoldOutput(plan, step).files.find((file) => file.path === 'app/Http/Resources/CommentResource.ts')!.contents
}

describe('the page data types of the screens pages step (RFC 0040 §5)', () => {
  test('should type each resource a created page names, from its planned fields, in a file named after its model', () => {
    const plan = screensPlan()
    const writes = writesOf(plan)
    const file = emitScreensScaffold(plan, writes, APP).files.find((candidate) => candidate.path === 'resources/js/types/Comment.ts')

    expect(writes.dataTypes.map((type) => type.resource.id)).toEqual(['resource.comment'])
    expect(file?.elements).toEqual([])
    expect(file?.contents).toContain('export interface CommentData extends Record<string, unknown> {\n  id: number\n  body: string\n  createdAt: string\n}')
  })

  test('should type nothing for a resource only an altered page names', () => {
    const document: Loose = { ...loadApprovedCommentsPlan(), planVersion: 5, screens: 'first' }

    expect(writesOf(PlanSchema.parse(document)).dataTypes).toEqual([])
  })

  test('should leave a resource whose field type the file would have to import', () => {
    const plan = screensPlan((document) => {
      document.resources[0].fields.push({ name: 'author', type: 'UserData' })
    })

    expect(writesOf(plan).dataTypes).toEqual([])
    expect(writesOf(plan).left).toContainEqual({ id: 'resource.comment', section: 'resources', reason: 'its field type `UserData` names UserData, which the resource file would have to import' })
  })

  test('should hold the entity scaffold resource to the data type, and leave it as it was without screens first', () => {
    expect(entityScaffoldResource(screensPlan())).toContain("import type { CommentData } from '@/resources/js/types/Comment'")
    expect(entityScaffoldResource(screensPlan())).toContain('export class CommentResource extends Resource<CommentRecord, CommentData> {\n  toArray(): CommentResourceData {')

    const plain = screensPlan((document) => {
      delete document.screens
    })
    expect(entityScaffoldResource(plain)).toContain('export class CommentResource extends Resource<CommentRecord, CommentResourceData> {')
    expect(entityScaffoldResource(plain)).not.toContain('resources/js/types')
  })
})

describe('composeScreensFixture', () => {
  const plan = screensPlan()
  const writes = writesOf(plan)

  test('should seed each data type and answer each registered route at the template anchors', () => {
    const edit = composeScreensFixture(plan, writes, TEMPLATE, [{ name: 'posts.show', method: 'GET', path: '/posts/:id' }])

    expect(edit.refusals).toEqual([])
    expect(edit.content).toContain("import type { CommentData } from '@/resources/js/types/Comment'")
    expect(edit.content).toContain("import { pages } from '@/.guren/pages.gen'")
    expect(edit.content).toContain("import { unwritten } from './unwritten'")
    expect(edit.content).toContain("  state: () => ({\n    comments: [\n      { id: 1, body: 'Sample body 1', createdAt: '2026-01-01T09:00:00.000Z' },")
    expect(edit.content).toContain('    ] as CommentData[],\n  }),')
    expect(edit.content).toContain("    'comments.store': ({ params, redirect }) => redirect('posts.show', { id: params.postId }),")
    expect(edit.content).toContain("    'comments.destroy': () => unwritten('comments.destroy redirect to /posts/:postId'),")
    expect(edit.content).toContain([
      "    'comments.show': ({ notFound, page, params, state }) => {",
      '      const row0 = state.comments.find((item) => item.id === Number(params.id))',
      '      if (!row0) return notFound()',
      "      return page(pages.comments.Show, { comment: row0, title: unwritten('comments.show prop title') })",
      '    },',
    ].join('\n'))
    expect(edit.usesUnwritten).toBe(true)
    expect(edit.unwritten.map((entry) => [entry.element, entry.detail])).toEqual([
      ['route.comments.destroy', 'redirect to /posts/:postId'],
      ['view.comments.show', 'prop title'],
    ])
  })

  test('should redirect by path where no named GET route takes the place of the target', () => {
    const edit = composeScreensFixture(plan, writes, TEMPLATE, [])

    expect(edit.content).toContain("    'comments.store': ({ location, params }) => location(`/posts/${encodeURIComponent(params.postId)}`),")
  })

  test('should redirect by path where the target carries a query', () => {
    const withQuery = screensPlan((document) => {
      document.controllers[0].actions[0].response = { kind: 'redirect', to: '/posts/:postId?tab=comments' }
    })
    const edit = composeScreensFixture(withQuery, writesOf(withQuery), TEMPLATE, [{ name: 'posts.show', method: 'GET', path: '/posts/:id' }])

    expect(edit.content).toContain("    'comments.store': ({ location, params }) => location(`/posts/${encodeURIComponent(params.postId)}?tab=comments`),")
  })

  test('should read a parameter by its whole label, and give a list type the whole seed', () => {
    const labelled = screensPlan((document) => {
      document.routes.at(-1).path = '/comments/:comment-id{[0-9]+}'
      document.resources[0].fields.push({ name: 'tags', type: 'string[]' })
      document.views.at(-1).props.push({ name: 'page', type: 'ReadonlyArray<CommentData>', resource: 'resource.comment' })
    })
    const edit = composeScreensFixture(labelled, writesOf(labelled), TEMPLATE, [])

    expect(edit.content).toContain("      const row0 = state.comments.find((item) => item.id === Number(params['comment-id']))")
    expect(edit.content).toContain("      return page(pages.comments.Show, { comment: row0, title: unwritten('comments.show prop title'), page: state.comments })")
    expect(edit.content).toContain("      { id: 1, body: 'Sample body 1', createdAt: '2026-01-01T09:00:00.000Z', tags: [] },")
  })

  test('should find no row by a string id, which Number(params.id) never equals', () => {
    const stringIds = screensPlan((document) => {
      document.resources[0].fields[0].type = 'string'
    })
    const edit = composeScreensFixture(stringIds, writesOf(stringIds), TEMPLATE, [])

    expect(edit.content).toContain("    'comments.show': ({ page }) => page(pages.comments.Show, { comment: unwritten('comments.show prop comment'), title: unwritten('comments.show prop title') }),")
  })

  test('should refuse a fixture without the anchors, and a route it answers already', () => {
    expect(composeScreensFixture(plan, writes, 'export default {}\n', []).refusals).toEqual(['The fixture has no definePrototype({ … }) whose `state` returns an object literal and whose `routes` is one, to write the seed and entries into.'])
    expect(composeScreensFixture(plan, writes, TEMPLATE.replace('  state: () => ({\n', "  state: () => ({\n    'comments': [],\n"), []).refusals).toEqual(["The fixture's state already holds comments."])

    const answered = TEMPLATE.replace('  routes: {\n', '  routes: {\n    "comments.store" : ({ redirect }) => redirect(\'home\'),\n')
    const edit = composeScreensFixture(plan, writes, answered, [])
    expect(edit.refusals).toEqual(['The fixture already answers comments.store.'])
    expect(edit.content).toBeUndefined()
  })
})

describe('readRouteManifest', () => {
  test('should read the named routes codegen writes into routes.gen.ts', () => {
    const source = buildRouteModuleContent([
      { method: 'GET', path: '/posts/:id', name: 'posts.show' },
      { method: 'POST', path: "/it's", name: 'quoted.path' },
      { method: 'GET', path: '/anonymous' },
    ], { source: 'routes/web.ts' })

    expect(readRouteManifest(source)).toEqual([
      { name: 'posts.show', method: 'GET', path: '/posts/:id' },
      { name: 'quoted.path', method: 'POST', path: "/it's" },
    ])
  })
})
