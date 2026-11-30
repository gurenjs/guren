/**
 * `guren inbox` (RFC 0040 §12, "Knowing when to look"): how many decisions wait on a person and where the Dev Center
 * shows them, as the one line an agent ends its hand-off with. It counts what the Dev Center's inbox counts (the local
 * items and the line's missing stages), the pull requests and issues only with `--remote`, since that read goes
 * through `gh`, and names whatever it could not read. The Dev Center is started when none answers, except where nobody
 * could open it: in CI, under `NODE_ENV=production`, or outside an application.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { readChange } from './dev-center-change'
import { readInbox, readInboxLine, type InboxLineReport, type InboxReport } from './dev-center-inbox'
import { readInboxRemote, type InboxRemoteReport } from './dev-center-remote'
import { ensureDevCenter } from './dev-center-serve'

export interface InboxSummary {
  /** Items waiting on a person: the local ones, the line's missing stages, and the remote ones when they were read. */
  waiting: number
  local: number
  line: number
  remote: { read: true; waiting: number } | { read: false; reason: string }
  /** What was not read, so a zero is never taken for nothing waiting. */
  unread: string[]
  /** The Dev Center's page, or why it was not started. */
  devCenter: { url: string } | { unavailable: string }
}

export interface InboxSummaryOptions {
  remote?: boolean
  local?: (cwd: string) => Promise<InboxReport>
  line?: (cwd: string) => Promise<InboxLineReport>
  pulls?: (cwd: string) => Promise<InboxRemoteReport>
  ensure?: (cwd: string) => Promise<{ url: string }>
  env?: NodeJS.ProcessEnv
}

const firstLine = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split('\n')[0]!

/** Why the Dev Center is not started here, where the person reading the hand-off could not open it. */
export function devCenterWithheld(cwd: string, env: NodeJS.ProcessEnv): string | undefined {
  if (env.CI && env.CI !== 'false' && env.CI !== '0') return 'not started in CI, where no one could open it'
  if (env.NODE_ENV === 'production') return 'not started under NODE_ENV=production'
  if (!existsSync(join(cwd, 'package.json'))) return 'not started: no package.json here, so this is no application'
  return undefined
}

export async function inboxSummary(cwd: string, options: InboxSummaryOptions = {}): Promise<InboxSummary> {
  const unread: string[] = []
  const [local, line] = await Promise.all([
    (options.local ?? ((root) => readInbox(root, { localChange: (dir) => readChange(dir, 'local') })))(cwd).catch((error: unknown) => { unread.push(`the local inbox: ${firstLine(error)}`); return undefined }),
    (options.line ?? ((root) => readInboxLine(root)))(cwd).catch((error: unknown) => { unread.push(`the line: ${firstLine(error)}`); return undefined }),
  ])
  unread.push(...(local?.unread ?? []), ...(line?.unread ?? []))
  let remote: InboxSummary['remote'] = { read: false, reason: 'pull requests and issues are counted with --remote' }
  if (options.remote) {
    const report = await (options.pulls ?? ((root) => readInboxRemote(root)))(cwd).catch((error: unknown) => firstLine(error))
    if (typeof report === 'string') remote = { read: false, reason: report }
    else if (report.status === 'read') {
      remote = { read: true, waiting: report.items.length }
      unread.push(...report.unread)
    } else remote = { read: false, reason: report.reason ?? 'pull requests and issues could not be read' }
  }
  const withheld = devCenterWithheld(cwd, options.env ?? process.env)
  const devCenter = withheld !== undefined ? { unavailable: withheld }
    : await (options.ensure ?? (async (root) => ({ url: (await ensureDevCenter({ cwd: root })).state.url })))(cwd).catch((error: unknown) => ({ unavailable: `did not start: ${firstLine(error)}` }))
  const localCount = local?.items.length ?? 0
  const lineCount = line?.items.length ?? 0
  return { waiting: localCount + lineCount + (remote.read ? remote.waiting : 0), local: localCount, line: lineCount, remote, unread, devCenter }
}

/** `Inbox: 3 waiting on a person: http://127.0.0.1:…/_guren`, then what was not counted or read. */
export function formatInboxLine(summary: InboxSummary): string {
  const where = 'url' in summary.devCenter ? `: ${summary.devCenter.url}` : ` (Dev Center: ${summary.devCenter.unavailable})`
  const notes = [
    ...(summary.remote.read ? [] : [summary.remote.reason]),
    ...(summary.unread.length ? [`not read: ${summary.unread[0]}${summary.unread.length > 1 ? ` and ${summary.unread.length - 1} more` : ''}`] : []),
  ]
  return `Inbox: ${summary.waiting} waiting on a person${where}${notes.length ? ` (${notes.join('; ')})` : ''}`
}
