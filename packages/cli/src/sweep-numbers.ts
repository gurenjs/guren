/**
 * `guren sweep --numbers` (RFC 0040 §11): the previous calendar month's `change:stats --remote`, and with `--file` one
 * pinned issue that keeps a row per month, since the change records expire with their artifacts. The low changes that
 * were reverted are listed first, across every month written. Nothing tightens a lane: a person edits `guren.review.ts`.
 */
import { changeStats, formatChangeStats, type ChangeStatsReport } from './change-stats'
import { printable, type RemoteStatsOptions } from './change-stats-remote'
import { ghRepository, SWEEP_NUMBERS_LABEL, type GhRunner } from './github-cli'
import { runLink, shellWord } from './sweep-issues'

const SWEEP_NUMBERS_LABEL_COLOR = '6e7781'
const ISSUE_LIMIT = 100
// GitHub refuses a body past 65,536 characters; the month in full gives way first.
const BODY_LIMIT = 60_000
// Five years of months, and the low reverts a person still reads; past them the body is cut oldest first.
const ROW_LIMIT = 60
const LOW_REVERT_LIMIT = 100

export interface StatsMonth {
  /** `YYYY-MM`, in UTC. */
  month: string
  since: string
  until: string
}

/** The calendar month before `now`'s, in UTC: the window a run in December writes November for. */
export function previousMonth(now: Date): StatsMonth {
  const until = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
  const day = (date: Date) => date.toISOString().slice(0, 10)
  return { month: day(since).slice(0, 7), since: day(since), until: day(until) }
}

export interface MonthNumbers extends StatsMonth {
  stats: ChangeStatsReport
}

export async function readMonthNumbers(cwd: string, options: { now?: Date; remote?: RemoteStatsOptions } = {}): Promise<MonthNumbers> {
  const month = previousMonth(options.now ?? new Date())
  const stats = await changeStats(cwd, { since: month.since, until: month.until, now: options.now, remote: options.remote ?? true })
  return { ...month, stats }
}

/** One month as the issue's table keeps it; a remote count is absent where the change records were not read. */
export interface NumbersRow {
  month: string
  merged?: number
  recorded?: number
  floors?: { low: number; medium: number; high: number }
  reverts: number
  lowReverted?: number
  plansClosed: number
  waivers: number
  bar?: 'met' | 'not-met' | 'unjudged'
  /** The git history did not read whole: reverts and plans closed are then absent or a lower bound. */
  history?: 'shallow' | 'unread'
  /** The GitHub counts are an earlier run's, since this run read fewer records than it did. */
  remoteKept?: boolean
  /** How many readers fell short, local and remote, and pull requests with no readable record; a row with any is not read whole. */
  unread: number
}

export interface LowRevert {
  month: string
  pull: number
  title?: string
  revert: string
}

const TITLE_LIMIT = 80

export function numbersRow(numbers: MonthNumbers): NumbersRow {
  const { stats } = numbers
  const remote = stats.remote?.status === 'read' ? stats.remote : undefined
  const sum = (floor: 'low' | 'medium' | 'high') => Object.values(remote!.floorByLabel[floor]).reduce((total, count) => total + count, 0)
  const inWindow = remote?.pulls.filter((pull) => pull.inWindow) ?? []
  const recorded = inWindow.filter((pull) => pull.floor !== 'unread').length
  const remoteShort = remote ? remote.unread.length + (inWindow.length - recorded) : 1
  return {
    month: numbers.month,
    ...(remote
      ? {
          merged: inWindow.length,
          recorded,
          floors: { low: sum('low'), medium: sum('medium'), high: sum('high') },
          lowReverted: remote.low.reverted,
          bar: remote.bar.verdict,
        }
      : {}),
    reverts: stats.reverts.length,
    plansClosed: stats.plans.closedInWindow.length,
    waivers: stats.waivers.inWindow,
    ...(stats.history ? { history: stats.history } : {}),
    unread: stats.unread.length + remoteShort,
  }
}

const revertKey = (entry: LowRevert): string => `${entry.month}:${entry.pull}:${entry.revert}`

