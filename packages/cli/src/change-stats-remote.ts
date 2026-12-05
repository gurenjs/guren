/**
 * `change:stats --remote` (RFC 0040 §8 "Shadow", §11): the pull requests merged in the window, each with the record the
 * Change workflow uploaded for its head (read as the inbox reads it, `readPullRecord()`), its `lane:*` label and its
 * reviews, through the person's own `gh`. A record that cannot be read is counted as such, never as a floor.
 */
import type { StatsRevert } from './change-stats'
import { runGitRaw } from './changed-files'
import { inBatches, readPullRecord, recordContext, type RecordContext, type RemoteOptions } from './dev-center-remote'
import { defaultGh, ghRepository, type GhRunner } from './github-cli'

export const STATS_PULL_LIMIT = 100
/** RFC 0040 §8's default bar for enforcing the low lane; the team may hold itself to another. */
export const LOW_LANE_BAR = { pulls: 50, days: 28, mediumShare: 1 / 20 } as const
/** `gh pr list --json` reads this many reviews and labels of a pull request and no more. */
const GH_CONNECTION_LIMIT = 100

const LANES = ['low', 'medium', 'high'] as const
const LANE_RANK = { low: 0, medium: 1, high: 2 } as const
const DAY_MS = 24 * 60 * 60 * 1000
const PULL_FIELDS = 'number,title,mergedAt,mergeCommit,headRefOid,baseRefName,labels,author,reviews'
const SHA = /^[0-9a-f]{40}$/u

export type Lane = (typeof LANES)[number]
export type StatsFloor = Lane | 'unread'
export type StatsLabel = Lane | 'none'

export interface StatsPull {
  number: number
  title: string
  mergedAt: string
  /** Merged inside the window; a pull request outside it is read only because a revert in the window reverts it. */
  inWindow: boolean
  floor: StatsFloor
  /** Why the floor is `unread`. */
  unread?: string
  holds: string[]
  label: StatsLabel
  /** RFC 0040 §8's approvals: distinct people, not the author, whose latest decisive review approves the head. */
  approvals: number
  changesRequested: number
  /** The merge commit is not in this checkout's history, so a revert after it may not be either. */
  outsideHistory?: boolean
}

export interface StatsRevertedPull {
  pull: number
  floor: StatsFloor
  /** The revert commit in the window. */
  revert: string
}

export interface LowLaneBar {
  verdict: 'met' | 'not-met' | 'unjudged'
  /** Each condition with the number it was judged from. */
  conditions: { condition: string; holds: boolean; value: string }[]
  /** Why the verdict is `unjudged`. */
  unjudged: string[]
}

export interface RemoteStatsReport {
  status: 'read' | 'unavailable'
  reason?: string
  repository?: string
  pulls: StatsPull[]
  floorByLabel: Record<StatsFloor, Record<StatsLabel, number>>
  approvalsByFloor: Record<StatsFloor, { none: number; one: number; more: number }>
  /** Pull requests in the window per hold code. */
  holds: Record<string, number>
  /** Pull requests in the window per review round: changes requested plus one. */
  reviewRounds: Record<string, number>
  low: { pulls: number; labelledMedium: number; labelledHigh: number; changesRequested: number; reverted: number }
  revertsByLane: Record<StatsFloor, number>
  reverted: StatsRevertedPull[]
  bar: LowLaneBar
  unread: string[]
}

interface PullRow {
  number?: unknown
  title?: unknown
  mergedAt?: unknown
  mergeCommit?: { oid?: unknown } | null
  headRefOid?: unknown
  baseRefName?: unknown
  labels?: unknown
  author?: { login?: unknown } | null
  reviews?: unknown
}

type ReviewRow = { author?: { login?: unknown } | null; state?: unknown; submittedAt?: unknown; commit?: { oid?: unknown } | null }

export interface RemoteStatsOptions extends Pick<RemoteOptions, 'gh' | 'downloadRecord'> {
  /** Whether a commit is in this checkout's history; defaults to `git merge-base --is-ancestor <sha> HEAD`. */
  inHistory?: (sha: string) => Promise<boolean>
}

function parseJson<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T
  } catch {
    return undefined
  }
}

/** Remote text on one line with no control or format characters, so a title or a hold code cannot rewrite the terminal. */
export function printable(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trim()
}

const firstLine = (text: string): string => printable(text.trim().split('\n')[0] ?? '')
const emptyByFloor = <T>(make: () => T): Record<StatsFloor, T> => ({ low: make(), medium: make(), high: make(), unread: make() })

