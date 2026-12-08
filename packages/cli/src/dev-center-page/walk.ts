import { planFeedbackPath, planPagePath, walkBuildPath, walkJsonPath } from '../dev-center-links'
import type { WalkBuild, WalkReport, WalkView } from '../dev-center-walk'
import { el } from '../docs-viewer-page/dom'
import type { PlanFeedback } from '../plan/feedback'
import { componentOfHistoryState, viewsForComponent, withWalkComment } from './walk-model'

// How often the panel reads the frame's history entry: an `inertia:navigate` fired before its listener is caught by this.
const FRAME_POLL_MS = 1_000
// A build answers at once and is read back here; the server gives up on one after 5 minutes, so this outlasts it.
const BUILD_POLL_MS = 2_000
const BUILD_POLL_LIMIT_MS = 6 * 60_000

interface WalkParts {
  status: HTMLElement
  title: HTMLElement
  body: HTMLElement
  button: HTMLButtonElement
}

interface SavedRead { saved: { planDigest: string; feedback: PlanFeedback } | null }

/** The walk's JSON; a 404 with no JSON is a dev server that predates the walk. */
async function readWalk(slug: string): Promise<WalkReport | 'unmounted'> {
  const response = await fetch(walkJsonPath(slug), { cache: 'no-store', redirect: 'error' })
  const body = await response.json().catch(() => undefined) as (WalkReport & { error?: { message?: string } }) | undefined
  if (response.status === 404 && body === undefined) return 'unmounted'
  if (!response.ok || body === undefined) throw new Error(body?.error?.message ?? `HTTP ${response.status}`)
  return body
}

async function readSaved(slug: string): Promise<SavedRead> {
  const response = await fetch(planFeedbackPath(slug), { cache: 'no-store', redirect: 'error' })
  const body = await response.json().catch(() => undefined) as (SavedRead & { error?: { message?: string } }) | undefined
  if (!response.ok || body === undefined) throw new Error(body?.error?.message ?? `HTTP ${response.status}`)
  return body
}

function buildLine(build: WalkBuild): HTMLElement {
  if (build.state === 'building') return el('p', 'meta', `Building since ${build.since}: codegen, then vite build --mode prototype.`)
  if (build.state === 'built') return el('p', 'meta mono', `Built ${build.builtAt} from this checkout's working tree.`)
  if (build.state === 'none') return el('p', 'meta', 'Not built yet. Building runs codegen and vite build --mode prototype in this checkout.')
  const box = el('div', '')
  box.append(el('p', 'meta error', `The build failed at ${build.at}:`), el('pre', 'mono', build.output))
  return box
}

/**
 * A path typed into the address field, rebuilt below the build's base from its segments and query, each encoded
 * again: `..` cannot climb out of the base, and nothing typed reaches the frame's `src` as markup or a scheme.
 */
export function framePath(typed: string): string {
  const [pathPart = '', query = ''] = typed.split('?', 2)
  const segments: string[] = []
  for (const raw of pathPart.split('/')) {
    let segment: string
    try { segment = decodeURIComponent(raw) } catch { segment = raw }
    if (segment === '' || segment === '.') continue
    if (segment === '..') { segments.pop(); continue }
    segments.push(encodeURIComponent(segment))
  }
  const pairs = query.split('&').filter((pair) => pair !== '').map((pair) => {
    const [name = '', value] = pair.split('=', 2)
    const decode = (part: string): string => { try { return decodeURIComponent(part.replace(/\+/gu, ' ')) } catch { return part } }
    return value === undefined ? encodeURIComponent(decode(name)) : `${encodeURIComponent(decode(name))}=${encodeURIComponent(decode(value))}`
  })
  return `${segments.join('/')}${pairs.length > 0 ? `?${pairs.join('&')}` : ''}`
}

