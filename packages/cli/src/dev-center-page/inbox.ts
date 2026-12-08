import type { InboxItem, InboxLineReport, InboxReport } from '../dev-center-inbox'
import { INBOX_JSON_PATH, INBOX_LINE_PATH, INBOX_REMOTE_PATH, walkRoute } from '../dev-center-links'
import type { InboxRemoteReading, InboxRemoteReport } from '../dev-center-remote'
import type { DecisionsAvailability } from '../dev-center-links'
import { commandRow, el } from '../docs-viewer-page/dom'
import { issueTriageLink, readDecisions } from './decisions'
import { showOnceWalkServed } from './walk'

const KIND_LABEL: Record<InboxItem['kind'], string> = {
  'plan-review': 'Plan to review',
  'stalled-step': 'Stalled step',
  'plan-close': 'Plan ready to close',
  'plan-unreadable': 'Plan to check',
  'plan-progress': 'In progress',
  lesson: 'Lesson proposed',
  line: 'Line',
  'held-change': 'Held change',
  'change-failed': 'Change failed',
  'change-draft': 'Draft pull request',
  'change-flowing': 'Flowing',
  'change-pending': 'Not judged yet',
  'plan-pr': 'Plan to review',
  'lesson-pr': 'Lesson proposed',
  intake: 'Intake',
}

/** A read that tells a server predating the route (404 with no JSON) from a failure. */
async function readInboxJson<T>(path: string): Promise<T | 'unmounted'> {
  const response = await fetch(path, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000) })
  const body = await response.json().catch(() => undefined) as (T & { schemaVersion?: unknown; error?: { message?: string } }) | undefined
  if (response.status === 404 && body === undefined) return 'unmounted'
  if (!response.ok) throw new Error(body?.error?.message ?? `HTTP ${response.status}`)
  if (body?.schemaVersion !== 1) throw new Error('Unsupported inbox payload')
  return body
}

function link(href: string, text: string, className: string): HTMLAnchorElement {
  const anchor = el('a', className, text)
  anchor.href = href
  // A pull request or an issue opens on GitHub, away from the Dev Center.
  if (href.startsWith('https://')) { anchor.target = '_blank'; anchor.rel = 'noopener noreferrer' }
  return anchor
}

/** A card whose title carries its link, so a second link (GitHub's) sits beside it rather than inside it. */
function itemCard(item: InboxItem, decide: DecisionsAvailability): HTMLElement {
  const box = el('div', 'g-card plan-card inbox-item')
  const title = el('h3', 'g-card-title')
  title.append(item.link ? link(item.link, item.title, '') : item.title)
  box.append(el('span', 'kind', KIND_LABEL[item.kind]), title, el('div', 'meta', item.detail))
  if (item.file) box.append(el('div', 'meta mono', item.file))
  if (item.external?.startsWith('https://')) box.append(link(item.external, 'Open on GitHub', 'meta'))
  // The walk is the Dev Center's own path, never a link read from elsewhere.
  const walked = item.walk === undefined ? undefined : walkRoute(item.walk)
  if (item.walk !== undefined && walked?.resource === 'page') {
    const walk = link(item.walk, 'Walk the screens', 'meta')
    showOnceWalkServed(walked.slug, [walk])
    box.append(walk)
  }
  if (item.command) box.append(commandRow(item.command))
  if (item.issue !== undefined) box.append(...issueTriageLink(decide, item.issue))
  return box
}

const REMOTE_POLL_MS = 2_000
const REMOTE_POLLS = 90

/** The remote report, asking again while the server answers `reading`; only the first request may ask for a fresh read. */
async function readRemoteReport(query: string): Promise<InboxRemoteReport | 'unmounted'> {
  // A deadline over the whole wait, since each poll may itself wait on the server before it answers `reading`.
  const deadline = Date.now() + REMOTE_POLL_MS * REMOTE_POLLS
  for (let attempt = 0; Date.now() < deadline; attempt++) {
    const answer = await readInboxJson<InboxRemoteReport | InboxRemoteReading>(attempt === 0 ? `${INBOX_REMOTE_PATH}${query}` : INBOX_REMOTE_PATH)
    if (answer === 'unmounted' || answer.status !== 'reading') return answer
    await new Promise((settle) => setTimeout(settle, REMOTE_POLL_MS))
  }
  throw new Error(`still reading after ${(REMOTE_POLL_MS * REMOTE_POLLS) / 1000} s`)
}

