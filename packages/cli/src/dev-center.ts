import { createHash } from 'node:crypto'
import { freshApplicationGraph } from './application-graph-fresh'
import { GRAPH_SCHEMA_VERSION, type GraphResult } from './application-graph'
import type { BoardOverview } from './board/store'
import { handleBoardListRequest, handleBoardRequest } from './dev-center-board'
import { createInboxHandler, type InboxSources } from './dev-center-inbox'
import { createRemoteHandler, type RemoteOptions } from './dev-center-remote'
import { createChangeHandler, readChange, type ChangeReadOptions } from './dev-center-change'
import { mountedDecisions } from './dev-center-decisions'
import { appendDecision } from './dev-center-dir'
import { isLoopbackHostname } from './loopback-address'
import { createFactoryRead, createLineHandler, createStatsRead } from './dev-center-line'
import type { ChangeStatsReport } from './change-stats'
import type { FactoryStatusReport } from './factory-status'
import { handleEvidenceRequest, serveBrowserScreenshot } from './dev-center-evidence'
import { boardRoute, BOARDS_JSON_PATH, DECISIONS_JSON_PATH, type DecisionsAvailability, INBOX_JSON_PATH, INBOX_LINE_PATH, INBOX_REMOTE_PATH, changeRoute, LINE_JSON_PATH, LINE_PAGE_PATH, BOARDS_PAGE_PATH, boardSlugFromPath, browserScreenshotRoute, MCP_APPS_PAGE_PATH, MCP_APPS_SANDBOX_PATH, mcpAppsSandboxOrigin, planEvidenceSlug, planReadinessRoute, planSlugFromPath, reviewRoute, UI_CATALOG_JSON_PATH, UI_CATALOG_PAGE_PATH, walkRoute } from './dev-center-links'
import { handleReadinessRequest, type ReadinessRunner } from './dev-center-readiness'
import { handleReviewRequest } from './dev-center-review'
import { createWalkHandler, type WalkOptions } from './dev-center-walk'
import { devCenterShell } from './dev-center-shell'
import { readPlanOverview, type PlanOverview } from './docs-viewer-plans'
import { serveMcpAppsSandbox } from './mcp-apps-sandbox'
import { readUiCatalog, uiCatalogPreviewOrigin, type UiCatalog } from './ui-catalog'

