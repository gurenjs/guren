import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { parsePlanDocument } from '../src/plan-render'
import { composeScreensFixture } from '../src/plan/screens-fixture'
import { PlanSchema, type PlanDraft } from '../src/plan/schema'
import { derivePlanTasks, planScreensWrites } from '../src/plan/tasks'
import { validatePlan } from '../src/plan/validate'
import { loadApprovedCommentsPlan, loadCommentsPlan, planAppState } from './plan-fixture'

// oxlint-disable-next-line typescript/no-explicit-any -- the fixture is edited section by section
type Loose = any

const TEMPLATE = readFileSync(join(import.meta.dir, '../templates/scaffold/prototype/resources/js/prototype/index.ts'), 'utf8')

/** The approved comments fixture under screens first, its store action redirecting to `to`. */
function screensPlan(to: string): PlanDraft {
  const document: Loose = { ...loadApprovedCommentsPlan(), planVersion: 5, screens: 'first' }
  document.controllers[0].actions[0].response = { kind: 'redirect', to }
  return PlanSchema.parse(document)
}

function fixtureFor(to: string, manifest: Array<{ name: string; method: string; path: string }>): string {
  const plan = screensPlan(to)
  const writes = planScreensWrites(plan, derivePlanTasks(plan))
  if (!writes) throw new Error('no screens task')
  return composeScreensFixture(plan, writes, TEMPLATE, manifest).content ?? ''
}

describe('a redirect to a route name in the screens fixture', () => {
  test('should redirect by the name, not take it for a path', () => {
    const content = fixtureFor('posts.index', [{ name: 'posts.index', method: 'GET', path: '/posts' }])

    expect(content).toContain("    'comments.store': ({ redirect }) => redirect('posts.index'),")
    expect(content).not.toContain('/posts.index')
  })

  test('should fill a parameter of the named route from the route answering, by label', () => {
    const content = fixtureFor('posts.show', [{ name: 'posts.show', method: 'GET', path: '/posts/:postId' }])

    expect(content).toContain("    'comments.store': ({ params, redirect }) => redirect('posts.show', { postId: params.postId }),")
  })

  test('should leave a named route with an optional parameter unwritten, since the typed helper requires it', () => {
    const content = fixtureFor('posts.index', [{ name: 'posts.index', method: 'GET', path: '/posts/:page?' }])

    expect(content).toContain("    'comments.store': () => unwritten('comments.store redirect to posts.index'),")
  })

  test('should leave a name no GET route answers to unwritten', () => {
    const content = fixtureFor('posts.nowhere', [{ name: 'posts.index', method: 'GET', path: '/posts' }])

    expect(content).toContain("    'comments.store': () => unwritten('comments.store redirect to posts.nowhere'),")
  })
})

describe('plan:redirect-target', () => {
  const findings = (to: string, edit: (document: Loose) => void = () => {}, app = planAppState()): Array<[string, string | undefined]> => {
    const document: Loose = loadCommentsPlan()
    document.controllers[0].actions[0].response = { kind: 'redirect', to }
    edit(document)
    return validatePlan(parsePlanDocument(document), app)
      .filter((check) => check.key === 'plan:redirect-target')
      .map((check) => [check.status, check.elementId])
  }

  test('should accept a path and the name of a GET route the application registers', () => {
    expect(findings('/posts')).toEqual([])
    expect(findings('posts.index')).toEqual([])
  })

  test('should fail a name that is neither a path nor a route', () => {
    expect(findings('posts.nowhere')).toEqual([['fail', 'action.comments.store']])
  })

  test('should fail a name that is a route of another method', () => {
    expect(findings('comments.store')).toEqual([['fail', 'action.comments.store']])
  })

  test('should accept an absolute URL, which a controller may redirect to', () => {
    expect(findings('https://checkout.example.com/session')).toEqual([])
  })

  test('should fail a registered name the plan drops or renames', () => {
    const route = (change: Loose) => (document: Loose) => {
      document.routes.push({ id: 'route.posts.index', change, method: 'GET', path: '/posts', name: change.kind === 'rename' ? 'posts.list' : 'posts.index', action: 'action.posts.index', middleware: [], bind: [] })
      document.controllers.push({ id: 'controller.post', change: { kind: 'existing' }, className: 'PostController', actions: [{ id: 'action.posts.index', change: { kind: 'existing' }, name: 'index', authorization: { middleware: [] }, response: { kind: 'inertia', view: 'view.posts.index' }, rules: [] }] })
    }

    expect(findings('posts.index', route({ kind: 'drop', reason: 'gone' }))).toEqual([['fail', 'action.comments.store']])
    expect(findings('posts.index', route({ kind: 'rename', from: 'posts.index' }))).toEqual([['fail', 'action.comments.store']])
  })

  test('should only warn on a name absent while the routes of a module were not read', () => {
    expect(findings('billing.index', () => {}, planAppState({ routesSkipped: ['modules/billing could not be imported'] }))).toEqual([['warn', 'action.comments.store']])
  })

  test('should not judge the redirect of an action the plan drops', () => {
    expect(findings('posts.nowhere', (document) => {
      document.controllers[0].actions[0].change = { kind: 'drop', reason: 'gone' }
    })).toEqual([])
  })
})

describe('plan:column-default', () => {
  const findings = (value: string): Array<[string, string | undefined]> => {
    const document: Loose = loadCommentsPlan()
    document.models[1].columns.find((column: Loose) => column.id === 'column.comment.createdAt').default = value
    return validatePlan(parsePlanDocument(document), planAppState())
      .filter((check) => check.key === 'plan:column-default')
      .map((check) => [check.status, check.elementId])
  }

  test('should fail a bare now on a datetime column, which the scaffold writes as SQL naming a column', () => {
    expect(findings('now')).toEqual([['fail', 'column.comment.createdAt']])
    expect(findings('NOW')).toEqual([['fail', 'column.comment.createdAt']])
  })

  test('should accept now() and current_timestamp', () => {
    expect(findings('now()')).toEqual([])
    expect(findings('current_timestamp')).toEqual([])
  })
})
