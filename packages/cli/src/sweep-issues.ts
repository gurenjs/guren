/**
 * `guren sweep --file` (RFC 0040 §10): one open issue per finding class, found by the `guren:sweep` label and the
 * marker on its body's first line. A class with findings or a short read opens or rewrites its issue (a comment names
 * what is new since the last run); a clean class closes it. The sweep files work and does none.
 */
import { createHash } from 'node:crypto'

import { printable } from './change-stats-remote'
import { ghRepository, SWEEP_LABEL, type GhRunner } from './github-cli'
import { SWEEP_CLASSES, SWEEP_COMMANDS, type SweepClass, type SweepClassReading, type SweepReport } from './sweep'

const SWEEP_LABEL_COLOR = '6e7781'
const ISSUE_LIMIT = 1000
const ITEM_LIMIT = 100
// The finding ids the marker keeps; 2,000 ids of 12 characters stay well inside the body limit.
const KEY_LIMIT = 2000
// GitHub refuses a body past 65,536 characters.
const BODY_LIMIT = 60_000

const TITLES: Record<SweepClass, string> = {
  dependencies: 'dependency advisories',
  harness: 'agent harness drift',
  docs: 'documentation checks',
  spec: 'spec drift',
  review: 'review document',
  line: 'line readiness',
}

export type SweepIssueAction = 'opened' | 'updated' | 'unchanged' | 'closed' | 'clean' | 'failed'

export interface SweepIssueResult {
  class: SweepClass
  action: SweepIssueAction
  issue?: number
  /** The keys no earlier run of this issue listed. */
  newKeys?: string[]
  /** Other open issues of the class, closed as duplicates of the one kept. */
  duplicates?: number[]
  reason?: string
}

export interface FileSweepOptions {
  gh: GhRunner
  /** The application's path from the repository root, `''` at the root: one repository may sweep several. */
  app?: string
  now?: Date
  /** The workflow run to link from the body, from GitHub's own variables. */
  env?: Record<string, string | undefined>
}

interface IssueRow {
  number: number
  body?: string
}

const MARKER = /^<!-- guren:sweep ([a-z]+)(?: app=(\S+))? -->\n<!-- guren:sweep-keys ([0-9a-f,]*) -->\n/u

/** A finding's id in the marker: bounded whatever the key, and nothing a key spells can end the comment. */
export const sweepKeyId = (key: string): string => createHash('sha256').update(key).digest('hex').slice(0, 12)

/** The class, application and finding ids an issue body was filed with, or `undefined` for a body the sweep did not write. */
export function readSweepMarker(body: string): { class: string; app: string; ids: string[] } | undefined {
  const match = MARKER.exec(body.replaceAll('\r\n', '\n'))
  if (!match) return undefined
  let app: string
  try {
    app = decodeURIComponent(match[2] ?? '')
  } catch {
    return undefined
  }
  return { class: match[1]!, app, ids: match[3]!.split(',').filter((id) => id.length > 0) }
}

// `<` would open HTML or end a comment, `[` a link or an image (a `\` before it would undo the escape), `@` a
// mention: GitHub decodes an entity before it looks for mentions, so a word joiner splits the name off instead.
export const escapeIssueText = (text: string): string =>
  printable(text).replaceAll('\\', '\\\\').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('[', '\\[').replaceAll(']', '\\]').replaceAll('@', '@\u2060')

