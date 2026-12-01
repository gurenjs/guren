import type { ReadingHunk, ReadingItem, ReadingList } from '../change/reading-list'
import type { ChangeRead, ChangeView } from '../dev-center-change'
import { changeJsonPath } from '../dev-center-links'
import { el } from '../docs-viewer-page/dom'
import { pullReviewLink, readDecisions } from './decisions'

const POLL_MS = 2_000
const POLLS = 90

/** The change, asking again while the server answers `reading`; a 404 with no JSON is a server that predates the page. */
async function readChange(id: string, fresh: boolean): Promise<ChangeRead | 'unmounted'> {
  // A deadline over the whole wait, since each poll may itself wait on the server before it answers `reading`.
  const deadline = Date.now() + POLL_MS * POLLS
  for (let attempt = 0; Date.now() < deadline; attempt++) {
    const response = await fetch(`${changeJsonPath(id)}${fresh && attempt === 0 ? '?fresh=1' : ''}`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000) })
    const body = await response.json().catch(() => undefined) as (ChangeRead & { error?: { message?: string } }) | undefined
    if (response.status === 404 && body === undefined) return 'unmounted'
    if (!response.ok) throw new Error(body?.error?.message ?? `HTTP ${response.status}`)
    if (body?.schemaVersion !== 1) throw new Error('Unsupported change payload')
    if (!('status' in body) || body.status !== 'reading') return body
    await new Promise((settle) => setTimeout(settle, POLL_MS))
  }
  throw new Error(`still reading after ${(POLL_MS * POLLS) / 1000} s`)
}

/** A link to GitHub only from the prefixes the server built, an https URL ending in `/`. */
function location(view: ChangeView, list: ReadingList, item: ReadingItem, hunk?: ReadingHunk): HTMLElement {
  const label = `${item.file}${hunk ? `:${hunk.start}${hunk.end === hunk.start ? '' : `-${hunk.end}`}` : ''}${item.side === 'base' ? ' (base)' : ''}`
  const prefix = item.side === 'base' ? view.links.baseBlob : view.links.blob
  const unsafe = item.file.split('/').some((segment) => segment === '..' || segment === '.')
  if (!prefix || !prefix.startsWith('https://') || !prefix.endsWith('/') || unsafe) return el('code', 'mono', label)
  const anchor = el('a', 'mono', label)
  const path = ((item.outsideApp ? '' : list.appPrefix) + item.file).split('/').map(encodeURIComponent).join('/')
  anchor.href = `${prefix}${path}${hunk && hunk.start > 0 ? `#L${hunk.start}${hunk.end === hunk.start ? '' : `-L${hunk.end}`}` : ''}`
  anchor.target = '_blank'
  anchor.rel = 'noopener noreferrer'
  return anchor
}

function readingItem(view: ChangeView, list: ReadingList, item: ReadingItem): HTMLElement {
  const box = el('article', 'g-card reading-item')
  const head = el('div', '')
  head.append(el('span', `g-badge g-badge-${item.lane === 'high' ? 'danger' : 'warn'}`, item.lane), el('strong', '', ` ${item.question}`))
  box.append(head)
  if (item.file) {
    const where = el('div', 'meta')
    const targets = item.hunks?.length ? item.hunks : [undefined]
    targets.forEach((hunk, index) => {
      if (index) where.append(', ')
      where.append(location(view, list, item, hunk))
      if (hunk?.span) where.append(` (${hunk.span})`)
    })
    box.append(where)
  }
  const details = [
    item.declaredBy ? `declared by ${item.declaredBy}` : 'outside the plan',
    item.omittedHunks ? `${item.omittedHunks} more hunks` : '',
    item.hunksUnavailable ? `no hunks: ${item.hunksUnavailable}` : '',
    item.size !== undefined ? `${item.size} bytes` : '',
    item.exports ? `exports: ${item.exports.join(', ') || 'nothing'}` : '',
    item.importers ? `imported by: ${item.importers.join(', ') || 'nothing'}` : '',
    item.abilities ? `abilities added: ${item.abilities.added.join(', ') || 'none'}; removed: ${item.abilities.removed.join(', ') || 'none'}; rewritten: ${item.abilities.rewritten.join(', ') || 'none'}` : '',
    item.packages?.length ? item.packages.map((entry) => `${entry.name} ${entry.base ?? 'absent'} → ${entry.head ?? 'absent'}`).join(', ') : '',
    item.ids?.length ? `ids: ${item.ids.join(', ')}` : '',
    `facts: ${item.codes.join(', ')}`,
  ].filter((part) => part.length > 0)
  box.append(el('div', 'meta', details.join(' · ')))
  for (const note of item.notes) box.append(el('div', 'meta', note))
  return box
}

function externalLink(href: string, label: string): HTMLAnchorElement {
  const anchor = el('a', '', label)
  anchor.href = href
  anchor.target = '_blank'
  anchor.rel = 'noopener noreferrer'
  return anchor
}

function section(title: string, ...body: Node[]): HTMLElement {
  const block = el('section', 'section-gap')
  block.append(el('h2', 'g-title', title), ...body)
  return block
}

