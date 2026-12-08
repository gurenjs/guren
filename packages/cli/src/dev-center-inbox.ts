/**
 * The Dev Center's inbox (RFC 0040 §12): every decision the line waits on that this checkout can tell, and nothing
 * else. Plans are judged by `planAttention()`, the plan page's own reading, so a card and its inbox row cannot
 * disagree. The line's stages and the pull requests and issues (`dev-center-remote.ts`) are requests of their own,
 * since `factory:status` introspects the app and the remote read goes through `gh`.
 */
import type { ChangeRead } from './dev-center-change'
import { changePagePath, INBOX_LINE_PATH, isWalkSlug, planPagePath, walkPagePath } from './dev-center-links'
import { planAttention, type PlanAttention } from './dev-center-page/plans'
import { scanDocs, type DocRef } from './docs-index'
import { readPlanOverview, type PlanOverview } from './docs-viewer-plans'
import { factoryStatus, type FactoryStage, type FactoryStatusReport } from './factory-status'
import { gurenCommandLine } from './shell-quote'

export const INBOX_VERSION = 1

export type InboxKind =
  | 'plan-review' | 'stalled-step' | 'plan-close' | 'plan-unreadable' | 'plan-progress' | 'lesson' | 'line'
  | 'held-change' | 'change-failed' | 'change-draft' | 'change-flowing' | 'change-pending' | 'plan-pr' | 'lesson-pr' | 'intake'

export interface InboxItem {
  kind: InboxKind
  title: string
  detail: string
  /** The page that holds the decision, when there is one. */
  link?: string
  /** The same item on GitHub, an https URL on the repository's host, when `link` is the Dev Center's own page. */
  external?: string
  /** The command that makes or checks the decision, as the person would type it. */
  command?: string
  /** The file the item was read from, app-relative. */
  file?: string
  /** An open issue's number, which the page offers a triage confirmation for when the decisions listener is open. */
  issue?: number
  /** The walk of a screens-first plan to review (RFC 0040 §5), opened before the decision. */
  walk?: string
}

export interface InboxReport {
  schemaVersion: typeof INBOX_VERSION
  /** Waiting on a person. */
  items: InboxItem[]
  /** Moving without one: the plans an agent can continue. */
  withAgent: InboxItem[]
  /** What was not read, so an empty list is never taken for nothing waiting. */
  unread: string[]
}

export interface InboxLineReport {
  schemaVersion: typeof INBOX_VERSION
  items: InboxItem[]
  /** A stage that reads the application and could not, so its absence from `items` is not a pass. */
  unread: string[]
}

const PLAN_KIND: Record<Exclude<PlanAttention['reason'], 'progress'>, InboxKind> = {
  review: 'plan-review',
  stalled: 'stalled-step',
  close: 'plan-close',
  unreadable: 'plan-unreadable',
}

const PLAN_DECISION: Partial<Record<InboxKind, string>> = { 'plan-review': 'plan:approve', 'plan-close': 'plan:close' }

/** Quoted for the shell, a leading dash kept from reading as a flag, and `--app` named, since it is pasted anywhere. */
function planCommand(decision: string, file: string, appRoot: string): string {
  return gurenCommandLine([decision, file.startsWith('-') ? `./${file}` : file, '--app', appRoot])
}

// Whether the change holding the last step has merged is a pull request's to say, which this version does not read.
const CLOSE_CAVEAT = ' This checkout cannot tell whether the change holding the last step has merged: close it once it has.'

