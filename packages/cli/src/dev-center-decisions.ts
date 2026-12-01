/**
 * The decisions listener (RFC 0040 §12, "Deciding there"): a person approves or closes a plan, waives an element,
 * reviews a pull request or triages an issue by clicking on a confirmation served from a loopback port of its own,
 * never from a page on the application's origin. The token lives only in that document; the endpoint takes its exact
 * `Origin` and the token in a header, reads the target again, and only then runs the command it builds. Opened under
 * `GUREN_DECISIONS=1` by `guren dev-center` and by the mounted Dev Center; it does not tell a person from an agent's browser.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'

import { z } from 'zod'

import { answer, BASE_HEADERS, DECISION_PATH, DECISION_TOKEN_HEADER, decisionPage, decisionRows, finishDecision, GRANT, grantConfirmation, logDecisionStart, refusedPage, takeGrant, type DecisionContext, type DecisionLogEntry } from './dev-center-decision-page'
import { confirmIssue, confirmPull, decideIssue, decidePull, IssueTriageSchema, PullReviewSchema } from './dev-center-decisions-github'
import type { DecisionsAvailability, PlanDecision } from './dev-center-links'
import { lastReport, planReadiness, refusalText, runReadinessChild, STACK_FRAME, type ReadinessRunner } from './dev-center-readiness'
import { locatePlan } from './dev-center-review'
import { escapeHtml } from './docs-render'
import { defaultGh, type GhRunner } from './github-cli'
import { isLoopbackAddress } from './loopback-address'
import { readPlanApprovalStanding } from './plan/approvals'
import { PLAN_DRY_RUN_ENV, PLAN_EXPECT_DIGEST_ENV } from './plan/beside'
import { listPlanElements } from './plan/schema'

export { DECISION_PATH, DECISION_TOKEN_HEADER, type DecisionContext, type DecisionLogEntry }
export const DECISIONS_ENV = 'GUREN_DECISIONS'
export const DECISION_CONFIRM_PATH = '/confirm'
const BODY_LIMIT = 16 * 1024
const REASON_LIMIT = 2000

/** Why the listener stays closed, or `undefined` when it may open. */
export function decisionsOff(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.NODE_ENV === 'production') return 'Decisions are never taken under NODE_ENV=production.'
  if (env[DECISIONS_ENV] !== '1') return `Start the Dev Center with ${DECISIONS_ENV}=1 (guren dev-center, or the dev server that mounts it) to decide here; until then, run the command in your terminal.`
  return undefined
}

type PeerServer = { requestIP(request: Request): { address: string } | null }

const notFound = () => new Response('Not found', { status: 404, headers: BASE_HEADERS })

