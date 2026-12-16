import { describe, expect, test } from 'bun:test'

import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { derivePlanTasks, planLaterRelationships, type PlanTaskDerivation } from '../src/plan/tasks'
import { validatePlan } from '../src/plan/validate'
import { loadCommentsPlanInput, planAppState, type PlanInput } from './plan-fixture'

type ModelInput = NonNullable<PlanInput['models']>[number]
type BehaviourInput = NonNullable<NonNullable<PlanInput['tasks']>[number]['acceptance']>[number]

const ADD = { kind: 'add' as const }
const BOOKMARK = 'task/entity/model.bookmark'
const TAG = 'task/entity/model.tag'

/** An added model with a key, a `name`, and one foreign key per model `references` names. */
function model(name: string, references: string[] = [], fields: Partial<ModelInput> = {}): ModelInput {
  const key = name.toLowerCase()
  const column = { change: fields.change ?? ADD, nullable: false, unique: false, index: false }
  return {
    id: `model.${key}`,
    change: ADD,
    name,
    table: `${key}s`,
    columns: [
      { ...column, id: `column.${key}.id`, name: 'id', type: 'integer', primaryKey: true },
      { ...column, id: `column.${key}.name`, name: 'name', type: 'string' },
      ...references.map((target) => ({ ...column, id: `column.${key}.${target}Id`, name: `${target}Id`, type: 'integer' as const, references: { model: `model.${target}`, column: 'id' } })),
    ],
    relationships: [],
    fillable: ['name'],
    ...fields,
  }
}

/** A controller with a `store` action, and the route to it: what makes a model's slice one a person reaches. */
function surface(name: string): Pick<PlanInput, 'controllers' | 'routes'> {
  const key = name.toLowerCase()
  return {
    controllers: [{ id: `controller.${key}s`, change: ADD, className: `${name}Controller`, actions: [{ id: `action.${key}s.store`, name: 'store', change: ADD, authorization: { middleware: [] }, response: { kind: 'empty' }, rules: [] }] }],
    routes: [{ id: `route.${key}s.store`, change: ADD, method: 'POST', path: `/${key}s`, name: `${key}s.store`, action: `action.${key}s.store`, middleware: [], bind: [] }],
  }
}

function behaviour(id: string, fields: Partial<BehaviourInput> = {}): BehaviourInput {
  return { id, description: 'Stores it.', kind: 'success', actor: 'guest', route: 'route.bookmarks.store', given: [], expect: { status: 204 }, ...fields } as BehaviourInput
}

const checks = (...tables: string[]): Partial<BehaviourInput> => ({ expect: { status: 204, database: tables.map((table) => ({ table, has: [{ name: 'name', json: '"news"' }] })) } })

function intent(entity: string, acceptance: BehaviourInput[]): NonNullable<PlanInput['tasks']>[number] {
  return { id: `task.${entity.toLowerCase()}`, entity, summary: 'Work.', covers: [], acceptance }
}

function planFrom(sections: Partial<PlanInput>): PlanDraft {
  const { title, summary, locale, scope } = loadCommentsPlanInput()
  return PlanDraftSchema.parse({ planVersion: 7, title, summary, locale, scope, ...sections })
}

/** Bookmarks with a surface and one behaviour, and the models beside them. */
function bookmarks(models: ModelInput[], fields: Partial<BehaviourInput> = {}, sections: Partial<PlanInput> = {}): PlanDraft {
  return planFrom({ ...surface('Bookmark'), models, tasks: [intent('Bookmark', [behaviour('AC-bookmarks-1', fields)])], ...sections })
}

const ids = (result: PlanTaskDerivation): string[] => result.tasks.map((task) => task.id)
const stepOf = (result: PlanTaskDerivation, taskId: string, kind: string) => result.tasks.find((task) => task.id === taskId)?.steps.find((step) => step.kind === kind)
const modelsIn = (elementIds: readonly string[] | undefined): string[] => (elementIds ?? []).filter((id) => id.startsWith('model.'))

