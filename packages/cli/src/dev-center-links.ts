// Imports nothing, so the Dev Center page bundles it beside the handler that serves the same paths.

/** The component catalog (RFC 0036 Future Work); `McpServiceProvider` in @guren/server mounts both paths. */
export const UI_CATALOG_PAGE_PATH = '/_guren/ui'
export const UI_CATALOG_JSON_PATH = '/_guren/ui.json'
/** The preview posts its height under this type, so the Dev Center can size the frame to it. */
export const UI_CATALOG_HEIGHT_MESSAGE = 'guren:ui-catalog:height'

/** The MCP Apps preview (RFC 0038 §8) and its sandbox proxy; `McpServiceProvider` mounts both. */
export const MCP_APPS_PAGE_PATH = '/_guren/mcp-apps'
export const MCP_APPS_SANDBOX_PATH = '/_guren/mcp-apps/sandbox'

/**
 * The sandbox proxy's origin for a preview page on `pageOrigin`: the same port on `127.0.0.1`
 * when the page is on `localhost`, and none otherwise. The specification requires the proxy on
 * another origin than the host page, and swapping the hostname is the one second origin the
 * dev server answers on without binding another port.
 */
export function mcpAppsSandboxOrigin(pageOrigin: string): string | undefined {
  let url: URL
  try { url = new URL(pageOrigin) } catch { return undefined }
  if (url.protocol !== 'http:' || url.hostname !== 'localhost') return undefined
  return `http://127.0.0.1${url.port ? `:${url.port}` : ''}`
}

/** The page origin a sandbox proxy on `sandboxOrigin` serves, the inverse of {@link mcpAppsSandboxOrigin}. */
export function mcpAppsPageOrigin(sandboxOrigin: string): string | undefined {
  let url: URL
  try { url = new URL(sandboxOrigin) } catch { return undefined }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') return undefined
  return `http://localhost${url.port ? `:${url.port}` : ''}`
}

/** The boards (RFC 0041 §2); `McpServiceProvider` mounts each path, and the ops path as the Dev Center's second write. */
export const BOARDS_PAGE_PATH = '/_guren/boards'
export const BOARDS_JSON_PATH = '/_guren/boards.json'
/** The inbox (RFC 0040 §12); the line's stages are a request of their own, since `factory:status` introspects the app. */
export const INBOX_JSON_PATH = '/_guren/inbox.json'
export const INBOX_LINE_PATH = '/_guren/inbox/line.json'
export const INBOX_REMOTE_PATH = '/_guren/inbox/remote.json'
/** The line page (RFC 0040 §12): `factory:status` per stage, read with `--remote`. */
export const LINE_PAGE_PATH = '/_guren/line'
export const LINE_JSON_PATH = '/_guren/line.json'

/** A change (RFC 0040 §12): `local` for this checkout's last `change:evidence`, else a pull request's number. */
const CHANGE_RESOURCE = /^\/_guren\/changes\/(local|[1-9]\d{0,9})(?:\/(change\.json))?$/

export function changePagePath(id: string | number): string {
  return `/_guren/changes/${id}`
}

export function changeJsonPath(id: string | number): string {
  return `${changePagePath(id)}/change.json`
}

export function changeRoute(pathname: string): { id: string; resource: 'page' | 'json' } | undefined {
  const match = CHANGE_RESOURCE.exec(pathname)
  return match ? { id: match[1]!, resource: match[2] ? 'json' : 'page' } : undefined
}
const BOARD_PAGE = /^\/_guren\/boards\/([^/]+)$/
// `endpoint.ts` in @guren/server spells the ops path for its CSRF rule.
const BOARD_RESOURCE = /^\/_guren\/boards\/([^/]+)\/(board\.json|ops|status)$/

export interface BoardRoute {
  slug: string
  resource: 'board' | 'ops' | 'status'
}

export function boardPagePath(slug: string): string {
  return `${BOARDS_PAGE_PATH}/${encodeURIComponent(slug)}`
}

export function boardJsonPath(slug: string): string {
  return `${boardPagePath(slug)}/board.json`
}

/** Where the canvas posts its operations. */
export function boardOpsPath(slug: string): string {
  return `${boardPagePath(slug)}/ops`
}

