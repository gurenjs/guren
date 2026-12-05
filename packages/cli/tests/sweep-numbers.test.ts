import { describe, expect, test } from 'bun:test'

import type { ChangeStatsReport } from '../src/change-stats'
import type { RemoteStatsReport, StatsPull } from '../src/change-stats-remote'
import type { GhRunner } from '../src/github-cli'
import { fileSweepNumbers, mergeNumbers, previousMonth, readNumbersMarker, renderNumbersBody, type MonthNumbers } from '../src/sweep-numbers'

const NOW = new Date('2026-12-07T04:23:00Z')

const byLabel = (low = 0, medium = 0, high = 0, none = 0) => ({ low, medium, high, none })

function remote(pulls: Partial<StatsPull>[], reverted: RemoteStatsReport['reverted'] = []): RemoteStatsReport {
  const full = pulls.map((pull, index) => ({ number: 100 + index, title: `change ${index}`, mergedAt: '2026-11-10T00:00:00Z', inWindow: true, floor: 'low' as const, holds: [], label: 'low' as const, approvals: 1, changesRequested: 0, ...pull }))
  return {
    status: 'read',
    repository: 'github.com/acme/shop',
    pulls: full,
    floorByLabel: { low: byLabel(full.filter((pull) => pull.floor === 'low').length), medium: byLabel(0, full.filter((pull) => pull.floor === 'medium').length), high: byLabel(), unread: byLabel(0, 0, 0, full.filter((pull) => pull.floor === 'unread').length) },
    approvalsByFloor: { low: { none: 0, one: 1, more: 0 }, medium: { none: 0, one: 0, more: 0 }, high: { none: 0, one: 0, more: 0 }, unread: { none: 0, one: 0, more: 0 } },
    holds: {},
    reviewRounds: { '1': full.length },
    low: { pulls: 1, labelledMedium: 0, labelledHigh: 0, changesRequested: 0, reverted: reverted.length },
    revertsByLane: { low: reverted.length, medium: 0, high: 0, unread: 0 },
    reverted,
    bar: { verdict: 'unjudged', conditions: [], unjudged: ['fewer than 50 pull requests'] },
    unread: [],
  }
}

function month(name: string, stats: Partial<ChangeStatsReport> & { remote?: RemoteStatsReport }): MonthNumbers {
  const [year, number] = name.split('-').map(Number) as [number, number]
  const until = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 10)
  return {
    month: name,
    since: `${name}-01`,
    until,
    stats: {
      window: { since: `${name}-01T00:00:00.000Z`, until: `${until}T00:00:00.000Z` },
      reverts: [],
      plans: { closed: 0, closedInWindow: [], uncommitted: [] },
      waivers: { total: 0, inWindow: 0, undated: 0, byPlan: [] },
      lessons: { draft: 0, stable: 0, deprecated: 0, other: 0, namingCheck: 0, pastReview: [] },
      unread: [],
      ...stats,
    },
  }
}

interface Issue {
  number: number
  body: string
}

function fakeGh(open: Issue[] = [], options: { pinFails?: boolean; commentFails?: boolean; comments?: string; closeFails?: boolean } = {}): { gh: GhRunner; calls: string[][]; open: Issue[] } {
  const calls: string[][] = []
  const gh: GhRunner = async (args) => {
    calls.push([...args])
    const flag = (name: string) => args[args.indexOf(name) + 1]!
    if (args[0] === 'repo') return { ok: true, stdout: 'https://github.com/acme/shop acme/shop main\n' }
    if (args[0] === 'issue' && args[1] === 'list') return { ok: true, stdout: JSON.stringify(open) }
    if (args[0] === 'label') return { ok: true, stdout: '' }
    if (args[0] === 'issue' && args[1] === 'create') {
      open.push({ number: 300, body: flag('--body') })
      return { ok: true, stdout: 'https://github.com/acme/shop/issues/300\n' }
    }
    if (args[0] === 'issue' && args[1] === 'pin') return options.pinFails ? { ok: false, stderr: 'a repository can pin three issues at most' } : { ok: true, stdout: '' }
    if (args[0] === 'issue' && args[1] === 'comment') return options.commentFails ? { ok: false, stderr: 'HTTP 403' } : { ok: true, stdout: '' }
    if (args[0] === 'issue' && args[1] === 'view') return { ok: true, stdout: options.comments ?? '' }
    if (args[0] === 'issue' && args[1] === 'close' && options.closeFails) return { ok: false, stderr: 'HTTP 502' }
    const issue = open.find((entry) => entry.number === Number(args[2]))
    if (args[0] === 'issue' && args[1] === 'edit' && issue) {
      issue.body = flag('--body')
      return { ok: true, stdout: '' }
    }
    if (args[0] === 'issue' && args[1] === 'close' && issue) {
      open.splice(open.indexOf(issue), 1)
      return { ok: true, stdout: '' }
    }
    return { ok: false, stderr: `unexpected ${args.join(' ')}` }
  }
  return { gh, calls, open }
}

