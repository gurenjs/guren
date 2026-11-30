import { describe, expect, test } from 'bun:test'

import { emitPlanScaffold, planScaffoldOutput, type PlanScaffoldApp } from '../src/plan/scaffold'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { derivePlanTasks, listPlanSteps, type PlanTaskDerivation } from '../src/plan/tasks'
import { loadCommentsPlan } from './plan-fixture'

const APP: PlanScaffoldApp = { dialect: 'pg', tables: [], models: [], validators: [], resources: [], policies: [], controllers: [], sideEffects: { event: ['CommentPosted'] }, modelFiles: {}, validatorFiles: {}, docs: [] }

/** Work ordered by `triggeredBy`, and the scaffold it reaches (RFC 0044 §4), on a fixture of its own. */
const effect = (id: string, kind: string, name: string, triggeredBy?: string[], module?: string): Record<string, unknown> => ({
  id, change: { kind: 'add' }, kind, name, trigger: 'when a comment is stored', ...(triggeredBy ? { triggeredBy } : {}), description: 'd', ...(module ? { module } : {}),
})

function plan(sideEffects: Array<Record<string, unknown>>, intents: Array<Record<string, unknown>> = []): PlanDraft {
  const fixture = loadCommentsPlan()
  return PlanDraftSchema.parse({ ...fixture, planVersion: 3, sideEffects, tasks: [...(fixture.tasks as unknown[]), ...intents] })
}

/** The task each side effect lands in, and which tasks wait for which. */
function where(derivation: PlanTaskDerivation): { tasks: Record<string, string>; dependsOn: Record<string, string[]> } {
  const tasks: Record<string, string> = {}
  for (const { task, step } of listPlanSteps(derivation)) for (const id of step.elementIds) if (/^(event|listener|job|mail)\./u.test(id)) tasks[id] = task.id
  return { tasks, dependsOn: Object.fromEntries(derivation.tasks.map((task) => [task.id, task.dependsOn])) }
}

const TRIGGERED = [
  effect('listener.NotifyAuthor', 'listener', 'NotifyAuthor', ['event.CommentPosted']),
  effect('event.CommentPosted', 'event', 'CommentPosted', ['action.comments.store']),
  effect('job.IndexReplies', 'job', 'IndexReplies', ['listener.NotifyAuthor']),
]