export const shellWord = (word: string): string => (/^[\w./-]+$/u.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`)

/** The workflow run to link from an issue body, from GitHub's own variables, when they read as GitHub sets them. */
export function runLink(env: Record<string, string | undefined>): string | undefined {
  const server = env.GITHUB_SERVER_URL
  const repository = env.GITHUB_REPOSITORY
  const run = env.GITHUB_RUN_ID
  if (!server?.startsWith('https://') || !repository || !/^[\w.-]+\/[\w.-]+$/u.test(repository) || !run || !/^\d+$/u.test(run)) return undefined
  return `${server.replace(/\/$/u, '')}/${repository}/actions/runs/${run}`
}

const commandFor = (name: SweepClass, app: string): string => `${SWEEP_COMMANDS[name]}${app ? ` --app ${shellWord(app)}` : ''}`

export function sweepIssueTitle(name: SweepClass, app: string): string {
  return `Sweep: ${TITLES[name]}${app ? ` (${app})` : ''}`
}

/**
 * `previous` holds the ids the open issue was filed with. A short read keeps the ones it did not list, so a finding it
 * missed this run is not announced as new on the next.
 */
export function renderSweepIssueBody(reading: SweepClassReading, options: { app: string; previous: ReadonlySet<string>; now: Date; env: Record<string, string | undefined> }): string {
  const current = reading.items.map((item) => sweepKeyId(item.key))
  const kept = reading.unread ? [...options.previous].filter((id) => !current.includes(id)) : []
  const ids = [...new Set([...current, ...kept])].slice(0, KEY_LIMIT)
  const date = options.now.toISOString().slice(0, 10)
  const link = runLink(options.env)
  const command = commandFor(reading.class, options.app)
  const count = reading.items.length
  const head = [
    `<!-- guren:sweep ${reading.class}${options.app ? ` app=${encodeURIComponent(options.app)}` : ''} -->`,
    `<!-- guren:sweep-keys ${ids.join(',')} -->`,
    `\`${command}\` reported ${count} finding${count === 1 ? '' : 's'} on the sweep of ${date}${link ? ` ([run](${link}))` : ''}.`,
    '',
  ]
  const tail = [
    ...(reading.unread ? ['', `The command did not report whole, so this list may be short: ${escapeIssueText(reading.unread)}`] : []),
    '',
    '`guren sweep` keeps this issue: it rewrites this body on each run and closes the issue once the command reports nothing. Fix the findings in a pull request; the sweep changes nothing itself.',
  ]
  // The marker is never cut: only the list gives way to the limit.
  let budget = BODY_LIMIT - [...head, ...tail].join('\n').length - 200
  const items: string[] = []
  for (const item of reading.items.slice(0, ITEM_LIMIT)) {
    const entry = `- ${options.previous.has(sweepKeyId(item.key)) ? '' : '**new** '}${escapeIssueText(item.text)}`
    if (entry.length + 1 > budget) break
    budget -= entry.length + 1
    items.push(entry)
  }
  const rest = count - items.length
  return [...head, ...items, ...(rest > 0 ? [`- and ${rest} more; run the command to see them all.`] : []), ...tail].join('\n')
}

// The third line names the date and the run, which move every time; the rest is what a person reads.
const withoutRunLine = (body: string): string => body.replaceAll('\r\n', '\n').split('\n').filter((_, index) => index !== 2).join('\n')

const firstLine = (text: string): string => printable(text.trim().split('\n')[0] ?? '')