export function inboxFromPlans(overview: PlanOverview, appRoot: string): Pick<InboxReport, 'items' | 'withAgent' | 'unread'> {
  const items: InboxItem[] = []
  const withAgent: InboxItem[] = []
  for (const plan of overview.plans) {
    const attention = planAttention(plan)
    const item = { title: `${attention.title}: ${plan.title}`, detail: attention.detail, link: planPagePath(plan.slug), file: plan.file }
    if (attention.reason === 'progress') {
      withAgent.push({ kind: 'plan-progress', ...item, title: `${plan.title}: ${attention.title}` })
      continue
    }
    const kind = PLAN_KIND[attention.reason]
    // A proposed plan is approved by reviewing and merging its pull request, never by a command run beside it.
    const decision = plan.standing === 'proposed' ? undefined : PLAN_DECISION[kind]
    items.push({
      kind,
      ...item,
      ...(kind === 'plan-close' ? { detail: `${attention.detail}${CLOSE_CAVEAT}` } : {}),
      ...(decision ? { command: planCommand(decision, plan.file, appRoot) } : {}),
      ...(kind === 'plan-review' && plan.screens && isWalkSlug(plan.slug) ? { walk: walkPagePath(plan.slug) } : {}),
    })
  }
  const unread = overview.unreadable.map((dir) => `${dir.dir} would not list, so its plans are missing: ${dir.reason}`)
  return { items, withAgent, unread }
}

// Where `make:lesson` writes, in the root or a module.
const LESSON_PATH = /(?:^|\/)docs\/lessons\/[^/]+\.md$/u

/** A lesson a person has not accepted yet: `make:lesson` writes `draft`, and a person merging it as `stable` accepts it. */
export function inboxFromLessons(docs: readonly DocRef[]): InboxItem[] {
  return docs
    .filter((doc) => doc.type === 'lesson' && doc.status === 'draft' && LESSON_PATH.test(doc.path))
    .map((doc) => ({
      kind: 'lesson' as const,
      title: `Lesson proposed: ${doc.lesson?.rule?.trim() || doc.title || doc.path}`,
      detail: 'A draft lesson in the working tree. Accept it by setting status: stable, or delete it.',
      file: doc.path,
    }))
}