/** The title carries the count, so a person sees it from another tab. */
function collapsed(title: string, items: InboxItem[]): HTMLElement[] {
  if (!items.length) return []
  const details = el('details', 'section-gap')
  details.append(el('summary', '', `${title} (${items.length})`), ...items.map((item) => itemCard(item, { off: '' })))
  return [details]
}

function setTitle(count: number): void {
  document.title = count > 0 ? `(${count}) Guren Dev Center` : 'Guren Dev Center'
}

/**
 * Fills the inbox: the items that wait on a person, the ones moving with the agent (collapsed), and what was not
 * read, which is shown even when nothing waits so an empty list is never taken for an empty line.
 */
export async function loadInbox(parts: { status: HTMLElement; list: HTMLElement; agent: HTMLElement; unread: HTMLElement; button: HTMLButtonElement }, fresh = false): Promise<void> {
  const { status, list, agent, unread, button } = parts
  button.disabled = true
  status.textContent = 'Reading the inbox…'
  status.className = ''
  list.replaceChildren()
  agent.replaceChildren()
  unread.replaceChildren()
  try {
    const report = await readInboxJson<InboxReport>(INBOX_JSON_PATH)
    if (report === 'unmounted') {
      status.textContent = 'This dev server predates the inbox; update @guren/core.'
      status.className = 'warning'
      return
    }
    const items = [...report.items]
    let decide: DecisionsAvailability = { off: '' }
    const render = () => {
      list.replaceChildren(...items.map((item) => itemCard(item, decide)))
      status.textContent = items.length ? `${items.length} waiting on a person` : 'Nothing read here waits on a person.'
      status.className = items.length ? 'warning' : ''
      setTitle(items.length)
    }
    render()
    void readDecisions().then((read) => { decide = read; render() })
    const withAgent = [...report.withAgent]
    const flowing: InboxItem[] = []
    const pending: InboxItem[] = []
    const renderGroups = () => agent.replaceChildren(...collapsed('With the agent', withAgent), ...collapsed('Flowing', flowing), ...collapsed('Not judged yet', pending))
    renderGroups()
    unread.append(...report.unread.map((line) => el('li', '', line)))
    const query = fresh ? '?fresh=1' : ''
    const lineNote = el('li', '', 'Reading the line…')
    const remoteNote = el('li', '', 'Reading pull requests and issues…')
    unread.prepend(remoteNote)
    unread.append(lineNote)
    const readLine = readInboxJson<InboxLineReport>(`${INBOX_LINE_PATH}${query}`).then((line) => {
      if (line === 'unmounted') { lineNote.textContent = 'The line was not read: this dev server predates it.'; return }
      lineNote.replaceWith(...line.unread.map((reason) => el('li', 'warning', reason)))
      items.push(...line.items)
      render()
    }, (error: unknown) => { lineNote.textContent = `The line was not read: ${error instanceof Error ? error.message : 'read failed'}.` })
    // Unread or unavailable, the remote half says so at the top of what was not read: never an empty list.
    const readRemote = readRemoteReport(query).then((remote) => {
      if (remote === 'unmounted') { remoteNote.textContent = 'Pull requests and issues were not read: this dev server predates the remote inbox.'; remoteNote.className = 'warning'; return }
      if (remote.status === 'unavailable') { remoteNote.textContent = `Pull requests and issues were not read: ${remote.reason ?? 'unavailable'}`; remoteNote.className = 'warning'; return }
      remoteNote.replaceWith(...remote.unread.map((reason) => el('li', 'warning', reason)))
      items.push(...remote.items)
      withAgent.push(...remote.withAgent)
      flowing.push(...remote.flowing)
      pending.push(...remote.pending)
      render()
      renderGroups()
    }, (error: unknown) => { remoteNote.textContent = `Pull requests and issues were not read: ${error instanceof Error ? error.message : 'read failed'}.`; remoteNote.className = 'warning' })
    await Promise.all([readLine, readRemote])
  } catch (error) {
    status.textContent = `Inbox unavailable: ${error instanceof Error ? error.message : 'Read failed'}. Refresh to retry.`
    status.className = 'error'
  } finally {
    button.disabled = false
  }
}
