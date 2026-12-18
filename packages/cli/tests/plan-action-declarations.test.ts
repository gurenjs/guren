import { describe, expect, test } from 'bun:test'

import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { validatePlan, type PlanCheckResult } from '../src/plan/validate'
import { versionFor } from '../src/plan/version'
import { loadCommentsPlan, planAppState as appState } from './plan-fixture'

/** The comments fixture at version 8: `store` takes a body and signs in, `destroy` asks `policy.comment` to delete. */
function plan(): PlanDraft {
  return PlanDraftSchema.parse({ ...loadCommentsPlan(), planVersion: 8 })
}

function keyed(results: PlanCheckResult[]): string[] {
  return results.filter((result) => result.status !== 'pass').map((result) => `${result.status} ${result.key} ${result.elementId ?? ''}`)
}

function withoutForbidden(draft: PlanDraft): PlanDraft {
  for (const task of draft.tasks) task.acceptance = task.acceptance.filter((behaviour) => behaviour.kind !== 'forbidden')
  return draft
}

describe('an action that reads no body', () => {
  test('should need no body validator on a body-carrying route', () => {
    const draft = plan()
    draft.controllers[0].actions[0].body = undefined
    expect(keyed(validatePlan(draft, appState()))).toContain('warn plan:route-body route.comments.store')

    draft.controllers[0].actions[0].noBody = true
    expect(keyed(validatePlan(draft, appState()))).not.toContain('warn plan:route-body route.comments.store')
  })

  test('should fail beside a body validator', () => {
    const draft = plan()
    draft.controllers[0].actions[0].noBody = true

    expect(keyed(validatePlan(draft, appState()))).toContain('fail plan:action-no-body action.comments.store')
  })
})

describe('an action every signed-in user may run', () => {
  test('should need no policy on a mutating authenticated route', () => {
    const draft = plan()
    expect(keyed(validatePlan(draft, appState()))).toContain('warn plan:route-authorization route.comments.store')

    draft.controllers[0].actions[0].authorization.anyUser = true
    expect(keyed(validatePlan(draft, appState()))).not.toContain('warn plan:route-authorization route.comments.store')
  })

  test('should need no forbidden behaviour beside its policy ability', () => {
    const draft = withoutForbidden(plan())
    const forbidden = (results: PlanCheckResult[]) =>
      results.filter((result) => result.key === 'plan:acceptance' && result.message.includes('"forbidden"')).map((result) => result.elementId)
    expect(forbidden(validatePlan(draft, appState()))).toEqual(['route.comments.destroy'])

    draft.controllers[0].actions[1].authorization.anyUser = true
    expect(forbidden(validatePlan(draft, appState()))).toEqual([])
  })

  test('should warn on a route that requires no sign-in', () => {
    const draft = plan()
    draft.controllers[0].actions[0].authorization.anyUser = true
    draft.controllers[0].actions[0].authorization.middleware = []
    draft.routes[0].middleware = []

    expect(keyed(validatePlan(draft, appState()))).toContain('warn plan:any-user route.comments.store')
  })
})

describe('plan version 8', () => {
  test('should hold both declarations, and nothing at version 7', () => {
    const document = loadCommentsPlan() as Record<string, any>
    const store = document.controllers[0].actions[0]
    delete store.body
    store.noBody = true

    expect(PlanDraftSchema.safeParse({ ...document, planVersion: 7 }).error?.issues.map((issue) => issue.message)).toEqual(['needs planVersion 8'])
    expect(PlanDraftSchema.safeParse({ ...document, planVersion: 8 }).success).toBe(true)
    expect(versionFor({ controllers: [{ actions: [{ noBody: true, authorization: {} }] }] }, 1)).toBe(8)
    expect(versionFor({ controllers: [{ actions: [{ authorization: { anyUser: true } }] }] }, 1)).toBe(8)
    expect(versionFor({ controllers: [{ actions: [{ authorization: {} }] }] }, 1)).toBe(1)
  })

  test('should take true or nothing, so a plan that says false hashes as no other', () => {
    const document = loadCommentsPlan() as Record<string, any>
    document.controllers[0].actions[1].authorization.anyUser = false

    expect(PlanDraftSchema.safeParse({ ...document, planVersion: 8 }).success).toBe(false)
  })
})
