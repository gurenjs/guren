import type { LineRead } from '../dev-center-line'
import { LINE_JSON_PATH } from '../dev-center-links'
import { commandRow, el } from '../docs-viewer-page/dom'

const POLL_MS = 2_000
const POLLS = 90
const TONE = { ready: 'ok', partial: 'warn', missing: 'danger', unknown: 'muted' } as const

/** The line, asking again while the server answers `reading`; a 404 with no JSON is a server that predates the page. */
async function readLine(fresh: boolean): Promise<LineRead | 'unmounted'> {
  // A deadline over the whole wait, since each poll may itself wait on the server before it answers `reading`.
  const deadline = Date.now() + POLL_MS * POLLS
  for (let attempt = 0; Date.now() < deadline; attempt++) {
    const response = await fetch(`${LINE_JSON_PATH}${fresh && attempt === 0 ? '?fresh=1' : ''}`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000) })
    const body = await response.json().catch(() => undefined) as (LineRead & { error?: { message?: string } }) | undefined
    if (response.status === 404 && body === undefined) return 'unmounted'
    if (!response.ok) throw new Error(body?.error?.message ?? `HTTP ${response.status}`)
    if (body?.schemaVersion !== 1) throw new Error('Unsupported line payload')
    if (body.status !== 'reading') return body
    await new Promise((settle) => setTimeout(settle, POLL_MS))
  }
  throw new Error(`still reading after ${(POLL_MS * POLLS) / 1000} s`)
}

/** One card per stage of the line, in its order, with what was read and the command that moves it on. */
export async function loadLine(parts: { status: HTMLElement; body: HTMLElement; button: HTMLButtonElement }, fresh = false): Promise<void> {
  const { status, body, button } = parts
  button.disabled = true
  status.textContent = 'Reading the line…'
  body.replaceChildren()
  try {
    const result = await readLine(fresh)
    if (result === 'unmounted') { status.textContent = 'This dev server predates the line page; update @guren/core.'; return }
    if (result.status === 'reading') { status.textContent = 'Still reading.'; return }
    const stages = result.status.stages
    const counts = (['ready', 'partial', 'missing', 'unknown'] as const).map((state) => `${stages.filter((stage) => stage.status === state).length} ${state}`).join(' · ')
    status.textContent = `${counts} · commands run in ${result.root}`
    for (const stage of stages) {
      const card = el('article', 'g-card reading-item')
      const head = el('div', '')
      head.append(el('span', `g-badge g-badge-${TONE[stage.status]}`, stage.status), el('strong', '', ` ${stage.stage}`))
      card.append(head, el('div', 'meta', stage.detail))
      if (stage.read.length) card.append(el('div', 'meta mono', `read: ${stage.read.join(', ')}`))
      if (stage.fix) card.append(stage.fix.startsWith('bunx guren ') && !/[<>]/u.test(stage.fix) ? commandRow(stage.fix) : el('div', 'meta', `To fix: ${stage.fix}`))
      body.append(card)
    }
    const stats = el('section', 'section-gap')
    stats.append(el('h2', 'g-title', 'Numbers'), el('p', 'meta', result.stats.reason))
    body.append(stats)
  } catch (error) {
    status.textContent = `Line unavailable: ${error instanceof Error ? error.message : 'read failed'}. Refresh to retry.`
  } finally {
    button.disabled = false
  }
}
