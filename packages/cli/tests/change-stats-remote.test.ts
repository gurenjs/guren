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
    return ok(path.includes(`/compare/${MAIN}...`) ? 'ahead' : 'diverged')
  }
  return { gh, downloadRecord: async (_gh, _repo, runId) => world.records?.[runId] }
}

const review = (login: string, state: string, submittedAt = '2026-11-10T00:00:00Z') => ({ author: { login }, state, submittedAt })
const pull = (n: number, extra: Record<string, unknown> = {}) => ({ number: n, title: `Change ${n}`, mergedAt: '2026-11-15T00:00:00Z', headRefOid: sha(n), baseRefName: 'main', labels: [], author: { login: 'alice' }, reviews: [], ...extra })
const label = (...names: string[]) => names.map((name) => ({ name }))
const recordOf = (n: number, floor: string, holds: string[] = []) => ({ head: sha(n), base: MAIN, floor, holds: holds.map((code) => ({ code, lane: 'medium' })), gate: { ok: true } })
/** One successful run per head, numbered as the pull request, with the record given. */
function recorded(entries: Array<[number, string, string[]?]>): Pick<World, 'runs' | 'records'> {
  return {
    runs: Object.fromEntries(entries.map(([n]) => [sha(n), [{ databaseId: n, status: 'completed', conclusion: 'success' }]])),
    records: Object.fromEntries(entries.map(([n, floor, holds]) => [n, recordOf(n, floor, holds)])),
  }
}
const revert = (commit: number, pulls: Array<number | undefined>): StatsRevert => ({ commit: sha(commit), at: '2026-11-20T00:00:00.000Z', subject: `Revert ${commit}`, reverts: pulls.map((target, index) => ({ commit: sha(commit * 10 + index), ...(target === undefined ? {} : { pull: target, subject: `Change ${target} (#${target})` }) })) })