describe('a child model with no surface and no behaviour of its own', () => {
  test('should have its table created by the steps of the parent whose behaviour checks its rows', () => {
    const plan = bookmarks([model('Bookmark', [], { relationships: [{ name: 'tags', type: 'hasMany', target: 'model.tag' }] }), model('Tag', ['bookmark'])], checks('bookmarks', 'tags'))
    const result = derivePlanTasks(plan)
    const scaffold = stepOf(result, BOOKMARK, 'scaffold')

    expect(ids(result)).toEqual([BOOKMARK])
    expect(modelsIn(scaffold?.generates)).toEqual(['model.bookmark', 'model.tag'])
    expect(scaffold?.model).toBe('model.bookmark')
    expect(modelsIn(stepOf(result, BOOKMARK, 'data')?.elementIds)).toEqual(['model.bookmark', 'model.tag'])
    expect(stepOf(result, BOOKMARK, 'data')?.elementIds).toContain('column.tag.bookmarkId')
    expect(planLaterRelationships(plan, result)).toEqual([])
    expect(result.notes).toEqual([])
  })

  test('should go to the parent whose behaviour seeds its rows, of the two it references', () => {
    const seed = [{ as: 'tag', model: 'model.tag', values: [{ name: 'name', json: '"news"' }] }]
    const result = derivePlanTasks(bookmarks([model('Folder'), model('Bookmark'), model('Tag', ['folder', 'bookmark'])], { seed } as Partial<BehaviourInput>))

    expect(modelsIn(stepOf(result, BOOKMARK, 'scaffold')?.generates)).toEqual(['model.bookmark', 'model.tag'])
    expect(ids(result)).not.toContain(TAG)
    expect(result.tasks.find((task) => task.id === BOOKMARK)?.dependsOn).toEqual(['task/entity/model.folder'])
  })

  test('should go to the only added parent it references when no behaviour reads it', () => {
    const result = derivePlanTasks(bookmarks([model('User', [], { change: { kind: 'existing' } }), model('Bookmark'), model('Tag', ['bookmark', 'user'])]))

    expect(ids(result)).toEqual([BOOKMARK])
    expect(modelsIn(stepOf(result, BOOKMARK, 'scaffold')?.generates)).toEqual(['model.bookmark', 'model.tag'])
  })

  test('should take a resource and a policy of its own along, and a grandchild after it', () => {
    const result = derivePlanTasks(
      bookmarks([model('Bookmark'), model('Tag', ['bookmark']), model('Alias', ['tag'])], {}, {
        resources: [{ id: 'resource.tag', change: ADD, name: 'TagResource', model: 'model.tag', fields: [] }],
        policies: [{ id: 'policy.tag', change: ADD, name: 'TagPolicy', model: 'model.tag', abilities: [] }],
      }),
    )

    expect(ids(result)).toEqual([BOOKMARK])
    expect(modelsIn(stepOf(result, BOOKMARK, 'scaffold')?.generates)).toEqual(['model.bookmark', 'model.tag', 'model.alias'])
    expect(stepOf(result, BOOKMARK, 'http')?.elementIds).toEqual(expect.arrayContaining(['resource.tag', 'policy.tag']))
  })

  test('should leave a scaffold step that adds one model without a name for its files', () => {
    expect(stepOf(derivePlanTasks(bookmarks([model('Bookmark')])), BOOKMARK, 'scaffold')).not.toHaveProperty('model')
  })

  test('should answer a hint or an intent naming it with the task that took it', () => {
    const plan = bookmarks([model('Bookmark'), model('Tag', ['bookmark']), model('Folder')], {}, {
      tasks: [intent('Bookmark', [behaviour('AC-bookmarks-1')]), intent('Tag', [])],
      hints: ['Folder before Tag'],
    })
    const result = derivePlanTasks(plan)

    expect(ids(result)).toEqual(['task/entity/model.folder', BOOKMARK])
    expect(result.tasks[1]?.intentIds).toEqual(['task.bookmark', 'task.tag'])
    expect(result.notes).toEqual([])
  })
})

