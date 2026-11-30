import { describe, expect, test } from 'bun:test'

import { parsePlanDocument } from '../src/plan-render'
import { planLinks } from '../src/plan/render'
import { emitPlanTests } from '../src/plan/scaffold-tests'
import { PlanDraftSchema, type PlanDraft, type PlanSideEffect } from '../src/plan/schema'
import { derivePlanTasks, findPlanStep } from '../src/plan/tasks'
import { validatePlan, type PlanCheckResult } from '../src/plan/validate'
import { versionFor } from '../src/plan/version'
import { approvedAgainst, loadCommentsPlan, planAppState } from './plan-fixture'

/** A plan's event flow (RFC 0044 §4): `triggeredBy`, a flow's `event` node, `expect.sideEffects`, and version 3. */
const effect = (id: string, kind: PlanSideEffect['kind'], triggeredBy?: string[]): Record<string, unknown> => ({
  id,
  change: { kind: 'add' },
  kind,
  name: id.split('.').pop()!,
  trigger: 'when a comment is stored',
  ...(triggeredBy ? { triggeredBy } : {}),
  description: 'a side effect',
})

/** The comments fixture at `version`, with `sideEffects` and whatever `edit` changes. */
function document(version: number, sideEffects: Array<Record<string, unknown>>, edit: (plan: Record<string, any>) => void = () => {}): Record<string, any> {
  const plan = { ...loadCommentsPlan(), planVersion: version, sideEffects } as Record<string, any>
  edit(plan)
  return plan
}

const parse = (input: Record<string, unknown>): PlanDraft => PlanDraftSchema.parse(input)
const findings = (plan: PlanDraft, key: string): PlanCheckResult[] => validatePlan(plan, planAppState()).filter((result) => result.key === key)

describe('the plan event flow schema', () => {
  test('should refuse the event flow below version 3, naming what needs it', () => {
    const below = PlanDraftSchema.safeParse(document(2, [effect('event.CommentCreated', 'event', ['action.comments.store'])], (plan) => {
      plan.flows = [{ id: 'flow.comment', change: { kind: 'add' }, title: 'Commenting', nodes: [{ id: 'created', label: 'Created', kind: 'event' }], edges: [] }]
      plan.tasks[0].acceptance[0].expect.sideEffects = [{ element: 'event.CommentCreated' }]
    }))
    expect(below.success).toBe(false)
    const issues = below.success ? [] : below.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    expect(issues).toEqual([
      'sideEffects.triggeredBy: needs planVersion 3',
      'flows.nodes (event): needs planVersion 3',
      'tasks.acceptance.expect.sideEffects: needs planVersion 3',
    ])
  })

  test('should read a version 3 plan, and keep a version 1 or 2 plan that uses none of it', () => {
    expect(parse(document(3, [effect('event.CommentCreated', 'event', ['action.comments.store'])])).sideEffects[0]?.triggeredBy).toEqual(['action.comments.store'])
    expect(parse(document(1, [effect('event.CommentCreated', 'event')])).planVersion).toBe(1)
    expect(parse(document(2, [effect('event.CommentCreated', 'event')])).planVersion).toBe(2)
  })

  test('should refuse an empty triggeredBy and an empty expect.sideEffects, which are absent instead', () => {
    expect(PlanDraftSchema.safeParse(document(3, [effect('event.CommentCreated', 'event', [])])).success).toBe(false)
    expect(PlanDraftSchema.safeParse(document(3, [], (plan) => { plan.tasks[0].acceptance[0].expect.sideEffects = [] })).success).toBe(false)
  })

  test('should move a version up to the lowest one that reads the content, never down', () => {
    expect(versionFor({}, 1)).toBe(1)
    expect(versionFor({ env: [] }, 1)).toBe(2)
    expect(versionFor({ sideEffects: [{ triggeredBy: ['action.x'] }] }, 1)).toBe(3)
    expect(versionFor({ flows: [{ nodes: [{ kind: 'event' }] }] }, 2)).toBe(3)
    expect(versionFor({ tasks: [{ acceptance: [{ expect: { sideEffects: [] } }] }] }, 2)).toBe(3)
    expect(versionFor({}, 3)).toBe(3)
  })
})

