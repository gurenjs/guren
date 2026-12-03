import { describe, expect, test } from 'bun:test'

import { formatChangeStats, STATS_REMOTE_UNCOUNTED, type ChangeStatsReport, type StatsRevert } from '../src/change-stats'
import { formatRemoteStats, formatRevertedLow, printable, readRemoteStats, STATS_PULL_LIMIT, type RemoteStatsOptions } from '../src/change-stats-remote'
import type { GhResult, GhRunner } from '../src/github-cli'

const ok = (value: unknown): GhResult => ({ ok: true, stdout: typeof value === 'string' ? value : JSON.stringify(value) })
const sha = (n: number) => n.toString(16).padStart(40, '0')
const MAIN = sha(0xa000)
const WINDOW = { since: new Date('2026-11-01T00:00:00Z'), until: new Date('2026-12-01T00:00:00Z') }

interface World {
  pulls?: unknown[]
  /** Pull requests read one by one with `gh pr view`, by number. */
  viewed?: Record<number, unknown>
  /** Runs per head; a head with none has no record. */
  runs?: Record<string, unknown[]>
  records?: Record<number, unknown>
  /** Merged pull requests GitHub ties to each commit; a commit absent here is tied to none. */
  commitPulls?: Record<string, number[]>
  /** Merge commits this checkout lacks. */
  outsideHistory?: string[]
  repoFails?: boolean
  listFails?: boolean
}

function fake(world: World, calls: string[][] = []): RemoteStatsOptions {
  const gh: GhRunner = async (args) => {
    calls.push([...args])
    if (args[0] === 'repo') return world.repoFails ? { ok: false, stderr: 'gh: not logged in' } : ok('https://github.com/acme/shop acme/shop main\n')
    if (args[0] === 'pr' && args[1] === 'list') return world.listFails ? { ok: false, stderr: 'HTTP 502: Bad Gateway\nmore' } : ok(world.pulls ?? [])
    if (args[0] === 'pr' && args[1] === 'view') {
      const row = world.viewed?.[Number(args[2])]
      return row === undefined ? { ok: false, stderr: 'no pull requests found' } : ok(row)
    }
    if (args[0] === 'run') return ok(world.runs?.[args[args.indexOf('--commit') + 1]!] ?? [])
    const path = args.find((arg) => arg.startsWith('repos/'))!
    if (path.includes('/commits/')) return ok(world.commitPulls?.[path.split('/commits/')[1]!.split('/')[0]!] ?? [])
    return ok(path.includes(`/compare/${MAIN}...`) ? 'ahead' : 'diverged')
  }
  return { gh, downloadRecord: async (_gh, _repo, runId) => world.records?.[runId], inHistory: async (oid) => !world.outsideHistory?.includes(oid) }
}

const label = (...names: string[]) => names.map((name) => ({ name }))
const review = (login: string, state: string, head: number, submittedAt = '2026-11-10T00:00:00Z') => ({ author: { login }, state, submittedAt, commit: { oid: sha(head) } })
const merge = (n: number) => sha(0xc000 + n)
const pull = (n: number, extra: Record<string, unknown> = {}) => ({ number: n, title: `Change ${n}`, mergedAt: '2026-11-15T00:00:00Z', mergeCommit: { oid: merge(n) }, headRefOid: sha(n), baseRefName: 'main', labels: label('lane:low'), author: { login: 'alice' }, reviews: [], ...extra })
const recordOf = (n: number, floor: string, holds: string[] = []) => ({ head: sha(n), base: MAIN, floor, holds: holds.map((code) => ({ code, lane: 'medium' })), gate: { ok: true } })
/** One successful run per head, numbered as the pull request, with the record given. */
function recorded(entries: Array<[number, string, string[]?]>): Pick<World, 'runs' | 'records'> {
  return {
    runs: Object.fromEntries(entries.map(([n]) => [sha(n), [{ databaseId: n, status: 'completed', conclusion: 'success' }]])),
    records: Object.fromEntries(entries.map(([n, floor, holds]) => [n, recordOf(n, floor, holds)])),
  }
}
/** A revert in the window; each target commit is tied to the pull request given, or to none. */
const revert = (commit: number, pulls: Array<number | undefined>): StatsRevert => ({ commit: sha(commit), at: '2026-11-20T00:00:00.000Z', subject: `Revert ${commit}`, reverts: pulls.map((_, index) => ({ commit: sha(commit * 10 + index), subject: `Change (#${9000 + index})` })) })
const tied = (...reverts: Array<[number, Array<number | undefined>]>): Record<string, number[]> =>
  Object.fromEntries(reverts.flatMap(([commit, pulls]) => pulls.map((pull, index) => [sha(commit * 10 + index), pull === undefined ? [] : [pull]])))

