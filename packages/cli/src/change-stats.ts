import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

import { formatRemoteStats, formatRevertedLow, readRemoteStats, type RemoteStatsOptions, type RemoteStatsReport } from './change-stats-remote'
import { runGitRaw } from './changed-files'
import { CliError } from './cli-error'
import { scanDocs } from './docs-index'
import { discoverPlanFiles } from './plan-check'
import { planDocClosedHash } from './plan/close-docs'
import { readPlanDecisions } from './plan/decisions'

/** RFC 0040 §11's numbers that git and `docs/` give, over `[since, until)`. */
export interface ChangeStatsReport {
  window: { since: string; until: string }
  reverts: StatsRevert[]
  plans: { closed: number; closedInWindow: StatsClosedPlan[]; uncommitted: string[] }
  waivers: { total: number; inWindow: number; undated: number; byPlan: StatsPlanWaivers[] }
  /** Lessons as the working tree has them now, not as they stood at the window's end. */
  lessons: StatsLessons
  /** What could not be read, so a zero is never a silent one. */
  unread: string[]
  /** Set when the git history did not read whole: reverts and closing dates are then absent (`unread`) or a lower bound (`shallow`). */
  history?: 'shallow' | 'unread'
  /** The change records, labels and reviews on GitHub, with `--remote`. */
  remote?: RemoteStatsReport
}

export interface StatsRevert {
  commit: string
  at: string
  subject: string
  pull?: number
  reverts: { commit: string; subject?: string; pull?: number }[]
}

export interface StatsClosedPlan {
  slug: string
  path: string
  at: string
}

export interface StatsPlanWaivers {
  plan: string
  waivers: number
  inWindow: number
}

export interface StatsLessons {
  draft: number
  stable: number
  deprecated: number
  /** A status outside `draft | stable | deprecated`, counted apart rather than read as stable. */
  other: number
  /** Stable lessons that name a check in `enforcedBy`; whether it exists is `check --docs`'s to judge. */
  namingCheck: number
  /** Stable lessons past `review:`, the ones `check --docs` warns on. */
  pastReview: { path: string; review: string }[]
}

export interface ChangeStatsOptions {
  since?: string
  until?: string
  now?: Date
  /** Read the change records on GitHub as well, through `gh`. */
  remote?: boolean | RemoteStatsOptions
}

const DAY_MS = 24 * 60 * 60 * 1000
export const DEFAULT_WINDOW_DAYS = 30
const REVERTED = /This reverts commit ([0-9a-f]{7,64})/g
const PULL = /\(#(\d+)\)\s*$/
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2}))?$/
const PLAN_DOC_DIR = 'docs/plans'

/** A real calendar date or zoned date-time, else `undefined`: `Date` rolls 2026-02-30 into March and reads an unzoned time as local. */
export function readIsoDate(value: string): Date | undefined {
  const match = ISO_DATE.exec(value.trim())
  if (!match) return undefined
  const [, year, month, day, hour, minute, second] = match
  const date = new Date(value.trim())
  if (Number.isNaN(date.getTime())) return undefined
  const civil = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour ?? 0), Number(minute ?? 0), Number(second ?? 0)))
  const sameDay = civil.getUTCFullYear() === Number(year) && civil.getUTCMonth() === Number(month) - 1 && civil.getUTCDate() === Number(day)
  const sameTime = hour === undefined || (civil.getUTCHours() === Number(hour) && civil.getUTCMinutes() === Number(minute) && civil.getUTCSeconds() === Number(second ?? 0))
  return sameDay && sameTime ? date : undefined
}

/** Git's approxidate reads any text as a date (`--since=garbage` is now), so the flags take ISO 8601 alone. */
export function parseStatsDate(value: string, flag: string): Date {
  const parsed = readIsoDate(value)
  if (!parsed) throw new CliError(`${flag} takes an ISO 8601 date such as 2026-11-01, or a date-time with its zone such as 2026-11-01T09:00:00Z; got ${JSON.stringify(value)}.`)
  return parsed
}

export function statsWindow(options: ChangeStatsOptions): { since: Date; until: Date } {
  const until = options.until !== undefined ? parseStatsDate(options.until, '--until') : (options.now ?? new Date())
  const since = options.since !== undefined ? parseStatsDate(options.since, '--since') : new Date(until.getTime() - DEFAULT_WINDOW_DAYS * DAY_MS)
  if (since.getTime() >= until.getTime()) throw new CliError(`--since (${since.toISOString()}) must be before --until (${until.toISOString()}).`)
  return { since, until }
}

const pullOf = (subject: string): number | undefined => {
  const match = PULL.exec(subject)
  return match ? Number(match[1]) : undefined
}

const within = (time: number, window: { since: Date; until: Date }): boolean =>
  time >= window.since.getTime() && time < window.until.getTime()

const appPath = (appRoot: string, file: string): string => relative(appRoot, file).split(sep).join('/')

