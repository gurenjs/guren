import { describe, expect, test } from 'bun:test'

import { laneForecastCheck } from '../src/plan-render'
import { formatPlanLaneForecast, planLaneForecast } from '../src/plan/lane-forecast'
import { PlanDraftSchema } from '../src/plan/schema'
import { loadCommentsPlan } from './plan-fixture'

const plan = (edit: (document: Record<string, any>) => void = () => {}) => {
  const document = loadCommentsPlan() as Record<string, any>
  edit(document)
  return PlanDraftSchema.parse(document)
}

const forecast = (edit?: (document: Record<string, any>) => void) => planLaneForecast(plan(edit)).map((entry) => [entry.id, entry.change, entry.lane, entry.fact])

describe('planLaneForecast (RFC 0040 §5)', () => {
  test('should list the edits to existing code and leave out what the plan adds', () => {
    // The comments plan adds a model, its controller, routes, a policy and validators, and edits the post model and page.
    expect(forecast()).toEqual([
      ['model.post', 'alter', 'medium', 'source-edited'],
      ['view.posts.show', 'alter', 'medium', 'source-edited'],
    ])
  })

  test('should forecast a dropped column and policy as always high, and a column added to an existing table as medium', () => {
    const entries = forecast((document) => {
      const post = document.models.find((model: { id: string }) => model.id === 'model.post')
      post.columns.push(
        { id: 'column.post.summary', change: { kind: 'add' }, name: 'summary', type: 'text', nullable: true, unique: false, index: false },
        { id: 'column.post.legacy', change: { kind: 'drop', reason: 'unused' }, name: 'legacy', type: 'text', nullable: true, unique: false, index: false },
      )
      document.policies[0].change = { kind: 'drop', reason: 'comments go public' }
    })
    expect(entries).toContainEqual(['column.post.summary', 'add', 'medium', 'schema-changed'])
    expect(entries).toContainEqual(['column.post.legacy', 'drop', 'high', 'migration-destructive'])
    expect(entries).toContainEqual(['policy.comment', 'drop', 'high', 'policy-removed'])
    // An added model's columns are its table's creation.
    expect(entries.filter(([id]) => String(id).startsWith('column.comment.'))).toEqual([])
  })

  test('should read what the declaration matcher cannot own: a module model, a renamed table or route, an edited route, a provider file', () => {
    const entries = forecast((document) => {
      document.models.push({ id: 'model.invoice', change: { kind: 'add' }, name: 'Invoice', table: 'invoices', module: 'billing', columns: [], relationships: [], fillable: [] })
      const post = document.models.find((model: { id: string }) => model.id === 'model.post')
      post.tableRenamedFrom = 'blog_posts'
      document.routes[0].change = { kind: 'rename', from: 'comments.create' }
      document.routes[1].change = { kind: 'alter' }
      document.planVersion = 2
      document.providers = [{ id: 'provider.queue', change: { kind: 'add' }, className: 'QueueProvider', purpose: 'binds the queue' }]
    })
    expect(entries).toContainEqual(['model.invoice', 'add', 'medium', 'file-added'])
    expect(entries).toContainEqual(['model.post', 'alter', 'high', 'migration-destructive'])
    expect(entries).toContainEqual(['route.comments.store', 'rename', 'medium', 'route-changed'])
    expect(entries).toContainEqual(['route.comments.destroy', 'alter', 'medium', 'source-edited'])
    expect(entries).toContainEqual(['provider.queue', 'add', 'medium', 'file-added'])
  })

  test('should read a single-file generator as declared and a blueprint as read by a person', () => {
    expect(forecast((document) => {
      document.commands = [
        { id: 'command.provider', command: 'guren make:provider Queue', reason: 'binds the queue' },
        { id: 'command.auth', command: 'guren make:auth', reason: 'sign-in' },
      ]
    })).toContainEqual(['command.auth', 'add', 'medium', 'file-added'])
    expect(forecast((document) => {
      document.commands = [{ id: 'command.provider', command: 'guren make:provider Queue', reason: 'binds the queue' }]
    }).map(([id]) => id)).not.toContain('command.provider')
  })

  test('should print the forecast as plan:approve prints it, and pin it to the page as an advisory check', () => {
    expect(formatPlanLaneForecast(planLaneForecast(plan()))).toEqual([
      'A person will still read the implementation of:',
      '  - model.post       alter    medium (source-edited: edits an existing model)',
      '  - view.posts.show  alter    medium (source-edited: edits existing source)',
      'Everything else this plan adds can merge on evidence once enforcement is on.',
    ])
    expect(laneForecastCheck(plan())).toMatchObject({ key: 'plan:lane-forecast', status: 'warn', advisory: true })
    const nothing = plan((document) => {
      document.models = document.models.filter((model: { id: string }) => model.id !== 'model.post')
      document.views = []
    })
    expect(laneForecastCheck(nothing)).toBeUndefined()
    expect(formatPlanLaneForecast([])[0]).toStartWith('Everything this plan changes can merge on evidence')
  })
})