const NOVEMBER = month('2026-11', {
  reverts: [{ commit: 'c'.repeat(40), at: '2026-11-20T00:00:00Z', subject: 'Revert "change 1" (#120)', pull: 120, reverts: [{ commit: 'd'.repeat(40), subject: 'change 1 (#101)', pull: 101 }] }],
  remote: remote([{}, { floor: 'medium', label: 'medium' }, { floor: 'unread', label: 'none' }], [{ pull: 101, floor: 'low', revert: 'c'.repeat(40) }]),
})

describe('previousMonth (RFC 0040 §11)', () => {
  test('should give the calendar month before the run, in UTC, across a year', () => {
    expect(previousMonth(NOW)).toEqual({ month: '2026-11', since: '2026-11-01', until: '2026-12-01' })
    expect(previousMonth(new Date('2027-01-01T00:30:00+09:00'))).toEqual({ month: '2026-11', since: '2026-11-01', until: '2026-12-01' })
    expect(previousMonth(new Date('2027-01-03T00:00:00Z'))).toEqual({ month: '2026-12', since: '2026-12-01', until: '2027-01-01' })
  })
})

describe('the numbers issue body (RFC 0040 §11)', () => {
  test('should list the low reverts first, a row per month, and a count it could not read as not read, never zero', () => {
    const data = mergeNumbers(mergeNumbers({ rows: [], lowReverts: [] }, month('2026-10', {})), NOVEMBER)
    const body = renderNumbersBody(data, NOVEMBER, { app: '', now: NOW, env: {} })

    expect(body.indexOf('## Reverted after the floor called it low')).toBeLessThan(body.indexOf('## By month'))
    expect(body).toContain('- 2026-11: #101 `change 1` (reverted by `cccccccccccc`)')
    expect(body).toContain('| 2026-11 | 3 | 2 | 1 / 1 / 0 | 1 | 1 | 0 | 0 | unjudged | no (1) |')
    expect(body).toContain('| 2026-10 | not read | not read | not read | 0 | not read | 0 | 0 | not read | no (1) |')
    expect(body.indexOf('| 2026-11')).toBeLessThan(body.indexOf('| 2026-10'))
    expect(body).toContain('`bunx guren change:stats --remote --since 2026-11-01 --until 2026-12-01` prints the same.')
    expect(readNumbersMarker(body)).toEqual({ app: '', ...data })
  })

  test('should keep what a rerun read worse: the GitHub counts of more records, a low revert seen, and a history it could not read', () => {
    const first = mergeNumbers({ rows: [], lowReverts: [] }, NOVEMBER)
    const blind = mergeNumbers(first, month('2026-11', { history: 'unread', unread: ['git: the history could not be read'] }))

    expect(blind.rows[0]).toMatchObject({ merged: 3, recorded: 2, lowReverted: 1, reverts: 1, remoteKept: true })
    expect(blind.rows[0]!.history).toBeUndefined()
    expect(blind.lowReverts.map((entry) => entry.pull)).toEqual([101])
    expect(renderNumbersBody(blind, month('2026-11', {}), { app: '', now: NOW, env: {} })).toContain('| 2026-11 | 3 | 2 | 1 / 1 / 0 | 1 | 1 | 0 | 0 | unjudged | no (2; GitHub counts from an earlier run) |')

    const shallow = mergeNumbers({ rows: [], lowReverts: [] }, month('2026-10', { history: 'shallow', reverts: NOVEMBER.stats.reverts, unread: ['git: shallow'] }))
    expect(renderNumbersBody(shallow, month('2026-10', {}), { app: '', now: NOW, env: {} })).toContain('| 2026-10 | not read | not read | not read | at least 1 | not read | at least 0 | 0 | not read | no (2) |')
    const unreadHistory = mergeNumbers({ rows: [], lowReverts: [] }, month('2026-10', { history: 'unread', unread: ['git: unread'] }))
    expect(renderNumbersBody(unreadHistory, month('2026-10', {}), { app: '', now: NOW, env: {} })).toContain('| 2026-10 | not read | not read | not read | not read | not read | not read | 0 | not read | no (2) |')
  })

  test('should list a pull request reverted twice by one commit once, and keep the body within the limit however long the history', () => {
    const twice = month('2026-11', { remote: remote([{}], [{ pull: 100, floor: 'low', revert: 'f'.repeat(40) }, { pull: 100, floor: 'low', revert: 'f'.repeat(40) }]) })
    expect(mergeNumbers({ rows: [], lowReverts: [] }, twice).lowReverts).toHaveLength(1)

    const long = { rows: Array.from({ length: 60 }, (_, index) => ({ month: `20${String(30 - Math.floor(index / 12)).padStart(2, '0')}-${String(12 - (index % 12)).padStart(2, '0')}`, reverts: 9, plansClosed: 9, waivers: 9, unread: 0 })), lowReverts: Array.from({ length: 100 }, (_, index) => ({ month: '2026-11', pull: index, title: 'y'.repeat(80), revert: 'a'.repeat(40) })) }
    const body = renderNumbersBody(long, { ...twice, stats: { ...twice.stats, reverts: Array.from({ length: 400 }, () => ({ commit: 'b'.repeat(40), at: '2026-11-02T00:00:00Z', subject: 'z'.repeat(200), reverts: [{ commit: 'c'.repeat(40), subject: 'w'.repeat(200) }] })) } }, { app: '', now: NOW, env: {} })
    expect(body.length).toBeLessThanOrEqual(60_000)
    expect(readNumbersMarker(body)!.rows.length).toBeGreaterThan(0)
  })

  test('should replace a month written before and keep the others, and keep a title from closing its fence or the marker', () => {
    const first = mergeNumbers({ rows: [], lowReverts: [] }, NOVEMBER)
    const rewritten = month('2026-11', { remote: remote([{ title: 'x ```` --> @here' }], [{ pull: 100, floor: 'low', revert: 'e'.repeat(40) }]) })
    const again = mergeNumbers(first, rewritten)

    expect(again.rows).toHaveLength(1)
    expect(again.lowReverts.map((entry) => entry.pull)).toEqual([101, 100])
    const body = renderNumbersBody(again, rewritten, { app: 'apps/my shop', now: NOW, env: {} })
    expect(readNumbersMarker(body)).toEqual({ app: 'apps/my shop', ...again })
    expect(body).toContain('- 2026-11: #100 `````x ```` --> @here````` (reverted by `eeeeeeeeeeee`)')
    expect(body).toContain('`````text')
    expect(body).toContain("--app 'apps/my shop'")
  })
})

