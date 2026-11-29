import { describe, expect, test } from 'bun:test'

import { createDevCenterHandler } from '../src/dev-center'
import { inboxFromLessons, inboxFromLine, inboxFromPlans, readInbox, REMOTE_UNREAD, type InboxReport } from '../src/dev-center-inbox'
import { INBOX_JSON_PATH, INBOX_LINE_PATH } from '../src/dev-center-links'
import type { DevCenterPlan } from '../src/dev-center-page/plans'
import type { DocRef } from '../src/docs-index'
import type { PlanOverview } from '../src/docs-viewer-plans'
import type { FactoryStatusReport } from '../src/factory-status'

function plan(slug: string, overrides: Partial<DevCenterPlan> = {}): DevCenterPlan {
  return { file: `docs/plans/${slug}/plan.json`, slug, title: slug, standing: 'approved', entities: [], steps: [], waivers: [], next: [], status: `bunx guren plan:status docs/plans/${slug}/plan.json`, ...overrides }
}
const step = (id: string, state: DevCenterPlan['steps'][number]['state'], extra: Partial<DevCenterPlan['steps'][number]> = {}) => ({ id, task: 'Task', state, ...extra })
const overview = (plans: DevCenterPlan[], unreadable: PlanOverview['unreadable'] = []): PlanOverview => ({ schemaVersion: 1, plans, unreadable } as PlanOverview)

function doc(path: string, overrides: Partial<DocRef> = {}): DocRef {
  return { path, module: null, tags: [], entities: [], related: [], verified: [], issues: [], malformedIssues: [], links: [], citations: [], uncitedRules: [], hasFrontmatter: true, ...overrides } as DocRef
}

describe('the inbox (RFC 0040 §12)', () => {
  test('should list each plan decision a person owes, and the plans moving with the agent apart', () => {
    const { items, withAgent } = inboxFromPlans(overview([
      plan('draft', { standing: 'draft' }),
      plan('edited', { standing: 'unapproved' }),
      plan('stalled', { steps: [step('a', 'failed', { stall: { reason: 'Three continuations.' } as never })] }),
      plan('done', { steps: [step('a', 'verified')] }),
      plan('working', { steps: [step('a', 'verified'), step('b', 'not-run', { active: true })] }),
    ]))

    expect(items.map((item) => [item.kind, item.link, item.command])).toEqual([
      ['plan-review', '/_guren/plans/draft', 'bunx guren plan:approve docs/plans/draft/plan.json'],
      ['plan-review', '/_guren/plans/edited', 'bunx guren plan:approve docs/plans/edited/plan.json'],
      ['stalled-step', '/_guren/plans/stalled', undefined],
      ['plan-close', '/_guren/plans/done', 'bunx guren plan:close docs/plans/done/plan.json'],
    ])
    expect(withAgent).toMatchObject([{ kind: 'plan-progress', link: '/_guren/plans/working' }])
  })

  test('should propose each draft lesson, and no stable or deprecated one', () => {
    const items = inboxFromLessons([
      doc('docs/lessons/0001-a.md', { type: 'lesson', status: 'draft', lesson: { rule: 'Load a comment through its post' } as never }),
      doc('docs/lessons/0002-b.md', { type: 'lesson' }),
      doc('docs/lessons/0003-c.md', { type: 'lesson', status: 'deprecated' }),
      doc('docs/adr/0001-x.md', { type: 'adr', status: 'draft' }),
    ])

    expect(items).toEqual([expect.objectContaining({ kind: 'lesson', title: 'Lesson proposed: Load a comment through its post', file: 'docs/lessons/0001-a.md' })])
  })

  test('should list each stage factory:status reads missing, with its command', () => {
    const report = { reportVersion: 1, stages: [
      { stage: 'intake', status: 'missing', read: [], detail: 'no feature or defect issue template', fix: 'bunx guren add review' },
      { stage: 'plan', status: 'ready', read: [], detail: '1 plan file found' },
      { stage: 'merge', status: 'unknown', read: [], detail: 'read with --remote' },
    ] } as FactoryStatusReport

    expect(inboxFromLine(report)).toEqual([{ kind: 'line', title: 'Line: intake is missing', detail: 'no feature or defect issue template', command: 'bunx guren add review' }])
  })

  test('should say what it did not read, the pull requests and issues always among it, so an empty inbox is never read as nothing waiting', async () => {
    const report = await readInbox('/app', {
      plans: async () => overview([], [{ dir: 'docs/plans/x', reason: 'EACCES' }]),
      docs: async () => { throw new Error('EIO') },
    })

    expect(report.items).toEqual([])
    expect(report.unread).toEqual(['docs/ could not be read: EIO', 'docs/plans/x would not list, so its plans are missing: EACCES', REMOTE_UNREAD])
  })

  test('should serve the inbox and the line as JSON through the Dev Center', async () => {
    const handler = createDevCenterHandler({
      cwd: '/app',
      plans: async () => overview([plan('draft', { standing: 'draft' })]),
      inbox: { docs: async () => [], line: async () => ({ reportVersion: 1, stages: [] }) },
    })
    const inbox = (await (await handler.fetch(new Request(`http://127.0.0.1${INBOX_JSON_PATH}`))).json()) as InboxReport
    const line = await handler.fetch(new Request(`http://127.0.0.1${INBOX_LINE_PATH}`))

    expect(inbox.items).toMatchObject([{ kind: 'plan-review' }])
    expect(await line.json()).toEqual({ schemaVersion: 1, items: [] })

    const failing = createDevCenterHandler({ cwd: '/app', inbox: { line: async () => { throw new Error('introspection timed out') } } })
    const failed = await failing.fetch(new Request(`http://127.0.0.1${INBOX_LINE_PATH}`))
    expect(failed.status).toBe(503)
    expect(await failed.json()).toMatchObject({ error: { message: 'introspection timed out' } })
  })
})
