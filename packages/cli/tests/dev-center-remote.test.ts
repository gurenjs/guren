import { describe, expect, test } from 'bun:test'

import { createRemoteHandler, PULL_FILES_LIMIT, PULL_LIMIT, readInboxRemote, recordVerdict, type RemoteOptions } from '../src/dev-center-remote'
import type { GhResult, GhRunner } from '../src/github-cli'

const REPO = 'github.com/acme/shop'
const ok = (value: unknown): GhResult => ({ ok: true, stdout: typeof value === 'string' ? value : JSON.stringify(value) })
const sha = (n: number) => n.toString(16).padStart(40, '0')
const MAIN = sha(0xa0)
const RELEASE = sha(0xb0)

interface Fake {
  pulls?: unknown[]
  issues?: unknown[]
  /** Runs per head, newest first. */
  runs?: Record<string, unknown[]>
  /** Records per run id. */
  records?: Record<number, unknown>
  contents?: Record<string, string>
  /** Bases on each base branch; `main` holds MAIN by default. */
  branches?: Record<string, string[]>
  repoFails?: boolean
}

function fake(world: Fake, calls: string[][] = []): RemoteOptions {
  const gh: GhRunner = async (args) => {
    calls.push([...args])
    if (args[0] === 'repo') return world.repoFails ? { ok: false, stderr: 'gh: could not resolve host' } : ok('https://github.com/acme/shop acme/shop main\n')
    if (args[0] === 'pr') return ok(world.pulls ?? [])
    if (args[0] === 'issue') return ok(world.issues ?? [])
    if (args[0] === 'run') return ok(world.runs?.[args[args.indexOf('--commit') + 1]!] ?? [])
    const path = args.find((arg) => arg.startsWith('repos/'))!
    if (path.includes('/compare/')) {
      const [base, branch] = path.split('/compare/')[1]!.split('...')
      return ok((world.branches ?? { main: [MAIN] })[decodeURIComponent(branch!)]?.includes(base!) ? 'ahead' : 'diverged')
    }
    const content = world.contents?.[decodeURIComponent(path.split('/contents/')[1]!.split('?')[0]!)]
    return content === undefined ? { ok: false, stderr: 'HTTP 404' } : ok(Buffer.from(content).toString('base64'))
  }
  return { gh, repositoryRoot: '/repo', downloadRecord: async (_gh, _repo, runId) => world.records?.[runId] }
}

const pull = (n: number, extra: Record<string, unknown> = {}) => ({ number: n, title: `Change ${n}`, url: `https://github.com/acme/shop/pull/${n}`, headRefOid: sha(n), baseRefName: 'main', isDraft: false, files: [], ...extra })
const run = (id: number, conclusion = 'success', status = 'completed') => ({ databaseId: id, status, conclusion })
const record = (n: number, floor: unknown, holds: unknown[] = [], extra: Record<string, unknown> = {}) => ({ head: sha(n), base: MAIN, floor, holds: holds.map((code) => (typeof code === 'string' ? { code, lane: 'medium' } : code)), gate: { ok: true }, ...extra })