export function lowReverts(numbers: MonthNumbers): LowRevert[] {
  const remote = numbers.stats.remote
  if (remote?.status !== 'read') return []
  const titles = new Map(remote.pulls.map((pull) => [pull.number, pull.title]))
  const entries = remote.reverted
    .filter((entry) => entry.floor === 'low')
    .map((entry) => {
      const title = titles.get(entry.pull)
      return { month: numbers.month, pull: entry.pull, ...(title ? { title: title.slice(0, TITLE_LIMIT) } : {}), revert: entry.revert }
    })
  // Two commits of one pull request reverted by one commit are one entry.
  return [...new Map(entries.map((entry) => [revertKey(entry), entry])).values()]
}

interface NumbersData {
  rows: NumbersRow[]
  lowReverts: LowRevert[]
}

const MARKER = /^<!-- guren:sweep-numbers(?: app=(\S+))? -->\n<!-- guren:sweep-numbers-data (.*) -->\n/u

/** The application and the months an issue body was written with, or `undefined` for a body the sweep did not write. */
export function readNumbersMarker(body: string): ({ app: string } & NumbersData) | undefined {
  const match = MARKER.exec(body.replaceAll('\r\n', '\n'))
  if (!match) return undefined
  let app: string
  let data: unknown
  try {
    app = decodeURIComponent(match[1] ?? '')
    data = JSON.parse(match[2]!)
  } catch {
    return undefined
  }
  const record = (typeof data === 'object' && data !== null ? data : {}) as Partial<Record<keyof NumbersData, unknown>>
  const month = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}$/u.test(value)
  const rows = (Array.isArray(record.rows) ? record.rows : []).filter((row): row is NumbersRow => typeof row === 'object' && row !== null && month((row as NumbersRow).month))
  const reverts = (Array.isArray(record.lowReverts) ? record.lowReverts : []).filter((entry): entry is LowRevert =>
    typeof entry === 'object' && entry !== null && month((entry as LowRevert).month) && Number.isInteger((entry as LowRevert).pull) && typeof (entry as LowRevert).revert === 'string')
  return { app, rows, lowReverts: reverts }
}

/**
 * A rerun replaces what it read better and keeps what it read worse: the records it counts expire with their
 * artifacts, and a revert, once seen, stays one.
 */
function mergeRow(previous: NumbersRow | undefined, next: NumbersRow, lowCount: number): NumbersRow {
  let row = next
  if (previous?.merged !== undefined && (next.merged === undefined || (next.recorded ?? 0) < (previous.recorded ?? 0))) {
    const { merged, recorded, floors, lowReverted, bar } = previous
    row = { ...row, merged, recorded, floors, lowReverted, bar, remoteKept: true }
  }
  if (previous && next.history === 'unread' && previous.history !== 'unread') {
    const { history: _unread, ...rest } = row
    row = { ...rest, reverts: previous.reverts, plansClosed: previous.plansClosed, ...(previous.history ? { history: previous.history } : {}) }
  }
  return row.lowReverted === undefined ? row : { ...row, lowReverted: Math.max(row.lowReverted, lowCount) }
}

/** Every issue's months together: the kept issue's row for a month first, every low revert any of them saw. */
export function combineNumbers(datas: readonly NumbersData[]): NumbersData {
  const rows = new Map<string, NumbersRow>()
  for (const data of datas) for (const row of data.rows) if (!rows.has(row.month)) rows.set(row.month, row)
  const reverts = new Map<string, LowRevert>()
  for (const data of datas) for (const entry of data.lowReverts) if (!reverts.has(revertKey(entry))) reverts.set(revertKey(entry), entry)
  return { rows: [...rows.values()], lowReverts: [...reverts.values()] }
}

/** The months kept, `numbers`' merged into any row of its month, newest first. */
export function mergeNumbers(previous: NumbersData, numbers: MonthNumbers): NumbersData {
  const reverts = new Map(previous.lowReverts.map((entry) => [revertKey(entry), entry]))
  for (const entry of lowReverts(numbers)) reverts.set(revertKey(entry), entry)
  const merged = [...reverts.values()]
  const lowCount = new Set(merged.filter((entry) => entry.month === numbers.month).map((entry) => entry.pull)).size
  const row = mergeRow(previous.rows.find((entry) => entry.month === numbers.month), numbersRow(numbers), lowCount)
  return {
    rows: [row, ...previous.rows.filter((entry) => entry.month !== numbers.month)].sort((a, b) => b.month.localeCompare(a.month)).slice(0, ROW_LIMIT),
    lowReverts: merged.sort((a, b) => b.month.localeCompare(a.month) || b.pull - a.pull).slice(0, LOW_REVERT_LIMIT),
  }
}

