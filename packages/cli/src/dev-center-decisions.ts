/**
 * The decisions listener (RFC 0040 §12, "Deciding there"): a person approves or closes a plan, or waives an
 * element, by clicking on a confirmation served from a loopback port of its own, never from a page on the
 * application's origin. The token lives only in that document; the endpoint takes its exact `Origin` and the token
 * in a header, reads the plan again, runs the dry run, and only then runs the command, built here from the plan's
 * own ids. Opened by `guren dev-center` under `GUREN_DECISIONS=1`; it does not tell a person from an agent's browser.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

import { z } from 'zod'

import type { PlanDecision } from './dev-center-links'
import { lastReport, planReadiness, refusalText, runReadinessChild, STACK_FRAME, type ReadinessRunner } from './dev-center-readiness'
import { locatePlan } from './dev-center-review'
import { escapeHtml } from './docs-render'
import { isLoopbackAddress } from './loopback-address'
import { readPlanApprovalStanding } from './plan/approvals'
import { PLAN_DRY_RUN_ENV, PLAN_EXPECT_DIGEST_ENV } from './plan/beside'
import { listPlanElements } from './plan/schema'

export const DECISIONS_ENV = 'GUREN_DECISIONS'
export const DECISION_TOKEN_HEADER = 'x-guren-decision-token'
export const DECISION_CONFIRM_PATH = '/confirm'
export const DECISION_PATH = '/decide'
const BODY_LIMIT = 16 * 1024
const REASON_LIMIT = 2000

/** Why the listener stays closed, or `undefined` when it may open. */
export function decisionsOff(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.NODE_ENV === 'production') return 'Decisions are never taken under NODE_ENV=production.'
  if (env[DECISIONS_ENV] !== '1') return `Start guren dev-center with ${DECISIONS_ENV}=1 to decide here; until then, run the command in your terminal.`
  return undefined
}

export interface DecisionLogEntry {
  at: string
  action: PlanDecision
  plan: string
  element?: string
  reason?: string
  digest: string
  /** `started` is written before the command runs; a decision whose start cannot be logged does not run. */
  outcome: 'started' | 'done' | 'failed' | 'refused' | 'moved'
  message?: string
}

export interface DecisionContext {
  cwd: string
  /** `http://127.0.0.1:<port>`, the only `Origin` the endpoint takes and the only `Host` the listener answers. */
  origin: string
  token: string
  run: ReadinessRunner
  log: (entry: DecisionLogEntry) => Promise<void>
  now: () => Date
  /** The decision running or waiting, so a stop waits for it; one at a time per listener. */
  queue?: Promise<unknown>
  /** Set by a stop: a decision that has not started is refused. */
  closing?: boolean
}

type PeerServer = { requestIP(request: Request): { address: string } | null }

const BASE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin' }
const notFound = () => new Response('Not found', { status: 404, headers: BASE_HEADERS })
const answer = (status: number, body: Record<string, unknown>) => Response.json({ schemaVersion: 1, ...body }, { status, headers: BASE_HEADERS })

