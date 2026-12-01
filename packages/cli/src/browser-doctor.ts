/**
 * `guren browser:doctor --url` (RFC 0033 §4): does this instance serve every mapped landmark
 * without a server failure? It renders nothing and starts nothing. A pass needs a complete map,
 * a conclusive runtime-error window and at least one landmark served as the graph says; an
 * unavailable collector or an expired cursor is never read as zero errors. `--landmarks-only`
 * (RFC 0040 §9) reads no window, for a deployed app where the collector is absent by design.
 */

import { readInitialPage } from '@guren/server/internal/inertia-page'

import { buildBrowserMap, type BrowserFeature, type BrowserMap } from './browser-map'
import { loadApplicationGraph } from './application-graph-load'
import { readWindowStart, windowSince, type ErrorWindow, type RuntimeErrorEvent, type RuntimeErrorRead } from './runtime-error-window'
import { fetchRuntimeErrors, runtimeOrigin } from './runtime-errors'

export interface FeatureCheck {
  feature: string
  status: 'pass' | 'fail' | 'auth-required' | 'skipped'
  route?: { method: string; path: string; name?: string }
  httpStatus?: number
  /** The component the page payload names, and what the graph says the landmark renders. */
  component?: string
  expected?: string[]
  location?: string
  reason?: string
  events: RuntimeErrorEvent[]
}

export interface DoctorReport {
  result: 'pass' | 'fail' | 'inconclusive'
  origin: string
  /** No runtime-error window was read: the result judges the landmarks alone. */
  landmarksOnly?: true
  map: Pick<BrowserMap, 'complete' | 'gaps'>
  window: ErrorWindow
  features: FeatureCheck[]
  /** Events no mapped route accounts for, each failing the run. */
  uncorrelated: RuntimeErrorEvent[]
  reasons: string[]
}

export interface DoctorIo {
  fetch: (url: string, init: RequestInit) => Promise<Response>
  readErrors: RuntimeErrorRead
}

/** A landmark page is a few hundred kilobytes; a body past this is read as a failure, never buffered whole. */
const MAX_PAGE_BYTES = 5 * 1024 * 1024

const LANDMARKS_ONLY_WINDOW: ErrorWindow = { status: 'unavailable', reason: 'Not read: --landmarks-only judges the landmarks alone, so server errors are not counted.', events: [] }

/** The loopback rule of {@link runtimeOrigin} guards the collector, which `--landmarks-only` never reads. */
export function deployedOrigin(value: string): URL {
  const url = new URL(value)
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Expected an http or https origin without credentials, path, query or fragment.')
  }
  return url
}

/** The body as text, or `undefined` once it passes `maxBytes`, so a remote origin cannot make the CLI buffer an unbounded body. */
export async function readBoundedText(response: Response, maxBytes = MAX_PAGE_BYTES): Promise<string | undefined> {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let read = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    read += value.byteLength
    if (read > maxBytes) {
      await reader.cancel()
      return undefined
    }
    text += decoder.decode(value, { stream: true })
  }
}