const count = (value: number | undefined): string => (value === undefined ? 'not read' : String(value))

function tableRow(row: NumbersRow): string {
  const floors = row.floors ? `${row.floors.low} / ${row.floors.medium} / ${row.floors.high}` : 'not read'
  const local = (value: number): string => (row.history === 'unread' ? 'not read' : row.history === 'shallow' ? `at least ${value}` : String(value))
  const low = row.lowReverted === undefined || row.history === 'unread' ? 'not read' : row.history === 'shallow' ? `at least ${row.lowReverted}` : String(row.lowReverted)
  const whole = row.unread === 0 ? (row.remoteKept ? 'yes (GitHub counts from an earlier run)' : 'yes') : `no (${row.unread}${row.remoteKept ? '; GitHub counts from an earlier run' : ''})`
  const cells = [row.month, count(row.merged), count(row.recorded), floors, local(row.reverts), low, local(row.plansClosed), String(row.waivers), row.bar ?? 'not read', whole]
  return `| ${cells.join(' | ')} |`
}

/** Inline code, which renders no link, image, HTML or mention, with a delimiter no backtick run in the text matches. */
function codeSpan(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/gu)].map((run) => run[0].length))
  const fence = '`'.repeat(longest + 1)
  const pad = text.startsWith('`') || text.endsWith('`') || text.startsWith(' ') ? ' ' : ''
  return `${fence}${pad}${text}${pad}${fence}`
}