function sameToken(sent: string | null, token: string): boolean {
  if (sent === null) return false
  const a = Buffer.from(sent)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

const ACTIONS = ['approve', 'close', 'waive'] as const

const DecisionRequestSchema = z.object({
  action: z.enum(ACTIONS),
  plan: z.string().min(1).max(200),
  /** The plan's path from the application root, as the confirmation showed it: a same-named plan moved elsewhere is another plan. */
  file: z.string().min(1).max(1000),
  element: z.string().min(1).max(200).optional(),
  digest: z.string().regex(/^[0-9a-f]{64}$/u),
  reason: z.string().max(REASON_LIMIT).optional(),
}).strict()

type DecisionRequest = z.infer<typeof DecisionRequestSchema>

// Static, so its hash is the only script the confirmation's CSP admits; what it acts on is read from the JSON block.
const CONFIRM_SCRIPT = `
const data = JSON.parse(document.getElementById('decision').textContent)
const button = document.getElementById('confirm')
const status = document.getElementById('status')
const reason = document.getElementById('reason')
if (button) button.addEventListener('click', async () => {
  const why = reason ? reason.value.trim() : ''
  if (reason && !why) { status.textContent = 'Write why the element is accepted incomplete.'; return }
  button.disabled = true
  status.textContent = 'Running…'
  try {
    const response = await fetch('${DECISION_PATH}', { method: 'POST', headers: { 'Content-Type': 'application/json', '${DECISION_TOKEN_HEADER}': data.token }, body: JSON.stringify({ action: data.action, plan: data.plan, file: data.file, element: data.element, digest: data.digest, reason: why || undefined }), cache: 'no-store', redirect: 'error' })
    const body = await response.json().catch(() => ({}))
    status.textContent = body.message || ('HTTP ' + response.status)
    status.className = response.ok ? 'good' : 'warning'
  } catch (error) {
    status.textContent = 'The decision could not be sent: ' + (error && error.message ? error.message : 'failed')
    status.className = 'warning'
    button.disabled = false
  }
})
`
const CONFIRM_SCRIPT_HASH = `'sha256-${createHash('sha256').update(CONFIRM_SCRIPT).digest('base64')}'`

const STYLE = 'body{font:15px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;color:#1c1917;background:#fafaf9}@media (prefers-color-scheme:dark){body{color:#e7e5e4;background:#1c1917}}dl{display:grid;grid-template-columns:auto 1fr;gap:.25rem 1rem}dt{font-weight:600}code,pre{font-family:ui-monospace,monospace;word-break:break-all}pre{white-space:pre-wrap}textarea{width:100%;min-height:5rem;font:inherit}button{font:inherit;padding:.4rem 1rem;margin-top:1rem}.warning{color:#b45309}.good{color:#15803d}'

function page(title: string, body: string, data?: Record<string, unknown>): Response {
  // `<` escaped so no value in the block can close the element it sits in.
  const json = data === undefined ? '' : `<script type="application/json" id="decision">${JSON.stringify(data).replace(/</gu, '\\u003c')}</script><script>${CONFIRM_SCRIPT}</script>`
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body>${body}${json}</body></html>`
  return new Response(html, {
    headers: {
      ...BASE_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; script-src ${CONFIRM_SCRIPT_HASH}; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  })
}

const refusedPage = (message: string) => page('Decision refused', `<h1>Not decided here</h1><p class="warning">${escapeHtml(message)}</p><p>Nothing was run.</p>`)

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
  const rows = [
    ['Action', `plan:${decision}`],
    ['Plan', located.file],
    ['Title', located.plan.title],
    ...(element ? [['Element', element]] : []),
    ['Digest', located.digest],
  ]
  const body = [
    `<h1>${escapeHtml(VERB[decision])} ${escapeHtml(located.plan.title)}</h1>`,
    '<p>Confirming checks the command with a dry run and then runs it in this checkout. It is refused if the plan changes before then or the dry run would not go through.</p>',
    `<dl>${rows.map(([key, value]) => `<dt>${escapeHtml(key!)}</dt><dd><code>${escapeHtml(value!)}</code></dd>`).join('')}</dl>`,
    decision === 'waive' ? '<p><label for="reason">Why the element is accepted incomplete</label></p><textarea id="reason" maxlength="2000"></textarea>' : '',
    `<button id="confirm" type="button">Confirm plan:${escapeHtml(decision)}</button>`,
    '<p id="status" role="status"></p>',
  ].join('')
  return page(`Confirm plan:${decision}`, body, { token: ctx.token, action: decision, plan: slug, file: located.file, element, digest: located.digest })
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
    return answer(400, { error: { code: 'shape', message: 'The decision does not name an action, a plan and its digest.' } })
  }
  // One decision at a time: two clicks on the same plan would otherwise race past each other's re-read.
  const run = (ctx.queue ?? Promise.resolve()).then(() => (ctx.closing ? answer(503, { error: { code: 'closing', message: 'The decisions listener is stopping; nothing was run.' } }) : decideNow(ctx, parsed)))
  ctx.queue = run.catch(() => undefined)
  return run
}

async function decideNow(ctx: DecisionContext, decision: DecisionRequest): Promise<Response> {
  const { action, element } = decision
  const reason = decision.reason?.trim()
  const entry = (outcome: DecisionLogEntry['outcome'], file: string, message?: string): DecisionLogEntry => ({
    at: ctx.now().toISOString(), action, plan: file, ...(element ? { element } : {}), ...(reason ? { reason } : {}), digest: decision.digest, outcome, ...(message ? { message } : {}),
  })
  const finish = async (status: number, logged: DecisionLogEntry) => {
    const unlogged = await ctx.log(logged).then(() => undefined, (error: Error) => error.message)
    const message = logged.message ?? (logged.outcome === 'done' ? `plan:${action} ran.` : `plan:${action} did not run.`)
    return answer(status, { outcome: logged.outcome, message: unlogged ? `${message} The decisions log could not be written: ${unlogged}` : message })
  }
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
  const started = await ctx.log(entry('started', located.file)).then(() => undefined, (error: Error) => error.message)
  if (started) return answer(500, { outcome: 'refused', message: `The decisions log could not be written, so plan:${action} did not run: ${started}` })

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

/** Opens the listener on a loopback port the system picks, with a fresh token; callers check {@link decisionsOff} first. */
export function startDecisionsListener(options: { cwd: string; log: DecisionContext['log']; run?: ReadinessRunner; now?: () => Date; port?: number }): DecisionsListener {
  const token = randomBytes(32).toString('hex')
  const ctx: DecisionContext = { cwd: options.cwd, origin: '', token, run: options.run ?? runReadinessChild, log: options.log, now: options.now ?? (() => new Date()) }
  // The dry run and the command each run a child and can outlast Bun's 10 s default.
  const server = Bun.serve({ hostname: '127.0.0.1', port: options.port ?? 0, idleTimeout: 255, fetch: (request, served) => handleDecisionRequest(request, served, ctx) })
  ctx.origin = `http://127.0.0.1:${server.port}`
  return {
    origin: ctx.origin,
    stop: async () => {
      // No new request is taken; a decision already running finishes and logs before the stop returns.
      ctx.closing = true
      await server.stop(true)
      await ctx.queue
    },
  }
}
