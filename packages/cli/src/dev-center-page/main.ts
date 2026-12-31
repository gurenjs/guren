import type { GraphNode, GurenApplicationGraph, GraphResult } from '../application-graph'
import type { PlanEvidence, StepBrowserEvidence, StepEvidence } from '../dev-center-evidence'
import type { PlanReadiness } from '../dev-center-readiness'
import { BOARDS_PAGE_PATH, boardSlugFromPath, changeRoute, isWalkSlug, LINE_PAGE_PATH, browserScreenshotPath, MCP_APPS_PAGE_PATH, planEvidencePath, planPagePath, planReadinessPath, planReviewPath, planSlugFromPath, savedReviewPrompt, UI_CATALOG_PAGE_PATH, walkPagePath, walkRoute, type PlanDecision } from '../dev-center-links'
import type { PlanOverview } from '../docs-viewer-plans'
import { commandRow } from '../docs-viewer-page/dom'
import { svgEl } from '../plan/page/svg'
import type { RuntimeErrorResult } from '../runtime-errors'
import { gurenCommandLine } from '../shell-quote'
import { loadBoard, loadBoards } from './boards'
import { card, readJson } from './dom'
import { loadInbox } from './inbox'
import { loadChange } from './change'
import { planConfirmLink, readDecisions } from './decisions'
import { loadLine } from './line'
import { startMcpAppsPreview } from './mcp-apps'
import { loadUiCatalog } from './ui'
import { loadWalk, showOnceWalkServed } from './walk'
import { attentionDecision, planAttention, sortPlans, STEP_TONE, stepRuntimeErrors, stepsByTask, verifiedCount, type DevCenterPlan, type PlanAttention } from './plans'

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id)
  if (!node) throw new Error(`Missing element: ${id}`)
  return node as T
}
function text(tag: string, value: string, className?: string): HTMLElement {
  const node = document.createElement(tag)
  node.textContent = value
  if (className) node.className = className
  return node
}
const COVERAGE_KEY = { complete: 'ok', partial: 'rule', unavailable: 'note' } as const
/** Guren UI's callout icons: a shape per key, so the key reads without its colour. */
const CALLOUT_ICON = {
  ok: ['M9 .8a8.2 8.2 0 1 0 0 16.4A8.2 8.2 0 0 0 9 .8z', 'm5.6 9.3 2.3 2.3 4.6-4.9'],
  rule: ['M7.7 1.9a1.5 1.5 0 0 1 2.6 0l6.7 11.8a1.5 1.5 0 0 1-1.3 2.3H2.3A1.5 1.5 0 0 1 1 13.7z', 'M9 6.2v4M9 12.9v.1'],
  note: ['M5 1h8a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H5a4 4 0 0 1-4-4V5a4 4 0 0 1 4-4z', 'M9 8.3v4.4M9 5.3v.1'],
} as const
function calloutIcon(key: keyof typeof CALLOUT_ICON): SVGSVGElement {
  const [shape, glyph] = CALLOUT_ICON[key]
  const icon = svgEl('svg', { class: 'icon', viewBox: '0 0 18 18', 'aria-hidden': 'true' })
  icon.append(
    svgEl('path', { d: shape, fill: 'currentColor' }),
    svgEl('path', { d: glyph, fill: 'none', stroke: 'var(--g-panel)', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
  )
  return icon
}
let graph: GurenApplicationGraph | undefined
let selected: string | undefined
const nodes = element('nodes')
const detail = element('detail')
const search = element<HTMLInputElement>('search')
const kind = element<HTMLSelectElement>('kind')
const refresh = element<HTMLButtonElement>('refresh')
const errorsButton = element<HTMLButtonElement>('refresh-errors')

function empty(title: string, body: string): HTMLElement {
  const node = text('div', '', 'g-empty')
  node.append(text('h3', title), text('p', body))
  return node
}
function stat(id: string, value: number | undefined): void {
  element(id).textContent = value === undefined ? '–' : String(value)
}
function showNode(node: GraphNode): void {
  selected = node.id
  detail.replaceChildren(text('span', node.kind, 'kind'), text('h2', node.label, 'g-card-title'), text('p', `Module: ${node.module ?? 'app'}`, 'meta'))
  if (node.file) detail.append(text('pre', node.file, 'g-code'))
  if (node.route) detail.append(text('pre', JSON.stringify(node.route, null, 2), 'g-code'))
  detail.append(text('h3', 'Evidence'), text('pre', JSON.stringify(node.evidence, null, 2), 'g-code'), text('h3', 'Relationships'))
  const edges = graph!.edges.filter((edge) => edge.from === node.id || edge.to === node.id)
  if (!edges.length) detail.append(text('p', 'No resolved relationships in this snapshot.', 'meta'))
  for (const edge of edges) {
    const outgoing = edge.from === node.id
    const target = graph!.nodes.find((candidate) => candidate.id === (outgoing ? edge.to : edge.from))
    if (!target) continue
    const button = text('button', `${outgoing ? '→' : '←'} ${edge.relation} · ${target.label}`, 'node rel') as HTMLButtonElement
    button.type = 'button'
    button.onclick = () => { showNode(target); renderNodes() }
    const evidence = text('details', '')
    evidence.append(text('summary', 'Relationship evidence'), text('pre', JSON.stringify(edge.evidence, null, 2), 'g-code'))
    detail.append(button, evidence)
  }
}
function renderNodes(): void {
  nodes.replaceChildren()
  if (!graph) return
  const query = search.value.toLowerCase()
  const matching = graph.nodes.filter((node) => (!kind.value || node.kind === kind.value)
    && [node.label, node.file, node.module].some((value) => value?.toLowerCase().includes(query)))
  if (!matching.length) nodes.append(empty('No matching symbols', 'Nothing in this snapshot matches the filter.'))
  for (const node of matching) {
    const button = text('button', '', 'node') as HTMLButtonElement
    button.type = 'button'
    button.setAttribute('aria-pressed', String(node.id === selected))
    button.append(text('span', node.kind, 'kind'), document.createTextNode(node.label), text('div', `${node.module ?? 'app'}${node.file ? ` · ${node.file}` : ''}`, 'meta mono'))
    button.onclick = () => { showNode(node); renderNodes() }
    nodes.append(button)
  }
}
/** Typed against the schema, so a version move fails to compile here; a value import would bundle zod into the page. */
const GRAPH_VERSION: GraphResult['schemaVersion'] = 2

async function loadGraph(): Promise<void> {
  refresh.disabled = true
  const status = element('graph-status')
  status.textContent = 'Reading application…'
  try {
    // The local endpoint returns the same versioned union as the CLI and MCP.
    const result = await readJson('/_guren/graph.json') as GraphResult
    if ('error' in result) throw new Error(result.error.message)
    if (result.schemaVersion !== GRAPH_VERSION || !result.snapshot || !Array.isArray(result.nodes)) throw new Error('Unsupported graph payload')
    graph = result
    const incomplete = Object.values(graph.coverage).some((section) => section.status !== 'complete')
    status.textContent = `${graph.nodes.length} symbols · ${graph.edges.length} relationships · ${incomplete ? 'Incomplete coverage' : 'Complete coverage'}${graph.snapshot.consistency === 'changed' ? ' · Sources changed during scan; refresh again' : ''}`
    status.className = incomplete || graph.snapshot.consistency === 'changed' ? 'warning' : 'good'
    stat('stat-symbols', graph.nodes.length)
    stat('stat-edges', graph.edges.length)
    stat('stat-unresolved', graph.unresolved.length)
    element('snapshot').textContent = `Captured ${graph.snapshot.capturedAt} · Snapshot ${graph.snapshot.id}`
    const coverage = element('coverage')
    coverage.replaceChildren()
    for (const [name, section] of Object.entries(graph.coverage)) {
      const key = COVERAGE_KEY[section.status]
      const body = text('div', '', 'b')
      body.append(text('code', name), document.createTextNode(` ${section.status}`))
      for (const reason of section.reasons) body.append(text('span', `${reason.code}: ${reason.message}${reason.file ? ` (${reason.file})` : ''}`, 'meta'))
      const row = text('div', '', `g-callout ${key}`)
      row.append(calloutIcon(key), text('span', key, 'k'), body)
      coverage.append(row)
    }
    element('unresolved-title').textContent = `Unresolved relationships (${graph.unresolved.length})`
    element('unresolved').replaceChildren(...graph.unresolved.map((item) => text('li', `${item.relation ?? 'reference'}: ${item.target} — ${item.reason}`)))
    const previous = graph.nodes.find((node) => node.id === selected)
    if (previous) showNode(previous)
    else { selected = undefined; detail.replaceChildren() }
    renderNodes()
  } catch (error) {
    status.textContent = `Graph unavailable: ${error instanceof Error ? error.message : 'Read failed'}. Refresh to retry.`
    status.className = 'error'
    graph = undefined
    for (const id of ['stat-symbols', 'stat-edges', 'stat-unresolved']) stat(id, undefined)
    nodes.replaceChildren(); detail.replaceChildren(); element('coverage').replaceChildren(); element('unresolved').replaceChildren()
    element('snapshot').textContent = ''
    element('unresolved-title').textContent = 'Unresolved relationships (unavailable)'
  } finally { refresh.disabled = false }
}
async function loadErrors(): Promise<void> {
  errorsButton.disabled = true
  const status = element('error-status')
  status.textContent = 'Reading runtime errors…'
  const list = element('errors')
  list.replaceChildren()
  stat('stat-errors', undefined)
  try {
    // Read the complete retained window (at most 100), replacing the UI on every refresh.
    const result = await readJson('/_guren/runtime/errors?limit=100') as RuntimeErrorResult
    if (result?.schemaVersion !== 1 || (result.status === 'available' && !Array.isArray(result.events))) throw new Error('Unsupported runtime payload')
    if (result.status === 'unavailable') { status.textContent = `Unavailable: ${result.reason}`; return }
    stat('stat-errors', result.events.length)
    status.textContent = `${result.events.length} retained errors · ${result.dropped} dropped · Session ${result.sessionId} · Collection started ${result.startedAt}${result.cursorExpired ? ' · Earlier events are no longer retained' : ''}`
    if (!result.events.length) list.append(empty('No retained server exceptions', 'Nothing has failed in this collection window.'))
    for (const event of [...result.events].reverse()) {
      const row = text('article', '', 'event')
      const head = text('div', '', 'event-head')
      head.append(text('span', String(event.status), 'g-badge g-badge-danger'), text('strong', `${event.method} ${event.route?.pattern ?? '(route unavailable)'}`, 'mono'))
      row.append(head, text('div', `${event.occurredAt} · #${event.sequence} · Runtime correlation: ${event.correlation}`, 'meta mono'))
      if (event.route?.name) row.append(text('div', event.route.name, 'meta mono'))
      row.append(text('pre', event.frames.map((frame) => `${frame.file}:${frame.line ?? '?'}:${frame.column ?? '?'}`).join('\n') || 'No project-local stack locations.', 'g-code'))
      list.append(row)
    }
  } catch (error) { status.textContent = `Runtime unavailable: ${error instanceof Error ? error.message : 'Read failed'}. Refresh to retry.` }
  finally { errorsButton.disabled = false }
}
async function readPlans(): Promise<PlanOverview> {
  const result = await readJson('/_guren/plans.json') as PlanOverview
  if (result.schemaVersion !== 1 || !Array.isArray(result.plans)) throw new Error('Unsupported plans payload')
  return result
}
function attentionBox(attention: PlanAttention): HTMLElement {
  const key = attention.who === 'person' ? 'rule' : 'note'
  const box = text('div', '', `g-callout attention ${key}`)
  box.append(calloutIcon(key), text('span', attention.who === 'person' ? 'Waiting on a person' : 'Agent can continue', 'label'), text('strong', attention.title), text('span', attention.detail, 'meta'))
  return box
}
function progress(plan: DevCenterPlan): HTMLElement[] {
  const done = verifiedCount(plan)
  const bar = text('div', '', 'progress')
  const fill = document.createElement('span')
  fill.style.width = plan.steps.length ? `${(done / plan.steps.length) * 100}%` : '0'
  bar.append(fill)
  return [text('div', `${done} of ${plan.steps.length} steps verified`, 'meta'), bar]
}
async function loadPlans(): Promise<void> {
  const button = element<HTMLButtonElement>('refresh-plans')
  const status = element('plans-status')
  const list = element('plans')
  button.disabled = true
  status.textContent = 'Reading plans…'
  list.replaceChildren()
  element('plans-unreadable').replaceChildren()
  try {
    const result = await readPlans()
    const plans = sortPlans(result.plans)
    const waiting = plans.filter(({ attention }) => attention.who === 'person').length
    status.textContent = `${plans.length} open ${plans.length === 1 ? 'plan' : 'plans'} · ${waiting} waiting on a person`
    status.className = waiting ? 'warning' : ''
    if (!plans.length) list.append(empty('No open plans', 'Plans appear here once an agent writes one with the plan-write skill.'))
    for (const { plan, attention } of plans) {
      const card = text('a', '', 'g-card plan-card') as HTMLAnchorElement
      card.href = planPagePath(plan.slug)
      card.append(text('span', plan.standing, 'kind'), text('h3', plan.title, 'g-card-title'), text('div', plan.file, 'meta mono'), ...progress(plan), attentionBox(attention))
      list.append(card)
    }
    element('plans-unreadable').replaceChildren(...result.unreadable.map((dir) => text('li', `${dir.dir} would not list, so its plans are missing: ${dir.reason}`)))
  } catch (error) {
    status.textContent = `Plans unavailable: ${error instanceof Error ? error.message : 'Read failed'}. Refresh to retry.`
    status.className = 'error'
  } finally { button.disabled = false }
}
/** What the plan page read beside the plans: either half may be missing, and says why. */
interface PlanEvidenceRead {
  evidence: PlanEvidence | { error: string }
  errors: RuntimeErrorResult | { error: string }
}
function readFailure(error: unknown): { error: string } {
  return { error: error instanceof Error ? error.message : 'Read failed' }
}
async function readEvidence(slug: string): Promise<PlanEvidenceRead> {
  const [evidence, errors] = await Promise.all([
    fetch(planEvidencePath(slug), { cache: 'no-store', redirect: 'error' }).then(async (response) => {
      const body = await response.json().catch(() => undefined) as PlanEvidence | { error?: { message?: string } } | undefined
      if (response.status === 404 && !body) throw new Error('this dev server predates step evidence; update @guren/core')
      if (!response.ok) throw new Error(body && 'error' in body && body.error?.message ? body.error.message : `HTTP ${response.status}`)
      if (!body || !('schemaVersion' in body) || body.schemaVersion !== 1 || !Array.isArray(body.steps)) throw new Error('Unsupported evidence payload')
      return body
    }).catch(readFailure),
    (readJson('/_guren/runtime/errors?limit=100') as Promise<RuntimeErrorResult>).then((result) => {
      if (result?.schemaVersion !== 1 || (result.status === 'available' && !Array.isArray(result.events))) throw new Error('Unsupported runtime payload')
      return result
    }).catch(readFailure),
  ])
  return { evidence, errors }
}
function runtimeErrorsBlock(evidence: StepEvidence, errors: PlanEvidenceRead['errors']): HTMLElement[] {
  if ('error' in errors) return [text('p', `Runtime errors unavailable: ${errors.error}.`, 'meta warning')]
  if (errors.status === 'unavailable') return [text('p', `Runtime errors unavailable: ${errors.reason}`, 'meta warning')]
  if (!evidence.routes.length) return [text('p', 'So no runtime error can be tied to this step.', 'meta')]
  const matched = stepRuntimeErrors(evidence.routes, errors.events)
  if (!matched.length) return [text('p', `No retained server error on these routes since ${errors.startedAt}.`, 'meta good')]
  return [
    text('p', `${matched.length} retained server ${matched.length === 1 ? 'error' : 'errors'} on these routes:`, 'meta error'),
    ...[...matched].reverse().map((event) => {
      const frames = event.frames.map((frame) => `${frame.file}:${frame.line ?? '?'}:${frame.column ?? '?'}`).join('\n')
      const row = text('div', '', 'evidence-item')
      row.append(text('div', `${event.status} ${event.method} ${event.route!.pattern} · ${event.occurredAt} · #${event.sequence}`, 'meta mono'))
      if (frames) row.append(text('pre', frames, 'g-code'))
      return row
    }),
  ]
}
function recordBlock(evidence: StepEvidence): HTMLElement[] {
  const record = evidence.record
  if (!record) return [text('p', 'No plan:verify record yet.', 'meta')]
  const parts = [text('p', `plan:verify ${record.outcome} at ${record.ranAt}${record.current ? '' : ', against another version of the plan'}.`, 'meta mono')]
  const work = record.work
  if (work?.measured) parts.push(text('p', `Work since ${work.from.slice(0, 12)}: ${work.files.length} ${work.files.length === 1 ? 'file' : 'files'}, +${work.added} −${work.removed}${work.settled ? '' : ' (not settled)'}.`, 'meta mono'))
  else if (work) parts.push(text('p', `Work not measured: ${work.reason}`, 'meta'))
  if (record.files.length) {
    const files = text('details', '')
    files.append(text('summary', `${record.files.length} fingerprinted ${record.files.length === 1 ? 'file' : 'files'}`), text('pre', record.files.join('\n'), 'g-code'))
    parts.push(files)
  } else parts.push(text('p', 'The record fingerprinted no file.', 'meta'))
  return parts
}
function browserItem(entry: StepBrowserEvidence): HTMLElement {
  const { step } = entry
  const item = text('div', '', 'evidence-item')
  const head = text('div', '')
  const tone = step.result === 'pass' ? 'ok' : step.result === 'fail' ? 'danger' : 'warn'
  head.append(text('span', step.result, `g-badge g-badge-${tone}`), text('span', ` ${step.id} in ${entry.run}`, 'mono'))
  item.append(head)
  const why = entry.match === 'acceptance' ? 'recorded for this acceptance id' : `a step of a run of the ${entry.feature} feature`
  const commit = entry.commit ? ` · commit ${entry.commit.rev.slice(0, 12)}${entry.commit.dirty ? ' (dirty tree)' : ''}` : ''
  item.append(text('div', `${why} · ${entry.origin}${commit}`, 'meta'))
  if (step.lowered) item.append(text('div', `Lowered by browser:record: ${step.lowered}`, 'meta warning'))
  item.append(text('div', `Recorder: ${step.recorder.action}${step.recorder.landed ? ` → ${step.recorder.landed.url}${step.recorder.landed.component ? ` (${step.recorder.landed.component})` : ''}` : ''}`, 'meta'))
  const window = step.cli.runtimeErrors
  item.append(text('div', `Error window ${window.window}, ${window.events} ${window.events === 1 ? 'event' : 'events'}${window.reason ? `: ${window.reason}` : ''}`, 'meta mono'))
  if (step.recorder.errorsShown?.length) item.append(text('div', `Errors shown: ${step.recorder.errorsShown.join(', ')}`, 'meta mono'))
  if (step.cli.screenshots.length) {
    const shots = text('div', '', 'shots')
    for (const shot of step.cli.screenshots) {
      const link = text('a', '', '') as HTMLAnchorElement
      link.href = browserScreenshotPath(entry.run, shot.sha256)
      link.target = '_blank'
      link.rel = 'noopener'
      const image = document.createElement('img')
      image.src = link.href
      image.alt = shot.path
      image.loading = 'lazy'
      link.append(image)
      shots.append(link)
    }
    item.append(shots)
  }
  return item
}
function evidenceBlock(stepId: string, read: PlanEvidenceRead): HTMLElement {
  const block = text('details', '', 'evidence')
  block.append(text('summary', 'Evidence'))
  if ('error' in read.evidence) {
    block.append(text('p', `Evidence unavailable: ${read.evidence.error}.`, 'meta warning'))
    return block
  }
  const evidence = read.evidence.steps.find((entry) => entry.id === stepId)
  if (!evidence) {
    block.append(text('p', 'The evidence was read from another version of the plan. Refresh the plan.', 'meta warning'))
    return block
  }
  const routes = evidence.routes.length
    ? text('p', `Routes: ${evidence.routes.map((route) => `${route.method} ${route.path}`).join(', ')}`, 'meta mono')
    : text('p', 'Routes: none. The step touches no route the plan declares.', 'meta')
  block.append(text('h4', 'Runtime errors'), routes, ...runtimeErrorsBlock(evidence, read.errors), text('h4', 'plan:verify'), ...recordBlock(evidence), text('h4', 'Browser runs'))
  if (evidence.browser.length) block.append(...evidence.browser.map(browserItem))
  else block.append(text('p', `No browser:record step names ${evidence.features.length ? `this step's acceptance ids or the ${evidence.features.join(', ')} feature` : "this step's acceptance ids"}.`, 'meta'))
  return block
}
async function readReadiness(slug: string, decision: PlanDecision, elementId?: string): Promise<PlanReadiness> {
  const response = await fetch(planReadinessPath(slug, decision, elementId), { cache: 'no-store', redirect: 'error' })
  const body = await response.json().catch(() => undefined) as PlanReadiness | { error?: { message?: string } } | undefined
  if (response.status === 404 && !body) throw new Error('this dev server predates the decision checks; update @guren/core')
  if (!response.ok) throw new Error(body && 'error' in body && body.error?.message ? body.error.message : `HTTP ${response.status}`)
  if (!body || !('schemaVersion' in body) || body.schemaVersion !== 1 || !['ready', 'refused', 'unavailable'].includes(body.status) || !Array.isArray(body.args)) {
    throw new Error('Unsupported readiness payload')
  }
  return body
}
/** `plan:approve --dry-run --json`'s `acceptedWithoutBehaviour`, read defensively: the report is another process's output. */
function acceptedWithoutBehaviour(readiness: PlanReadiness): string[] {
  const report = readiness.report as { acceptedWithoutBehaviour?: unknown } | undefined
  const entries = Array.isArray(report?.acceptedWithoutBehaviour) ? report.acceptedWithoutBehaviour : []
  return entries.flatMap((entry: unknown) => (entry && typeof (entry as { id?: unknown }).id === 'string' ? [(entry as { id: string }).id] : []))
}
/** The CLI's answer and the command to paste; with no `command` (a waiver with no reason yet), the answer alone. */
function readinessBlock(readiness: PlanReadiness, command: string | undefined, confirm: HTMLElement[] = []): HTMLElement[] {
  const when = `checked ${readiness.checkedAt}`
  const copy = (label: string) => (command === undefined ? [] : [commandRow(command, label)])
  const accepted = readiness.decision === 'approve' && readiness.status === 'ready' ? acceptedWithoutBehaviour(readiness) : []
  const accepts = accepted.length > 0 ? [text('p', `Approving accepts these as complete on their step's verified run, since no behaviour can reach them: ${accepted.join(', ')}.`, 'meta')] : []
  if (readiness.status === 'ready') return [text('p', `Would go through (${when}).${command === undefined ? '' : ' Run it in your terminal:'}`, 'meta'), ...accepts, ...copy('copy'), ...confirm]
  if (readiness.status === 'refused') return [text('p', `Would be refused (${when}):`, 'meta warning'), text('pre', readiness.message ?? '', 'refusal'), ...copy('copy anyway')]
  return [text('p', `Could not check (${when}): ${readiness.message ?? 'no answer'}`, 'meta warning'), ...copy('copy anyway')]
}
/** A check, never the command: the Dev Center cannot tell the person from an agent's browser (RFC 0030 §8). */
function checkButton(label: string, check: () => Promise<void>): HTMLButtonElement {
  const button = text('button', label, 'g-btn g-btn-secondary') as HTMLButtonElement
  button.onclick = async () => {
    button.disabled = true
    try { await check() } finally { button.disabled = false; button.textContent = 'Check again' }
  }
  return button
}
function checkFailed(error: unknown): HTMLElement {
  return text('p', `Check unavailable: ${error instanceof Error ? error.message : 'Read failed'}.`, 'meta warning')
}
function decisionCard(plan: DevCenterPlan, decision: Exclude<PlanDecision, 'waive'>): HTMLElement {
  const result = text('div', '')
  const button = checkButton(`Check plan:${decision}`, async () => {
    result.replaceChildren(text('p', 'Checking…', 'meta'))
    try {
      const [readiness, decide] = await Promise.all([readReadiness(plan.slug, decision), readDecisions()])
      result.replaceChildren(...readinessBlock(readiness, gurenCommandLine(readiness.args), planConfirmLink(decide, plan.slug, decision)))
    } catch (error) { result.replaceChildren(checkFailed(error)) }
  })
  const intro = text('p', `Checks whether plan:${decision} would go through now without running it, then gives you the command for your terminal. This page never runs it; the decisions listener does, once you confirm there.`, 'meta')
  return card(decision === 'approve' ? 'Approve' : 'Close', intro, button, result)
}
function waiveRow(slug: string, elementId: string): HTMLElement {
  const row = text('div', '', 'waive')
  const reason = document.createElement('input')
  reason.type = 'text'
  reason.className = 'g-input'
  reason.placeholder = 'Why it is accepted incomplete'
  reason.setAttribute('aria-label', `Reason for waiving ${elementId}`)
  const result = text('div', '')
  let checked: PlanReadiness | undefined
  let decide: { origin: string } | { off: string } | undefined
  const render = () => {
    if (!checked) return
    const why = reason.value.trim()
    // The reason stays in the page: it is quoted into the command here and never sent to the server.
    const command = why ? gurenCommandLine([...checked.args, '--reason', why]) : undefined
    const confirm = decide ? planConfirmLink(decide, slug, 'waive', elementId) : []
    result.replaceChildren(...readinessBlock(checked, command, confirm), ...(why ? [] : [text('p', 'Type a reason to get the command.', 'meta')]))
  }
  reason.oninput = render
  const button = checkButton('Check', async () => {
    result.replaceChildren(text('p', 'Checking…', 'meta'))
    try {
      const [readiness, listener] = await Promise.all([readReadiness(slug, 'waive', elementId), readDecisions()])
      checked = readiness
      decide = listener
      render()
    } catch (error) { result.replaceChildren(checkFailed(error)) }
  })
  row.append(text('div', elementId, 'id mono'), reason, button, result)
  return row
}
function waiveBlock(slug: string, stepId: string, read: PlanEvidenceRead): HTMLElement {
  const block = text('details', '', 'evidence')
  block.append(text('summary', 'Waive an element'), text('p', 'A waiver accepts an element incomplete, with your reason, in the decision log beside the plan. Check an element, then run the command in your terminal.', 'meta'))
  const evidence = 'error' in read.evidence ? undefined : read.evidence.steps.find((entry) => entry.id === stepId)
  if (!evidence) block.append(text('p', 'The step\'s elements could not be read with its evidence. Refresh the plan.', 'meta warning'))
  else if (!evidence.elements.length) block.append(text('p', 'This step completes no element, so there is nothing to waive.', 'meta'))
  else block.append(...evidence.elements.map((id) => waiveRow(slug, id)))
  return block
}
function stepRow(slug: string, step: DevCenterPlan['steps'][number], read: PlanEvidenceRead): HTMLElement {
  const row = text('div', '', 'step')
  const badge = text('div', '')
  badge.append(text('span', step.state, `g-badge g-badge-${STEP_TONE[step.state]}`))
  const body = text('div', '')
  body.append(text('div', step.id, 'id mono'))
  if (step.active) body.append(text('div', 'Marked by plan:next: the Stop hook verifies this step on every stop.', 'meta marked'))
  if (step.ranAt) body.append(text('div', `Last plan:verify run ${step.ranAt}`, 'meta mono'))
  if (step.stall) body.append(text('div', `Stalled ${step.stall.at}: ${step.stall.reason}`, 'meta error'))
  if (step.changed?.length) body.append(text('div', `Changed since verified: ${step.changed.join(', ')}`, 'meta mono'))
  body.append(evidenceBlock(step.id, read))
  if (step.stall) body.append(waiveBlock(slug, step.id, read))
  row.append(badge, body)
  return row
}
function evidenceNotes(read: PlanEvidenceRead): HTMLElement[] {
  if ('error' in read.evidence) return []
  const { runs, unreadable } = read.evidence
  const notes: HTMLElement[] = []
  if (unreadable) notes.push(text('p', unreadable, 'meta warning'))
  for (const run of runs.unreadable) notes.push(text('p', `Browser run ${run.run} would not read: ${run.reason}`, 'meta warning'))
  if (runs.skipped) notes.push(text('p', `Only the newest ${runs.read + runs.unreadable.length} browser runs were read; ${runs.skipped} older ones were not.`, 'meta'))
  return notes
}
function reviewCard(plan: DevCenterPlan): HTMLElement {
  const link = text('a', 'Review this plan', 'g-btn g-btn-secondary') as HTMLAnchorElement
  link.href = planReviewPath(plan.slug)
  const parts: Node[] = [text('p', 'Mark each element and answer the open questions on the page plan:render wrote. Every change is saved for plan:revise to read.', 'meta'), link]
  if (plan.screens && isWalkSlug(plan.slug)) {
    const walk = text('a', 'Walk the screens', 'g-btn g-btn-secondary') as HTMLAnchorElement
    walk.href = walkPagePath(plan.slug)
    const why = text('p', 'The plan builds its screens first: walk the prototype and comment on each screen before approving.', 'meta')
    showOnceWalkServed(plan.slug, [why, walk])
    parts.push(why, walk)
  }
  const saved = plan.feedback
  if (saved) {
    parts.push(text('p', `Saved ${saved.savedAt}: ${saved.approved} approved, ${saved.changes} changes requested, ${saved.comments} commented, ${saved.answers} answered.`, 'meta mono'))
    if (saved.current) parts.push(text('p', 'Send the agent:', 'meta'), commandRow(savedReviewPrompt(plan.file, saved.file)))
    // Approving stamps a baseline, which moves the digest, so an approved plan's earlier review is no prompt to review again.
    else if (plan.standing !== 'approved') parts.push(text('p', 'Saved on an earlier version of the plan, so plan:revise will not apply it. Review the plan again.', 'meta warning'))
  }
  return card('Review', ...parts)
}
function byline(at: string, by: string | undefined): string {
  return by ? `${at} by ${by}` : at
}
async function loadPlan(slug: string): Promise<void> {
  const button = element<HTMLButtonElement>('refresh-plan')
  const status = element('plan-status')
  const body = element('plan-body')
  button.disabled = true
  status.textContent = 'Reading plan…'
  body.replaceChildren()
  try {
    const [overview, read] = await Promise.all([readPlans(), readEvidence(slug)])
    const matching = overview.plans.filter((plan) => plan.slug === slug)
    if (!matching.length) {
      element('plan-title').textContent = slug
      status.textContent = 'No open plan has this name: it may be closed, renamed or unreadable.'
      status.className = 'warning'
      return
    }
    // Two plans may share a slug; `guren check --plan` warns about it, and both are shown.
    status.textContent = matching.length > 1 ? `${matching.length} open plans share this name` : ''
    status.className = matching.length > 1 ? 'warning' : ''
    const { title } = matching[0]!
    element('plan-title').textContent = title
    document.title = `${title} · Guren Dev Center`
    for (const plan of matching) {
      const standing = plan.approval ? `approved ${byline(plan.approval.at, plan.approval.by)}` : plan.standing
      const meta = [plan.file, standing, plan.entities.join(', ')].filter(Boolean).join(' · ')
      body.append(text('p', meta, 'lede mono'), attentionBox(planAttention(plan)))
      const decision = attentionDecision(plan)
      if (decision) body.append(decisionCard(plan, decision))
      // Shown apart from the attention box, which a draft's or an edited plan's approval outranks.
      if (plan.unreadable?.length) body.append(card('Records', ...plan.unreadable.map((reason) => text('p', reason, 'warning'))))
      body.append(reviewCard(plan))
      const steps = stepsByTask(plan).flatMap((group) => [text('h3', group.task), ...group.steps.map((step) => stepRow(plan.slug, step, read))])
      body.append(card('Steps', ...progress(plan), ...evidenceNotes(read), ...(steps.length ? steps : [empty('No steps', 'The plan derives no steps.')])))
      if (plan.waivers.length) {
        body.append(card('Waivers', ...plan.waivers.map((waiver) => text('p', `${waiver.elementId}: ${waiver.reason} (${byline(waiver.at, waiver.by)})`, 'meta'))))
      }
      body.append(card('Commands', text('p', 'What the records say comes next, then the full status:', 'meta'), ...[...plan.next, plan.status].map((command) => commandRow(command))))
    }
  } catch (error) {
    status.textContent = `Plan unavailable: ${error instanceof Error ? error.message : 'Read failed'}. Refresh to retry.`
    status.className = 'error'
  } finally { button.disabled = false }
}
search.oninput = renderNodes
kind.onchange = renderNodes
refresh.onclick = () => { void loadGraph() }
errorsButton.onclick = () => { void loadErrors() }
const planPage = planSlugFromPath(location.pathname)
const boardPage = boardSlugFromPath(location.pathname)
const changePage = changeRoute(location.pathname)?.id
const walkPage = walkRoute(location.pathname)
if (walkPage?.resource === 'page') {
  element('home').hidden = true
  element('walk-view').hidden = false
  document.title = 'Walk · Guren Dev Center'
  const parts = { status: element('walk-status'), title: element('walk-title'), body: element('walk-body'), button: element<HTMLButtonElement>('refresh-walk') }
  const following = {}
  parts.button.onclick = () => { void loadWalk(walkPage.slug, parts, following) }
  void loadWalk(walkPage.slug, parts, following)
} else if (location.pathname === LINE_PAGE_PATH) {
  element('home').hidden = true
  element('line-view').hidden = false
  document.title = 'Line · Guren Dev Center'
  const parts = { status: element('line-status'), body: element('line-body'), button: element<HTMLButtonElement>('refresh-line') }
  parts.button.onclick = () => { void loadLine(parts, true) }
  void loadLine(parts)
} else if (changePage !== undefined) {
  element('home').hidden = true
  element('change-view').hidden = false
  const parts = { status: element('change-status'), title: element('change-title'), body: element('change-body'), button: element<HTMLButtonElement>('refresh-change') }
  parts.button.onclick = () => { void loadChange(changePage, parts, true) }
  void loadChange(changePage, parts)
} else if (location.pathname === BOARDS_PAGE_PATH) {
  element('home').hidden = true
  element('boards-view').hidden = false
  document.title = 'Boards · Guren Dev Center'
  const button = element<HTMLButtonElement>('refresh-boards-page')
  const load = () => loadBoards(element('boards-page-status'), element('boards-page'), button)
  button.onclick = () => { void load() }
  void load()
} else if (boardPage !== undefined) {
  element('home').hidden = true
  element('board-view').hidden = false
  const button = element<HTMLButtonElement>('refresh-board')
  const load = () => loadBoard(boardPage, element('board-status'), element('board-title'), element('board-body'), button)
  button.onclick = () => { void load() }
  void load()
} else if (location.pathname === UI_CATALOG_PAGE_PATH) {
  element('home').hidden = true
  element('ui-view').hidden = false
  document.title = 'Components · Guren Dev Center'
  const button = element<HTMLButtonElement>('refresh-ui')
  const load = () => loadUiCatalog(element('ui-status'), element('ui-body'), button)
  button.onclick = () => { void load() }
  void load()
} else if (location.pathname === MCP_APPS_PAGE_PATH) {
  element('home').hidden = true
  element('mcp-view').hidden = false
  document.title = 'MCP Apps · Guren Dev Center'
  startMcpAppsPreview(element('mcp-body'))
} else if (planPage === undefined) {
  const inboxParts = { status: element('inbox-status'), list: element('inbox'), agent: element('inbox-agent'), unread: element('inbox-unread'), button: element<HTMLButtonElement>('refresh-inbox') }
  inboxParts.button.onclick = () => { void loadInbox(inboxParts, true) }
  void loadInbox(inboxParts)
  element<HTMLButtonElement>('refresh-plans').onclick = () => { void loadPlans() }
  void loadPlans()
  const boardsButton = element<HTMLButtonElement>('refresh-boards')
  const readBoardList = () => loadBoards(element('boards-status'), element('boards'), boardsButton)
  boardsButton.onclick = () => { void readBoardList() }
  void readBoardList()
  void loadGraph()
  void loadErrors()
} else {
  element('home').hidden = true
  element('plan-view').hidden = false
  element<HTMLButtonElement>('refresh-plan').onclick = () => { void loadPlan(planPage) }
  void loadPlan(planPage)
}