/** A fence longer than any run of backticks in the text, so a pull request's title cannot close it. */
function fenced(text: string): string[] {
  const longest = Math.max(2, ...[...text.matchAll(/`+/gu)].map((run) => run[0].length))
  const fence = '`'.repeat(longest + 1)
  return [`${fence}text`, text, fence]
}

function renderBody(data: NumbersData, latest: MonthNumbers, options: { app: string; now: Date; env: Record<string, string | undefined> }, full: boolean): string {
  const json = JSON.stringify(data).replaceAll('>', '\\u003e')
  const link = runLink(options.env)
  const command = `bunx guren change:stats --remote --since ${latest.since} --until ${latest.until}${options.app ? ` --app ${shellWord(options.app)}` : ''}`
  const head = [
    `<!-- guren:sweep-numbers${options.app ? ` app=${encodeURIComponent(options.app)}` : ''} -->`,
    `<!-- guren:sweep-numbers-data ${json} -->`,
    `The line's numbers by month (RFC 0040 §11), from \`guren change:stats --remote\`; last written on ${options.now.toISOString().slice(0, 10)}${link ? ` ([run](${link}))` : ''}.`,
    '',
    '## Reverted after the floor called it low',
    '',
    ...(data.lowReverts.length === 0
      ? ['None in the months below.']
      : data.lowReverts.map((entry) => `- ${entry.month}: #${entry.pull}${entry.title ? ` ${codeSpan(printable(entry.title))}` : ''} (reverted by ${codeSpan(printable(entry.revert).slice(0, 12))})`)),
    '',
    'A low change that was reverted is the sign the lanes are too loose for this repository: a person tightens them in `guren.review.ts`; nothing here changes them.',
    '',
    '## By month',
    '',
    '| Month | Merged | With a record | Floor low / medium / high | Reverts | Low reverted | Plans closed | Waivers | Low-lane bar | Read whole |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...data.rows.map(tableRow),
    '',
  ]
  const tail = ['', '`guren sweep --file --numbers` keeps this issue: each run rewrites the previous month\'s row and keeps the rest. Closing it starts a new one on the next run, with no months.']
  const detail = full
    ? [`## ${latest.month} in full`, '', `\`${command}\` prints the same.`, '', ...fenced(formatChangeStats(latest.stats).split('\n').map((line) => line.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trimEnd()).join('\n'))]
    : [`## ${latest.month} in full`, '', `Too long to keep here; run \`${command}\`.`]
  return [...head, ...detail, ...tail].join('\n')
}

/** The body, within GitHub's limit: the month in full gives way first, then the oldest low reverts, then the oldest months. */
export function renderNumbersBody(data: NumbersData, latest: MonthNumbers, options: { app: string; now: Date; env: Record<string, string | undefined> }): string {
  const body = renderBody(data, latest, options, true)
  if (body.length <= BODY_LIMIT) return body
  const kept = { rows: [...data.rows], lowReverts: [...data.lowReverts] }
  let short = renderBody(kept, latest, options, false)
  while (short.length > BODY_LIMIT && (kept.lowReverts.length > 0 || kept.rows.length > 1)) {
    if (kept.lowReverts.length > 0) kept.lowReverts.pop()
    else kept.rows.pop()
    short = renderBody(kept, latest, options, false)
  }
  return short
}

export type SweepNumbersAction = 'opened' | 'updated' | 'unchanged' | 'failed'

export interface SweepNumbersResult {
  action: SweepNumbersAction
  month: string
  issue?: number
  /** Whether a new issue was pinned; GitHub pins three issues at most. */
  pinned?: boolean
  /** Other open issues carrying this application's marker, closed as duplicates of the one kept once it holds their months. */
  duplicates?: number[]
  /** Duplicates whose close failed; the command fails on them. */
  closeFailed?: number[]
  reason?: string
}

export interface FileSweepNumbersOptions {
  gh: GhRunner
  app?: string
  now?: Date
  env?: Record<string, string | undefined>
}

const firstLine = (text: string): string => printable(text.trim().split('\n')[0] ?? '')
// The third line names the date and the run, which move every time.
const withoutRunLine = (body: string): string => body.replaceAll('\r\n', '\n').split('\n').filter((_, index) => index !== 2).join('\n')

/** Opens, pins or rewrites the numbers issue. Throws only when `gh` cannot name the repository or list the issues. */
export async function fileSweepNumbers(cwd: string, numbers: MonthNumbers, options: FileSweepNumbersOptions): Promise<SweepNumbersResult> {
  const { gh } = options
  const app = options.app ?? ''
  const now = options.now ?? new Date()
  const env = options.env ?? process.env
  const repository = await ghRepository(gh, cwd)
  if (!repository) throw new Error('gh could not name the repository (no gh, no login, or no GitHub remote), so the numbers were not written.')
  const repo = `${repository.host}/${repository.name}`
  const listed = await gh(['issue', 'list', '--repo', repo, '--label', SWEEP_NUMBERS_LABEL, '--state', 'open', '--limit', String(ISSUE_LIMIT), '--json', 'number,body'], cwd)
  if (!listed.ok) throw new Error(`The numbers issue could not be looked up, so nothing was written: ${firstLine(listed.stderr)}`)
  let rows: unknown
  try {
    rows = JSON.parse(listed.stdout)
  } catch {
    throw new Error('The numbers issue could not be looked up, so nothing was written: the answer did not parse.')
  }
  if (!Array.isArray(rows)) throw new Error('The numbers issue could not be looked up, so nothing was written: the answer was not a list.')
  if (rows.length >= ISSUE_LIMIT) throw new Error(`More than ${ISSUE_LIMIT - 1} issues are labelled ${SWEEP_NUMBERS_LABEL}, so nothing was written.`)
  const mine = rows
    .map((row) => row as { number?: unknown; body?: unknown })
    .flatMap((row) => {
      const marker = typeof row.body === 'string' ? readNumbersMarker(row.body) : undefined
      return marker && marker.app === app && Number.isInteger(row.number) ? [{ number: row.number as number, body: row.body as string, marker }] : []
    })
    .sort((a, b) => a.number - b.number)
  const [existing, ...extra] = mine
  const data = mergeNumbers(combineNumbers(mine.map((issue) => issue.marker)), numbers)
  const body = renderNumbersBody(data, numbers, { app, now, env })
  // Duplicates close only once the kept issue holds their months, and a close that fails is reported.
  const closeDuplicates = async (): Promise<Pick<SweepNumbersResult, 'duplicates' | 'closeFailed'>> => {
    const duplicates: number[] = []
    const closeFailed: number[] = []
    for (const issue of extra) {
      const closed = await gh(['issue', 'close', String(issue.number), '--repo', repo, '--reason', 'not planned', '--comment', `A duplicate of #${existing!.number}, which \`guren sweep --numbers\` keeps; its months are there.`], cwd)
      if (closed.ok) duplicates.push(issue.number)
      else closeFailed.push(issue.number)
    }
    return { ...(duplicates.length > 0 ? { duplicates } : {}), ...(closeFailed.length > 0 ? { closeFailed } : {}) }
  }
  const month = { month: numbers.month }

  if (existing) {
    if (withoutRunLine(existing.body) === withoutRunLine(body)) return { action: 'unchanged', issue: existing.number, ...month, ...(await closeDuplicates()) }
    // A body edit notifies nobody; a month's first row does, before the edit, so a failed comment is tried again. The
    // comment carries the month, so an edit that failed after it does not announce the month twice.
    if (!existing.marker.rows.some((row) => row.month === numbers.month)) {
      const tag = `<!-- guren:sweep-numbers-month ${numbers.month} -->`
      const thread = await gh(['issue', 'view', String(existing.number), '--repo', repo, '--json', 'comments', '--jq', '.comments[].body'], cwd)
      if (!(thread.ok && thread.stdout.includes(tag))) {
        const row = data.rows.find((entry) => entry.month === numbers.month)!
        const low = data.lowReverts.filter((entry) => entry.month === numbers.month).length
        const note = `${tag}\nThe numbers for ${numbers.month} are in: ${count(row.merged)} pull request(s) merged, ${row.history === 'unread' ? 'reverts not read' : `${row.reverts} revert(s)`}${low > 0 ? `, ${low} of a change the floor called low` : ''}.`
        const commented = await gh(['issue', 'comment', String(existing.number), '--repo', repo, '--body', note], cwd)
        if (!commented.ok) return { action: 'failed', issue: existing.number, reason: firstLine(commented.stderr), ...month }
      }
    }
    const edited = await gh(['issue', 'edit', String(existing.number), '--repo', repo, '--body', body], cwd)
    if (!edited.ok) return { action: 'failed', issue: existing.number, reason: firstLine(edited.stderr), ...month }
    return { action: 'updated', issue: existing.number, ...month, ...(await closeDuplicates()) }
  }

  // Fails harmlessly when the label exists; any other failure surfaces as the create's own.
  await gh(['label', 'create', SWEEP_NUMBERS_LABEL, '--repo', repo, '--color', SWEEP_NUMBERS_LABEL_COLOR, '--description', 'The monthly numbers guren sweep keeps (RFC 0040 §11)'], cwd)
  const title = `Line numbers by month${app ? ` (${app})` : ''}`
  const created = await gh(['issue', 'create', '--repo', repo, '--title', title, '--label', SWEEP_NUMBERS_LABEL, '--body', body], cwd)
  if (!created.ok) return { action: 'failed', reason: firstLine(created.stderr), ...month }
  const number = Number(/\/issues\/(\d+)\s*$/u.exec(created.stdout.trim())?.[1])
  if (!Number.isInteger(number) || number <= 0) return { action: 'opened', pinned: false, reason: 'gh did not name the new issue, so it was not pinned', ...month }
  const pinned = await gh(['issue', 'pin', String(number), '--repo', repo], cwd)
  return { action: 'opened', issue: number, pinned: pinned.ok, ...(pinned.ok ? {} : { reason: `not pinned: ${firstLine(pinned.stderr)}` }), ...month }
}

export function formatSweepNumbers(numbers: MonthNumbers, result?: SweepNumbersResult): string {
  const lines = [`Numbers for ${numbers.month}`, '', formatChangeStats(numbers.stats)]
  if (result) {
    const pinned = result.pinned === undefined ? '' : result.pinned ? ', pinned' : ''
    const duplicates = result.duplicates ? ` (closed duplicates ${result.duplicates.map((issue) => `#${issue}`).join(', ')})` : ''
    const failed = result.closeFailed ? ` (could not close duplicates ${result.closeFailed.map((issue) => `#${issue}`).join(', ')})` : ''
    lines.push('', `numbers issue: ${result.action}${result.issue ? ` #${result.issue}` : ''}${pinned}${duplicates}${failed}${result.reason ? `: ${result.reason}` : ''}`)
  }
  return lines.join('\n')
}