describe('change:stats --remote (RFC 0040 §8, §11)', () => {
  test('should set each merged pull request\'s floor against its lane label, with approvals, holds, rounds and reverts by lane', async () => {
    const calls: string[][] = []
    const report = await readRemoteStats('/repo', WINDOW, [revert(1, [7]), revert(2, [3]), revert(3, [undefined])], undefined, fake({
      pulls: [
        pull(1, { labels: [], reviews: [review('alice', 'CHANGES_REQUESTED', 1), review('bob', 'APPROVED', 1), review('ci[bot]', 'APPROVED', 1)] }),
        pull(2, { labels: label('lane:medium'), reviews: [review('bob', 'CHANGES_REQUESTED', 2, '2026-11-10T00:00:00Z'), review('bob', 'APPROVED', 2, '2026-11-11T00:00:00Z'), review('carol', 'COMMENTED', 2)] }),
        pull(3, { labels: label('lane:medium', 'bug'), reviews: [review('bob', 'APPROVED', 0x30)] }),
        pull(4, { labels: label('lane:high'), reviews: [review('bob', 'APPROVED', 4), review('carol', 'APPROVED', 4)] }),
        pull(5, { labels: [] }),
        pull(6, { mergedAt: '2026-10-31T23:59:59Z' }),
      ],
      viewed: { 7: pull(7, { mergedAt: '2026-10-20T00:00:00Z' }) },
      commitPulls: tied([1, [7]], [2, [3]], [3, [undefined]]),
      ...recorded([[1, 'low'], [2, 'low'], [3, 'medium', ['plan-step-unverified']], [4, 'high'], [6, 'low'], [7, 'low']]),
    }, calls))

    expect(calls.find((args) => args[1] === 'list')).toContain('merged:2026-11-01T00:00:00+00:00..2026-11-30T23:59:59+00:00')
    expect(report.status).toBe('read')
    expect(report.pulls.filter((entry) => entry.inWindow).map((entry) => entry.number)).toEqual([1, 2, 3, 4, 5])
    expect(report.floorByLabel).toEqual({
      low: { low: 0, medium: 1, high: 0, none: 1 },
      medium: { low: 0, medium: 1, high: 0, none: 0 },
      high: { low: 0, medium: 0, high: 1, none: 0 },
      unread: { low: 0, medium: 0, high: 0, none: 1 },
    })
    // #3's approval is of an earlier head, and the bot's and the author's reviews are no approval at all.
    expect(report.approvalsByFloor).toEqual({ low: { none: 0, one: 2, more: 0 }, medium: { none: 1, one: 0, more: 0 }, high: { none: 0, one: 0, more: 1 }, unread: { none: 1, one: 0, more: 0 } })
    expect(report.holds).toEqual({ 'plan-step-unverified': 1 })
    expect(report.reviewRounds).toEqual({ 1: 4, 2: 1 })
    expect(report.low).toEqual({ pulls: 2, labelledMedium: 1, labelledHigh: 0, changesRequested: 1, reverted: 1 })
    // Each revert's target is tied to its pull request by GitHub, not by the `(#N)` its subject happens to end with.
    expect(report.reverted.map((entry) => [entry.pull, entry.floor])).toEqual([[7, 'low'], [3, 'medium']])
    expect(report.revertsByLane).toEqual({ low: 1, medium: 1, high: 0, unread: 1 })
    expect(report.pulls.find((entry) => entry.number === 5)?.unread).toContain('no change.yml run on its head left a readable record')
    expect(report.unread).toContain(`${sha(3).slice(0, 12)} reverts ${sha(30).slice(0, 12)}, and GitHub ties it to no merged pull request, so its floor is not known.`)
    expect(report.bar.verdict).toBe('not-met')
    expect(formatRevertedLow(report)).toEqual(['Reverted after the floor called it low:', `  #7 Change 7 (reverted by ${sha(1).slice(0, 12)})`, ''])
    const text = formatRemoteStats(report).join('\n')
    expect(text).toContain('No readable record, no change.yml run on its head left a readable record (expired, never run, or the upload failed): #5')
    expect(text).toContain('  Not read on GitHub\n')
  })

  test('should meet the default bar only with fifty labelled, recorded pull requests over four weeks, and leave it unjudged while anything is missing', async () => {
    const window = { since: new Date('2026-11-01T00:00:00Z'), until: new Date('2026-11-29T00:00:00Z') }
    const numbers = Array.from({ length: 50 }, (_, index) => index + 1)
    const world = { pulls: numbers.map((n) => pull(n)), ...recorded(numbers.map((n): [number, string] => [n, 'low'])) }

    const met = await readRemoteStats('/repo', window, [], undefined, fake(world))
    expect(met.bar.verdict).toBe('met')
    expect(met.bar.conditions.every((entry) => entry.holds)).toBe(true)

    const short = await readRemoteStats('/repo', { since: window.since, until: new Date('2026-11-28T00:00:00Z') }, [], undefined, fake(world))
    expect(short.bar.verdict).toBe('not-met')
    expect(short.bar.conditions.find((entry) => !entry.holds)).toEqual({ condition: 'a window of at least 4 weeks', holds: false, value: '27 days' })

    const oneUnread = await readRemoteStats('/repo', window, [], undefined, fake({ ...world, pulls: [...world.pulls, pull(51)] }))
    expect(oneUnread.bar).toMatchObject({ verdict: 'unjudged', unjudged: ['1 pull request(s) in the window have no readable record'] })

    const unlabelled = await readRemoteStats('/repo', window, [], undefined, fake({ ...world, pulls: world.pulls.map((row) => ({ ...row, labels: [] })) }))
    expect(unlabelled.bar).toMatchObject({ verdict: 'unjudged', unjudged: ['50 pull request(s) with a record carry no lane: label'] })

    const behind = await readRemoteStats('/repo', window, [], undefined, fake({ ...world, outsideHistory: [merge(50)] }))
    expect(behind.bar.verdict).toBe('unjudged')
    expect(behind.bar.unjudged[0]).toStartWith('1 pull request(s) merged in the window are not in this checkout\'s history')

    const shallow = await readRemoteStats('/repo', window, [], 'git: this is a shallow clone', fake(world))
    expect(shallow.bar.verdict).toBe('unjudged')

    const labelledHigh = await readRemoteStats('/repo', window, [], undefined, fake({ ...world, pulls: [...world.pulls.slice(1), pull(1, { labels: label('lane:high') }), pull(51)] }))
    expect(labelledHigh.bar.verdict).toBe('not-met')
  })

  test('should say what was left out past the limit, and judge nothing then', async () => {
    const numbers = Array.from({ length: STATS_PULL_LIMIT + 1 }, (_, index) => index + 1)
    const report = await readRemoteStats('/repo', WINDOW, [], undefined, fake({ pulls: numbers.map((n) => pull(n)), ...recorded(numbers.map((n): [number, string] => [n, 'low'])) }))

    expect(report.pulls).toHaveLength(STATS_PULL_LIMIT)
    expect(report.unread[0]).toBe(`More than ${STATS_PULL_LIMIT} pull requests were merged in the window; only ${STATS_PULL_LIMIT} were read.`)
    expect(report.bar.verdict).toBe('unjudged')
  })

  test('should report GitHub unread, never as zero pull requests', async () => {
    const noRepo = await readRemoteStats('/repo', WINDOW, [], undefined, fake({ repoFails: true }))
    expect(noRepo).toMatchObject({ status: 'unavailable', bar: { verdict: 'unjudged' } })
    expect(formatRemoteStats(noRepo)[0]).toStartWith('Change records on GitHub: not read. gh could not name the repository')

    const noList = await readRemoteStats('/repo', WINDOW, [], undefined, fake({ listFails: true }))
    expect(noList.reason).toBe('gh could not list the merged pull requests of acme/shop: HTTP 502: Bad Gateway')

    const unreadTarget = await readRemoteStats('/repo', WINDOW, [revert(1, [99])], undefined, fake({ commitPulls: tied([1, [99]]) }))
    expect(unreadTarget.revertsByLane.unread).toBe(1)
    expect(unreadTarget.unread).toContain('#99, which a revert in the window reverts, could not be read from GitHub.')
  })

  test('should count a pull request with two lane labels under the higher, and print remote text with no control characters', async () => {
    const report = await readRemoteStats('/repo', WINDOW, [], undefined, fake({
      pulls: [pull(1, { labels: label('lane:low', 'lane:high'), title: 'Fix\u001b[2J\nthe\u202ecart' })],
      runs: { [sha(1)]: [{ databaseId: 1, status: 'completed', conclusion: 'success' }] },
      records: { 1: { ...recordOf(1, 'low'), holds: [{ code: 'plan-\u001b[1Astep\nheld', lane: 'medium' }] } },
    }))

    expect(report.pulls[0]).toMatchObject({ label: 'high', title: 'Fix [2J the cart', holds: ['plan- [1Astep held'] })
    expect(report.unread).toEqual(['#1 carries lane:low and lane:high; counted under the highest.'])
    expect(formatRemoteStats(report).join('\n')).toContain('#1 carries lane:low and lane:high; counted under the highest.')
    expect(printable('a\u2028b')).toBe('a b')
  })

  test('should print a low change that was reverted before anything else, and the remote numbers in place of the note', async () => {
    const remote = await readRemoteStats('/repo', WINDOW, [revert(1, [7])], undefined, fake({ viewed: { 7: pull(7, { mergedAt: '2026-10-20T00:00:00Z' }) }, commitPulls: tied([1, [7]]), ...recorded([[7, 'low']]) }))
    const local: ChangeStatsReport = {
      window: { since: WINDOW.since.toISOString(), until: WINDOW.until.toISOString() },
      reverts: [revert(1, [7])],
      plans: { closed: 0, closedInWindow: [], uncommitted: [] },
      waivers: { total: 0, inWindow: 0, undated: 0, byPlan: [] },
      lessons: { draft: 0, stable: 0, deprecated: 0, other: 0, namingCheck: 0, pastReview: [] },
      unread: [],
    }

    const lines = formatChangeStats({ ...local, remote }).split('\n')
    expect(lines.slice(2, 4)).toEqual(['Reverted after the floor called it low:', `  #7 Change 7 (reverted by ${sha(1).slice(0, 12)})`])
    expect(lines).toContain('Change records on GitHub (acme/shop): 0 pull request(s) merged in the window, 0 with a readable record')
    expect(lines).not.toContain(STATS_REMOTE_UNCOUNTED)
    expect(formatChangeStats(local).split('\n').at(-1)).toBe(STATS_REMOTE_UNCOUNTED)
  })
})