describe('a child model that keeps its own slice', () => {
  const pair = [model('Bookmark'), model('Tag', ['bookmark'])]

  test('should keep one with a controller or with behaviours of its own', () => {
    const own = surface('Tag')
    const both = surface('Bookmark')
    const reached = bookmarks(pair, {}, { controllers: [...both.controllers!, ...own.controllers!], routes: [...both.routes!, ...own.routes!] })
    const stated = bookmarks(pair, {}, { tasks: [intent('Bookmark', [behaviour('AC-bookmarks-1')]), intent('Tag', [behaviour('AC-tags-1')])] })

    expect(ids(derivePlanTasks(reached))).toEqual([BOOKMARK, TAG])
    expect(ids(derivePlanTasks(stated))).toEqual([BOOKMARK, TAG])
  })

  test('should keep one that references two added parents when no behaviour says which uses it', () => {
    expect(ids(derivePlanTasks(bookmarks([model('Folder'), model('Bookmark'), model('Tag', ['folder', 'bookmark'])])))).toContain(TAG)
  })

  test('should keep one the plan alters, and one in another module than its parent', () => {
    expect(ids(derivePlanTasks(bookmarks([model('Bookmark'), model('Tag', ['bookmark'], { change: { kind: 'alter' } })])))).toContain(TAG)
    expect(ids(derivePlanTasks(bookmarks([model('Bookmark'), model('Tag', ['bookmark'], { module: 'labels' })])))).toContain(TAG)
  })

  test('should keep one that waits for its parent through a third task, and own every element once', () => {
    const folder = surface('Folder')
    const both = surface('Bookmark')
    const plan = bookmarks([model('Bookmark'), model('Folder', ['bookmark']), model('Tag', ['bookmark', 'folder'])], checks('tags'), {
      controllers: [...both.controllers!, ...folder.controllers!],
      routes: [...both.routes!, ...folder.routes!],
    })
    const result = derivePlanTasks(plan)
    const owned = result.tasks.flatMap((task) => task.steps.flatMap((step) => step.elementIds))

    expect(ids(result)).toEqual([BOOKMARK, 'task/entity/model.folder', TAG])
    expect(new Set(owned).size).toBe(owned.length)
    expect(result.notes.map((note) => note.kind)).toEqual(['expected-model-unwaited'])
  })
})

describe('plan:expected-model-unwaited', () => {
  const MESSAGE = `"${BOOKMARK}" states "AC-bookmarks-1", which checks rows of "model.tag", and does not wait for "${TAG}", which edits that model, so its step cannot pass until that work is done by hand. State the behaviour in a task that comes after that edit.`
  const own = surface('Tag')
  const both = surface('Bookmark')
  const apart = { controllers: [...both.controllers!, ...own.controllers!], routes: [...both.routes!, ...own.routes!] }

  test('should warn when a behaviour checks rows of a model a later task adds', () => {
    const plan = bookmarks([model('Bookmark'), model('Tag', ['bookmark'])], checks('bookmarks', 'tags'), apart)
    const [warning, ...others] = validatePlan(plan, planAppState()).filter((result) => result.key === 'plan:expected-model-unwaited')

    expect(derivePlanTasks(plan).notes).toEqual([{ kind: 'expected-model-unwaited', message: MESSAGE, ids: [BOOKMARK, 'AC-bookmarks-1', 'model.tag'], unwaited: [TAG] }])
    expect([warning?.status, warning?.elementId, warning?.section, warning?.title, warning?.message]).toEqual(['warn', 'AC-bookmarks-1', 'acceptance', 'Plan expected rows', MESSAGE])
    expect(warning?.translations?.ja?.message).toBe(
      `タスク "${BOOKMARK}" の振る舞い「AC-bookmarks-1」は 「model.tag」 の行を確かめますが、このタスクはそのモデルを変更する "${TAG}" を待たないため、その作業を手で先に済ませるまでステップの検証が通りません。振る舞いは、その変更より後のタスクに書いてください。`,
    )
    expect(others).toEqual([])
  })

  test('should say it once, as the seed’s, when the behaviour seeds the rows it checks', () => {
    const seed = [{ as: 'tag', model: 'model.tag', values: [{ name: 'name', json: '"news"' }] }]
    const plan = bookmarks([model('Bookmark'), model('Tag', ['bookmark'])], { ...checks('tags'), seed } as Partial<BehaviourInput>, apart)

    expect(derivePlanTasks(plan).notes.map((note) => note.kind)).toEqual(['seed-model-unwaited'])
  })

  test('should say nothing of a table the task writes itself or one the application has', () => {
    const plan = bookmarks([model('User', [], { change: { kind: 'existing' } }), model('Bookmark')], checks('bookmarks', 'users', 'sessions'))

    expect(derivePlanTasks(plan).notes).toEqual([])
  })
})