async function checkLandmark(io: DoctorIo, origin: string, feature: BrowserFeature): Promise<FeatureCheck> {
  const { landmark } = feature
  if (!landmark) return { feature: feature.name, status: 'skipped', reason: 'Every route rendering this feature takes a path parameter.', events: [] }
  const route = { method: landmark.method, path: landmark.path, ...(landmark.name ? { name: landmark.name } : {}) }
  const base = { feature: feature.name, route, expected: landmark.pages, events: [] }
  const url = new URL(landmark.path, origin)
  // WHATWG URL reads a path such as `/\host` as an authority, which would credit another host's answer to this origin.
  if (url.origin !== origin) return { ...base, status: 'fail', reason: `The path resolves to ${url.origin}, outside ${origin}; nothing was requested.` }
  let response: Response
  try {
    response = await io.fetch(url.href, { redirect: 'manual', headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(15_000) })
  } catch (error) {
    return { ...base, status: 'fail', reason: `The request failed: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel()
    const location = response.headers.get('location') ?? undefined
    const redirect = { ...base, httpStatus: response.status, ...(location ? { location } : {}) }
    if (landmark.authentication === 'required') return { ...redirect, status: 'auth-required', reason: 'Its middleware requires a signed-in user, so the page was not compared.' }
    return { ...redirect, status: 'fail', reason: `Redirected to ${location ?? 'nowhere'}, though its middleware requires no signed-in user.` }
  }
  if (response.status !== 200) {
    await response.body?.cancel()
    return { ...base, status: 'fail', httpStatus: response.status, reason: `HTTP ${response.status}.` }
  }
  const contentType = response.headers.get('content-type') ?? ''
  if (!/^text\/html\b/i.test(contentType)) {
    await response.body?.cancel()
    return { ...base, status: 'fail', httpStatus: 200, reason: `Served as ${contentType || 'no content type'}, not text/html, so no browser would open it as a page.` }
  }
  let html: string | undefined
  try {
    html = await readBoundedText(response)
  } catch (error) {
    return { ...base, status: 'fail', httpStatus: 200, reason: `The body could not be read: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (html === undefined) return { ...base, status: 'fail', httpStatus: 200, reason: `The body is larger than ${MAX_PAGE_BYTES} bytes; it was not read.` }
  let page: unknown
  try {
    page = readInitialPage(html)
  } catch (error) {
    return { ...base, status: 'fail', httpStatus: 200, reason: `The Inertia page payload is not JSON: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (page === undefined) return { ...base, status: 'fail', httpStatus: 200, reason: 'The response carries no Inertia page payload.' }
  const component = (page as { component?: unknown } | null)?.component
  if (typeof component !== 'string') return { ...base, status: 'fail', httpStatus: 200, reason: 'The Inertia page payload names no component.' }
  if (!landmark.pages.includes(component)) {
    return { ...base, status: 'fail', httpStatus: 200, component, reason: `Rendered ${component}, where the graph says ${landmark.pages.join(' or ')}.` }
  }
  return { ...base, status: 'pass', httpStatus: 200, component }
}

/** The doctor over a map already built; `io` is the network, so the judgement is testable without a server. */
export async function examine(map: BrowserMap, origin: string, io: DoctorIo, options: { landmarksOnly?: boolean } = {}): Promise<DoctorReport> {
  const start = options.landmarksOnly ? undefined : await readWindowStart(io.readErrors, origin)
  const features: FeatureCheck[] = []
  for (const feature of map.features) features.push(await checkLandmark(io, origin, feature))
  const window = start === undefined ? LANDMARKS_ONLY_WINDOW : await windowSince(io.readErrors, origin, start)

  const uncorrelated: RuntimeErrorEvent[] = []
  for (const event of window.events) {
    const owner = event.correlation === 'matched' && event.route
      ? map.features.find((feature) => feature.routes.some((route) => route.method === event.route!.method && route.path === event.route!.pattern))
      : undefined
    const check = owner && features.find((entry) => entry.feature === owner.name)
    if (!check) {
      uncorrelated.push(event)
      continue
    }
    check.events.push(event)
    check.status = 'fail'
    check.reason = `${check.events.length} server error(s) on this feature's routes during the run.`
  }

  const failed = features.some((check) => check.status === 'fail') || uncorrelated.length > 0
  const reasons: string[] = []
  if (features.some((check) => check.status === 'fail')) reasons.push('A feature failed.')
  if (uncorrelated.length > 0) reasons.push(`${uncorrelated.length} server error(s) no mapped route accounts for, or that the server could not tie to one route.`)
  const signIn = features.filter((check) => check.status === 'auth-required').length
  if (signIn > 0) reasons.push(`${signIn} landmark(s) need a signed-in user, so their pages were not compared.`)
  if (!map.complete) reasons.push(`The map is incomplete (${map.gaps.map((gap) => gap.section).join(', ')}).`)
  if (start !== undefined && window.status !== 'conclusive') reasons.push(`The runtime-error window is ${window.status}: ${window.reason}`)
  if (!features.some((check) => check.status === 'pass')) reasons.push('No landmark was served as the graph says.')
  const result = failed ? 'fail' : reasons.length > 0 ? 'inconclusive' : 'pass'
  return { result, origin, ...(start === undefined ? { landmarksOnly: true as const } : {}), map: { complete: map.complete, gaps: map.gaps }, window, features, uncorrelated, reasons }
}

export async function runBrowserDoctor(options: { cwd: string; url: string; landmarksOnly?: boolean }): Promise<DoctorReport> {
  const origin = (options.landmarksOnly ? deployedOrigin(options.url) : runtimeOrigin(options.url)).origin
  const graph = await loadApplicationGraph({ cwd: options.cwd, introspect: true })
  return examine(buildBrowserMap(graph, []), origin, { fetch: (url, init) => fetch(url, init), readErrors: fetchRuntimeErrors }, { landmarksOnly: options.landmarksOnly })
}
