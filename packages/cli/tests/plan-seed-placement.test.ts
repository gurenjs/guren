import { describe, expect, test } from 'bun:test'

import { actorRow, planSignsInAsSeededRow, seededModels } from '../src/plan/seed-rows'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { derivePlanTasks } from '../src/plan/tasks'
import { validatePlan } from '../src/plan/validate'
import { loadCommentsPlan, planAppState } from './plan-fixture'

const SLICE = 'task/entity/model.comment'
const STORY = 'task/story/task.scheduled'
const TAG = 'task/entity/model.tag'

const value = (name: string, json: string): { name: string; json: string } => ({ name, json })
const COMMENT_ROW = { as: 'note', model: 'model.comment', values: [value('body', '"Hello"')] }
const TAG_ROW = { as: 'tag', model: 'model.tag', values: [value('label', '"news"')] }

const commandBehaviour = (id: string, seed?: unknown[]): Record<string, unknown> => ({
  id, description: 'The command lists the scheduled comments.', kind: 'success', actor: 'ops', command: 'command.postsScheduled', given: seed ? [] : ['two scheduled comments'], expect: { exitCode: 0 }, ...(seed ? { seed } : {}),
})
const story = (acceptance: Array<Record<string, unknown>>): Record<string, unknown> => ({ id: 'task.scheduled', entity: 'Scheduled posts', summary: 'List the scheduled comments.', covers: [], acceptance })

/** The comments fixture at plan version 7, with a command for a behaviour to run, a `Tag` model its own task adds, and whatever `edit` changes. Foundation holds no work, so no task lists it. */
function document(edit: (plan: Record<string, any>) => void): PlanDraft {
  const plan = { ...structuredClone(loadCommentsPlan()), planVersion: 7 } as Record<string, any>
  plan.commands = [{ id: 'command.postsScheduled', command: 'guren make:command PostsScheduled --command posts:scheduled', reason: 'ops list them' }]
  plan.models.push({
    id: 'model.tag',
    name: 'Tag',
    table: 'tags',
    change: { kind: 'add' },
    fillable: ['label'],
    columns: [
      { id: 'column.tag.id', name: 'id', change: { kind: 'add' }, type: 'integer', nullable: false, unique: false, index: false, primaryKey: true },
      { id: 'column.tag.label', name: 'label', change: { kind: 'add' }, type: 'string', nullable: false, unique: false, index: false },
    ],
    relationships: [],
  })
  edit(plan)
  return PlanDraftSchema.parse(plan)
}

const dependsOn = (plan: PlanDraft, taskId: string): string[] | undefined => derivePlanTasks(plan).tasks.find((task) => task.id === taskId)?.dependsOn

describe('the seed helpers', () => {
  test('should read the actor as the last row of its name, and guest as no row', () => {
    const behaviour = { actor: 'note', seed: [{ ...COMMENT_ROW, as: 'note' }, { ...TAG_ROW, as: 'note' }] }

    expect(actorRow(behaviour)?.model).toBe('model.tag')
    expect(actorRow({ actor: 'guest', seed: [{ ...COMMENT_ROW, as: 'guest' }] })).toBeUndefined()
    expect(actorRow({ actor: 'user' })).toBeUndefined()
    expect(actorRow({ ...behaviour, command: 'command.postsScheduled' })).toBeUndefined()
    expect(seededModels({ seed: [COMMENT_ROW, TAG_ROW, { ...COMMENT_ROW, as: 'other' }] })).toEqual(['model.comment', 'model.tag'])
  })

  test('should say a plan signs in as a seeded row only when some actor names one', () => {
    const seeded = document((plan) => { plan.tasks[0].acceptance[0].seed = [{ ...COMMENT_ROW, as: 'user' }] })
    const prose = document((plan) => { plan.tasks[0].acceptance[0].seed = [COMMENT_ROW] })

    expect(planSignsInAsSeededRow(seeded)).toBe(true)
    expect(planSignsInAsSeededRow(prose)).toBe(false)
  })

  test('should not read a command behaviour as signing in, since its test signs in as nobody', () => {
    const plan = document((draft) => { draft.tasks.push(story([{ ...commandBehaviour('AC-scheduled-1', [{ ...COMMENT_ROW, as: 'ops' }]) }])) })

    expect(planSignsInAsSeededRow(plan)).toBe(false)
    expect(validatePlan(plan, planAppState({ authModels: ['User'] })).filter((result) => result.key === 'plan:seed-actor')).toEqual([])
  })
})

