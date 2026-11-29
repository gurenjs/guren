/**
 * The Dev Center's inbox (RFC 0040 §12): every decision the line waits on that this checkout can tell, and nothing
 * else. Plans are judged by `planAttention()`, the plan page's own reading, so a card and its inbox row cannot
 * disagree. Pull requests and issues are read through `gh` in a later version: until then the inbox says so, and is
 * never read as empty. The line's stages are a request of their own, since `factory:status` introspects the app.
 */
import { INBOX_LINE_PATH, planPagePath } from './dev-center-links'
import { planAttention, type PlanAttention } from './dev-center-page/plans'
import { scanDocs, type DocRef } from './docs-index'
import { readPlanOverview, type PlanOverview } from './docs-viewer-plans'
import { factoryStatus, type FactoryStatusReport } from './factory-status'

export const INBOX_VERSION = 1

export type InboxKind = 'plan-review' | 'stalled-step' | 'plan-close' | 'plan-unreadable' | 'plan-progress' | 'lesson' | 'line'

export interface InboxItem {
  kind: InboxKind
  title: string
  detail: string
  /** The page that holds the decision, when there is one. */
  link?: string
  /** The command that makes or checks the decision, as the person would type it. */
  command?: string
  /** The file the item was read from, app-relative. */
  file?: string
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
}

const PLAN_KIND: Record<Exclude<PlanAttention['reason'], 'progress'>, InboxKind> = {
  review: 'plan-review',
  stalled: 'stalled-step',
  close: 'plan-close',
  unreadable: 'plan-unreadable',
}

const PLAN_COMMAND: Partial<Record<InboxKind, (file: string) => string>> = {
  'plan-review': (file) => `bunx guren plan:approve ${file}`,
  'plan-close': (file) => `bunx guren plan:close ${file}`,
}

/** The remote half this version does not read: the rows of §12 that come from pull requests and issues. */
export const REMOTE_UNREAD = 'Pull requests and issues are not read yet: plans and lessons in open pull requests, held changes and untriaged issues are not listed here.'

export function inboxFromPlans(overview: PlanOverview): Pick<InboxReport, 'items' | 'withAgent' | 'unread'> {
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
    const command = PLAN_COMMAND[kind]
    items.push({ kind, ...item, ...(command ? { command: command(plan.file) } : {}) })
  }
  const unread = overview.unreadable.map((dir) => `${dir.dir} would not list, so its plans are missing: ${dir.reason}`)
  return { items, withAgent, unread }
}

/** A lesson a person has not accepted yet: `make:lesson` writes `draft`, and a person merging it as `stable` accepts it. */
export function inboxFromLessons(docs: readonly DocRef[]): InboxItem[] {
  return docs
    .filter((doc) => doc.type === 'lesson' && doc.status === 'draft')
    .map((doc) => ({
      kind: 'lesson' as const,
      title: `Lesson proposed: ${doc.lesson?.rule?.trim() || doc.title || doc.path}`,
      detail: 'A draft lesson in the working tree. Accept it by setting status: stable, or delete it.',
      file: doc.path,
    }))
}

export function inboxFromLine(report: FactoryStatusReport): InboxItem[] {
  return report.stages
    .filter((stage) => stage.status === 'missing')
    .map((stage) => ({ kind: 'line' as const, title: `Line: ${stage.stage} is missing`, detail: stage.detail, ...(stage.fix ? { command: stage.fix } : {}) }))
}

export interface InboxSources {
  plans?: (cwd: string) => Promise<PlanOverview>
  docs?: (cwd: string) => Promise<DocRef[]>
  line?: (cwd: string) => Promise<FactoryStatusReport>
}

export async function readInbox(cwd: string, sources: InboxSources = {}): Promise<InboxReport> {
  const unread: string[] = []
  const [plans, docs] = await Promise.all([
    (sources.plans ?? readPlanOverview)(cwd).catch((error: Error) => { unread.push(`Plans could not be read: ${error.message}`); return undefined }),
    (sources.docs ?? scanDocs)(cwd).catch((error: Error) => { unread.push(`docs/ could not be read: ${error.message}`); return undefined }),
  ])
  const fromPlans = plans ? inboxFromPlans(plans) : { items: [], withAgent: [], unread: [] }
  return {
    schemaVersion: INBOX_VERSION,
    items: [...fromPlans.items, ...(docs ? inboxFromLessons(docs) : [])],
    withAgent: fromPlans.withAgent,
    unread: [...unread, ...fromPlans.unread, REMOTE_UNREAD],
  }
}

export async function readInboxLine(cwd: string, sources: InboxSources = {}): Promise<InboxLineReport> {
  return { schemaVersion: INBOX_VERSION, items: inboxFromLine(await (sources.line ?? ((dir) => factoryStatus(dir)))(cwd)) }
}

const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

export async function handleInboxRequest(cwd: string, path: string, sources: InboxSources = {}): Promise<Response> {
  try {
    return Response.json(path === INBOX_LINE_PATH ? await readInboxLine(cwd, sources) : await readInbox(cwd, sources), { headers: HEADERS })
  } catch (error) {
    return Response.json({ schemaVersion: INBOX_VERSION, error: { code: 'read-failed', message: (error as Error).message.split('\n')[0] } }, { headers: HEADERS, status: 503 })
  }
}
