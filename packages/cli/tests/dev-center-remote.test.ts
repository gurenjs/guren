import { describe, expect, test } from 'bun:test'

import { createRemoteHandler, PULL_LIMIT, readInboxRemote, type RemoteOptions } from '../src/dev-center-remote'
import type { GhResult, GhRunner } from '../src/github-cli'

const REPO = 'github.com/acme/shop'
const ok = (value: unknown): GhResult => ({ ok: true, stdout: typeof value === 'string' ? value : JSON.stringify(value) })
const sha = (n: number) => String(n).padStart(40, '0')

interface Fake {
  pulls?: unknown[]
  issues?: unknown[]
  runs?: Record<string, unknown[]>
  contents?: Record<string, string>
  records?: Record<string, unknown>
}

function fake(world: Fake, calls: string[][] = []): RemoteOptions {
  const gh: GhRunner = async (args) => {
    calls.push([...args])
    if (args[0] === 'repo') return ok('https://github.com/acme/shop acme/shop main\n')
    if (args[0] === 'pr') return ok(world.pulls ?? [])
    if (args[0] === 'issue') return ok(world.issues ?? [])
    if (args[0] === 'run') return ok(world.runs?.[args[args.indexOf('--commit') + 1]!] ?? [])
    if (args[0] === 'api') {
      const path = args.find((arg) => arg.includes('/contents/'))!
      const content = world.contents?.[decodeURIComponent(path.split('/contents/')[1]!.split('?')[0]!)]
      return content === undefined ? { ok: false, stderr: 'HTTP 404' } : ok(Buffer.from(content).toString('base64'))
    }
    return { ok: false, stderr: `unexpected ${args.join(' ')}` }
  }
  return { gh, repositoryRoot: '/repo', downloadRecord: async (_gh, _repo, _id, head) => world.records?.[head] }
}

const pull = (n: number, extra: Record<string, unknown> = {}) => ({ number: n, title: `Change ${n}`, url: `https://github.com/acme/shop/pull/${n}`, headRefOid: sha(n), isDraft: false, files: [], ...extra })
const done = (conclusion = 'success') => [{ databaseId: 9, status: 'completed', conclusion }]
const record = (n: number, floor: string, holds: string[] = []) => ({ head: sha(n), floor, holds: holds.map((code) => ({ code, lane: 'medium' })) })

describe('the inbox remote half (RFC 0040 §12)', () => {
  test('should sort each pull request by its draft flag, its Change run and the record the run uploaded', async () => {
    const report = await readInboxRemote('/repo', fake({
      pulls: [pull(1, { isDraft: true }), pull(2), pull(3), pull(4), pull(5), pull(6), pull(7)],
      runs: { [sha(2)]: [{ databaseId: 9, status: 'in_progress', conclusion: '' }], [sha(3)]: done('failure'), [sha(4)]: done(), [sha(5)]: done(), [sha(6)]: done(), [sha(7)]: done() },
      records: { [sha(4)]: record(4, 'medium'), [sha(5)]: record(5, 'low', ['plan-step-unverified']), [sha(6)]: record(6, 'low') },
    }))

    expect(report.status).toBe('read')
    expect(report.items.map((item) => [item.kind, item.title])).toEqual([['held-change', '#4 Change 4'], ['held-change', '#5 Change 5']])
    expect(report.items[1]!.detail).toContain('held by plan-step-unverified')
    expect(report.withAgent.map((item) => item.kind)).toEqual(['change-draft', 'change-failed'])
    expect(report.flowing.map((item) => item.title)).toEqual(['#6 Change 6'])
    expect(report.pending.map((item) => [item.title, item.detail])).toEqual([
      ['#2 Change 2', 'Its change.yml run is in_progress.'],
      ['#7 Change 7', `Its run holds no readable guren-record-${sha(7).slice(0, 12)} (expired, or the upload failed).`],
    ])
  })

  test('should list a plan a pull request changes without its approvals, and a draft lesson at its head, inside the application only', async () => {
    const report = await readInboxRemote('/repo/apps/shop', fake({
      pulls: [pull(1, { files: [
        { path: 'apps/shop/docs/plans/checkout/plan.json' },
        { path: 'apps/shop/docs/plans/refunds/plan.json' }, { path: 'apps/shop/docs/plans/refunds/approvals.json' },
        { path: 'apps/shop/docs/lessons/0001-a.md' }, { path: 'apps/shop/docs/lessons/0002-b.md' },
        { path: 'apps/admin/docs/plans/other/plan.json' },
      ] })],
      contents: {
        'apps/shop/docs/lessons/0001-a.md': '---\ntype: lesson\nstatus: draft\nrule: Load a comment through its post\n---\n',
        'apps/shop/docs/lessons/0002-b.md': '---\ntype: lesson\nstatus: stable\nrule: Already accepted\n---\n',
      },
    }))

    expect(report.items.map((item) => [item.kind, item.file])).toEqual([['plan-pr', 'docs/plans/checkout/plan.json'], ['lesson-pr', 'docs/lessons/0001-a.md']])
    expect(report.items[1]!.title).toBe('Lesson proposed in #1: Load a comment through its post')
  })

  test('should list an open issue with no assignee and no label as intake, and keep only https links on the repository host', async () => {
    const report = await readInboxRemote('/repo', fake({
      issues: [
        { number: 10, title: 'Checkout breaks', url: 'https://github.com/acme/shop/issues/10', assignees: [], labels: [] },
        { number: 11, title: 'Assigned', url: 'https://github.com/acme/shop/issues/11', assignees: [{ login: 'a' }], labels: [] },
        { number: 12, title: 'Labelled', url: 'https://github.com/acme/shop/issues/12', assignees: [], labels: [{ name: 'bug' }] },
        { number: 13, title: 'Odd link', url: 'javascript:alert(1)', assignees: [], labels: [] },
      ],
      pulls: [pull(2, { url: 'https://evil.test/pull/2', isDraft: true })],
    }))

    expect(report.items.map((item) => [item.title, item.link])).toEqual([['Intake #10: Checkout breaks', 'https://github.com/acme/shop/issues/10'], ['Intake #13: Odd link', undefined]])
    expect(report.withAgent[0]!.link).toBeUndefined()
  })

  test('should say why nothing was read when gh cannot name the repository, and name a limit it reached', async () => {
    const none = await readInboxRemote('/repo', { gh: async () => ({ ok: false, stderr: 'gh: command not found' }), repositoryRoot: '/repo' })
    expect(none).toMatchObject({ status: 'unavailable', items: [] })
    expect(none.reason).toContain('no gh, no login, or no GitHub remote')

    const many = await readInboxRemote('/repo', fake({ pulls: Array.from({ length: PULL_LIMIT + 1 }, (_, index) => pull(index + 1, { isDraft: true })) }))
    expect(many.withAgent).toHaveLength(PULL_LIMIT)
    expect(many.unread).toEqual([`Only the first ${PULL_LIMIT} open pull requests were read.`])
  })

  test('should share one remote read among concurrent requests and reuse it until a fresh one is asked for', async () => {
    const calls: string[][] = []
    const handler = createRemoteHandler('/repo', fake({}, calls))
    const read = (query = '') => handler(new Request(`http://127.0.0.1/_guren/inbox/remote.json${query}`))
    const repoViews = () => calls.filter((args) => args[0] === 'repo').length

    await Promise.all([read(), read(), read()])
    expect(repoViews()).toBe(1)
    await read()
    expect(repoViews()).toBe(1)
    await read('?fresh=1')
    expect(repoViews()).toBe(2)
    expect(calls.find((args) => args[0] === 'pr')).toContain(REPO)
  })
})