/** What `guren board:status` reports for the board, which the canvas draws on its notes (RFC 0041 §3). */
export function boardStatusPath(slug: string): string {
  return `${boardPagePath(slug)}/status`
}

/** The slug a board page path names, decoded, which the handler still has to judge as a slug. */
export function boardSlugFromPath(pathname: string): string | undefined {
  const match = BOARD_PAGE.exec(pathname)
  if (!match) return undefined
  try { return decodeURIComponent(match[1]!) } catch { return undefined }
}

/** A board's document or its operations endpoint, or `undefined` for any other path. */
export function boardRoute(pathname: string): BoardRoute | undefined {
  const match = BOARD_RESOURCE.exec(pathname)
  if (!match) return undefined
  try { return { slug: decodeURIComponent(match[1]!), resource: match[2] === 'board.json' ? 'board' : match[2] as 'ops' | 'status' } } catch { return undefined }
}

const PLAN_PAGE = /^\/_guren\/plans\/([^/]+)$/
// `endpoint.ts` in @guren/server spells the feedback path for its CSRF rule, and `plan/page/served.ts` the review's.
const REVIEW_PATH = /^\/_guren\/plans\/([^/]+)\/(review|feedback)$/

const EVIDENCE_PATH = /^\/_guren\/plans\/([^/]+)\/evidence$/
const READINESS_PATH = /^\/_guren\/plans\/([^/]+)\/readiness\/(approve|close|waive)$/
const SCREENSHOT_PATH = /^\/_guren\/browser\/([^/]+)\/screenshots\/([0-9a-f]{64})$/

export interface ReviewRoute {
  slug: string
  resource: 'review' | 'feedback'
}

/** A path on the running dev server, which owns the origin; `McpServiceProvider` mounts it. */
export function planPagePath(slug: string): string {
  return `/_guren/plans/${encodeURIComponent(slug)}`
}

/** The plan page `plan:render` wrote, served for review with its feedback saved (RFC 0030 §8). */
export function planReviewPath(slug: string): string {
  return `${planPagePath(slug)}/review`
}

/** A review page or its feedback endpoint, or `undefined` for any other path. */
export function reviewRoute(pathname: string): ReviewRoute | undefined {
  const match = REVIEW_PATH.exec(pathname)
  if (!match) return undefined
  try { return { slug: decodeURIComponent(match[1]!), resource: match[2] as ReviewRoute['resource'] } } catch { return undefined }
}

/** Each step's evidence for the plan page: routes, plan:verify records and browser runs. */
export function planEvidencePath(slug: string): string {
  return `${planPagePath(slug)}/evidence`
}

/** The slug an evidence path names, or `undefined` for any other path. */
export function planEvidenceSlug(pathname: string): string | undefined {
  const match = EVIDENCE_PATH.exec(pathname)
  if (!match) return undefined
  try { return decodeURIComponent(match[1]!) } catch { return undefined }
}

/** The person's three decisions on a plan (RFC 0030 §8), each checked by a dry run and copied, never run. */
export type PlanDecision = 'approve' | 'close' | 'waive'

/** Whether a decision's command would go through now; `waive` names one element. */
export function planReadinessPath(slug: string, decision: PlanDecision, element?: string): string {
  const query = element === undefined ? '' : `?element=${encodeURIComponent(element)}`
  return `${planPagePath(slug)}/readiness/${decision}${query}`
}

export function planReadinessRoute(pathname: string): { slug: string; decision: PlanDecision } | undefined {
  const match = READINESS_PATH.exec(pathname)
  if (!match) return undefined
  try { return { slug: decodeURIComponent(match[1]!), decision: match[2] as PlanDecision } } catch { return undefined }
}

/** Whether this Dev Center can take a decision, and where its listener answers (RFC 0040 §12). */
export const DECISIONS_JSON_PATH = '/_guren/decisions.json'

export type DecisionsAvailability = { origin: string } | { off: string }

// The only address a listener opens on, so a page never links a confirmation anywhere else.
const DECISIONS_ORIGIN = /^http:\/\/127\.0\.0\.1:\d{1,5}$/u

export function isDecisionsOrigin(value: unknown): value is string {
  return typeof value === 'string' && DECISIONS_ORIGIN.test(value)
}