/** The page open in the frame, read from its document's own history: the frame is this origin's, so the page can. */
function followFrame(frame: HTMLIFrameElement, onComponent: (component: string | undefined) => void): () => void {
  let last: string | undefined
  const report = (component: string | undefined): void => {
    if (component === last) return
    last = component
    onComponent(component)
  }
  const read = (): void => {
    try { report(componentOfHistoryState(frame.contentWindow?.history.state)) } catch { report(undefined) }
  }
  frame.addEventListener('load', () => {
    read()
    try {
      frame.contentDocument?.addEventListener('inertia:navigate', (event) => {
        const page = (event as CustomEvent<{ page?: { component?: unknown } }>).detail?.page
        report(typeof page?.component === 'string' ? page.component : undefined)
      })
    } catch { /* A frame that left this origin is read as no page. */ }
  })
  const timer = window.setInterval(read, FRAME_POLL_MS)
  return () => window.clearInterval(timer)
}

function commentPanel(slug: string, report: WalkReport, panel: HTMLElement): (component: string | undefined) => void {
  const heading = el('p', 'meta mono', 'No page open yet.')
  const choice = el('select', 'g-select')
  choice.hidden = true
  const purpose = el('p', 'meta')
  const earlier = el('div', '')
  const area = el('textarea', 'g-input')
  area.rows = 6
  area.placeholder = 'What should change on this screen?'
  const save = el('button', 'g-btn g-btn-primary', 'Save comment')
  save.type = 'button'
  save.disabled = true
  const said = el('p', 'meta', '')
  said.setAttribute('role', 'status')
  panel.append(heading, choice, purpose, earlier, area, save, said)

  let views: WalkView[] = []
  const selected = (): WalkView | undefined => views.find((view) => view.id === choice.value)
  const showEarlier = async (): Promise<void> => {
    earlier.replaceChildren()
    const view = selected()
    if (!view) return
    try {
      const { saved } = await readSaved(slug)
      const element = saved?.feedback.elements.find((entry) => entry.elementId === view.id)
      if (element?.comment.trim()) earlier.append(el('p', 'meta', 'Saved for this view:'), el('pre', 'mono', element.comment))
    } catch (error) {
      earlier.append(el('p', 'meta warning', `The saved review could not be read: ${error instanceof Error ? error.message : 'read failed'}`))
    }
  }
  const showView = (): void => {
    const view = selected()
    purpose.textContent = view ? `${view.id}: ${view.purpose}` : ''
    save.disabled = view === undefined
    void showEarlier()
  }
  choice.onchange = showView

  save.onclick = async () => {
    const view = selected()
    if (!view || area.value.trim() === '') return
    save.disabled = true
    said.textContent = 'Saving…'
    try {
      // Read again right before writing: the review page may have saved since this page last read.
      const { saved } = await readSaved(slug)
      const current = saved?.planDigest === report.planDigest ? saved.feedback : null
      const feedback = withWalkComment(current, report.planHash, view.id, area.value)
      const response = await fetch(planFeedbackPath(slug), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ planDigest: report.planDigest, feedback }),
        redirect: 'error',
      })
      const body = await response.json().catch(() => undefined) as { savedAt?: string; error?: { message?: string } } | undefined
      if (!response.ok) throw new Error(body?.error?.message ?? `HTTP ${response.status}`)
      area.value = ''
      said.textContent = `Saved to ${report.feedbackFile} at ${body?.savedAt ?? 'now'}.`
      await showEarlier()
    } catch (error) {
      said.textContent = `Not saved: ${error instanceof Error ? error.message : 'write failed'}`
    } finally {
      save.disabled = selected() === undefined
    }
  }

  return (component) => {
    views = viewsForComponent(report.views, component)
    heading.textContent = component === undefined ? 'No Inertia page is open in the frame.' : `Open page: ${component}`
    choice.replaceChildren(...views.map((view) => {
      const option = el('option', '', view.id)
      option.value = view.id
      return option
    }))
    choice.hidden = views.length < 2
    if (component !== undefined && views.length === 0) purpose.textContent = 'No view of this plan renders this page, so a comment here has no view to go to.'
    else showView()
    save.disabled = views.length === 0
  }
}