describe('plan:trigger-kind and plan:expected-side-effect', () => {
  test('should pass triggers of the kinds the table allows', () => {
    const plan = parse(document(3, [
      effect('event.CommentCreated', 'event', ['action.comments.store']),
      effect('listener.NotifyAuthor', 'listener', ['event.CommentCreated']),
      effect('mail.CommentMail', 'mail', ['listener.NotifyAuthor']),
      effect('job.IndexComment', 'job', ['action.comments.store', 'listener.NotifyAuthor']),
    ]))
    expect(findings(plan, 'plan:trigger-kind')).toEqual([])
    expect(findings(plan, 'plan:reference').filter((result) => result.elementId?.startsWith('event.') || result.elementId?.includes('.Notify'))).toEqual([])
  })

  test('should fail a listener with no event or two, and a trigger of a kind that cannot cause the side effect', () => {
    const plan = parse(document(3, [
      effect('event.CommentCreated', 'event', ['mail.CommentMail']),
      effect('event.CommentDeleted', 'event'),
      effect('listener.NotifyAuthor', 'listener', ['event.CommentCreated', 'event.CommentDeleted']),
      effect('listener.LogComment', 'listener', ['action.comments.store']),
      effect('mail.CommentMail', 'mail', ['event.CommentCreated']),
    ]))
    expect(findings(plan, 'plan:trigger-kind').map((result) => [result.elementId, result.status, result.message])).toEqual([
      ['event.CommentCreated', 'fail', 'Event "CommentCreated" names "mail.CommentMail", a mail, as a trigger; it takes an action, a job or a listener that emits it.'],
      ['listener.NotifyAuthor', 'fail', 'Listener "NotifyAuthor" names 2 triggers; it takes exactly one event, the one it handles.'],
      ['listener.LogComment', 'fail', 'Listener "LogComment" names "action.comments.store", an action, as a trigger; it takes exactly one event, the one it handles.'],
      ['mail.CommentMail', 'fail', 'Mail "CommentMail" names "event.CommentCreated", an event, as a trigger; it takes an action, a job or a listener that sends it.'],
    ])
    expect(findings(plan, 'plan:trigger-kind').every((result) => result.translations?.ja !== undefined)).toBe(true)
  })

  test('should leave a trigger of the wrong section to plan:reference', () => {
    const plan = parse(document(3, [effect('event.CommentCreated', 'event', ['view.posts.show'])]))
    expect(findings(plan, 'plan:trigger-kind')).toEqual([])
    expect(findings(plan, 'plan:reference').map((result) => result.message)).toContain('The trigger of "CommentCreated" names "view.posts.show", which is a views element; actions or sideEffects was expected.')
  })

  test('should fail a behaviour that expects a listener, and pass one that expects an event', () => {
    const plan = parse(document(3, [effect('event.CommentCreated', 'event'), effect('listener.NotifyAuthor', 'listener', ['event.CommentCreated'])], (draft) => {
      draft.tasks[0].acceptance[0].expect.sideEffects = [{ element: 'event.CommentCreated' }, { element: 'listener.NotifyAuthor', times: 0 }]
    }))
    expect(findings(plan, 'plan:expected-side-effect').map((result) => [result.elementId, result.status])).toEqual([['AC-comments-1', 'fail']])
  })

  test('should fail a flow event step naming a side effect that is no event', () => {
    const flow = (element: string) => [{ id: 'flow.comment', change: { kind: 'add' }, title: 'Commenting', nodes: [{ id: 'step', label: 'Step', kind: 'event', element }], edges: [] }]
    const wrong = parse(document(3, [effect('job.IndexComment', 'job')], (draft) => { draft.flows = flow('job.IndexComment') }))
    expect(findings(wrong, 'plan:reference').map((result) => result.message)).toContain('Flow step "Step" is an event step but names "job.IndexComment", which is a job.')
    const right = parse(document(3, [effect('event.CommentCreated', 'event')], (draft) => { draft.flows = flow('event.CommentCreated') }))
    expect(findings(right, 'plan:reference').filter((result) => result.elementId === 'flow.comment')).toEqual([])
  })
})