/**
 * By committer date, filtered here rather than by `--since`, which stops the walk at the first
 * commit older than the bound and so misses one behind a skewed clock. `--full-history` keeps a
 * merge that changes the app against its first parent; git messages cannot hold a NUL.
 */
export async function readReverts(appRoot: string, window: { since: Date; until: Date }): Promise<StatsRevert[] | undefined> {
  const log = await runGitRaw(appRoot, ['log', '--full-history', '--format=%H%x00%ct%x00%s%x00%b%x00', '--', '.'])
  if (log === null) return undefined
  const fields = log.split('\0')
  const reverts: StatsRevert[] = []
  for (let index = 0; index + 3 < fields.length; index += 4) {
    const commit = fields[index]!.replace(/^\s+/, '')
    const at = Number(fields[index + 1]) * 1000
    const subject = fields[index + 2]!
    if (!commit || !within(at, window)) continue
    const targets = [...new Set([...fields[index + 3]!.matchAll(REVERTED)].map((match) => match[1]!))]
    if (targets.length === 0) continue
    const reverted = await Promise.all(targets.map(async (target) => {
      const found = (await runGitRaw(appRoot, ['log', '-1', '--format=%H%x00%s', target, '--']))?.trim()
      if (!found) return { commit: target }
      const [full, revertedSubject = ''] = found.split('\0')
      const pull = pullOf(revertedSubject)
      return { commit: full ?? target, subject: revertedSubject, ...(pull === undefined ? {} : { pull }) }
    }))
    const pull = pullOf(subject)
    reverts.push({ commit, at: new Date(at).toISOString(), subject, ...(pull === undefined ? {} : { pull }), reverts: reverted })
  }
  return reverts
}

type ClosedAt = { at: number } | { uncommitted: true } | { unread: string }

/**
 * The oldest commit of the newest run of commits whose `path` reads closed: a revision's re-close keeps
 * the first close, while a draft overwritten by a close is dated by the close, not by the draft's add.
 */
async function closedAt(appRoot: string, path: string): Promise<ClosedAt> {
  const log = await runGitRaw(appRoot, ['log', '--full-history', '--format=%H %ct', '--', path])
  if (log === null) return { unread: `${path}: git could not list its history, so its closing date is not known.` }
  let closed: number | undefined
  for (const line of log.split('\n').map((entry) => entry.trim()).filter(Boolean)) {
    const [commit, time] = line.split(' ')
    const source = await runGitRaw(appRoot, ['show', `${commit}:./${path}`])
    if (source === null || planDocClosedHash(source) === undefined) break
    closed = Number(time) * 1000
  }
  return closed === undefined ? { uncommitted: true } : { at: closed }
}

