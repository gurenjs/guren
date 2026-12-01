/**
 * What every decision of the listener shares (RFC 0040 §12): the context a request is judged in, the log entry, the
 * confirmation document (one static script, admitted by its hash) and the JSON answer. `dev-center-decisions.ts`
 * takes the plan decisions and `dev-center-decisions-github.ts` the pull request and issue ones.
 */
import { createHash, randomBytes } from 'node:crypto'

import type { ReadinessRunner } from './dev-center-readiness'
import { escapeHtml } from './docs-render'
import type { GhRunner } from './github-cli'
import { canonicalJson } from './plan/identity'

export const DECISION_TOKEN_HEADER = 'x-guren-decision-token'
export const DECISION_PATH = '/decide'

export type DecisionAction = 'approve' | 'close' | 'waive' | 'pr-review' | 'issue-triage'

export interface DecisionLogEntry {
  at: string
  action: DecisionAction
  /** A plan file from the application root, or `<host>/<owner>/<repo>#<number>`. */
  target: string
  element?: string
  /** A waiver's reason or a review's text, as the person wrote it. */
  reason?: string
  /** The plan digest the person confirmed. */
  digest?: string
  /** The pull request head the person confirmed. */
  head?: string
  /** What a review or a triage did: the event, the labels, the assignment, the close. */
  detail?: string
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
  /** The person's `gh`, which the pull request and issue decisions read and write through. */
  gh: GhRunner
  log: (entry: DecisionLogEntry) => Promise<void>
  now: () => Date
  /** The decision running or waiting, so a stop waits for it; one at a time per listener. */
  queue?: Promise<unknown>
  /** Set by a stop: a decision that has not started is refused. */
  closing?: boolean
  /** The confirmations this listener served, by grant id: a decision names one and must carry its target unchanged. */
  grants?: Map<string, { target: string; expires: number }>
}

const GRANT_TTL_MS = 15 * 60_000
const GRANT_LIMIT = 200
export const GRANT = /^[0-9a-f]{32}$/u

/**
 * Records what a confirmation binds (`target`: the action and its target, never what the person fills in) and returns
 * it with the grant id the click sends back, so a token alone cannot aim a decision at a target nobody confirmed.
 */
export function grantConfirmation(ctx: DecisionContext, target: Record<string, unknown>): Record<string, unknown> {
  const grants = (ctx.grants ??= new Map())
  const now = ctx.now().getTime()
  for (const [id, grant] of grants) if (grant.expires <= now || grants.size >= GRANT_LIMIT) grants.delete(id)
  const id = randomBytes(16).toString('hex')
  grants.set(id, { target: canonicalJson(target), expires: now + GRANT_TTL_MS })
  return { ...target, grant: id }
}

/** Takes the grant a decision names, once, when it binds exactly `target`; `false` for none, one expired or another target. */
export function takeGrant(ctx: DecisionContext, id: string, target: Record<string, unknown>): boolean {
  const grant = ctx.grants?.get(id)
  if (!grant) return false
  ctx.grants!.delete(id)
  return grant.expires > ctx.now().getTime() && grant.target === canonicalJson(target)
}

export const BASE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin' }

export const answer = (status: number, body: Record<string, unknown>) => Response.json({ schemaVersion: 1, ...body }, { status, headers: BASE_HEADERS })

/** Appends `entry`, then answers with its outcome; a log that would not take it is named in the answer. */
export async function finishDecision(ctx: DecisionContext, status: number, entry: DecisionLogEntry, fallback: string): Promise<Response> {
  const unlogged = await ctx.log(entry).then(() => undefined, (error: Error) => error.message)
  const message = entry.message ?? fallback
  return answer(status, { outcome: entry.outcome, message: unlogged ? `${message} The decisions log could not be written: ${unlogged}` : message })
}