describe('change:stats --remote (RFC 0040 §8, §11)', () => {
  test('should set each merged pull request\'s floor against its lane label, with approvals, holds, rounds and reverts by lane', async () => {
    const calls: string[][] = []
    const report = await readRemoteStats('/repo', WINDOW, [revert(1, [7]), revert(2, [3]), revert(3, [undefined])], undefined, fake({
      pulls: [
        pull(1, { reviews: [review('alice', 'CHANGES_REQUESTED'), review('bob', 'APPROVED')] }),
        pull(2, { labels: label('lane:medium'), reviews: [review('bob', 'CHANGES_REQUESTED', '2026-11-10T00:00:00Z'), review('bob', 'APPROVED', '2026-11-11T00:00:00Z'), review('carol', 'COMMENTED')] }),
        pull(3, { labels: label('lane:medium', 'bug') }),
        pull(4, { labels: label('lane:high'), reviews: [review('bob', 'APPROVED'), review('carol', 'APPROVED')] }),
        pull(5),
        pull(6, { mergedAt: '2026-10-31T23:59:59Z' }),
      ],
      viewed: { 7: pull(7, { mergedAt: '2026-10-20T00:00:00Z' }) },
      ...recorded([[1, 'low'], [2, 'low'], [3, 'medium', ['plan-step-unverified']], [4, 'high'], [6, 'low'], [7, 'low']]),
    }, calls))

    expect(calls.find((args) => args[1] === 'list')).toContain('merged:2026-11-01..2026-11-30')
    expect(report.status).toBe('read')
    expect(report.pulls.filter((entry) => entry.inWindow).map((entry) => entry.number)).toEqual([1, 2, 3, 4, 5])
    expect(report.floorByLabel).toEqual({
      low: { low: 0, medium: 1, high: 0, none: 1 },
      medium: { low: 0, medium: 1, high: 0, none: 0 },
      high: { low: 0, medium: 0, high: 1, none: 0 },
      unread: { low: 0, medium: 0, high: 0, none: 1 },
    })
    expect(report.approvalsByFloor).toEqual({ low: { none: 0, one: 2, more: 0 }, medium: { none: 1, one: 0, more: 0 }, high: { none: 0, one: 0, more: 1 }, unread: { none: 1, one: 0, more: 0 } })
    expect(report.holds).toEqual({ 'plan-step-unverified': 1 })
    expect(report.reviewRounds).toEqual({ 1: 4, 2: 1 })
    expect(report.low).toEqual({ pulls: 2, labelledMedium: 1, labelledHigh: 0, changesRequested: 1, reverted: 1 })
    expect(report.revertsByLane).toEqual({ low: 1, medium: 1, high: 0, unread: 1 })
    expect(report.pulls.find((entry) => entry.number === 5)?.unread).toContain('no change.yml run on its head left a readable record')
    expect(report.unread.some((entry) => entry.includes('whose subject names no pull request'))).toBe(true)
    expect(report.bar.verdict).toBe('not-met')
    expect(formatRevertedLow(report)).toEqual(['Reverted after the floor called it low:', `  #7 Change 7 (reverted by ${sha(1).slice(0, 12)})`, ''])
    expect(formatRemoteStats(report).join('\n')).toContain('No readable record, no change.yml run on its head left a readable record (expired, never run, or the upload failed): #5')
  })

  test('should meet the default bar only with fifty recorded pull requests over four weeks, and leave it unjudged while one is unread', async () => {
    const window = { since: new Date('2026-11-01T00:00:00Z'), until: new Date('2026-11-29T00:00:00Z') }
    const numbers = Array.from({ length: 50 }, (_, index) => index + 1)
    const world = { pulls: numbers.map((n) => pull(n, { labels: label('lane:low') })), ...recorded(numbers.map((n): [number, string] => [n, 'low'])) }

    const met = await readRemoteStats('/repo', window, [], undefined, fake(world))
    expect(met.bar.verdict).toBe('met')
    expect(met.bar.conditions.every((entry) => entry.holds)).toBe(true)

    const short = await readRemoteStats('/repo', { since: window.since, until: new Date('2026-11-28T00:00:00Z') }, [], undefined, fake(world))
    expect(short.bar.verdict).toBe('not-met')
    expect(short.bar.conditions.find((entry) => !entry.holds)).toEqual({ condition: 'a window of at least 4 weeks', holds: false, value: '27 days' })

    const oneUnread = await readRemoteStats('/repo', window, [], undefined, fake({ ...world, pulls: [...world.pulls, pull(51)] }))
    expect(oneUnread.bar).toMatchObject({ verdict: 'unjudged', unjudged: ['1 pull request(s) in the window have no readable record'] })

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

    const unreadTarget = await readRemoteStats('/repo', WINDOW, [revert(1, [99])], undefined, fake({}))
    expect(unreadTarget.revertsByLane.unread).toBe(1)
    expect(unreadTarget.unread).toContain('#99, which a revert in the window names, could not be read from GitHub.')
  })

  test('should count a pull request with two lane labels under the higher, and print a title with no control characters', async () => {
    const report = await readRemoteStats('/repo', WINDOW, [], undefined, fake({ pulls: [pull(1, { labels: label('lane:low', 'lane:high'), title: 'Fix\u001b[2J\nthe\u202ecart' })], ...recorded([[1, 'low']]) }))

    expect(report.pulls[0]).toMatchObject({ label: 'high', title: 'Fix [2J the cart' })
    expect(report.unread).toEqual(['#1 carries lane:low and lane:high; counted under the highest.'])
    expect(printable('a\u2028b')).toBe('a b')
  })

  test('should print a low change that was reverted before anything else, and the remote numbers in place of the note', async () => {
    const remote = await readRemoteStats('/repo', WINDOW, [revert(1, [7])], undefined, fake({ viewed: { 7: pull(7, { mergedAt: '2026-10-20T00:00:00Z' }) }, ...recorded([[7, 'low']]) }))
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