/** The mounting server owns activation and peer/origin checks, as for dev MCP. */
export function createDevCenterHandler(options: {
  cwd: string
  graph?: (cwd: string) => Promise<GraphResult>
  plans?: (cwd: string) => Promise<PlanOverview>
  boards?: (cwd: string) => Promise<BoardOverview>
  readiness?: ReadinessRunner
  /** Runs `guren board:status` for a board's overlay; the readiness runner's shape. */
  boardStatus?: ReadinessRunner
  uiCatalog?: (cwd: string, viteUrl: string | undefined) => Promise<UiCatalog>
  /** What the inbox reads, for tests; each defaults to the reader the CLI commands use. */
  inbox?: InboxSources
  /** The `gh` the inbox's remote half reads through, for tests. */
  remote?: RemoteOptions
  /** The `gh` the change page reads a pull request's evidence through, for tests. */
  change?: ChangeReadOptions
  /** `factory:status` for the line page, for tests; defaults to a `--remote` read. */
  line?: (cwd: string) => Promise<FactoryStatusReport>
  /** The §11 count the line page shows; defaults to `change:stats --remote`. */
  stats?: (cwd: string) => Promise<ChangeStatsReport>
  /** How a walk is built, for tests. */
  walk?: WalkOptions
  /** The app's Vite dev server, which renders the catalog's preview. */
  viteUrl?: () => string | undefined
  /** Where the decisions listener answers; `guren dev-center` passes its own, and a mounted Dev Center opens one under `GUREN_DECISIONS=1`. */
  decisions?: () => DecisionsAvailability
  /** The mounting application's state: listening, with the MCP gate open. A mounted listener closes once it is `false`. */
  active?: () => boolean
}): { fetch(request: Request): Promise<Response> } {
  const load = options.graph ?? freshApplicationGraph
  // Plan files and .guren/plans/ only, as `guren_get_plans` reads them, so no child process is needed.
  const loadPlans = options.plans ?? readPlanOverview
  const loadUiCatalog = options.uiCatalog ?? readUiCatalog
  const factory = createFactoryRead(options.cwd, options.line)
  const inbox = createInboxHandler(options.cwd, { plans: loadPlans, localChange: (root) => readChange(root, 'local'), line: () => factory(false), ...options.inbox })
  const remote = createRemoteHandler(options.cwd, options.remote)
  const change = createChangeHandler(options.cwd, options.change)
  const line = createLineHandler(options.cwd, factory, createStatsRead(options.cwd, options.stats))
  const walk = createWalkHandler(options.cwd, options.walk)
  const viteUrl = options.viteUrl ?? (() => process.env.VITE_DEV_SERVER_URL)
  const decisions = options.decisions ?? mountedDecisions({ cwd: options.cwd, log: (entry) => appendDecision(options.cwd, entry), active: options.active })
  let running: Promise<GraphResult> | undefined
  let queued: Promise<GraphResult> | undefined
  const start = (): Promise<GraphResult> => {
    const scan = new Promise<GraphResult>((resolve) => resolve(load(options.cwd)))
    running = scan
    const settle = () => { if (running === scan) running = undefined }
    scan.then(settle, settle)
    return scan
  }
  // A read joins only a scan that starts after it arrived: one started earlier may predate an edit
  // and still report `stable`. Everything arriving mid-scan shares one follow-up.
  const scanAfterArrival = (): Promise<GraphResult> => {
    if (queued) return queued
    if (!running) return start()
    // Registered after `settle`, so the follow-up starts in the same tick `running` clears.
    const next = () => { queued = undefined; return start() }
    queued = running.then(next, next)
    return queued
  }
  return {
    async fetch(request) {
      const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
      const path = new URL(request.url).pathname
      // Only a review or readiness path waits on its handler: a graph read has to start its scan in the tick it arrived.
      const review = reviewRoute(path)
      if (review) return handleReviewRequest(options.cwd, request, review)
      const readiness = planReadinessRoute(path)
      if (readiness) return handleReadinessRequest(options.cwd, request, readiness, options.readiness)
      const board = boardRoute(path)
      if (board) return handleBoardRequest(options.cwd, request, board, options.boardStatus)
      const walked = walkRoute(path)
      if (walked && walked.resource !== 'page') return walk(request, walked)
      if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: { ...headers, Allow: 'GET' } })
      if (path === MCP_APPS_SANDBOX_PATH) return serveMcpAppsSandbox(request)
      if (path === '/_guren/graph.json') {
        try { return Response.json(await scanAfterArrival(), { headers }) }
        catch { return Response.json({ schemaVersion: GRAPH_SCHEMA_VERSION, error: { code: 'collection-failed', message: 'Graph collection failed.' } }, { headers, status: 503 }) }
      }
      const evidence = planEvidenceSlug(path)
      if (evidence !== undefined) return handleEvidenceRequest(options.cwd, evidence)
      const screenshot = browserScreenshotRoute(path)
      if (screenshot) return serveBrowserScreenshot(options.cwd, screenshot.run, screenshot.sha256)
      if (path === '/_guren/plans.json') {
        try { return Response.json(await loadPlans(options.cwd), { headers }) }
        catch { return Response.json({ schemaVersion: 1, error: { code: 'read-failed', message: 'Plans could not be read.' } }, { headers, status: 503 }) }
      }
      if (path === BOARDS_JSON_PATH) return handleBoardListRequest(options.cwd, options.boards)
      if (path === DECISIONS_JSON_PATH) {
        // A rebound page reaches the mounted Dev Center under its own name, and would open a listener and read its address.
        if (!isLoopbackHostname(new URL(request.url).hostname)) return Response.json({ schemaVersion: 1, off: 'Decisions are offered to a page on a loopback host name only.' }, { headers })
        return Response.json({ schemaVersion: 1, ...decisions() }, { headers })
      }
      if (path === INBOX_JSON_PATH || path === INBOX_LINE_PATH) return inbox(request)
      if (path === INBOX_REMOTE_PATH) return remote(request)
      if (path === LINE_JSON_PATH) return line(request)
      const changed = changeRoute(path)
      if (changed?.resource === 'json') return change(changed.id, request)
      if (path === UI_CATALOG_JSON_PATH) {
        try { return Response.json(await loadUiCatalog(options.cwd, viteUrl()), { headers }) }
        catch { return Response.json({ schemaVersion: 1, error: { code: 'read-failed', message: 'The copied components could not be read.' } }, { headers, status: 503 }) }
      }
      // A plan page is the same shell; the page looks its slug up in plans.json and never reads a path from it.
      const page = path === '/_guren' || path === '/_guren/' || path === UI_CATALOG_PAGE_PATH || path === MCP_APPS_PAGE_PATH || planSlugFromPath(path) !== undefined
        || path === BOARDS_PAGE_PATH || boardSlugFromPath(path) !== undefined || changeRoute(path)?.resource === 'page' || path === LINE_PAGE_PATH
        || walked?.resource === 'page'
      if (!page) return new Response('Not found', { status: 404, headers })
      const html = devCenterShell()
      const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\b[^>]*>/gi)]
        .map((match) => `'sha256-${createHash('sha256').update(match[1]!).digest('base64')}'`).join(' ')
      // The catalog frames its preview from the Vite dev server, and the MCP Apps preview its sandbox proxy.
      const preview = path === UI_CATALOG_PAGE_PATH ? uiCatalogPreviewOrigin(viteUrl())
        : path === MCP_APPS_PAGE_PATH ? mcpAppsSandboxOrigin(new URL(request.url).origin)
          : walked?.resource === 'page' ? "'self'" : undefined
      return new Response(html, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': `default-src 'none'; script-src ${scripts}; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self';${preview ? ` frame-src ${preview};` : ''} base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
      } })
    },
  }
}