describe('work ordered by triggeredBy', () => {
  test('should place a listener that would land in Foundation with its event, and what it dispatches with it', () => {
    const { tasks } = where(derivePlanTasks(plan(TRIGGERED)))
    expect(tasks).toEqual({
      'job.IndexReplies': 'task/entity/model.comment',
      'listener.NotifyAuthor': 'task/entity/model.comment',
      'event.CommentPosted': 'task/entity/model.comment',
    })
  })

  test('should place an emitted side effect with its trigger, whose call is the use it is wired by, over the task its name gives', () => {
    const flagged = (triggeredBy?: string[]) => where(derivePlanTasks(plan([effect('event.PostFlagged', 'event', 'PostFlagged', triggeredBy)]))).tasks['event.PostFlagged']
    expect(flagged(['action.comments.store'])).toBe('task/entity/model.comment')
    expect(flagged()).toBe('task/entity/model.post')
  })

  test('should place a side effect after the side effect that triggers it, whatever the document order', () => {
    const { tasks } = where(derivePlanTasks(plan([...TRIGGERED].reverse())))
    expect(tasks['job.IndexReplies']).toBe('task/entity/model.comment')
  })

  test('should place a listener of an existing event, which orders nothing, with that event and note nothing unassigned', () => {
    const existing = { ...effect('event.CommentPosted', 'event', 'CommentPosted'), change: { kind: 'existing' } }
    const derivation = derivePlanTasks(plan([effect('listener.NotifyAuthor', 'listener', 'NotifyAuthor', ['event.CommentPosted']), existing]))
    expect(where(derivation).tasks['listener.NotifyAuthor']).toBe('task/entity/model.comment')
    expect(derivation.notes.filter((note) => note.kind === 'element-unassigned' && note.ids.includes('listener.NotifyAuthor'))).toEqual([])
    const without = derivePlanTasks(plan([effect('listener.NotifyAuthor', 'listener', 'NotifyAuthor'), existing]))
    expect(without.notes.some((note) => note.kind === 'element-unassigned' && note.ids.includes('listener.NotifyAuthor'))).toBe(true)
  })

  test('should keep a module listener out of a root slice, and leave a module side effect a root slice holds rather than refuse it', () => {
    const parsed = plan([effect('event.CommentPosted', 'event', 'CommentPosted', ['action.comments.store']), effect('listener.ChargeOnComment', 'listener', 'ChargeOnComment', ['event.CommentPosted'], 'billing')])
    const derivation = derivePlanTasks(parsed)
    const step = listPlanSteps(derivation).find(({ task, step: candidate }) => task.id === 'task/entity/model.comment' && candidate.kind === 'scaffold')!.step
    const scaffolded = planScaffoldOutput(parsed, step)
    expect(scaffolded.refusals.filter((refusal) => refusal.includes('ChargeOnComment'))).toEqual([])
    expect(scaffolded.files.some((file) => file.path.includes('ChargeOnComment'))).toBe(false)
  })

  test('should remove a class after what imports it when the trigger is dropped', () => {
    const drop = (entry: Record<string, unknown>) => ({ ...entry, change: { kind: 'drop', reason: 'unused' } })
    const derivation = derivePlanTasks(plan([drop(effect('event.PostFlagged', 'event', 'PostFlagged')), drop(effect('listener.CommentFlagNotifier', 'listener', 'CommentFlagNotifier', ['event.PostFlagged']))]))
    const { tasks, dependsOn } = where(derivation)
    expect(tasks).toEqual({ 'event.PostFlagged': 'task/entity/model.post', 'listener.CommentFlagNotifier': 'task/entity/model.comment' })
    expect(dependsOn['task/entity/model.post']).toContain('task/entity/model.comment')
    expect(dependsOn['task/entity/model.comment']).not.toContain('task/entity/model.post')
  })

  test('should leave a listener with no triggeredBy where its name places it', () => {
    const { tasks } = where(derivePlanTasks(plan([effect('listener.NotifyAuthor', 'listener', 'NotifyAuthor'), effect('event.CommentPosted', 'event', 'CommentPosted')])))
    expect(tasks['listener.NotifyAuthor']).toBe('task/foundation')
  })

  test('should make an emitter in another task wait for the side effect an intent places there, and only once triggeredBy says so', () => {
    const covering = [{ id: 'task.flags', entity: 'Post', summary: 'Flag a post.', covers: ['event.PostFlagged'], acceptance: [] }]
    const flagged = (triggeredBy?: string[]) => where(derivePlanTasks(plan([effect('event.PostFlagged', 'event', 'PostFlagged', triggeredBy)], covering)))
    expect(flagged(['action.comments.store']).tasks['event.PostFlagged']).toBe('task/entity/model.post')
    expect(flagged(['action.comments.store']).dependsOn['task/entity/model.comment']).toEqual(['task/entity/model.post'])
    expect(flagged().dependsOn['task/entity/model.comment']).toEqual([])
  })
})

