import type { LineRead, LineStats } from '../dev-center-line'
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
    body.append(stats)
    renderStats(stats, result.stats)
    if (result.stats.status === 'reading') void followStats(stats)
  } catch (error) {
    status.textContent = `Line unavailable: ${error instanceof Error ? error.message : 'read failed'}. Refresh to retry.`
  } finally {
    button.disabled = false
  }
}

const STATS_POLL_MS = 3_000
const STATS_POLLS = 100
const FLOORS = ['low', 'medium', 'high', 'unread'] as const
const LABELS = ['low', 'medium', 'high', 'none'] as const

/** Asks the line again while the count is `reading`; the stages are served from their own shared read meanwhile. */
async function followStats(section: HTMLElement): Promise<void> {
  for (let attempt = 0; attempt < STATS_POLLS && section.isConnected; attempt++) {
    await new Promise((settle) => setTimeout(settle, STATS_POLL_MS))
    const response = await fetch(LINE_JSON_PATH, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000) }).catch(() => undefined)
    const body = await response?.json().catch(() => undefined) as LineRead | undefined
    // A failed stage read answers 503 with no stats; the count goes on regardless, so ask again.
    if (!body || body.status === 'reading' || body.stats?.status === undefined || body.stats.status === 'reading') continue
    renderStats(section, body.stats)
    return
  }
  if (section.isConnected) section.append(el('p', 'meta', 'Still counting. Refresh to see the numbers.'))
}

/** RFC 0040 §11's numbers: a low change that was reverted first, then the shadow comparison and what git and docs/ give. */
function renderStats(section: HTMLElement, stats: LineStats): void {
  section.replaceChildren(el('h2', 'g-title', 'Numbers'))
  if (stats.status === 'reading') { section.append(el('p', 'meta', 'Counting the merged pull requests and their change records…')); return }
  if (stats.status === 'failed') { section.append(el('p', 'meta', `The count failed: ${stats.reason}`), commandRow('bunx guren change:stats --remote')); return }
  const { report } = stats
  const remote = report.remote
  const days = Math.round((Date.parse(report.window.until) - Date.parse(report.window.since)) / 86_400_000)
  section.append(el('p', 'meta', `The last ${days} days, from ${report.window.since.slice(0, 10)}.`))
  if (remote) {
    const titles = new Map(remote.pulls.map((pull) => [pull.number, pull.title]))
    for (const entry of remote.reverted.filter((reverted) => reverted.floor === 'low')) {
      const card = el('div', 'g-card reading-item')
      card.append(el('span', 'g-badge g-badge-danger', 'reverted while low'), el('strong', '', ` #${entry.pull} ${titles.get(entry.pull) ?? ''}`), el('div', 'meta mono', `reverted by ${entry.revert.slice(0, 12)}`))
      section.append(card)
    }
  }
  const local = el('div', 'g-card reading-item')
  const lessons = report.lessons
  local.append(
    el('strong', '', 'From git and docs/'),
    el('div', 'meta', `${report.reverts.length} revert(s), ${report.plans.closedInWindow.length} plan(s) closed, ${report.waivers.inWindow} waiver(s) taken`),
    el('div', 'meta', `Lessons now: ${lessons.stable} stable (${lessons.namingCheck} name a check), ${lessons.draft} draft, ${lessons.deprecated} deprecated`),
  )
  section.append(local)
  if (remote) section.append(remoteCard(remote))
  const unread = [...report.unread, ...(remote?.unread ?? [])]
  if (unread.length) {
    const card = el('div', 'g-card reading-item')
    card.append(el('strong', '', 'Not read'), ...unread.map((entry) => el('div', 'meta', entry)))
    section.append(card)
  }
  section.append(commandRow('bunx guren change:stats --remote'))
}

function remoteCard(remote: NonNullable<Extract<LineStats, { status: 'counted' }>['report']['remote']>): HTMLElement {
  const card = el('div', 'g-card reading-item')
  card.append(el('strong', '', 'From the change records on GitHub'))
  if (remote.status === 'unavailable') { card.append(el('div', 'meta', remote.reason ?? 'not read')); return card }
  const inWindow = remote.pulls.filter((pull) => pull.inWindow)
  card.append(el('div', 'meta', `${inWindow.length} pull request(s) merged, ${inWindow.filter((pull) => pull.floor !== 'unread').length} with a readable record`))
  const name = (value: string) => ({ unread: 'not read', none: 'no label' }[value] ?? value)
  const rows = [['floor / label', ...LABELS.map(name)], ...FLOORS.map((floor) => [name(floor), ...LABELS.map((label) => String(remote.floorByLabel[floor][label]))])]
  card.append(el('pre', 'meta mono', rows.map((row) => row.map((cell, index) => (index === 0 ? cell.padEnd(15) : cell.padStart(10))).join('')).join('\n')))
  const low = remote.low
  card.append(el('div', 'meta', `Low lane: ${low.pulls}; ${low.labelledMedium} labelled medium, ${low.labelledHigh} labelled high, ${low.changesRequested} drew changes requested, ${low.reverted} reverted`))
  const holds = Object.entries(remote.holds)
  if (holds.length) card.append(el('div', 'meta', `Holds: ${holds.map(([code, count]) => `${code} ${count}`).join(', ')}`))
  card.append(
    el('div', 'meta', `Approvals of the head by floor (none/one/two or more): ${FLOORS.map((floor) => { const counts = remote.approvalsByFloor[floor]; return `${name(floor)} ${counts.none}/${counts.one}/${counts.more}` }).join(', ')}`),
    el('div', 'meta', `Review rounds: ${Object.entries(remote.reviewRounds).map(([rounds, count]) => `${rounds}: ${count}`).join(', ') || 'none'}`),
    el('div', 'meta', `Reverts by lane: ${FLOORS.map((floor) => `${name(floor)} ${remote.revertsByLane[floor]}`).join(', ')}`),
  )
  const verdict = { met: ['ok', 'met'], 'not-met': ['warn', 'not met'], unjudged: ['muted', 'not judged'] }[remote.bar.verdict] as [string, string]
  const bar = el('div', '')
  bar.append(el('span', `g-badge g-badge-${verdict[0]}`, verdict[1]), el('span', 'meta', ' enforcing the low lane, by RFC 0040 §8\'s default bar'))
  card.append(bar, ...remote.bar.conditions.map((entry) => el('div', 'meta', `${entry.holds ? '✓' : '✗'} ${entry.condition}: ${entry.value}`)), ...remote.bar.unjudged.map((reason) => el('div', 'meta', `not judged: ${reason}`)))
  return card
}