/** The confirmation of a review of pull request `pull`; `head`, the commit the linking page read, is refused once it moved. */
export function pullReviewConfirmUrl(origin: string, pull: number, head?: string): string {
  return `${origin}/confirm?${new URLSearchParams({ action: 'pr-review', pull: String(pull), ...(head === undefined ? {} : { head }) }).toString()}`
}

/** The confirmation of a triage of issue `issue`. */
export function issueTriageConfirmUrl(origin: string, issue: number): string {
  return `${origin}/confirm?${new URLSearchParams({ action: 'issue-triage', issue: String(issue) }).toString()}`
}

/** The confirmation a person opens to take `decision`; a waiver's reason is written there, never carried in the link. */
export function decisionConfirmUrl(origin: string, decision: PlanDecision, slug: string, element?: string): string {
  const query = new URLSearchParams({ action: decision, plan: slug, ...(element === undefined ? {} : { element }) })
  return `${origin}/confirm?${query.toString()}`
}

/** A `browser:record` screenshot, named by its run and the digest `run.json` records for it. */
export function browserScreenshotPath(run: string, sha256: string): string {
  return `/_guren/browser/${encodeURIComponent(run)}/screenshots/${sha256}`
}

export function browserScreenshotRoute(pathname: string): { run: string; sha256: string } | undefined {
  const match = SCREENSHOT_PATH.exec(pathname)
  if (!match) return undefined
  try { return { run: decodeURIComponent(match[1]!), sha256: match[2]! } } catch { return undefined }
}

/** What the person sends the agent once the review is saved: the file, never the review itself. */
export function savedReviewPrompt(plan: string, reviewFile: string): string {
  return `Revise ${plan} from my review with the plan-write skill. The review is saved in ${reviewFile}.`
}

/** The slug a plan page is served under, or `undefined` off a plan page. */
export function planSlugFromPath(pathname: string): string | undefined {
  const match = PLAN_PAGE.exec(pathname)
  if (!match) return undefined
  try { return decodeURIComponent(match[1]!) } catch { return undefined }
}

/** One line for a plan command's text output, naming where the person reads the plan's state. */
export function devCenterPlanLine(path: string): string {
  return `Dev Center: ${path} on the running dev server shows the person every step of this plan.`
}

const WALK_PATH = /^\/_guren\/walk\/([^/]+)(?:\/(walk\.json|build|site(?:\/.*)?))?$/
/** The slugs a walk's directory and Vite `base` are built from: one path segment with nothing to encode or escape. */
const WALK_SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]*$/u

export function isWalkSlug(slug: string): boolean {
  return WALK_SLUG.test(slug)
}

/** The page that walks a screens-first plan's prototype (RFC 0040 §5). */
export function walkPagePath(slug: string): string {
  return `/_guren/walk/${encodeURIComponent(slug)}`
}

export function walkJsonPath(slug: string): string {
  return `${walkPagePath(slug)}/walk.json`
}

export function walkBuildPath(slug: string): string {
  return `${walkPagePath(slug)}/build`
}

/** The build's Vite `base`, which its prototype client strips before matching a route. */
export function walkSitePath(slug: string): string {
  return `${walkPagePath(slug)}/site/`
}

export interface WalkRoute {
  slug: string
  resource: 'page' | 'json' | 'build' | 'site'
  /** Under `site`, the path below the build's base, still percent-encoded. */
  file?: string
}

/** A walk path, or `undefined` for any other path or a slug no walk is built for. */
export function walkRoute(pathname: string): WalkRoute | undefined {
  const match = WALK_PATH.exec(pathname)
  if (!match) return undefined
  let slug: string
  try { slug = decodeURIComponent(match[1]!) } catch { return undefined }
  if (!isWalkSlug(slug)) return undefined
  const rest = match[2]
  if (rest === undefined) return { slug, resource: 'page' }
  if (rest === 'walk.json') return { slug, resource: 'json' }
  if (rest === 'build') return { slug, resource: 'build' }
  return { slug, resource: 'site', file: rest.slice('site'.length).replace(/^\//u, '') }
}

/** The saved review a plan page and the walk both write, the whole document each time (RFC 0030 §8). */
export function planFeedbackPath(slug: string): string {
  return `${planPagePath(slug)}/feedback`
}
