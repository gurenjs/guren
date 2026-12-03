/**
 * `guren sweep --numbers` (RFC 0040 §11): the previous calendar month's `change:stats --remote`, and with `--file` one
 * pinned issue that keeps a row per month, since the change records expire with their artifacts. The low changes that
 * were reverted are listed first, across every month written. Nothing tightens a lane: a person edits `guren.review.ts`.
 */
import { changeStats, formatChangeStats, type ChangeStatsReport } from './change-stats'
import { printable, type RemoteStatsOptions } from './change-stats-remote'
import { ghRepository, SWEEP_NUMBERS_LABEL, type GhRunner } from './github-cli'
import { escapeIssueText, runLink, shellWord } from './sweep-issues'

const SWEEP_NUMBERS_LABEL_COLOR = '6e7781'
const ISSUE_LIMIT = 100
// GitHub refuses a body past 65,536 characters; the month in full gives way first.
const BODY_LIMIT = 60_000
const ROW_LIMIT = 120
const LOW_REVERT_LIMIT = 500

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
  /** How many readers fell short, local and remote; a row with any is not read whole. */
  unread: number
}

export interface LowRevert {
  month: string
  pull: number
  title?: string
  revert: string
}

export function numbersRow(numbers: MonthNumbers): NumbersRow {
  const { stats } = numbers
  const remote = stats.remote?.status === 'read' ? stats.remote : undefined
  const sum = (floor: 'low' | 'medium' | 'high') => Object.values(remote!.floorByLabel[floor]).reduce((total, count) => total + count, 0)
  const inWindow = remote?.pulls.filter((pull) => pull.inWindow) ?? []
  return {
    month: numbers.month,
    ...(remote
      ? {
          merged: inWindow.length,
          recorded: inWindow.filter((pull) => pull.floor !== 'unread').length,
          floors: { low: sum('low'), medium: sum('medium'), high: sum('high') },
          lowReverted: remote.reverted.filter((entry) => entry.floor === 'low').length,
          bar: remote.bar.verdict,
        }
      : {}),
    reverts: stats.reverts.length,
    plansClosed: stats.plans.closedInWindow.length,
    waivers: stats.waivers.inWindow,
    unread: stats.unread.length + (stats.remote ? (stats.remote.status === 'read' ? stats.remote.unread.length : 1) : 1),
  }
}