/** Logs the start of a decision; an answer when it could not, since a decision with no record of its start is not taken. */
export async function logDecisionStart(ctx: DecisionContext, entry: DecisionLogEntry, what: string): Promise<Response | undefined> {
  const failed = await ctx.log(entry).then(() => undefined, (error: Error) => error.message)
  return failed ? answer(500, { outcome: 'refused', message: `The decisions log could not be written, so ${what} did not run: ${failed}` }) : undefined
}

// Static, so its hash is the only script the confirmation's CSP admits; what it sends is the JSON block's payload
// with the fields the person filled in, which the server validates again.
const CONFIRM_SCRIPT = `
const data = JSON.parse(document.getElementById('decision').textContent)
const button = document.getElementById('confirm')
const status = document.getElementById('status')
const value = (id) => { const field = document.getElementById(id); return field ? field.value.trim() : '' }
const refuse = (message) => { status.textContent = message; status.className = 'warning' }
if (button) button.addEventListener('click', async () => {
  const payload = Object.assign({}, data.payload)
  if (payload.action === 'waive') {
    payload.reason = value('reason')
    if (!payload.reason) return refuse('Write why the element is accepted incomplete.')
  }
  if (payload.action === 'pr-review') {
    const picked = document.querySelector('input[name="event"]:checked')
    payload.event = picked ? picked.value : ''
    payload.body = value('body')
    if (!payload.event) return refuse('Choose to approve or to request changes.')
    if (payload.event === 'request-changes' && !payload.body) return refuse('Write what has to change.')
  }
  if (payload.action === 'issue-triage') {
    payload.labels = value('labels').split(',').map((label) => label.trim()).filter((label) => label.length > 0)
    const assign = document.getElementById('assign')
    payload.assign = Boolean(assign && assign.checked)
    const close = value('close')
    if (close) payload.close = close
    if (!payload.labels.length && !payload.assign && !payload.close) return refuse('Add a label, assign it, or close it.')
  }
  button.disabled = true
  status.textContent = 'Running…'
  status.className = ''
  try {
    const response = await fetch('${DECISION_PATH}', { method: 'POST', headers: { 'Content-Type': 'application/json', '${DECISION_TOKEN_HEADER}': data.token }, body: JSON.stringify(payload), cache: 'no-store', redirect: 'error' })
    const body = await response.json().catch(() => ({}))
    status.textContent = body.message || (body.error && body.error.message) || ('HTTP ' + response.status)
    status.className = response.ok ? 'good' : 'warning'
  } catch (error) {
    refuse('The decision could not be sent: ' + (error && error.message ? error.message : 'failed'))
    button.disabled = false
  }
})
`
const CONFIRM_SCRIPT_HASH = `'sha256-${createHash('sha256').update(CONFIRM_SCRIPT).digest('base64')}'`

const STYLE = 'body{font:15px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem;color:#1c1917;background:#fafaf9}@media (prefers-color-scheme:dark){body{color:#e7e5e4;background:#1c1917}}dl{display:grid;grid-template-columns:auto 1fr;gap:.25rem 1rem}dt{font-weight:600}code,pre{font-family:ui-monospace,monospace;word-break:break-all}pre{white-space:pre-wrap}textarea,input[type=text],select{width:100%;font:inherit;box-sizing:border-box}textarea{min-height:5rem}fieldset{border:0;padding:0;margin:1rem 0 0}button{font:inherit;padding:.4rem 1rem;margin-top:1rem}.warning{color:#b45309}.good{color:#15803d}'

/** A confirmation: `payload` is what the click sends, beside the token, both in a JSON block the script reads. */
export function decisionPage(title: string, body: string, data?: { token: string; payload: Record<string, unknown> }): Response {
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

export const refusedPage = (message: string) => decisionPage('Decision refused', `<h1>Not decided here</h1><p class="warning">${escapeHtml(message)}</p><p>Nothing was run.</p>`)

/** The `<dl>` of what a confirmation binds, every value escaped. */
export function decisionRows(rows: ReadonlyArray<readonly [string, string]>): string {
  return `<dl>${rows.map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd><code>${escapeHtml(value)}</code></dd>`).join('')}</dl>`
}