describe('fileSweepNumbers (RFC 0040 §11)', () => {
  test('should open the issue under its own label and pin it, and say so when the pin is refused', async () => {
    const fake = fakeGh()
    expect(await fileSweepNumbers('/app', NOVEMBER, { gh: fake.gh, now: NOW, env: {} })).toEqual({ action: 'opened', month: '2026-11', issue: 300, pinned: true })
    expect(fake.calls.find((call) => call[0] === 'issue' && call[1] === 'create')).toEqual(expect.arrayContaining(['--label', 'guren:sweep-numbers', '--title', 'Line numbers by month']))

    const refused = fakeGh([], { pinFails: true })
    expect(await fileSweepNumbers('/app', NOVEMBER, { gh: refused.gh, now: NOW, env: {} })).toMatchObject({ action: 'opened', pinned: false, reason: 'not pinned: a repository can pin three issues at most' })
  })

  test('should keep a newer duplicate\'s months before closing it, report a close that fails, and announce a month only once', async () => {
    const october = renderNumbersBody(mergeNumbers({ rows: [], lowReverts: [] }, month('2026-10', {})), month('2026-10', {}), { app: '', now: NOW, env: {} })
    const september = renderNumbersBody(mergeNumbers({ rows: [], lowReverts: [] }, month('2026-09', {})), month('2026-09', {}), { app: '', now: NOW, env: {} })
    const fake = fakeGh([{ number: 12, body: october }, { number: 40, body: september }], { closeFails: true, comments: 'earlier\n<!-- guren:sweep-numbers-month 2026-11 -->\nThe numbers for 2026-11 are in' })

    expect(await fileSweepNumbers('/app', NOVEMBER, { gh: fake.gh, now: NOW, env: {} })).toEqual({ action: 'updated', month: '2026-11', issue: 12, closeFailed: [40] })
    expect(readNumbersMarker(fake.open.find((issue) => issue.number === 12)!.body)!.rows.map((row) => row.month)).toEqual(['2026-11', '2026-10', '2026-09'])
    expect(fake.calls.some((call) => call[1] === 'comment')).toBe(false)
  })

  test('should comment only when a month is new, leave an unchanged body alone, and close a newer duplicate', async () => {
    const october = renderNumbersBody(mergeNumbers({ rows: [], lowReverts: [] }, month('2026-10', {})), month('2026-10', {}), { app: '', now: new Date('2026-11-02T00:00:00Z'), env: {} })
    const fake = fakeGh([{ number: 40, body: october }, { number: 12, body: october }])

    expect(await fileSweepNumbers('/app', NOVEMBER, { gh: fake.gh, now: NOW, env: {} })).toEqual({ action: 'updated', month: '2026-11', issue: 12, duplicates: [40] })
    expect(fake.calls.filter((call) => call[1] === 'comment')).toHaveLength(1)
    expect(readNumbersMarker(fake.open[0]!.body)!.rows.map((row) => row.month)).toEqual(['2026-11', '2026-10'])

    expect(await fileSweepNumbers('/app', NOVEMBER, { gh: fake.gh, now: new Date('2026-12-14T04:23:00Z'), env: {} })).toMatchObject({ action: 'unchanged', issue: 12 })
    const rewritten = await fileSweepNumbers('/app', month('2026-11', { remote: remote([{}]) }), { gh: fake.gh, now: NOW, env: {} })
    expect(rewritten).toMatchObject({ action: 'updated', issue: 12 })
    expect(fake.calls.filter((call) => call[1] === 'comment')).toHaveLength(1)
  })

  test('should leave the body as it was when the comment on a new month fails, and keep another application\'s issue apart', async () => {
    const october = renderNumbersBody(mergeNumbers({ rows: [], lowReverts: [] }, month('2026-10', {})), month('2026-10', {}), { app: '', now: NOW, env: {} })
    const other = renderNumbersBody(mergeNumbers({ rows: [], lowReverts: [] }, month('2026-10', {})), month('2026-10', {}), { app: 'apps/admin', now: NOW, env: {} })
    const fake = fakeGh([{ number: 12, body: october }, { number: 13, body: other }], { commentFails: true })

    expect(await fileSweepNumbers('/app', NOVEMBER, { gh: fake.gh, now: NOW, env: {} })).toMatchObject({ action: 'failed', issue: 12, reason: 'HTTP 403' })
    expect(fake.open.map((issue) => [issue.number, issue.body])).toEqual([[12, october], [13, other]])
  })
})