function laneLabel(labels: unknown, number: number, unread: string[]): StatsLabel {
  const list = Array.isArray(labels) ? labels : []
  if (list.length >= GH_CONNECTION_LIMIT) unread.push(`#${number} carries ${GH_CONNECTION_LIMIT} labels or more, and gh reads no further, so a lane label past them is not seen.`)
  const names = list.map((label) => (typeof label === 'object' && label !== null ? (label as { name?: unknown }).name : undefined))
  const lanes = LANES.filter((lane) => names.includes(`lane:${lane}`))
  if (lanes.length > 1) unread.push(`#${number} carries ${lanes.map((lane) => `lane:${lane}`).join(' and ')}; counted under the highest.`)
  return lanes.length ? lanes.reduce((top, lane) => (LANE_RANK[lane] > LANE_RANK[top] ? lane : top)) : 'none'
}

/** A login ending in `[bot]` is an app, never a person's approval; another bot account looks like a person to this reader. */
function readReviews(reviews: unknown, author: unknown, head: string, number: number, unread: string[]): { approvals: number; changesRequested: number } {
  const rows = (Array.isArray(reviews) ? reviews : []) as ReviewRow[]
  if (rows.length >= GH_CONNECTION_LIMIT) unread.push(`#${number} has ${GH_CONNECTION_LIMIT} reviews or more, and gh reads no further, so its approvals and rounds may be short.`)
  const latest = new Map<string, { state: string; at: string; commit: unknown }>()
  let changesRequested = 0
  for (const review of rows) {
    const login = review.author?.login
    if (typeof login !== 'string' || login === author || login.endsWith('[bot]') || typeof review.state !== 'string') continue
    if (review.state === 'CHANGES_REQUESTED') changesRequested += 1
    if (!['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)) continue
    const at = typeof review.submittedAt === 'string' ? review.submittedAt : ''
    const previous = latest.get(login)
    if (!previous || previous.at <= at) latest.set(login, { state: review.state, at, commit: review.commit?.oid })
  }
  return { approvals: [...latest.values()].filter((review) => review.state === 'APPROVED' && review.commit === head).length, changesRequested }
}

function validRow(row: PullRow): row is PullRow & { number: number; headRefOid: string; baseRefName: string; mergedAt: string } {
  return Number.isInteger(row.number) && typeof row.headRefOid === 'string' && SHA.test(row.headRefOid) && typeof row.baseRefName === 'string' && typeof row.mergedAt === 'string'
}

async function readPull(row: PullRow, inWindow: boolean, context: RecordContext, inHistory: (sha: string) => Promise<boolean>, unread: string[]): Promise<StatsPull | undefined> {
  if (!validRow(row)) {
    unread.push(`A pull request gh listed did not read (${typeof row.number === 'number' ? `#${row.number}` : 'no number'}), so it is not counted.`)
    return undefined
  }
  const [read, merged] = await Promise.all([
    readPullRecord(row, context),
    typeof row.mergeCommit?.oid === 'string' && SHA.test(row.mergeCommit.oid) ? inHistory(row.mergeCommit.oid) : Promise.resolve(false),
  ])
  const why = read.state === 'unlisted' ? `its change.yml runs could not be listed${read.reason ? ` (${printable(read.reason)})` : ''}` : {
    running: 'its change.yml run is still going',
    failed: 'its change.yml run failed before it recorded the change',
    missing: 'no change.yml run on its head left a readable record (expired, never run, or the upload failed)',
    recorded: undefined,
  }[read.state]
  return {
    number: row.number,
    title: typeof row.title === 'string' ? printable(row.title) : '',
    mergedAt: row.mergedAt,
    inWindow,
    floor: read.state === 'recorded' ? read.verdict.floor : 'unread',
    ...(why ? { unread: why } : {}),
    holds: read.state === 'recorded' ? [...new Set(read.verdict.holds.map(printable))].sort() : [],
    label: laneLabel(row.labels, row.number, unread),
    ...readReviews(row.reviews, row.author?.login, row.headRefOid, row.number, unread),
    ...(merged ? {} : { outsideHistory: true }),
  }
}

/** GitHub's search takes a zoned time to the second, both ends inclusive; the window's `until` is exclusive. */
function searchRange(window: { since: Date; until: Date }): string {
  const at = (date: Date) => `${date.toISOString().slice(0, 19)}+00:00`
  return `merged:${at(window.since)}..${at(new Date(window.until.getTime() - 1000))}`
}

/** The merged pull requests GitHub associates with a commit, which is how a revert's target is tied to its change. */
export async function pullsOfCommit(context: RecordContext, sha: string): Promise<number[] | undefined> {
  const result = await context.gh(['api', '--hostname', context.repository.host, `${context.repository.apiPath}/commits/${encodeURIComponent(sha)}/pulls`, '--jq', '[.[] | select(.merged_at != null) | .number]'], context.cwd)
  const numbers = result.ok ? parseJson<unknown>(result.stdout) : undefined
  return Array.isArray(numbers) && numbers.every((number) => Number.isInteger(number)) ? numbers as number[] : undefined
}

function judgeBar(report: RemoteStatsReport, window: { since: Date; until: Date }, truncated: boolean, revertsIncomplete: string | undefined): LowLaneBar {
  const inWindow = report.pulls.filter((pull) => pull.inWindow)
  const recorded = inWindow.filter((pull) => pull.floor !== 'unread')
  const days = (window.until.getTime() - window.since.getTime()) / DAY_MS
  const { low } = report
  const conditions: LowLaneBar['conditions'] = [
    { condition: 'no low change reverted', holds: low.reverted === 0, value: String(low.reverted) },
    { condition: 'no low change labelled high', holds: low.labelledHigh === 0, value: String(low.labelledHigh) },
    { condition: `at least ${LOW_LANE_BAR.pulls} pull requests with a record`, holds: recorded.length >= LOW_LANE_BAR.pulls, value: String(recorded.length) },
    { condition: `a window of at least ${LOW_LANE_BAR.days / 7} weeks`, holds: days >= LOW_LANE_BAR.days, value: `${Math.round(days)} day${Math.round(days) === 1 ? '' : 's'}` },
    { condition: 'at most one low change in twenty labelled medium', holds: low.labelledMedium <= low.pulls * LOW_LANE_BAR.mediumShare, value: `${low.labelledMedium} of ${low.pulls}` },
  ]
  const unjudged: string[] = []
  if (truncated) unjudged.push(`more than ${STATS_PULL_LIMIT} pull requests were merged in the window, and only ${STATS_PULL_LIMIT} were read`)
  const unrecorded = inWindow.length - recorded.length
  if (unrecorded > 0) unjudged.push(`${unrecorded} pull request(s) in the window have no readable record`)
  // The shadow comparison is the floor against a person's label; a change nobody labelled was compared with nothing.
  const unlabelled = recorded.filter((pull) => pull.label === 'none').length
  if (unlabelled > 0) unjudged.push(`${unlabelled} pull request(s) with a record carry no lane: label`)
  if (revertsIncomplete) unjudged.push(revertsIncomplete)
  const behind = inWindow.filter((pull) => pull.outsideHistory).length
  if (behind > 0) unjudged.push(`${behind} pull request(s) merged in the window are not in this checkout's history, so a revert after them is not read; check out the default branch up to date`)
  if (report.revertsByLane.unread > 0) unjudged.push(`${report.revertsByLane.unread} reverted change(s) have no readable floor`)
  // A low change reverted or labelled high fails the bar whatever is unread; the rest could still move with more data.
  const verdict = !conditions[0]!.holds || !conditions[1]!.holds ? 'not-met' : unjudged.length > 0 ? 'unjudged' : conditions.every((entry) => entry.holds) ? 'met' : 'not-met'
  return { verdict, conditions, unjudged }
}

/** `revertsIncomplete` says why the local history may miss a revert in the window (unread, shallow), which leaves the bar unjudged. */
export async function readRemoteStats(cwd: string, window: { since: Date; until: Date }, reverts: readonly StatsRevert[], revertsIncomplete: string | undefined, options: RemoteStatsOptions = {}): Promise<RemoteStatsReport> {
  const report: RemoteStatsReport = {
    status: 'read',
    pulls: [],
    floorByLabel: emptyByFloor(() => ({ low: 0, medium: 0, high: 0, none: 0 })),
    approvalsByFloor: emptyByFloor(() => ({ none: 0, one: 0, more: 0 })),
    holds: {},
    reviewRounds: {},
    low: { pulls: 0, labelledMedium: 0, labelledHigh: 0, changesRequested: 0, reverted: 0 },
    revertsByLane: emptyByFloor(() => 0),
    reverted: [],
    bar: { verdict: 'unjudged', conditions: [], unjudged: [] },
    unread: [],
  }
  const unavailable = (reason: string): RemoteStatsReport => ({ ...report, status: 'unavailable', reason, bar: { verdict: 'unjudged', conditions: [], unjudged: [reason] } })
  const gh: GhRunner = options.gh ?? defaultGh
  const inHistory = options.inHistory ?? (async (sha: string) => (await runGitRaw(cwd, ['merge-base', '--is-ancestor', sha, 'HEAD'])) !== null)
  const repository = await ghRepository(gh, cwd)
  if (!repository) return unavailable('gh could not name the repository (no gh, no login, or no GitHub remote), so the change records are not read.')
  const context = recordContext(gh, repository, cwd, options.downloadRecord)
  report.repository = repository.name

  const listed = await gh(['pr', 'list', '--repo', context.repo, '--state', 'merged', '--search', searchRange(window), '--limit', String(STATS_PULL_LIMIT + 1), '--json', PULL_FIELDS], cwd)
  const rows = listed.ok ? parseJson<PullRow[]>(listed.stdout) : undefined
  if (!Array.isArray(rows)) return unavailable(`gh could not list the merged pull requests of ${repository.name}: ${listed.ok ? 'its answer did not parse' : firstLine(listed.stderr)}`)
  const truncated = rows.length > STATS_PULL_LIMIT
  if (truncated) report.unread.push(`More than ${STATS_PULL_LIMIT} pull requests were merged in the window; only ${STATS_PULL_LIMIT} were read.`)
  // The search is to the second; a merge in the last fraction of a second before `until` is the one it can still return.
  const merged = rows.slice(0, STATS_PULL_LIMIT).filter((row) => {
    const at = typeof row.mergedAt === 'string' ? Date.parse(row.mergedAt) : Number.NaN
    if (Number.isNaN(at)) report.unread.push(`#${String(row.number)} has no merge time gh could read, so it is not counted.`)
    return !Number.isNaN(at) && at >= window.since.getTime() && at < window.until.getTime()
  })
  for (const pull of await inBatches(merged, 4, (row) => readPull(row, true, context, inHistory, report.unread))) if (pull) report.pulls.push(pull)

  const byNumber = new Map(report.pulls.map((pull) => [pull.number, pull]))
  const targets = [...new Set(reverts.flatMap((revert) => revert.reverts.map((target) => target.commit)))]
  const pullOf = new Map<string, number | string>()
  for (const [commit, numbers] of await inBatches(targets, 4, async (commit) => [commit, await pullsOfCommit(context, commit)] as const)) {
    if (numbers === undefined) pullOf.set(commit, 'GitHub could not say which pull request it came from')
    else if (numbers.length === 1) pullOf.set(commit, numbers[0]!)
    else pullOf.set(commit, numbers.length === 0 ? 'GitHub ties it to no merged pull request' : `GitHub ties it to ${numbers.length} merged pull requests`)
  }
  const named = [...new Set([...pullOf.values()].filter((value): value is number => typeof value === 'number' && !byNumber.has(value)))]
  for (const pull of await inBatches(named, 4, async (number) => {
    const viewed = await gh(['pr', 'view', String(number), '--repo', context.repo, '--json', PULL_FIELDS], cwd)
    const row = viewed.ok ? parseJson<PullRow>(viewed.stdout) : undefined
    if (!row) {
      report.unread.push(`#${number}, which a revert in the window reverts, could not be read from GitHub.`)
      return undefined
    }
    return readPull(row, false, context, inHistory, report.unread)
  })) if (pull) { report.pulls.push(pull); byNumber.set(pull.number, pull) }

  for (const pull of report.pulls.filter((entry) => entry.inWindow)) {
    report.floorByLabel[pull.floor][pull.label] += 1
    const approvals = report.approvalsByFloor[pull.floor]
    if (pull.approvals === 0) approvals.none += 1
    else if (pull.approvals === 1) approvals.one += 1
    else approvals.more += 1
    for (const code of pull.holds) report.holds[code] = (report.holds[code] ?? 0) + 1
    const rounds = String(pull.changesRequested + 1)
    report.reviewRounds[rounds] = (report.reviewRounds[rounds] ?? 0) + 1
    if (pull.floor !== 'low') continue
    report.low.pulls += 1
    if (pull.label === 'medium') report.low.labelledMedium += 1
    if (pull.label === 'high') report.low.labelledHigh += 1
    if (pull.changesRequested > 0) report.low.changesRequested += 1
  }

  const revertedLow = new Set<number>()
  for (const revert of reverts) {
    for (const target of revert.reverts) {
      const pull = pullOf.get(target.commit)
      if (typeof pull !== 'number') {
        report.revertsByLane.unread += 1
        report.unread.push(`${revert.commit.slice(0, 12)} reverts ${target.commit.slice(0, 12)}, and ${pull ?? 'its pull request was not looked up'}, so its floor is not known.`)
        continue
      }
      const floor = byNumber.get(pull)?.floor ?? 'unread'
      report.revertsByLane[floor] += 1
      report.reverted.push({ pull, floor, revert: revert.commit })
      if (floor === 'low') revertedLow.add(pull)
    }
  }
  report.low.reverted = revertedLow.size
  report.holds = Object.fromEntries(Object.entries(report.holds).sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b)))
  report.reviewRounds = Object.fromEntries(Object.entries(report.reviewRounds).sort(([a], [b]) => Number(a) - Number(b)))
  report.bar = judgeBar(report, window, truncated, revertsIncomplete)
  return report
}

const FLOORS: StatsFloor[] = ['low', 'medium', 'high', 'unread']
const LABELS: StatsLabel[] = ['low', 'medium', 'high', 'none']

/** The low reverts first, as RFC 0040 §11 asks: a person reads that line before any table. */
export function formatRevertedLow(report: RemoteStatsReport): string[] {
  const low = report.reverted.filter((entry) => entry.floor === 'low')
  if (low.length === 0) return []
  const titles = new Map(report.pulls.map((pull) => [pull.number, pull.title]))
  return ['Reverted after the floor called it low:', ...low.map((entry) => {
    const title = titles.get(entry.pull)
    return `  #${entry.pull}${title ? ` ${title}` : ''} (reverted by ${entry.revert.slice(0, 12)})`
  }), '']
}

export function formatRemoteStats(report: RemoteStatsReport): string[] {
  if (report.status === 'unavailable') return [`Change records on GitHub: not read. ${report.reason ?? ''}`.trimEnd()]
  const inWindow = report.pulls.filter((pull) => pull.inWindow)
  const recorded = inWindow.filter((pull) => pull.floor !== 'unread').length
  const lines = [`Change records on GitHub (${report.repository}): ${inWindow.length} pull request(s) merged in the window, ${recorded} with a readable record`]
  const cell = (value: string | number) => String(value).padStart(10)
  lines.push('  Floor against the lane label', `  ${''.padEnd(12)}${LABELS.map((label) => cell(label === 'none' ? 'no label' : label)).join('')}`)
  for (const floor of FLOORS) lines.push(`  ${(floor === 'unread' ? 'not read' : `floor ${floor}`).padEnd(12)}${LABELS.map((label) => cell(report.floorByLabel[floor][label])).join('')}`)
  lines.push(`  Approvals of the head by floor: ${FLOORS.map((floor) => { const counts = report.approvalsByFloor[floor]; return `${floor === 'unread' ? 'not read' : floor} ${counts.none}/${counts.one}/${counts.more}` }).join(', ')} (none/one/two or more)`)
  const holds = Object.entries(report.holds)
  lines.push(`  Holds: ${holds.length ? holds.map(([code, count]) => `${code} ${count}`).join(', ') : 'none'}`)
  lines.push(`  Review rounds: ${Object.entries(report.reviewRounds).map(([rounds, count]) => `${rounds}: ${count}`).join(', ') || 'none'}`)
  const { low } = report
  lines.push(`  Low lane: ${low.pulls} pull request(s); ${low.labelledMedium} labelled medium, ${low.labelledHigh} labelled high, ${low.changesRequested} drew changes requested, ${low.reverted} reverted`)
  lines.push(`  Reverts by lane: ${FLOORS.map((floor) => `${floor === 'unread' ? 'not read' : floor} ${report.revertsByLane[floor]}`).join(', ')}`)
  const verdict = { met: 'met', 'not-met': 'not met', unjudged: 'not judged' }[report.bar.verdict]
  lines.push(`  Enforcing the low lane (RFC 0040 §8's default bar): ${verdict}`)
  for (const entry of report.bar.conditions) lines.push(`    ${entry.holds ? 'yes' : 'no '} ${entry.condition}: ${entry.value}`)
  for (const reason of report.bar.unjudged) lines.push(`    not judged: ${reason}`)
  const byReason = new Map<string, number[]>()
  for (const pull of inWindow) if (pull.floor === 'unread') byReason.set(pull.unread ?? '', [...(byReason.get(pull.unread ?? '') ?? []), pull.number])
  for (const [reason, numbers] of byReason) lines.push(`  No readable record, ${reason}: ${numbers.map((number) => `#${number}`).join(', ')}`)
  if (report.unread.length > 0) lines.push('  Not read on GitHub', ...report.unread.map((entry) => `    ${entry}`))
  return lines
}