function sameToken(sent: string | null, token: string): boolean {
  if (sent === null) return false
  const a = Buffer.from(sent)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

const ACTIONS = ['approve', 'close', 'waive'] as const

const PlanDecisionSchema = z.object({
  action: z.enum(ACTIONS),
  plan: z.string().min(1).max(200),
  /** The plan's path from the application root, as the confirmation showed it: a same-named plan moved elsewhere is another plan. */
  file: z.string().min(1).max(1000),
  element: z.string().min(1).max(200).optional(),
  digest: z.string().regex(/^[0-9a-f]{64}$/u),
  reason: z.string().max(REASON_LIMIT).optional(),
  grant: z.string().regex(GRANT),
}).strict()

const DecisionRequestSchema = z.union([PlanDecisionSchema, PullReviewSchema, IssueTriageSchema])

type PlanDecisionRequest = z.infer<typeof PlanDecisionSchema>
type DecisionRequest = z.infer<typeof DecisionRequestSchema>

const VERB: Record<PlanDecision, string> = { approve: 'Approve', close: 'Close', waive: 'Waive an element of' }

async function problemMessage(response: Response): Promise<string> {
  const body = (await response.json().catch(() => undefined)) as { error?: { message?: string } } | undefined
  return body?.error?.message ?? `HTTP ${response.status}`
}

/** A plan that exists only in a pull request is decided there (RFC 0040 §5): a proposed plan is never approved here. */
async function proposedRefusal(path: string, plan: Parameters<typeof readPlanApprovalStanding>[1], action: PlanDecision): Promise<string | undefined> {
  if (action !== 'approve') return undefined
  const standing = await readPlanApprovalStanding(path, plan)
  return standing?.state === 'proposed' ? 'This plan is proposed in a pull request: approve that pull request, and after the merge run plan:approve --from-merge.' : undefined
}

async function confirmation(ctx: DecisionContext, url: URL): Promise<Response> {
  const action = url.searchParams.get('action')
  if (action === 'pr-review') return confirmPull(ctx, url)
  if (action === 'issue-triage') return confirmIssue(ctx, url)
  const slug = url.searchParams.get('plan')
  const element = url.searchParams.get('element') ?? undefined
  if (!ACTIONS.includes(action as PlanDecision) || !slug) return refusedPage('The link names no action and plan this listener takes.')
  const decision = action as PlanDecision
  let located: Awaited<ReturnType<typeof locatePlan>>
  try {
    located = await locatePlan(ctx.cwd, slug)
  } catch (error) {
    return refusedPage(error instanceof Response ? await problemMessage(error) : 'The plan could not be read.')
  }
  if (decision === 'waive' && (element === undefined || !listPlanElements(located.plan).some((declared) => declared.id === element))) return refusedPage('Name one element the plan declares.')
  const proposed = await proposedRefusal(located.path, located.plan, decision)
  if (proposed) return refusedPage(proposed)
  // No dry run here: a GET any page can cause by navigating starts no child; the dry run runs on the confirmed POST.
  const rows: Array<readonly [string, string]> = [
    ['Action', `plan:${decision}`],
    ['Plan', located.file],
    ['Title', located.plan.title],
    ...(element ? [['Element', element] as const] : []),
    ['Digest', located.digest],
  ]
  const body = [
    `<h1>${escapeHtml(VERB[decision])} ${escapeHtml(located.plan.title)}</h1>`,
    '<p>Confirming checks the command with a dry run and then runs it in this checkout. It is refused if the plan changes before then or the dry run would not go through.</p>',
    decisionRows(rows),
    decision === 'waive' ? '<p><label for="reason">Why the element is accepted incomplete</label></p><textarea id="reason" maxlength="2000"></textarea>' : '',
    `<button id="confirm" type="button">Confirm plan:${escapeHtml(decision)}</button>`,
    '<p id="status" role="status"></p>',
  ].join('')
  return decisionPage(`Confirm plan:${decision}`, body, { token: ctx.token, payload: grantConfirmation(ctx, { action: decision, plan: slug, file: located.file, ...(element ? { element } : {}), digest: located.digest }) })
}

async function decide(ctx: DecisionContext, request: Request): Promise<Response> {
  if (request.headers.get('origin') !== ctx.origin) return answer(403, { error: { code: 'origin', message: 'A decision is accepted from its confirmation only.' } })
  if (!sameToken(request.headers.get(DECISION_TOKEN_HEADER), ctx.token)) return answer(403, { error: { code: 'token', message: 'A decision needs the token its confirmation holds.' } })
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return answer(415, { error: { code: 'content-type', message: 'A decision is sent as JSON.' } })
  const text = await request.text()
  if (text.length > BODY_LIMIT) return answer(413, { error: { code: 'size', message: 'The decision is too large.' } })
  let parsed: DecisionRequest
  try {
    parsed = DecisionRequestSchema.parse(JSON.parse(text))
  } catch {
    return answer(400, { error: { code: 'shape', message: 'The decision does not name an action and the target its confirmation showed.' } })
  }
  if (!takeGrant(ctx, parsed.grant, confirmedTarget(parsed))) return answer(403, { error: { code: 'grant', message: 'This decision names no confirmation this listener served for its target, or one already used or expired. Open the confirmation again.' } })
  // One decision at a time: two clicks on the same plan would otherwise race past each other's re-read.
  const decideNow = (): Promise<Response> => (parsed.action === 'pr-review' ? decidePull(ctx, parsed) : parsed.action === 'issue-triage' ? decideIssue(ctx, parsed) : decidePlan(ctx, parsed))
  const run = (ctx.queue ?? Promise.resolve()).then(() => (ctx.closing ? answer(503, { error: { code: 'closing', message: 'The decisions listener is stopping; nothing was run.' } }) : decideNow()))
  ctx.queue = run.catch(() => undefined)
  return run
}

/** The fields a confirmation fixed, as `grantConfirmation()` recorded them; the rest is what the person filled in. */
function confirmedTarget(decision: DecisionRequest): Record<string, unknown> {
  if (decision.action === 'pr-review') return { action: decision.action, repository: decision.repository, pull: decision.pull, head: decision.head }
  if (decision.action === 'issue-triage') return { action: decision.action, repository: decision.repository, issue: decision.issue }
  return { action: decision.action, plan: decision.plan, file: decision.file, ...(decision.element ? { element: decision.element } : {}), digest: decision.digest }
}

async function decidePlan(ctx: DecisionContext, decision: PlanDecisionRequest): Promise<Response> {
  const { action, element } = decision
  const reason = decision.reason?.trim()
  const entry = (outcome: DecisionLogEntry['outcome'], file: string, message?: string): DecisionLogEntry => ({
    at: ctx.now().toISOString(), action, target: file, ...(element ? { element } : {}), ...(reason ? { reason } : {}), digest: decision.digest, outcome, ...(message ? { message } : {}),
  })
  const finish = (status: number, logged: DecisionLogEntry) => finishDecision(ctx, status, logged, logged.outcome === 'done' ? `plan:${action} ran.` : `plan:${action} did not run.`)
  if (action === 'waive' && !reason) return answer(400, { error: { code: 'reason', message: 'A waiver needs a reason.' } })
  if (action !== 'waive' && element !== undefined) return answer(400, { error: { code: 'shape', message: `plan:${action} names no element.` } })
  const read = async () => {
    try { return await locatePlan(ctx.cwd, decision.plan) } catch (error) { return error instanceof Response ? await problemMessage(error) : 'The plan could not be read.' }
  }
  const located = await read()
  if (typeof located === 'string') return finish(409, entry('refused', decision.plan, located))
  if (located.digest !== decision.digest || located.file !== decision.file) return finish(409, entry('moved', located.file, 'The plan changed since the confirmation was shown. Open it again from the Dev Center.'))
  if (action === 'waive' && !listPlanElements(located.plan).some((declared) => declared.id === element)) return finish(400, entry('refused', located.file, 'Name one element the plan declares.'))
  const proposed = await proposedRefusal(located.path, located.plan, action)
  if (proposed) return finish(409, entry('refused', located.file, proposed))
  const readiness = await planReadiness(ctx.cwd, decision.plan, action, element, ctx.run, ctx.now).catch(() => undefined)
  if (readiness?.status !== 'ready') return finish(409, entry('refused', located.file, readiness?.message ? `The dry run would not go through: ${readiness.message}` : 'The dry run gave no answer.'))
  // Read once more after the dry run, which takes seconds: what runs is what was confirmed.
  const again = await read()
  if (typeof again === 'string' || again.digest !== decision.digest || again.file !== decision.file) return finish(409, entry('moved', located.file, 'The plan changed since the confirmation was shown. Open it again from the Dev Center.'))
  const proposedNow = await proposedRefusal(again.path, again.plan, action)
  if (proposedNow) return finish(409, entry('refused', located.file, proposedNow))
  // Logged before it runs: a decision with no record of its start is not taken.
  const refused = await logDecisionStart(ctx, entry('started', located.file), `plan:${action}`)
  if (refused) return refused

  // A root plan file may start with `-`; the reason goes as `--reason=` so one starting with `-` stays a value.
  const file = located.file.startsWith('-') ? `./${located.file}` : located.file
  const argv = [`plan:${action}`, file, ...(action === 'waive' ? [element!, `--reason=${reason}`] : []), '--json', '--app', ctx.cwd]
  const { [PLAN_DRY_RUN_ENV]: _dryRun, ...inherited } = process.env
  // The command checks the digest itself on the plan it opens, which the listener's reads cannot vouch for.
  const child = await ctx.run(argv, ctx.cwd, { ...inherited, [PLAN_EXPECT_DIGEST_ENV]: decision.digest, NO_COLOR: '1', FORCE_COLOR: '0' })
  if (child.failed) return finish(500, entry('failed', located.file, child.failed))
  if (child.exitCode === 0) {
    let report: unknown
    try { report = lastReport(child.stdout) } catch { report = undefined }
    return finish(200, entry('done', located.file, report === undefined ? `plan:${action} ran.` : `plan:${action} ran: ${summarize(action, report)}`))
  }
  const message = STACK_FRAME.test(child.stderr) ? `plan:${action} crashed: ${refusalText(child.stderr)}` : refusalText(child.stderr) || `plan:${action} exited with ${child.exitCode}.`
  return finish(500, entry('failed', located.file, message))
}

function summarize(action: PlanDecision, report: unknown): string {
  const value = report as { plan?: { hash?: unknown }; approval?: { hash?: unknown }; docFile?: unknown } | undefined
  const hash = typeof value?.plan?.hash === 'string' ? value.plan.hash : typeof value?.approval?.hash === 'string' ? value.approval.hash : undefined
  if (action === 'approve' && hash) return `approved ${hash}.`
  return 'see the plan page for its state.'
}

/** The listener's whole surface: one `Host`, a loopback peer, the confirmation and the endpoint; everything else is 404. */
export async function handleDecisionRequest(request: Request, server: PeerServer, ctx: DecisionContext): Promise<Response> {
  const peer = server.requestIP(request)?.address
  if (peer === undefined || !isLoopbackAddress(peer)) return notFound()
  if (request.headers.get('host') !== new URL(ctx.origin).host) return notFound()
  const url = new URL(request.url)
  if (url.pathname === DECISION_CONFIRM_PATH && request.method === 'GET') return confirmation(ctx, url)
  if (url.pathname === DECISION_PATH && request.method === 'POST') return decide(ctx, request)
  return notFound()
}

export interface DecisionsListener {
  /** `http://127.0.0.1:<port>`. */
  origin: string
  stop(): Promise<void>
}

/**
 * Opens the listener on a loopback port the system picks, with a fresh token; callers check {@link decisionsOff} first.
 * `active` is asked on every request: once it answers `false` the request is refused and the listener closes.
 */
export function startDecisionsListener(options: { cwd: string; log: DecisionContext['log']; run?: ReadinessRunner; gh?: GhRunner; now?: () => Date; port?: number; unref?: boolean; active?: () => boolean }): DecisionsListener {
  const token = randomBytes(32).toString('hex')
  const ctx: DecisionContext = { cwd: options.cwd, origin: '', token, run: options.run ?? runReadinessChild, gh: options.gh ?? defaultGh, log: options.log, now: options.now ?? (() => new Date()) }
  let stopping: Promise<void> | undefined
  // `force: false` when the listener closes itself from a request, so that request still gets its refusal.
  const close = (force: boolean): Promise<void> => {
    stopping ??= (async () => {
      // No new request is taken; a decision already running finishes and logs before the stop returns.
      ctx.closing = true
      await server.stop(force)
      await ctx.queue
    })()
    return stopping
  }
  const stop = () => close(true)
  const serve = (request: Request, served: PeerServer): Promise<Response> | Response => {
    if (options.active?.() === false) {
      void close(false).catch(() => undefined)
      return notFound()
    }
    return handleDecisionRequest(request, served, ctx)
  }
  // The dry run and the command each run a child and can outlast Bun's 10 s default.
  const server = Bun.serve({ hostname: '127.0.0.1', port: options.port ?? 0, idleTimeout: 255, fetch: serve })
  ctx.origin = `http://127.0.0.1:${server.port}`
  if (options.unref) server.unref()
  return { origin: ctx.origin, stop }
}

const MOUNTED_SLOTS = Symbol.for('guren.cli.mountedDecisions')

/** One per checkout: the handler that owns it, by identity, and the listener that handler opened. */
interface MountedSlot { listener?: DecisionsListener }

type GlobalWithSlots = typeof globalThis & { [MOUNTED_SLOTS]?: Map<string, MountedSlot> }

const canonicalPath = (path: string): string => {
  try { return realpathSync(path) } catch { return resolve(path) }
}

/**
 * The listener of the Dev Center an application mounts, opened on the first read of its address. `active` is the
 * application's own state (the provider passes its listening address and the MCP gate): the listener refuses and
 * closes once it answers `false`, which is how `app.stop()` and a reload that supersedes the server close it, since
 * no provider hook runs then. A new handler for the checkout takes the slot, closing the listener the last one opened.
 */
export function mountedDecisions(options: { cwd: string; log: DecisionContext['log']; env?: NodeJS.ProcessEnv; active?: () => boolean; start?: typeof startDecisionsListener }): () => DecisionsAvailability {
  const slots = ((globalThis as GlobalWithSlots)[MOUNTED_SLOTS] ??= new Map())
  const key = canonicalPath(options.cwd)
  void slots.get(key)?.listener?.stop().catch(() => undefined)
  const slot: MountedSlot = {}
  slots.set(key, slot)
  const flagOff = () => decisionsOff(options.env ?? process.env)
  const owned = () => slots.get(key) === slot
  const live = () => owned() && flagOff() === undefined && (options.active?.() ?? true)
  const start = options.start ?? startDecisionsListener
  return () => {
    const off = flagOff()
    if (off !== undefined) return { off }
    if (!owned()) return { off: 'A newer Dev Center replaced this one; reload the page.' }
    if (!live()) {
      void slot.listener?.stop().catch(() => undefined)
      slot.listener = undefined
      return { off: 'The application is not listening, so no decisions listener is open; run the command in your terminal.' }
    }
    if (slot.listener) return { origin: slot.listener.origin }
    try {
      slot.listener = start({ cwd: options.cwd, log: options.log, unref: true, active: live })
      return { origin: slot.listener.origin }
    } catch (error) {
      return { off: `The decisions listener could not open (${error instanceof Error ? error.message : String(error)}); run the command in your terminal.` }
    }
  }
}
