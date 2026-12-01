import { readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

import { runGitRaw } from './changed-files'
import { CliError } from './cli-error'
import { scanDocs } from './docs-index'
import { discoverPlanFiles } from './plan-check'
import { planDocClosedHash, planDocPath } from './plan/close-docs'
import { readPlanDecisions } from './plan/decisions'
import { planSlug } from './plan/beside'

/** RFC 0040 §11's numbers that git and `docs/` give, over `[since, until)`. */
export interface ChangeStatsReport {
  window: { since: string; until: string }
  reverts: StatsRevert[]
  plans: { closed: number; closedInWindow: StatsClosedPlan[]; uncommitted: string[] }
  waivers: { total: number; inWindow: number; undated: number; byPlan: StatsPlanWaivers[] }
  lessons: StatsLessons
  /** What could not be read, so a zero is never a silent one. */
  unread: string[]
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
  /** Stable lessons whose `enforcedBy` names a check; the rest stay prose (RFC 0040 §11, "structure before prose"). */
  enforced: number
  pastReview: { path: string; review: string }[]
}

export interface ChangeStatsOptions {
  since?: string
  until?: string
  now?: Date
}

const DAY_MS = 24 * 60 * 60 * 1000
export const DEFAULT_WINDOW_DAYS = 30
const REVERTED = /This reverts commit ([0-9a-f]{7,40})/g
const PULL = /\(#(\d+)\)\s*$/

/**
 * An ISO 8601 date or date-time, else a refusal: git's approxidate reads any text as a date
 * (`--since=garbage` is now), and a window that silently became empty would read as no reverts.
 */
export function parseStatsDate(value: string, flag: string): Date {
  const trimmed = value.trim()
  const parsed = /^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(trimmed) ? new Date(trimmed) : undefined
  if (!parsed || Number.isNaN(parsed.getTime())) {
    throw new CliError(`${flag} takes an ISO 8601 date such as 2026-11-01 or 2026-11-01T09:00:00Z; got ${JSON.stringify(value)}.`)
  }
  return parsed
}

export function statsWindow(options: ChangeStatsOptions): { since: Date; until: Date } {
  const until = options.until ? parseStatsDate(options.until, '--until') : (options.now ?? new Date())
  const since = options.since ? parseStatsDate(options.since, '--since') : new Date(until.getTime() - DEFAULT_WINDOW_DAYS * DAY_MS)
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

/** Commits touching the app whose message says what they revert, by committer date. */
export async function readReverts(appRoot: string, window: { since: Date; until: Date }): Promise<StatsRevert[] | undefined> {
  const log = await runGitRaw(appRoot, [
    'log', `--since=${window.since.toISOString()}`, `--until=${window.until.toISOString()}`,
    '--format=%H%x00%ct%x00%s%x00%b%x1e', '--', '.',
  ])
  if (log === null) return undefined
  const reverts: StatsRevert[] = []
  for (const entry of log.split('\x1e')) {
    const [commit, time, subject, body] = entry.replace(/^\n+/, '').split('\0')
    if (!commit || !time || subject === undefined) continue
    const at = Number(time) * 1000
    if (!within(at, window)) continue
    const targets = [...(body ?? '').matchAll(REVERTED)].map((match) => match[1]!)
    if (targets.length === 0) continue
    const reverted = await Promise.all([...new Set(targets)].map(async (target) => {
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

/** When the closing document first entered the history; `undefined` when it never did. */
async function closedAt(appRoot: string, path: string): Promise<number | undefined | null> {
  const out = await runGitRaw(appRoot, ['log', '--diff-filter=A', '--format=%ct', '--', path])
  if (out === null) return null
  const times = out.split('\n').map((line) => line.trim()).filter(Boolean)
  return times.length > 0 ? Number(times[times.length - 1]) * 1000 : undefined
}

export async function changeStats(appRoot: string, options: ChangeStatsOptions = {}): Promise<ChangeStatsReport> {
  const window = statsWindow(options)
  const unread: string[] = []
  const reverts = await readReverts(appRoot, window)
  if (!reverts) unread.push('git: the history could not be read, so reverts and closing dates are not counted.')

  const discovery = await discoverPlanFiles(appRoot)
  for (const entry of discovery.unreadable) unread.push(`${appPath(appRoot, entry.dir)}: ${entry.reason}`)

  const plans: ChangeStatsReport['plans'] = { closed: 0, closedInWindow: [], uncommitted: [] }
  const waivers: ChangeStatsReport['waivers'] = { total: 0, inWindow: 0, undated: 0, byPlan: [] }
  const slugs = new Set<string>()
  for (const file of discovery.files) {
    const plan = appPath(appRoot, file)
    slugs.add(planSlug(file))
    const read = await readPlanDecisions(file)
    if (read.unreadable) unread.push(`${plan}: ${read.unreadable}`)
    const list = read.decisions?.waivers ?? []
    if (list.length === 0) continue
    let inWindow = 0
    for (const waiver of list) {
      const at = Date.parse(waiver.at)
      if (Number.isNaN(at)) waivers.undated += 1
      else if (within(at, window)) inWindow += 1
    }
    waivers.total += list.length
    waivers.inWindow += inWindow
    waivers.byPlan.push({ plan, waivers: list.length, inWindow })
  }

  for (const slug of [...slugs].sort()) {
    const path = planDocPath(slug)
    let source: string
    try {
      source = await readFile(join(appRoot, path), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') unread.push(`${path}: ${(error as Error).message}`)
      continue
    }
    if (planDocClosedHash(source) === undefined) continue
    plans.closed += 1
    if (!reverts) continue
    const at = await closedAt(appRoot, path)
    if (at === undefined) plans.uncommitted.push(path)
    else if (at !== null && within(at, window)) plans.closedInWindow.push({ slug, path, at: new Date(at).toISOString() })
  }

  const lessons: StatsLessons = { draft: 0, stable: 0, deprecated: 0, other: 0, enforced: 0, pastReview: [] }
  const today = (options.now ?? new Date()).toISOString().slice(0, 10)
  for (const ref of await scanDocs(appRoot)) {
    if (ref.type !== 'lesson') continue
    const status = ref.status ?? 'stable'
    if (status === 'draft' || status === 'stable' || status === 'deprecated') lessons[status] += 1
    else lessons.other += 1
    if (status === 'stable' && ref.lesson?.enforcedBy) lessons.enforced += 1
    const review = ref.lesson?.review
    if (status !== 'deprecated' && review && /^\d{4}-\d{2}-\d{2}$/.test(review) && review < today) lessons.pastReview.push({ path: ref.path, review })
  }

  return {
    window: { since: window.since.toISOString(), until: window.until.toISOString() },
    reverts: reverts ?? [],
    plans,
    waivers,
    lessons,
    unread,
  }
}

export const STATS_REMOTE_UNCOUNTED = 'The floor against the lane label, holds by code, review rounds and reverts by lane come from the change records on GitHub, which this version does not read.'

export function formatChangeStats(report: ChangeStatsReport): string {
  const days = Math.round((Date.parse(report.window.until) - Date.parse(report.window.since)) / DAY_MS)
  const short = (sha: string): string => sha.slice(0, 12)
  const lines = [`Change stats from ${report.window.since} to ${report.window.until} (${days} days)`, '']
  lines.push(`Reverts: ${report.reverts.length}`)
  for (const revert of report.reverts) {
    lines.push(`  ${short(revert.commit)} ${revert.at.slice(0, 10)} ${revert.subject}`)
    for (const target of revert.reverts) lines.push(`    reverts ${short(target.commit)}${target.subject === undefined ? ' (not in this history)' : ` ${target.subject}`}`)
  }
  lines.push(`Plans closed: ${report.plans.closedInWindow.length} in the window, ${report.plans.closed} in all`)
  for (const plan of report.plans.closedInWindow) lines.push(`  ${plan.slug} (${plan.at.slice(0, 10)})`)
  if (report.plans.uncommitted.length > 0) lines.push(`  not committed yet: ${report.plans.uncommitted.join(', ')}`)
  lines.push(`Waivers: ${report.waivers.inWindow} in the window, ${report.waivers.total} in all, across ${report.waivers.byPlan.length} plan(s)`)
  for (const plan of report.waivers.byPlan) lines.push(`  ${plan.plan}: ${plan.waivers} (${plan.inWindow} in the window)`)
  if (report.waivers.undated > 0) lines.push(`  ${report.waivers.undated} with a date that does not read, so not placed in the window`)
  const { lessons } = report
  lines.push(`Lessons: ${lessons.stable} stable (${lessons.enforced} enforced by a check), ${lessons.draft} draft, ${lessons.deprecated} deprecated${lessons.other > 0 ? `, ${lessons.other} with another status` : ''}`)
  for (const lesson of lessons.pastReview) lines.push(`  past its review date: ${lesson.path} (${lesson.review})`)
  if (report.unread.length > 0) lines.push('', 'Not read', ...report.unread.map((entry) => `  ${entry}`))
  lines.push('', STATS_REMOTE_UNCOUNTED)
  return lines.join('\n')
}