describe('the scaffold of triggered side effects', () => {
  const output = () => {
    const parsed = plan(TRIGGERED)
    const step = listPlanSteps(derivePlanTasks(parsed)).find(({ task, step: candidate }) => task.id === 'task/entity/model.comment' && candidate.kind === 'scaffold')!.step
    return planScaffoldOutput(parsed, step)
  }

  test('should write a listener that imports the event its triggeredBy names, and list its registration', () => {
    const scaffolded = output()
    const listener = scaffolded.files.find((file) => file.path === 'app/Listeners/NotifyAuthor.ts')!
    expect(listener.contents).toContain("import { CommentPosted } from '../Events/CommentPosted'")
    expect(listener.contents).toContain('static override event = CommentPosted')
    expect(scaffolded.unwritten).toContainEqual({
      element: 'listener.NotifyAuthor',
      detail: 'registration',
      reason: 'register NotifyAuthor where the app registers its listeners (events.listen(NotifyAuthor)); its static event names the event and never registers it',
    })
  })

  test('should name the side effects an action triggers in its stub comment', () => {
    const controller = output().files.find((file) => file.path === 'app/Http/Controllers/CommentController.ts')!
    expect(controller.contents).toContain('// Planned trigger: it emits CommentPosted; write each call in this action itself, where plan:status reads it')
  })

  test('should write a listener whose event no step writes without the import, and say why', () => {
    const parsed = plan([effect('listener.NotifyAuthor', 'listener', 'NotifyAuthor', ['event.CommentPosted']), { ...effect('event.CommentPosted', 'event', 'CommentPosted'), change: { kind: 'existing' } }])
    const step = listPlanSteps(derivePlanTasks(parsed)).find(({ step: candidate }) => candidate.kind === 'scaffold' && candidate.generates.includes('listener.NotifyAuthor'))!.step
    const scaffolded = planScaffoldOutput(parsed, step)
    expect(scaffolded.files.find((file) => file.path === 'app/Listeners/NotifyAuthor.ts')!.contents).not.toContain('static override event')
    expect(scaffolded.unwritten).toContainEqual({ element: 'listener.NotifyAuthor', detail: 'static event', reason: 'app/Events/CommentPosted.ts neither exists nor exports CommentPosted by name, and this step does not write it, so the listener cannot import CommentPosted from it' })
  })

  test('should import an existing event only from where the import names it, never from a subdirectory', () => {
    const parsed = plan([effect('listener.NotifyAuthor', 'listener', 'NotifyAuthor', ['event.CommentPosted']), { ...effect('event.CommentPosted', 'event', 'CommentPosted'), change: { kind: 'existing' } }])
    const step = listPlanSteps(derivePlanTasks(parsed)).find(({ step: candidate }) => candidate.kind === 'scaffold' && candidate.generates.includes('listener.NotifyAuthor'))!.step
    const contents = (eventFiles: string[]) => emitPlanScaffold(parsed, step, { ...APP, eventFiles }).files.find((file) => file.path === 'app/Listeners/NotifyAuthor.ts')!.contents
    expect(contents(['app/Events/CommentPosted.ts'])).toContain("import { CommentPosted } from '../Events/CommentPosted'")
    expect(contents(['app/Events/Comments/CommentPosted.ts'])).not.toContain('static override event')
  })

  test('should not import an event whose name the listener file already binds, and say why', () => {
    const scaffolded = (listener: string, event: string) => {
      const parsed = plan([effect(`listener.${listener}`, 'listener', listener, [`event.${event}`]), effect(`event.${event}`, 'event', event, ['action.comments.store'])])
      const step = listPlanSteps(derivePlanTasks(parsed)).find(({ step: candidate }) => candidate.kind === 'scaffold' && candidate.generates.includes(`listener.${listener}`))!.step
      return emitPlanScaffold(parsed, step, APP)
    }
    for (const [listener, event] of [['CommentPosted', 'CommentPosted'], ['NotifyAuthor', 'Listener']]) {
      const output = scaffolded(listener, event)
      expect(output.files.find((file) => file.path === `app/Listeners/${listener}.ts`)!.contents).not.toContain('static override event')
      expect(output.unwritten.some((entry) => entry.element === `listener.${listener}` && entry.detail === 'static event' && entry.reason.startsWith(`importing ${event} would clash`))).toBe(true)
    }
  })
})
