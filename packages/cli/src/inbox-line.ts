/**
 * `guren inbox` (RFC 0040 §12, "Knowing when to look"): how many decisions wait on a person and where the Dev Center
 * shows them, as the one line an agent ends its hand-off with. The local inbox is counted always; the pull requests
 * and issues only with `--remote`, since that read goes through `gh` and is slow. The Dev Center is started when none
 * answers, as the session-start hook starts it.
 */
import { readChange } from './dev-center-change'
import { readInbox, type InboxReport } from './dev-center-inbox'
import { readInboxRemote, type InboxRemoteReport } from './dev-center-remote'
import { ensureDevCenter } from './dev-center-serve'

export interface InboxSummary {
  /** Items waiting on a person: the local ones, and the remote ones when they were read. */
  waiting: number
  local: number
  remote: { read: true; waiting: number } | { read: false; reason: string }
  /** The Dev Center's page, or why it could not be started. */
  devCenter: { url: string } | { unavailable: string }
}

export interface InboxSummaryOptions {
  remote?: boolean
  local?: (cwd: string) => Promise<InboxReport>
  pulls?: (cwd: string) => Promise<InboxRemoteReport>
  ensure?: (cwd: string) => Promise<{ url: string }>
}

const firstLine = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split('\n')[0]!

export async function inboxSummary(cwd: string, options: InboxSummaryOptions = {}): Promise<InboxSummary> {
  const local = await (options.local ?? ((root) => readInbox(root, { localChange: (dir) => readChange(dir, 'local') })))(cwd)
  let remote: InboxSummary['remote'] = { read: false, reason: 'pull requests and issues are counted with --remote' }
  if (options.remote) {
    const report = await (options.pulls ?? ((root) => readInboxRemote(root)))(cwd).catch((error: unknown) => firstLine(error))
    remote = typeof report === 'string' ? { read: false, reason: report }
      : report.status === 'read' ? { read: true, waiting: report.items.length }
      : { read: false, reason: report.reason ?? 'pull requests and issues could not be read' }
  }
  const devCenter = await (options.ensure ?? (async (root) => ({ url: (await ensureDevCenter({ cwd: root })).state.url })))(cwd)
    .catch((error: unknown) => ({ unavailable: firstLine(error) }))
  return { waiting: local.items.length + (remote.read ? remote.waiting : 0), local: local.items.length, remote, devCenter }
}

/** `Inbox: 3 waiting on a person: http://127.0.0.1:…/_guren`, with what was not counted. */
export function formatInboxLine(summary: InboxSummary): string {
  const where = 'url' in summary.devCenter ? `: ${summary.devCenter.url}` : ` (the Dev Center did not start: ${summary.devCenter.unavailable})`
  const unread = summary.remote.read ? '' : ` (${summary.remote.reason})`
  return `Inbox: ${summary.waiting} waiting on a person${where}${unread}`
}
