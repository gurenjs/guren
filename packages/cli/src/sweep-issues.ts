/**
 * `guren sweep --file` (RFC 0040 §10): one open issue per finding class, found by the `guren:sweep` label and the
 * marker on its body's first line. A class with findings or a short read opens or rewrites its issue (a comment names
 * what is new since the last run); a clean class closes it. The sweep files work and does none.
 */
import { printable } from './change-stats-remote'
import { ghRepository, SWEEP_LABEL, type GhRunner } from './github-cli'
import { SWEEP_CLASSES, SWEEP_COMMANDS, type SweepClass, type SweepClassReading, type SweepReport } from './sweep'

const SWEEP_LABEL_COLOR = '6e7781'
const ISSUE_LIMIT = 100
const ITEM_LIMIT = 100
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

const MARKER = /^<!-- guren:sweep ([a-z]+)(?: app=(.+?))? -->\n<!-- guren:sweep-keys (.*) -->\n/u

/** The class, application and keys an issue body was filed with, or `undefined` for a body the sweep did not write. */
export function readSweepMarker(body: string): { class: string; app: string; keys: string[] } | undefined {
  const match = MARKER.exec(body.replaceAll('\r\n', '\n'))
  if (!match) return undefined
  let keys: unknown
  try {
    keys = JSON.parse(match[3]!)
  } catch {
    keys = []
  }
  return { class: match[1]!, app: match[2] ?? '', keys: Array.isArray(keys) ? keys.filter((key): key is string => typeof key === 'string') : [] }
}

// `<` would let a finding's text open HTML or end the marker comment; `>` in a key is escaped inside the JSON.
const escapeText = (text: string): string => printable(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;')

function runLink(env: Record<string, string | undefined>): string | undefined {
  const server = env.GITHUB_SERVER_URL
  const repository = env.GITHUB_REPOSITORY
  const run = env.GITHUB_RUN_ID
  if (!server?.startsWith('https://') || !repository || !/^[\w.-]+\/[\w.-]+$/u.test(repository) || !run || !/^\d+$/u.test(run)) return undefined
  return `${server.replace(/\/$/u, '')}/${repository}/actions/runs/${run}`
}

const commandFor = (name: SweepClass, app: string): string => `${SWEEP_COMMANDS[name]}${app ? ` --app ${app}` : ''}`

export function sweepIssueTitle(name: SweepClass, app: string): string {
  return `Sweep: ${TITLES[name]}${app ? ` (${app})` : ''}`
}

export function renderSweepIssueBody(reading: SweepClassReading, options: { app: string; previous: ReadonlySet<string>; now: Date; env: Record<string, string | undefined> }): string {
  const keys = JSON.stringify(reading.items.map((item) => item.key)).replaceAll('>', '\\u003e')
  const date = options.now.toISOString().slice(0, 10)
  const link = runLink(options.env)
  const command = commandFor(reading.class, options.app)
  const count = reading.items.length
  const lines = [
    `<!-- guren:sweep ${reading.class}${options.app ? ` app=${options.app}` : ''} -->`,
    `<!-- guren:sweep-keys ${keys} -->`,
    `\`${command}\` reported ${count} finding${count === 1 ? '' : 's'} on the sweep of ${date}${link ? ` ([run](${link}))` : ''}.`,
    '',
    ...reading.items.slice(0, ITEM_LIMIT).map((item) => `- ${options.previous.has(item.key) ? '' : '**new** '}${escapeText(item.text)}`),
    ...(count > ITEM_LIMIT ? [`- and ${count - ITEM_LIMIT} more; run the command to see them all.`] : []),
    ...(reading.unread ? ['', `The command did not report whole, so this list may be short: ${escapeText(reading.unread)}`] : []),
    '',
    '`guren sweep` keeps this issue: it rewrites this body on each run and closes the issue once the command reports nothing. Fix the findings in a pull request; the sweep changes nothing itself.',
  ]
  const body = lines.join('\n')
  return body.length <= BODY_LIMIT ? body : `${body.slice(0, BODY_LIMIT)}\n\n(cut at ${BODY_LIMIT} characters)`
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
  const open = new Map<string, { number: number; body: string; keys: string[] }>()
  for (const row of Array.isArray(rows) ? rows : []) {
    const marker = typeof row.body === 'string' ? readSweepMarker(row.body) : undefined
    // The oldest issue of a class is the one kept; a duplicate someone opened by hand is left alone.
    if (marker && marker.app === app && Number.isInteger(row.number) && !open.has(marker.class)) open.set(marker.class, { number: row.number, body: row.body!, keys: marker.keys })
  }

  let labelReady = false
  const results: SweepIssueResult[] = []
  for (const name of SWEEP_CLASSES) {
    const reading = report.classes.find((entry) => entry.class === name)
    if (!reading) continue
    const existing = open.get(name)
    if (reading.items.length === 0 && !reading.unread) {
      if (!existing) {
        results.push({ class: name, action: 'clean' })
        continue
      }
      const closed = await gh(['issue', 'close', String(existing.number), '--repo', repo, '--reason', 'completed', '--comment', `\`${commandFor(name, app)}\` reported nothing on the sweep of ${now.toISOString().slice(0, 10)}.`], cwd)
      results.push(closed.ok ? { class: name, action: 'closed', issue: existing.number } : { class: name, action: 'failed', issue: existing.number, reason: firstLine(closed.stderr) })
      continue
    }
    const previous = new Set(existing?.keys ?? [])
    const newKeys = reading.items.map((item) => item.key).filter((key) => !previous.has(key))
    const body = renderSweepIssueBody(reading, { app, previous, now, env })
    if (existing) {
      if (withoutRunLine(existing.body) === withoutRunLine(body)) {
        results.push({ class: name, action: 'unchanged', issue: existing.number })
        continue
      }
      const edited = await gh(['issue', 'edit', String(existing.number), '--repo', repo, '--body', body], cwd)
      if (!edited.ok) {
        results.push({ class: name, action: 'failed', issue: existing.number, reason: firstLine(edited.stderr) })
        continue
      }
      // A body edit notifies nobody; a comment does.
      if (newKeys.length > 0) await gh(['issue', 'comment', String(existing.number), '--repo', repo, '--body', `${newKeys.length} new finding${newKeys.length === 1 ? '' : 's'} since the last sweep; the body lists them as **new**.`], cwd)
      results.push({ class: name, action: 'updated', issue: existing.number, newKeys })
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
    .map((result) => `${result.class}: ${result.action}${result.issue ? ` #${result.issue}` : ''}${result.newKeys?.length ? ` (${result.newKeys.length} new)` : ''}${result.reason ? `: ${result.reason}` : ''}`)
    .join('\n')
}