describe('where a seeded command behaviour lands', () => {
  test('should make the task of a command behaviour wait for the task that edits a model it seeds', () => {
    const plan = document((draft) => { draft.tasks.push(story([commandBehaviour('AC-scheduled-1', [COMMENT_ROW])])) })

    expect(dependsOn(plan, STORY)).toEqual([SLICE])
    expect(derivePlanTasks(plan).notes.filter((note) => note.kind === 'command-reads-unstated')).toEqual([])
    expect(validatePlan(plan, planAppState()).filter((result) => result.key === 'plan:command-reads-unstated')).toEqual([])
  })

  test('should still name the tasks a command does not wait for when one of its behaviours seeds nothing', () => {
    const plan = document((draft) => { draft.tasks.push(story([commandBehaviour('AC-scheduled-1', [COMMENT_ROW]), commandBehaviour('AC-scheduled-2')])) })
    const [note] = derivePlanTasks(plan).notes.filter((entry) => entry.kind === 'command-reads-unstated')

    expect(dependsOn(plan, STORY)).toEqual([SLICE])
    expect(note?.ids).toEqual([STORY, 'command.postsScheduled'])
    expect(note?.unwaited).toEqual([TAG])
  })

  test('should add no wait for a model no task edits', () => {
    // `model.user` is no model of the plan, and `model.post` changes in the Comment slice, which already holds the edit.
    const plan = document((draft) => {
      draft.models = draft.models.filter((model: { id: string }) => model.id !== 'model.tag')
      draft.models[0].change = { kind: 'existing' }
      draft.models[0].columns = draft.models[0].columns.map((column: Record<string, unknown>) => ({ ...column, change: { kind: 'existing' } }))
      draft.tasks.push(story([commandBehaviour('AC-scheduled-1', [{ as: 'post', model: 'model.post' }])]))
    })

    expect(dependsOn(plan, STORY)).toEqual([])
  })
})