/** Opens, rewrites or closes each class's issue. Throws only when `gh` cannot name the repository or list the issues. */
export async function fileSweepIssues(cwd: string, report: SweepReport, options: FileSweepOptions): Promise<SweepIssueResult[]> {
  const { gh } = options
  const app = options.app ?? ''
  const now = options.now ?? new Date()
  const env = options.env ?? process.env
  const repository = await ghRepository(gh, cwd)
  if (!repository) throw new Error('gh could not name the repository (no gh, no login, or no GitHub remote), so no issue was filed.')
  const repo = `${repository.host}/${repository.name}`
  const listed = await gh(['issue', 'list', '--repo', repo, '--label', SWEEP_LABEL, '--state', 'open', '--limit', String(ISSUE_LIMIT), '--json', 'number,body'], cwd)
  if (!listed.ok) throw new Error(`The open sweep issues could not be listed, so none was filed: ${firstLine(listed.stderr)}`)
  let rows: IssueRow[]
  try {
    rows = JSON.parse(listed.stdout) as IssueRow[]
  } catch {
    throw new Error('The open sweep issues could not be listed, so none was filed: the answer did not parse.')
  }
  if (!Array.isArray(rows)) throw new Error('The open sweep issues could not be listed, so none was filed: the answer was not a list.')
  // Past the limit, an issue of this application may be one gh did not return, and the sweep would open its duplicate.
  if (rows.length >= ISSUE_LIMIT) throw new Error(`More than ${ISSUE_LIMIT - 1} sweep issues are open, so none was filed: close the ones no longer needed.`)
  const open = new Map<string, Array<{ number: number; body: string; ids: string[] }>>()
  for (const row of rows) {
    const marker = typeof row.body === 'string' ? readSweepMarker(row.body) : undefined
    if (!marker || marker.app !== app || !Number.isInteger(row.number)) continue
    open.set(marker.class, [...(open.get(marker.class) ?? []), { number: row.number, body: row.body!, ids: marker.ids }])
  }
  for (const issues of open.values()) issues.sort((a, b) => a.number - b.number)

  let labelReady = false
  const results: SweepIssueResult[] = []
  for (const name of SWEEP_CLASSES) {
    const reading = report.classes.find((entry) => entry.class === name)
    if (!reading) continue
    // The oldest issue of a class is the one kept; any other carrying its marker is closed as its duplicate.
    const [existing, ...extra] = open.get(name) ?? []
    const duplicates: number[] = []
    for (const issue of extra) {
      const closed = await gh(['issue', 'close', String(issue.number), '--repo', repo, '--reason', 'not planned', '--comment', `A duplicate of #${existing!.number}, which \`guren sweep\` keeps for this class.`], cwd)
      if (closed.ok) duplicates.push(issue.number)
    }
    const also = duplicates.length > 0 ? { duplicates } : {}
    if (reading.items.length === 0 && !reading.unread) {
      if (!existing) {
        results.push({ class: name, action: 'clean' })
        continue
      }
      const closed = await gh(['issue', 'close', String(existing.number), '--repo', repo, '--reason', 'completed', '--comment', `\`${commandFor(name, app)}\` reported nothing on the sweep of ${now.toISOString().slice(0, 10)}.`], cwd)
      results.push(closed.ok ? { class: name, action: 'closed', issue: existing.number, ...also } : { class: name, action: 'failed', issue: existing.number, reason: firstLine(closed.stderr), ...also })
      continue
    }
    const previous = new Set(existing?.ids ?? [])
    const newKeys = reading.items.map((item) => item.key).filter((key) => !previous.has(sweepKeyId(key)))
    const body = renderSweepIssueBody(reading, { app, previous, now, env })
    if (existing) {
      if (withoutRunLine(existing.body) === withoutRunLine(body)) {
        results.push({ class: name, action: 'unchanged', issue: existing.number, ...also })
        continue
      }
      // A body edit notifies nobody; a comment does. It goes first, so a comment that fails leaves the body as it
      // was and the next run announces the same findings again.
      if (newKeys.length > 0) {
        const commented = await gh(['issue', 'comment', String(existing.number), '--repo', repo, '--body', `${newKeys.length} new finding${newKeys.length === 1 ? '' : 's'} since the last sweep; the body lists them as **new**.`], cwd)
        if (!commented.ok) {
          results.push({ class: name, action: 'failed', issue: existing.number, reason: firstLine(commented.stderr), ...also })
          continue
        }
      }
      const edited = await gh(['issue', 'edit', String(existing.number), '--repo', repo, '--body', body], cwd)
      if (!edited.ok) {
        results.push({ class: name, action: 'failed', issue: existing.number, reason: firstLine(edited.stderr), ...also })
        continue
      }
      results.push({ class: name, action: 'updated', issue: existing.number, newKeys, ...also })
      continue
    }
    if (!labelReady) {
      // Fails harmlessly when the label exists; any other failure surfaces as the create's own.
      await gh(['label', 'create', SWEEP_LABEL, '--repo', repo, '--color', SWEEP_LABEL_COLOR, '--description', 'Filed by guren sweep (RFC 0040 §10)'], cwd)
      labelReady = true
    }
    const created = await gh(['issue', 'create', '--repo', repo, '--title', sweepIssueTitle(name, app), '--label', SWEEP_LABEL, '--body', body], cwd)
    if (!created.ok) {
      results.push({ class: name, action: 'failed', reason: firstLine(created.stderr) })
      continue
    }
    const number = Number(/\/issues\/(\d+)\s*$/u.exec(created.stdout.trim())?.[1])
    results.push({ class: name, action: 'opened', ...(Number.isInteger(number) && number > 0 ? { issue: number } : {}), newKeys })
  }
  return results
}

export function formatSweepIssues(results: SweepIssueResult[]): string {
  return results
    .map((result) => `${result.class}: ${result.action}${result.issue ? ` #${result.issue}` : ''}${result.newKeys?.length ? ` (${result.newKeys.length} new)` : ''}${result.duplicates ? ` (closed duplicates ${result.duplicates.map((number) => `#${number}`).join(', ')})` : ''}${result.reason ? `: ${result.reason}` : ''}`)
    .join('\n')
}