// The stages this version reads; the others are `unknown` by design, and saying so on every load says nothing.
const READ_STAGES: ReadonlySet<FactoryStage> = new Set(['intake', 'plan', 'implement', 'verify', 'review', 'learn'])
// A fix that is a whole command; one with a placeholder or written as prose goes in the detail, never on a copy button.
const RUNNABLE_FIX = /^bunx guren [^<>|;&$`]*$/u

/**
 * This checkout's last `change:evidence`, when it is current and not eligible for low. A failed gate is the agent's to
 * fix, as a pull request's failed run is, so it goes with the agent; anything else waits on a person.
 */
export function inboxFromLocalChange(change: ChangeRead): Pick<InboxReport, 'items' | 'withAgent'> {
  // Evidence written for another commit than the checkout's describes a change the checkout has moved off.
  if ('status' in change || change.eligible !== false || change.stale) return { items: [], withAgent: [] }
  const link = changePagePath('local')
  if (change.gate && !change.gate.ok) return { items: [], withAgent: [{ kind: 'change-failed', title: 'This checkout\'s last change:evidence', detail: 'Its gate failed: the agent\'s to fix.', link }] }
  const why = [`floor ${change.floor ?? 'unknown'}`, ...(change.holds.length ? [`held by ${change.holds.map((hold) => hold.code).join(', ')}`] : [])].join(', ')
  return { items: [{ kind: 'held-change', title: 'This checkout\'s last change:evidence', detail: `Read it before it goes out: ${why}.`, link }], withAgent: [] }
}

export function inboxFromLine(report: FactoryStatusReport): Pick<InboxLineReport, 'items' | 'unread'> {
  const items = report.stages
    .filter((stage) => stage.status === 'missing')
    .map((stage) => {
      const runnable = stage.fix !== undefined && RUNNABLE_FIX.test(stage.fix)
      return { kind: 'line' as const, title: `Line: ${stage.stage} is missing`, detail: stage.fix && !runnable ? `${stage.detail}. To fix: ${stage.fix}` : stage.detail, ...(runnable ? { command: stage.fix } : {}) }
    })
  const unread = report.stages.filter((stage) => stage.status === 'unknown' && READ_STAGES.has(stage.stage)).map((stage) => `The ${stage.stage} stage could not be read: ${stage.detail}`)
  return { items, unread }
}

export interface InboxSources {
  plans?: (cwd: string) => Promise<PlanOverview>
  /** This checkout's last `change:evidence`, read as the change page reads it. */
  localChange?: (cwd: string) => Promise<ChangeRead>
  docs?: (cwd: string) => Promise<DocRef[]>
  line?: (cwd: string) => Promise<FactoryStatusReport>
}

export async function readInbox(cwd: string, sources: InboxSources = {}): Promise<InboxReport> {
  const unread: string[] = []
  const [plans, docs] = await Promise.all([
    (sources.plans ?? readPlanOverview)(cwd).catch((error: Error) => { unread.push(`Plans could not be read: ${error.message}`); return undefined }),
    (sources.docs ?? scanDocs)(cwd).catch((error: Error) => { unread.push(`docs/ could not be read: ${error.message}`); return undefined }),
  ])
  const fromPlans = plans ? inboxFromPlans(plans, cwd) : { items: [], withAgent: [], unread: [] }
  const local = sources.localChange ? await sources.localChange(cwd).catch(() => undefined) : undefined
  return {
    schemaVersion: INBOX_VERSION,
    items: [...fromPlans.items, ...(docs ? inboxFromLessons(docs) : []), ...(local ? inboxFromLocalChange(local).items : [])],
    withAgent: [...fromPlans.withAgent, ...(local ? inboxFromLocalChange(local).withAgent : [])],
    unread: [...unread, ...fromPlans.unread],
  }
}

export async function readInboxLine(cwd: string, sources: InboxSources = {}): Promise<InboxLineReport> {
  return { schemaVersion: INBOX_VERSION, ...inboxFromLine(await (sources.line ?? ((dir) => factoryStatus(dir)))(cwd)) }
}

/** How long a line read answers every tab, so a page load does not start another introspection each time. */
export const LINE_REUSE_MS = 30_000

const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

/**
 * One read shared by every request that arrives while it runs, and its answer reused for `reuseMs(answer)` unless the
 * caller asks for a fresh one (the Refresh button); a read that fails is not kept. An answer that says nothing was read
 * gets a short time, so a page polling every few seconds does not start a read on each poll.
 */
export function createSharedRead<T>(read: () => Promise<T>, reuseMs: number | ((value: T) => number), now: () => number = Date.now): (fresh: boolean) => Promise<T> {
  let current: { promise: Promise<T>; settledAt?: number; keepFor?: number } | undefined
  return (fresh) => {
    const stale = current?.settledAt !== undefined && (fresh || now() - current.settledAt > (current.keepFor ?? 0))
    if (!current || stale) {
      const entry: { promise: Promise<T>; settledAt?: number; keepFor?: number } = { promise: read() }
      entry.promise.then((value) => { entry.keepFor = typeof reuseMs === 'number' ? reuseMs : reuseMs(value); entry.settledAt = now() }, () => { if (current === entry) current = undefined })
      current = entry
    }
    return current.promise
  }
}

/** How long an answer that read nothing (no `gh`, a run still going) is reused: long enough to cover a poll. */
export const UNREAD_REUSE_MS = 5_000

export function inboxResponse(read: () => Promise<unknown>): Promise<Response> {
  return read().then(
    (body) => Response.json(body, { headers: HEADERS }),
    (error: Error) => Response.json({ schemaVersion: INBOX_VERSION, error: { code: 'read-failed', message: error.message.split('\n')[0] } }, { headers: HEADERS, status: 503 }),
  )
}

/** The local inbox routes for one checkout; the line's read is shared (`createSharedRead()`) for `LINE_REUSE_MS`. */
export function createInboxHandler(cwd: string, sources: InboxSources = {}, now: () => number = Date.now): (request: Request) => Promise<Response> {
  const readLine = createSharedRead(() => readInboxLine(cwd, sources), LINE_REUSE_MS, now)
  return (request) => {
    const url = new URL(request.url)
    return inboxResponse(() => (url.pathname === INBOX_LINE_PATH ? readLine(url.searchParams.get('fresh') === '1') : readInbox(cwd, sources)))
  }
}