function readingSection(view: ChangeView): HTMLElement {
  const list = view.readingList
  if (!list) return section('Reading list', el('p', 'meta warning', 'This source holds no reading list.'))
  if ('unavailable' in list) return section('Reading list', el('p', 'meta warning', `The reading list could not be built: ${list.unavailable}`))
  const body: Node[] = list.items.length ? list.items.map((item) => readingItem(view, list, item)) : [el('p', 'meta good', 'Nothing above low: no file needs reading here.')]
  if (list.omittedItems) body.push(el('p', 'meta', `${list.omittedItems} more items past the first ones, not listed.`))
  body.push(el('p', 'meta', `Left out: ${list.leftOut.facts} facts at low, naming ${list.leftOut.files} files not listed above.`))
  return section('Reading list', ...body)
}

function list(items: string[], empty: string): HTMLElement {
  if (!items.length) return el('p', 'meta', empty)
  const ul = el('ul', 'meta')
  ul.append(...items.map((value) => el('li', '', value)))
  return ul
}

/** A pull request's review, when this Dev Center's decisions listener is open; nothing for the local change. */
async function reviewSection(id: string, head?: string): Promise<HTMLElement[]> {
  if (!/^[1-9]\d{0,9}$/u.test(id)) return []
  return [section('Review', ...pullReviewLink(await readDecisions(), Number(id), head && /^[0-9a-f]{40}$/u.test(head) ? head : undefined))]
}

/** Renders one change into `body`; every value from the change is written as text. */
export async function loadChange(id: string, parts: { status: HTMLElement; title: HTMLElement; body: HTMLElement; button: HTMLButtonElement }, fresh = false): Promise<void> {
  const { status, title, body, button } = parts
  button.disabled = true
  status.textContent = 'Reading the change…'
  body.replaceChildren()
  try {
    const result = await readChange(id, fresh)
    if (result === 'unmounted') { status.textContent = 'This dev server predates the change page; update @guren/core.'; return }
    if ('status' in result) {
      status.textContent = result.status === 'unavailable' ? result.reason : 'Still reading.'
      // A change the page cannot read still opens on GitHub, and can still be reviewed.
      if (result.status === 'unavailable' && result.links?.pull?.startsWith('https://')) body.append(externalLink(result.links.pull, 'Open the pull request on GitHub'))
      if (result.status === 'unavailable') body.append(...(await reviewSection(id)))
      return
    }
    title.textContent = id === 'local' ? 'This checkout\'s change' : `#${id}${result.title ? ` ${result.title}` : ''}`
    document.title = `${title.textContent} · Guren Dev Center`
    status.textContent = `${result.floor ? `Floor ${result.floor}` : 'Floor unknown'}${result.eligible ? ', eligible for low' : ''} · read from ${result.source === 'local' ? `${'.guren/evidence/evidence.json'}` : result.source === 'change' ? 'the change its run uploaded' : 'the record its run uploaded'}${result.head ? ` at ${result.head.slice(0, 12)}` : ''}`
    for (const note of result.notes) body.append(el('p', 'meta warning', note))
    body.append(...(await reviewSection(id, result.head)))
    body.append(readingSection(result))
    body.append(section('Holds', list(result.holds.map((hold) => `${hold.code} (${hold.lane})${hold.message ? `: ${hold.message}` : ''}`), 'Nothing holds this change.')))
    body.append(section('Facts', list(result.facts.map((fact) => `${fact.lane} · ${fact.code}${fact.message ? `: ${fact.message}` : ''}${fact.declaredBy ? ` (declared by ${fact.declaredBy})` : ''}${fact.files.length ? ` · ${fact.files.slice(0, 5).join(', ')}${fact.files.length > 5 ? ` and ${fact.files.length - 5} more` : ''}` : ''}`), 'No fact.')))
    if (result.gate) body.append(section('Gate', el('p', result.gate.ok ? 'meta good' : 'meta error', result.gate.ok ? 'The gate passed.' : 'The gate failed.'), list(result.gate.stages.map((stage) => `${stage.name}: ${stage.status}`), 'No stage.')))
    if (result.plans.length) {
      body.append(section('Plans', ...result.plans.map((plan) => {
        const box = el('div', 'g-card plan-card')
        box.append(el('strong', 'mono', plan.file), el('div', 'meta', `${plan.standing} · tasks: ${plan.tasks.join(', ') || 'none named'}`),
          list(plan.steps.map((step) => `${step.id}: ${step.outcome}`), 'No step verified.'),
          list(plan.redRuns.map((run) => `red run ${run.id}: ${run.state}`), 'No red run.'),
          list(plan.open.map((element) => `open: ${element}`), 'No element left open.'))
        return box
      })))
    }
    if (result.browser) {
      const cases = Object.entries(result.browser.cases).map(([name, count]) => `${count} ${name}`).join(', ')
      body.append(section('Browser', el('p', 'meta', result.browser.configured ? `Report ${result.browser.report}${cases ? `: ${cases}` : ''}.` : 'No browser tests are configured.')))
    }
    const diff = el('p', 'meta')
    if (result.links.files?.startsWith('https://')) diff.append(externalLink(result.links.files, 'The full diff on GitHub'))
    else if (result.mergeBase && result.head) diff.append('The full diff, to run here: ', el('code', 'mono', `git diff ${result.mergeBase.slice(0, 12)} ${result.head.slice(0, 12)}`))
    if (result.links.pull?.startsWith('https://')) diff.append(' · ', externalLink(result.links.pull, 'the pull request'))
    body.append(section('Full diff', diff))
  } catch (error) {
    status.textContent = `Change unavailable: ${error instanceof Error ? error.message : 'read failed'}. Refresh to retry.`
  } finally {
    button.disabled = false
  }
}