describe('plan:seed-model-unwaited', () => {
  const MESSAGE = `"${SLICE}" states "AC-comments-1", which seeds rows of "model.tag", and does not wait for "${TAG}", which edits that model, so its test may run before the table has what the seed sets. State the behaviour in a task that comes after that edit.`

  test('should warn when a route behaviour comes before the task that edits a model it seeds, and add no wait', () => {
    const plan = document((draft) => { draft.tasks[0].acceptance[0].seed = [TAG_ROW] })
    const derivation = derivePlanTasks(plan)
    const [warning] = validatePlan(plan, planAppState()).filter((result) => result.key === 'plan:seed-model-unwaited')

    expect(dependsOn(plan, SLICE)).not.toContain(TAG)
    expect(derivation.notes.filter((note) => note.kind === 'seed-model-unwaited')).toEqual([
      { kind: 'seed-model-unwaited', message: MESSAGE, ids: [SLICE, 'AC-comments-1', 'model.tag'], unwaited: [TAG] },
    ])
    expect([warning?.status, warning?.elementId, warning?.section, warning?.title, warning?.message]).toEqual(['warn', 'AC-comments-1', 'acceptance', 'Plan seeded rows', MESSAGE])
    expect(warning?.translations?.ja?.message).toBe(
      `タスク "${SLICE}" の振る舞い「AC-comments-1」は 「model.tag」 の行を準備しますが、このタスクはそのモデルを変更する "${TAG}" を待たないため、表が準備する値を受け取れる前にテストが走ることがあります。振る舞いは、その変更より後のタスクに書いてください。`,
    )
  })

  test('should say nothing of a model the behaviour\'s own task edits, or one its task waits for', () => {
    const own = document((draft) => { draft.tasks[0].acceptance[0].seed = [COMMENT_ROW] })
    const waited = document((draft) => {
      draft.tasks[0].acceptance[0].seed = [TAG_ROW]
      draft.models[1].columns.push({ id: 'column.comment.tagId', name: 'tagId', change: { kind: 'add' }, type: 'integer', nullable: false, unique: false, index: true, references: { model: 'model.tag', column: 'id' }, columnName: 'tag_id' })
      draft.models[1].relationships.push({ name: 'tag', type: 'belongsTo', target: 'model.tag' })
    })

    expect(derivePlanTasks(own).notes.filter((note) => note.kind === 'seed-model-unwaited')).toEqual([])
    expect(dependsOn(waited, SLICE)).toContain(TAG)
    expect(derivePlanTasks(waited).notes.filter((note) => note.kind === 'seed-model-unwaited')).toEqual([])
  })

  test('should warn for a command behaviour whose wait a dependency cycle dropped', () => {
    // `Tag` belongs to `Comment`, so its slice, kept apart by its controller, waits for the Comment slice, whose command seeds tags.
    const plan = document((draft) => {
      draft.controllers.push({ id: 'controller.tags', change: { kind: 'add' }, className: 'TagController', actions: [] })
      draft.tasks[0].acceptance.push(commandBehaviour('AC-scheduled-1', [TAG_ROW]))
      draft.models[2].columns.push({ id: 'column.tag.commentId', name: 'commentId', change: { kind: 'add' }, type: 'integer', nullable: false, unique: false, index: true, references: { model: 'model.comment', column: 'id' }, columnName: 'comment_id' })
      draft.models[2].relationships.push({ name: 'comment', type: 'belongsTo', target: 'model.comment' })
    })
    const notes = derivePlanTasks(plan).notes.filter((note) => note.kind === 'seed-model-unwaited')

    expect(dependsOn(plan, SLICE)).not.toContain(TAG)
    expect(notes.map((note) => [note.ids, note.unwaited])).toEqual([[[SLICE, 'AC-scheduled-1', 'model.tag'], [TAG]]])
  })

  test('should read a behaviour the screens task holds from that task, which runs before every slice', () => {
    const plan = document((draft) => {
      draft.screens = 'first'
      draft.tasks[0].acceptance[2].seed = [COMMENT_ROW]
    })
    const notes = derivePlanTasks(plan).notes.filter((note) => note.kind === 'seed-model-unwaited')

    expect(notes.map((note) => [note.ids, note.unwaited])).toEqual([[['task/screens', 'AC-comments-3', 'model.comment'], [SLICE]]])
  })
})

describe('plan:seed-actor', () => {
  const signsInAs = (row: Record<string, unknown>): PlanDraft => document((draft) => {
    draft.tasks[0].acceptance[0].actor = 'writer'
    draft.tasks[0].acceptance[0].seed = [{ ...row, as: 'writer' }]
  })

  test('should warn when the actor row is of a model no user provider reads', () => {
    const [warning] = validatePlan(signsInAs(COMMENT_ROW), planAppState({ authModels: ['User'] })).filter((result) => result.key === 'plan:seed-actor')

    expect([warning?.status, warning?.elementId, warning?.title, warning?.message, warning?.suggestion]).toEqual([
      'warn',
      'AC-comments-1',
      'Plan seeded rows',
      'Behaviour "AC-comments-1" signs in as the row "writer" of Comment, and the application signs in through User, so its test signs in as a row the user provider does not read.',
      'Seed the actor as a row of User.',
    ])
    expect(warning?.translations?.ja?.message).toBe('振る舞い「AC-comments-1」は Comment の行「writer」としてサインインしますが、アプリのサインインは User を読むため、テストはユーザーのプロバイダが読まない行でサインインします。')
  })

  test('should say nothing when the model matches a provider, or when the application was not read', () => {
    expect(validatePlan(signsInAs(COMMENT_ROW), planAppState({ authModels: ['User', 'Comment'] })).filter((result) => result.key === 'plan:seed-actor')).toEqual([])
    expect(validatePlan(signsInAs(COMMENT_ROW), planAppState()).filter((result) => result.key === 'plan:seed-actor')).toEqual([])
  })
})