describe('the readers of a version 3 plan before they act on it', () => {
  test('should fail a behaviour that expects one side effect twice', () => {
    const plan = parse(document(3, [effect('job.IndexComment', 'job')], (draft) => {
      draft.tasks[0].acceptance[0].expect.sideEffects = [{ element: 'job.IndexComment' }, { element: 'job.IndexComment', times: 0 }]
    }))
    expect(findings(plan, 'plan:expected-side-effect').map((result) => result.message)).toEqual([
      'Behaviour "AC-comments-1" expects "job.IndexComment" twice; state it once, with the count it must happen.',
    ])
  })

  test('should write an expected side effect whose class the test cannot import yet as an unwritten() call', () => {
    const input = approvedAgainst(document(3, [effect('job.IndexComment', 'job', ['action.comments.store'])], (draft) => {
      draft.tasks[0].acceptance[0].expect.sideEffects = [{ element: 'job.IndexComment', times: 0 }]
    }))
    const plan = parsePlanDocument(input)
    const derivation = derivePlanTasks(plan)
    const found = findPlanStep(derivation, 'task/entity/model.comment/tests')!
    const output = emitPlanTests(plan, derivation, found.task, found.step, { slug: 'comments', planFile: 'comments.plan.json' }, { entry: 'src/app.ts', modelFiles: { Comment: 'app/Models/Comment.ts', Post: 'app/Models/Post.ts' } })
    expect(output.unwritten).toContainEqual({ element: 'AC-comments-1', detail: 'sideEffects job.IndexComment times 0', reason: 'no file at app/Jobs/IndexComment.ts exports IndexComment yet, so the test cannot import it' })
    expect(output.file.contents).toMatch(/unwritten\(.sideEffects job\.IndexComment times 0: no file at app\/Jobs\/IndexComment\.ts exports IndexComment yet/)
  })

  test('should count a side effect that must happen as failing on a missing route, and one that must not as passing there', () => {
    const skeleton = (times?: number) => {
      const input = approvedAgainst(document(3, [effect('job.IndexComment', 'job', ['action.comments.store'])], (draft) => {
        draft.tasks[0].acceptance[0].expect = { sideEffects: [{ element: 'job.IndexComment', ...(times === undefined ? {} : { times }) }] }
      }))
      const plan = parsePlanDocument(input)
      const derivation = derivePlanTasks(plan)
      const found = findPlanStep(derivation, 'task/entity/model.comment/tests')!
      const output = emitPlanTests(plan, derivation, found.task, found.step, { slug: 'comments', planFile: 'comments.plan.json' }, { entry: 'src/app.ts', modelFiles: { Comment: 'app/Models/Comment.ts', Post: 'app/Models/Post.ts' } })
      return output.unwritten.filter((entry) => entry.element === 'AC-comments-1').map((entry) => entry.detail)
    }
    expect(skeleton()).toEqual(['sideEffects job.IndexComment'])
    expect(skeleton(0)).toEqual(['sideEffects job.IndexComment times 0', 'expect'])
  })

  test('should link a side effect to its triggers and a behaviour to the side effects it expects on the page', () => {
    const plan = parse(document(3, [effect('job.IndexComment', 'job', ['action.comments.store'])], (draft) => {
      draft.tasks[0].acceptance[0].expect.sideEffects = [{ element: 'job.IndexComment' }]
    }))
    expect(planLinks(plan)).toEqual(expect.arrayContaining([
      { from: 'job.IndexComment', to: 'action.comments.store', label: 'triggered by' },
      { from: 'AC-comments-1', to: 'job.IndexComment', label: 'expects side effect' },
    ]))
  })
})