describe('the inbox remote half (RFC 0040 §12)', () => {
  test('should sort each pull request by its draft flag, its Change runs and the record a run uploaded', async () => {
    const report = await readInboxRemote('/repo', fake({
      pulls: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => pull(n, n === 1 ? { isDraft: true } : {})),
      runs: { [sha(2)]: [run(20, '', 'in_progress')], [sha(3)]: [run(30, 'failure')], [sha(4)]: [run(40)], [sha(5)]: [run(50)], [sha(6)]: [run(60)], [sha(7)]: [run(70)], [sha(8)]: [run(80, 'failure')] },
      records: { 40: record(4, 'medium'), 50: record(5, 'low', ['plan-step-unverified']), 60: record(6, 'low'), 80: record(8, 'low', [], { gate: { ok: false } }) },
    }))

    expect(report.status).toBe('read')
    expect(report.items.map((item) => item.title)).toEqual(['#4 Change 4', '#5 Change 5'])
    expect(report.items[1]!.detail).toContain('held by plan-step-unverified')
    expect(report.withAgent.map((item) => [item.title, item.detail])).toEqual([
      ['#1 Change 1', 'A draft pull request: the agent has not handed it over.'],
      ['#3 Change 3', 'Its change.yml run ended failure before it recorded the change: the agent\'s to fix.'],
      ['#8 Change 8', 'Its gate failed: the agent\'s to fix.'],
    ])
    expect(report.flowing.map((item) => item.title)).toEqual(['#6 Change 6'])
    expect(report.pending.map((item) => item.title)).toEqual(['#2 Change 2', '#7 Change 7'])
  })

  test('should pass over a skipped or cancelled run and a record made against another base, so neither hides the verdict before it', async () => {
    const report = await readInboxRemote('/repo', fake({
      pulls: [pull(1), pull(2)],
      branches: { main: [MAIN], release: [RELEASE] },
      runs: { [sha(1)]: [run(11, 'skipped'), run(12, 'cancelled'), run(13)], [sha(2)]: [run(21), run(22)] },
      records: { 13: record(1, 'high'), 21: record(2, 'low', [], { base: RELEASE }), 22: record(2, 'medium') },
    }))

    expect(report.items.map((item) => [item.title, item.detail])).toEqual([['#1 Change 1', 'Approve it or request changes: floor high.'], ['#2 Change 2', 'Approve it or request changes: floor medium.']])
  })

  test('should read a malformed record as not judged, never as low and never as a failed inbox', async () => {
    expect(recordVerdict(record(1, null))).toBeUndefined()
    expect(recordVerdict(record(1, 'low', [null]))).toBeUndefined()
    expect(recordVerdict(record(1, 'low', [], { head: 'not-a-sha' }))).toBeUndefined()
    const report = await readInboxRemote('/repo', fake({ pulls: [pull(1), pull(2)], runs: { [sha(1)]: [run(10)], [sha(2)]: [run(20)] }, records: { 10: record(1, null), 20: record(2, 'low', [null]) } }))

    expect(report.status).toBe('read')
    expect(report.flowing).toEqual([])
    expect(report.pending.map((item) => item.title)).toEqual(['#1 Change 1', '#2 Change 2'])
  })

  test('should list a plan changed without its approvals and a draft lesson at the head, in the application only, and none deleted', async () => {
    const report = await readInboxRemote('/repo/apps/shop', fake({
      pulls: [pull(1, { files: [
        { path: 'apps/shop/docs/plans/checkout/plan.json', changeType: 'MODIFIED' },
        { path: 'apps/shop/docs/plans/refunds/plan.json', changeType: 'MODIFIED' }, { path: 'apps/shop/docs/plans/refunds/approvals.json', changeType: 'ADDED' },
        { path: 'apps/shop/docs/plans/billing/plan.json', changeType: 'MODIFIED' }, { path: 'apps/shop/docs/plans/billing/approvals.json', changeType: 'DELETED' },
        { path: 'apps/shop/docs/plans/old/plan.json', changeType: 'DELETED' },
        { path: 'apps/shop/docs/lessons/0001-a.md', changeType: 'ADDED' }, { path: 'apps/shop/docs/lessons/0002-b.md', changeType: 'MODIFIED' },
        { path: 'apps/shop/docs/lessons/0003-c.md', changeType: 'DELETED' },
        { path: 'apps/admin/docs/plans/other/plan.json', changeType: 'ADDED' },
      ] })],
      contents: {
        'apps/shop/docs/lessons/0001-a.md': '---\ntype: lesson\nstatus: draft\nrule: Load a comment through its post\n---\n',
        'apps/shop/docs/lessons/0002-b.md': '---\ntype: lesson\nstatus: stable\nrule: Already accepted\n---\n',
      },
    }))

    expect(report.items.map((item) => [item.kind, item.file])).toEqual([
      ['plan-pr', 'docs/plans/checkout/plan.json'],
      ['plan-pr', 'docs/plans/billing/plan.json'],
      ['lesson-pr', 'docs/lessons/0001-a.md'],
    ])
  })

  test('should name what it could not read: a lesson that would not load, a pull request past the files gh lists, and the limits', async () => {
    const files = Array.from({ length: PULL_FILES_LIMIT }, (_, index) => ({ path: `src/file-${index}.ts`, changeType: 'MODIFIED' }))
    const report = await readInboxRemote('/repo', fake({ pulls: [pull(1, { files: [...files.slice(1), { path: 'docs/lessons/0009-x.md', changeType: 'ADDED' }] })] }))

    expect(report.unread).toEqual([
      `#1 changes more files than gh lists (${PULL_FILES_LIMIT}): plans and lessons past them are not read.`,
      'docs/lessons/0009-x.md in #1 could not be read, so whether it is a draft lesson is not known.',
    ])
    const many = await readInboxRemote('/repo', fake({ pulls: Array.from({ length: PULL_LIMIT + 1 }, (_, index) => pull(index + 1, { isDraft: true })) }))
    expect(many.withAgent).toHaveLength(PULL_LIMIT)
    expect(many.unread).toEqual([`Only the first ${PULL_LIMIT} open pull requests were read.`])
  })

  test('should list an untriaged issue as intake, keep only https links on the repository host, and open a pull request on its change page', async () => {
    const report = await readInboxRemote('/repo', fake({
      issues: [
        { number: 10, title: 'Checkout breaks', url: 'https://github.com/acme/shop/issues/10', assignees: [], labels: [] },
        { number: 11, title: 'Assigned', url: 'https://github.com/acme/shop/issues/11', assignees: [{ login: 'a' }], labels: [] },
        { number: 12, title: 'Labelled', url: 'https://github.com/acme/shop/issues/12', assignees: [], labels: [{ name: 'bug' }] },
        { number: 13, title: 'Odd link', url: 'javascript:alert(1)', assignees: [], labels: [] },
        { number: 14, title: 'Sweep: spec drift', url: 'https://github.com/acme/shop/issues/14', assignees: [], labels: [{ name: 'guren:sweep' }] },
        { number: 15, title: 'Sweep: docs, triaged', url: 'https://github.com/acme/shop/issues/15', assignees: [], labels: [{ name: 'guren:sweep' }, { name: 'docs' }] },
      ],
      pulls: [pull(2, { url: 'https://evil.test/pull/2', isDraft: true })],
    }))

    expect(report.items.map((item) => [item.title, item.link])).toEqual([['Intake #10: Checkout breaks', 'https://github.com/acme/shop/issues/10'], ['Intake #13: Odd link', undefined], ['Intake #14: Sweep: spec drift', 'https://github.com/acme/shop/issues/14']])
    expect(report.items[2]!.detail).toContain('the sweep filed')
    expect(report.withAgent[0]!.link).toBe('/_guren/changes/2')
  })

  test('should say why nothing was read when gh cannot name the repository, and try again once a poll has passed', async () => {
    const world: Fake = { repoFails: true }
    let clock = 0
    const handler = createRemoteHandler('/repo', fake(world), () => clock)
    const read = async () => (await handler(new Request('http://127.0.0.1/_guren/inbox/remote.json'))).json() as Promise<{ status: string; reason?: string }>

    const first = await read()
    expect(first.status).toBe('unavailable')
    expect(first.reason).toContain('no gh, no login, or no GitHub remote')
    world.repoFails = false
    // An unread answer covers a poll or two, then the next request reads again.
    expect((await read()).status).toBe('unavailable')
    clock = 6_000
    expect((await read()).status).toBe('read')
  })

  test('should share one read among concurrent requests, reuse it until a fresh one is asked for, and answer reading while it outlasts a request', async () => {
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

    let release: () => void = () => {}
    const slow = fake({})
    const gate = new Promise<void>((done) => { release = done })
    const slowHandler = createRemoteHandler('/repo', { ...slow, gh: async (args, cwd) => { await gate; return slow.gh!(args, cwd) } }, Date.now, 20)
    expect(await (await slowHandler(new Request('http://127.0.0.1/_guren/inbox/remote.json'))).json()).toEqual({ schemaVersion: 1, status: 'reading' })
    release()
    await Bun.sleep(100)
    expect(await (await slowHandler(new Request('http://127.0.0.1/_guren/inbox/remote.json'))).json()).toMatchObject({ status: 'read' })
  })
})