/** The walk of one plan: its build, the frame, and the panel that saves a comment against the open page's view. */
export async function loadWalk(slug: string, parts: WalkParts, stopFollowing: { stop?: () => void } = {}): Promise<void> {
  const { status, title, body, button } = parts
  button.disabled = true
  status.textContent = 'Reading the walk…'
  body.replaceChildren()
  stopFollowing.stop?.()
  try {
    const report = await readWalk(slug)
    if (report === 'unmounted') { status.textContent = 'This dev server predates the walk; update @guren/core.'; return }
    title.textContent = `Walk: ${report.title}`
    document.title = `Walk ${report.title} · Guren Dev Center`
    const back = el('a', '', 'Plan page')
    back.href = planPagePath(slug)
    body.append(el('p', 'lede mono', report.file), back)
    if (report.refusal) { status.textContent = report.refusal; return }
    status.textContent = ''
    const build = el('button', 'g-btn g-btn-secondary', report.build.state === 'built' ? 'Rebuild the prototype' : 'Build the prototype')
    build.type = 'button'
    const toolbar = el('div', 'toolbar')
    toolbar.append(build)
    const line = el('div', '')
    line.append(buildLine(report.build))
    body.append(toolbar, line)
    const settle = async (): Promise<void> => {
      build.disabled = true
      line.replaceChildren(buildLine(report.build.state === 'building' ? report.build : { state: 'building', since: new Date().toISOString() }))
      const deadline = Date.now() + BUILD_POLL_LIMIT_MS
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, BUILD_POLL_MS))
        const next = await readWalk(slug)
        if (next === 'unmounted' || next.build.state !== 'building') break
      }
      await loadWalk(slug, parts, stopFollowing)
    }
    build.onclick = async () => {
      build.disabled = true
      try {
        const response = await fetch(walkBuildPath(slug), { method: 'POST', redirect: 'error' })
        const answer = await response.json().catch(() => undefined) as (WalkReport & { error?: { message?: string } }) | undefined
        // An older dev server mounts no build route: 404 or 405 with no JSON.
        if ((response.status === 404 || response.status === 405) && answer === undefined) throw new Error('this dev server predates the walk; update @guren/core')
        if (!response.ok || answer === undefined) throw new Error(answer?.error?.message ?? `HTTP ${response.status}`)
        await settle()
      } catch (error) {
        line.replaceChildren(el('p', 'meta error', `Not built: ${error instanceof Error ? error.message : 'request failed'}`))
        build.disabled = false
      }
    }
    if (report.build.state === 'building') { void settle(); return }
    if (report.build.state !== 'built') return
    const layout = el('div', 'walk-layout')
    const frame = el('iframe', 'walk-frame')
    frame.title = `Prototype of ${report.title}`
    // Only a page of the build: a typed value never names another origin, path or scheme for the frame.
    const open = (path: string): void => { frame.src = `${report.site}${framePath(path)}` }
    const address = el('form', 'toolbar walk-address')
    const pathInput = el('input', 'g-input mono')
    pathInput.value = report.starts[0] ?? '/'
    pathInput.setAttribute('aria-label', 'Path in the prototype')
    const go = el('button', 'g-btn g-btn-secondary', 'Open')
    go.type = 'submit'
    address.append(pathInput, go)
    address.onsubmit = (event) => { event.preventDefault(); open(pathInput.value) }
    for (const start of report.starts.slice(0, 8)) {
      const quick = el('button', 'g-btn g-btn-secondary mono', start)
      quick.type = 'button'
      quick.onclick = () => { pathInput.value = start; open(start) }
      address.append(quick)
    }
    open(pathInput.value)
    body.append(address)
    const panel = el('section', 'g-card walk-panel')
    panel.append(el('h2', 'g-card-title', 'Comment on this screen'))
    layout.append(frame, panel)
    body.append(layout, el('p', 'foot', `A comment goes into the saved review (${report.feedbackFile}) under the view whose page is open, after any comment that view has; a review page open in another tab overwrites it when it saves, so reload that tab first.`))
    stopFollowing.stop = followFrame(frame, commentPanel(slug, report, panel))
  } catch (error) {
    status.textContent = `Walk unavailable: ${error instanceof Error ? error.message : 'read failed'}. Refresh to retry.`
  } finally {
    button.disabled = false
  }
}
