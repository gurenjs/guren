import type { InboxItem, InboxLineReport, InboxReport } from '../dev-center-inbox'
import { INBOX_JSON_PATH, INBOX_LINE_PATH } from '../dev-center-links'
import { commandRow, el } from '../docs-viewer-page/dom'

const KIND_LABEL: Record<InboxItem['kind'], string> = {
  'plan-review': 'Plan to review',
  'stalled-step': 'Stalled step',
  'plan-close': 'Plan ready to close',
  'plan-unreadable': 'Plan to check',
  'plan-progress': 'In progress',
  lesson: 'Lesson proposed',
  line: 'Line',
}

/** A read that tells a server predating the route (404 with no JSON) from a failure. */
async function readInboxJson<T>(path: string): Promise<T | 'unmounted'> {
  const response = await fetch(path, { cache: 'no-store', redirect: 'error' })
  const body = await response.json().catch(() => undefined) as (T & { schemaVersion?: unknown; error?: { message?: string } }) | undefined
  if (response.status === 404 && body === undefined) return 'unmounted'
  if (!response.ok) throw new Error(body?.error?.message ?? `HTTP ${response.status}`)
  if (body?.schemaVersion !== 1) throw new Error('Unsupported inbox payload')
  return body
}

function itemCard(item: InboxItem): HTMLElement {
  const box = el(item.link ? 'a' : 'div', 'g-card plan-card inbox-item')
  if (item.link) (box as HTMLAnchorElement).href = item.link
  box.append(el('span', 'kind', KIND_LABEL[item.kind]), el('h3', 'g-card-title', item.title), el('div', 'meta', item.detail))
  if (item.file) box.append(el('div', 'meta mono', item.file))
  if (item.command) box.append(commandRow(item.command))
  return box
}

/** The title carries the count, so a person sees it from another tab. */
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
    const render = () => {
      list.replaceChildren(...items.map(itemCard))
      status.textContent = items.length ? `${items.length} waiting on a person` : 'Nothing read here waits on a person.'
      status.className = items.length ? 'warning' : ''
      setTitle(items.length)
    }
    render()
    if (report.withAgent.length) {
      const details = el('details', 'section-gap')
      details.append(el('summary', '', `With the agent (${report.withAgent.length})`), ...report.withAgent.map(itemCard))
      agent.append(details)
    }
    unread.append(...report.unread.map((line) => el('li', '', line)))
    const lineNote = el('li', '', 'Reading the line…')
    unread.append(lineNote)
    try {
      const line = await readInboxJson<InboxLineReport>(fresh ? `${INBOX_LINE_PATH}?fresh=1` : INBOX_LINE_PATH)
      if (line === 'unmounted') lineNote.textContent = 'The line was not read: this dev server predates it.'
      else {
        lineNote.replaceWith(...line.unread.map((reason) => el('li', 'warning', reason)))
        items.push(...line.items)
        render()
      }
    } catch (error) {
      lineNote.textContent = `The line was not read: ${error instanceof Error ? error.message : 'read failed'}.`
    }
  } catch (error) {
    status.textContent = `Inbox unavailable: ${error instanceof Error ? error.message : 'Read failed'}. Refresh to retry.`
    status.className = 'error'
  } finally {
    button.disabled = false
  }
}