async function closingDocs(appRoot: string, unread: string[]): Promise<string[]> {
  try {
    return (await readdir(join(appRoot, PLAN_DOC_DIR), { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => `${PLAN_DOC_DIR}/${entry.name}`)
      .sort()
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') unread.push(`${PLAN_DOC_DIR}: ${(error as Error).message}`)
    return []
  }
}

async function isShallow(appRoot: string): Promise<boolean> {
  return (await runGitRaw(appRoot, ['rev-parse', '--is-shallow-repository']))?.trim() === 'true'
}

export async function changeStats(appRoot: string, options: ChangeStatsOptions = {}): Promise<ChangeStatsReport> {
  const window = statsWindow(options)
  const unread: string[] = []
  const reverts = await readReverts(appRoot, window)
  let revertsIncomplete: string | undefined
  const history = !reverts ? 'unread' : (await isShallow(appRoot)) ? 'shallow' : undefined
  if (history === 'unread') revertsIncomplete = 'git: the history could not be read, so reverts and closing dates are not counted.'
  else if (history === 'shallow') revertsIncomplete = 'git: this is a shallow clone, so reverts and closing dates older than its history are not counted; fetch with fetch-depth 0.'
  if (revertsIncomplete) unread.push(revertsIncomplete)

  const plans: ChangeStatsReport['plans'] = { closed: 0, closedInWindow: [], uncommitted: [] }
  for (const path of await closingDocs(appRoot, unread)) {
    let source: string
    try {
      source = await readFile(join(appRoot, path), 'utf8')
    } catch (error) {
      unread.push(`${path}: ${(error as Error).message}`)
      continue
    }
    if (planDocClosedHash(source) === undefined) continue
    plans.closed += 1
    if (!reverts) continue
    const at = await closedAt(appRoot, path)
    if ('unread' in at) unread.push(at.unread)
    else if ('uncommitted' in at) plans.uncommitted.push(path)
    else if (within(at.at, window)) plans.closedInWindow.push({ slug: path.slice(PLAN_DOC_DIR.length + 1, -'.md'.length), path, at: new Date(at.at).toISOString() })
  }

  const discovery = await discoverPlanFiles(appRoot)
  for (const entry of discovery.unreadable) unread.push(`${appPath(appRoot, entry.dir)}: ${entry.reason}`)
  for (const [slug, files] of discovery.sharedSlugs) {
    unread.push(`${files.map((file) => appPath(appRoot, file)).join(' and ')} share the slug ${slug}, so ${PLAN_DOC_DIR}/${slug}.md is one closing document for both.`)
  }
  const waivers: ChangeStatsReport['waivers'] = { total: 0, inWindow: 0, undated: 0, byPlan: [] }
  for (const file of discovery.files) {
    const plan = appPath(appRoot, file)
    const read = await readPlanDecisions(file)
    if (read.unreadable) unread.push(`${plan}: ${read.unreadable}`)
    const list = read.decisions?.waivers ?? []
    if (list.length === 0) continue
    let inWindow = 0
    for (const waiver of list) {
      const at = readIsoDate(waiver.at)
      if (!at) waivers.undated += 1
      else if (within(at.getTime(), window)) inWindow += 1
    }
    waivers.total += list.length
    waivers.inWindow += inWindow
    waivers.byPlan.push({ plan, waivers: list.length, inWindow })
  }

  const lessons: StatsLessons = { draft: 0, stable: 0, deprecated: 0, other: 0, namingCheck: 0, pastReview: [] }
  const today = (options.now ?? new Date()).toISOString().slice(0, 10)
  let docs: Awaited<ReturnType<typeof scanDocs>> = []
  try {
    docs = await scanDocs(appRoot)
  } catch (error) {
    unread.push(`docs: ${(error as Error).message}, so lessons are not counted.`)
  }
  for (const ref of docs) {
    if (ref.type !== 'lesson') continue
    const status = ref.status ?? 'stable'
    if (status === 'draft' || status === 'stable' || status === 'deprecated') lessons[status] += 1
    else lessons.other += 1
    if (status !== 'stable') continue
    if (ref.lesson?.enforcedBy) lessons.namingCheck += 1
    const review = ref.lesson?.review
    if (review && /^\d{4}-\d{2}-\d{2}$/.test(review) && readIsoDate(review) && review < today) lessons.pastReview.push({ path: ref.path, review })
  }

  const remote = options.remote ? await readRemoteStats(appRoot, window, reverts ?? [], revertsIncomplete, options.remote === true ? {} : options.remote) : undefined
  return {
    window: { since: window.since.toISOString(), until: window.until.toISOString() },
    reverts: reverts ?? [],
    plans,
    waivers,
    lessons,
    unread,
    ...(history ? { history } : {}),
    ...(remote ? { remote } : {}),
  }
}

export const STATS_REMOTE_UNCOUNTED = 'The floor against the lane label, holds by code, review rounds and reverts by lane come from the change records on GitHub: run with --remote to read them through gh.'

export function formatChangeStats(report: ChangeStatsReport): string {
  const days = Math.round((Date.parse(report.window.until) - Date.parse(report.window.since)) / DAY_MS)
  const short = (sha: string): string => sha.slice(0, 12)
  const lines = [`Change stats from ${report.window.since} to ${report.window.until} (${days} days)`, '', ...(report.remote ? formatRevertedLow(report.remote) : [])]
  lines.push(`Reverts: ${report.reverts.length}`)
  for (const revert of report.reverts) {
    lines.push(`  ${short(revert.commit)} ${revert.at.slice(0, 10)} ${revert.subject}`)
    for (const target of revert.reverts) lines.push(`    reverts ${short(target.commit)}${target.subject === undefined ? ' (not in this history)' : ` ${target.subject}`}`)
  }
  lines.push(`Plans closed: ${report.plans.closedInWindow.length} in the window, ${report.plans.closed} in all`)
  for (const plan of report.plans.closedInWindow) lines.push(`  ${plan.slug} (${plan.at.slice(0, 10)})`)
  if (report.plans.uncommitted.length > 0) lines.push(`  closed but not committed yet: ${report.plans.uncommitted.join(', ')}`)
  lines.push(`Waivers: ${report.waivers.inWindow} in the window, ${report.waivers.total} in all, across ${report.waivers.byPlan.length} plan(s)`)
  for (const plan of report.waivers.byPlan) lines.push(`  ${plan.plan}: ${plan.waivers} (${plan.inWindow} in the window)`)
  if (report.waivers.undated > 0) lines.push(`  ${report.waivers.undated} with a date that does not read, so not placed in the window`)
  const { lessons } = report
  lines.push(`Lessons now: ${lessons.stable} stable (${lessons.namingCheck} name a check), ${lessons.draft} draft, ${lessons.deprecated} deprecated${lessons.other > 0 ? `, ${lessons.other} with another status` : ''}`)
  for (const lesson of lessons.pastReview) lines.push(`  past its review date: ${lesson.path} (${lesson.review})`)
  if (report.unread.length > 0) lines.push('', 'Not read', ...report.unread.map((entry) => `  ${entry}`))
  lines.push('', ...(report.remote ? formatRemoteStats(report.remote) : [STATS_REMOTE_UNCOUNTED]))
  return lines.join('\n')
}