export function lowReverts(numbers: MonthNumbers): LowRevert[] {
  const remote = numbers.stats.remote
  if (remote?.status !== 'read') return []
  const titles = new Map(remote.pulls.map((pull) => [pull.number, pull.title]))
  return remote.reverted
    .filter((entry) => entry.floor === 'low')
    .map((entry) => ({ month: numbers.month, pull: entry.pull, ...(titles.has(entry.pull) ? { title: titles.get(entry.pull) } : {}), revert: entry.revert }))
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

/** The months kept, `numbers`' replacing any row of its month, newest first. */
export function mergeNumbers(previous: NumbersData, numbers: MonthNumbers): NumbersData {
  return {
    rows: [numbersRow(numbers), ...previous.rows.filter((row) => row.month !== numbers.month)].sort((a, b) => b.month.localeCompare(a.month)).slice(0, ROW_LIMIT),
    lowReverts: [...lowReverts(numbers), ...previous.lowReverts.filter((entry) => entry.month !== numbers.month)]
      .sort((a, b) => b.month.localeCompare(a.month) || b.pull - a.pull)
      .slice(0, LOW_REVERT_LIMIT),
  }
}

const count = (value: number | undefined): string => (value === undefined ? 'not read' : String(value))

function tableRow(row: NumbersRow): string {
  const floors = row.floors ? `${row.floors.low} / ${row.floors.medium} / ${row.floors.high}` : 'not read'
  const cells = [row.month, count(row.merged), count(row.recorded), floors, String(row.reverts), count(row.lowReverted), String(row.plansClosed), String(row.waivers), row.bar ?? 'not read', row.unread === 0 ? 'yes' : `no (${row.unread})`]
  return `| ${cells.join(' | ')} |`
}

/** A fence longer than any run of backticks in the text, so a pull request's title cannot close it. */
function fenced(text: string): string[] {
  const longest = Math.max(2, ...[...text.matchAll(/`+/gu)].map((run) => run[0].length))
  const fence = '`'.repeat(longest + 1)
  return [`${fence}text`, text, fence]
}

export function renderNumbersBody(data: NumbersData, latest: MonthNumbers, options: { app: string; now: Date; env: Record<string, string | undefined> }): string {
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
      : data.lowReverts.map((entry) => `- ${entry.month}: #${entry.pull}${entry.title ? ` ${escapeIssueText(entry.title)}` : ''} (reverted by ${escapeIssueText(entry.revert.slice(0, 12))})`)),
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
  const tail = ['', '`guren sweep --numbers --file` keeps this issue: each run rewrites the previous month\'s row and keeps the rest. Closing it starts a new one on the next run, with no months.']
  const detail = [`## ${latest.month} in full`, '', `\`${command}\` prints the same.`, '', ...fenced(formatChangeStats(latest.stats).split('\n').map((line) => line.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trimEnd()).join('\n'))]
  const body = [...head, ...detail, ...tail].join('\n')
  if (body.length <= BODY_LIMIT) return body
  return [...head, `## ${latest.month} in full`, '', `Too long to keep here; run \`${command}\`.`, ...tail].join('\n')
}

export type SweepNumbersAction = 'opened' | 'updated' | 'unchanged' | 'failed'

export interface SweepNumbersResult {
  action: SweepNumbersAction
  month: string
  issue?: number
  /** Whether a new issue was pinned; GitHub pins three issues at most. */
  pinned?: boolean
  /** Other open issues carrying this application's marker, closed as duplicates of the one kept. */
  duplicates?: number[]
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
  const duplicates: number[] = []
  for (const issue of extra) {
    const closed = await gh(['issue', 'close', String(issue.number), '--repo', repo, '--reason', 'not planned', '--comment', `A duplicate of #${existing!.number}, which \`guren sweep --numbers\` keeps.`], cwd)
    if (closed.ok) duplicates.push(issue.number)
  }
  const also = { month: numbers.month, ...(duplicates.length > 0 ? { duplicates } : {}) }
  const data = mergeNumbers(existing?.marker ?? { rows: [], lowReverts: [] }, numbers)
  const body = renderNumbersBody(data, numbers, { app, now, env })

  if (existing) {
    if (withoutRunLine(existing.body) === withoutRunLine(body)) return { action: 'unchanged', issue: existing.number, ...also }
    // A body edit notifies nobody; a month's first row does, before the edit, so a failed comment is tried again.
    if (!existing.marker.rows.some((row) => row.month === numbers.month)) {
      const row = numbersRow(numbers)
      const low = lowReverts(numbers).length
      const note = `The numbers for ${numbers.month} are in: ${count(row.merged)} pull request(s) merged, ${row.reverts} revert(s)${low > 0 ? `, ${low} of a change the floor called low` : ''}.`
      const commented = await gh(['issue', 'comment', String(existing.number), '--repo', repo, '--body', note], cwd)
      if (!commented.ok) return { action: 'failed', issue: existing.number, reason: firstLine(commented.stderr), ...also }
    }
    const edited = await gh(['issue', 'edit', String(existing.number), '--repo', repo, '--body', body], cwd)
    return edited.ok ? { action: 'updated', issue: existing.number, ...also } : { action: 'failed', issue: existing.number, reason: firstLine(edited.stderr), ...also }
  }

  // Fails harmlessly when the label exists; any other failure surfaces as the create's own.
  await gh(['label', 'create', SWEEP_NUMBERS_LABEL, '--repo', repo, '--color', SWEEP_NUMBERS_LABEL_COLOR, '--description', 'The monthly numbers guren sweep keeps (RFC 0040 §11)'], cwd)
  const title = `Line numbers by month${app ? ` (${app})` : ''}`
  const created = await gh(['issue', 'create', '--repo', repo, '--title', title, '--label', SWEEP_NUMBERS_LABEL, '--body', body], cwd)
  if (!created.ok) return { action: 'failed', reason: firstLine(created.stderr), ...also }
  const number = Number(/\/issues\/(\d+)\s*$/u.exec(created.stdout.trim())?.[1])
  if (!Number.isInteger(number) || number <= 0) return { action: 'opened', pinned: false, reason: 'gh did not name the new issue, so it was not pinned', ...also }
  const pinned = await gh(['issue', 'pin', String(number), '--repo', repo], cwd)
  return { action: 'opened', issue: number, pinned: pinned.ok, ...(pinned.ok ? {} : { reason: `not pinned: ${firstLine(pinned.stderr)}` }), ...also }
}

export function formatSweepNumbers(numbers: MonthNumbers, result?: SweepNumbersResult): string {
  const lines = [`Numbers for ${numbers.month}`, '', formatChangeStats(numbers.stats)]
  if (result) {
    const pinned = result.pinned === undefined ? '' : result.pinned ? ', pinned' : ''
    const duplicates = result.duplicates ? ` (closed duplicates ${result.duplicates.map((issue) => `#${issue}`).join(', ')})` : ''
    lines.push('', `numbers issue: ${result.action}${result.issue ? ` #${result.issue}` : ''}${pinned}${duplicates}${result.reason ? `: ${result.reason}` : ''}`)
  }
  return lines.join('\n')
}
