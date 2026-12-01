import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'

import { createDevCenterHandler } from '../src/dev-center'
import { grantConfirmation } from '../src/dev-center-decision-page'
import { DECISION_TOKEN_HEADER, decisionsOff, handleDecisionRequest, mountedDecisions, type DecisionContext, type DecisionLogEntry, type DecisionsListener } from '../src/dev-center-decisions'
import { decisionConfirmUrl, isDecisionsOrigin } from '../src/dev-center-links'
import type { ChildRun } from '../src/dev-center-readiness'
import { locatePlan } from '../src/dev-center-review'
import { decisionsMismatch, DECISIONS_LOG_FILE, serveDevCenter } from '../src/dev-center-serve'
import { requireConfirmedPlan } from '../src/plan/beside'
import { planDigest, planHash } from '../src/plan/identity'
import { writePlanProposal } from '../src/plan/proposal'
import { PlanSchema } from '../src/plan/schema'
import { createTempRoot, writeWorkspaceFiles } from './helpers'
import { loadApprovedCommentsPlan, loadCommentsPlan } from './plan-fixture'

let root: string
const ORIGIN = 'http://127.0.0.1:4501'
const TOKEN = 'a'.repeat(64)
const NOW = () => new Date('2026-12-01T09:00:00.000Z')
const loopback = { requestIP: () => ({ address: '127.0.0.1' }) }

beforeAll(async () => {
  root = await createTempRoot('guren-dev-center-decisions-')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

interface Call { argv: string[]; env: NodeJS.ProcessEnv }

/** A runner whose dry run answers `dryRun`, and whose real run prints a report; every call is recorded. */
function runner(calls: Call[], dryRun: ChildRun = { exitCode: 0, stdout: '{\n  "dryRun": true\n}\n', stderr: '' }) {
  return async (argv: string[], _cwd: string, env: NodeJS.ProcessEnv): Promise<ChildRun> => {
    calls.push({ argv, env })
    return argv.includes('--dry-run') ? dryRun : { exitCode: 0, stdout: '{\n  "plan": { "hash": "abc" }\n}\n', stderr: '' }
  }
}

async function app(name: string, document: Record<string, unknown> = { ...loadCommentsPlan(), questions: [] }) {
  const cwd = join(root, name)
  await writeWorkspaceFiles(cwd, { 'package.json': '{}', 'comments.plan.json': JSON.stringify(document) })
  return cwd
}

function context(cwd: string, calls: Call[], logged: DecisionLogEntry[], dryRun?: ChildRun): DecisionContext {
  return { cwd, origin: ORIGIN, token: TOKEN, run: runner(calls, dryRun), gh: async () => ({ ok: false, stderr: 'no gh in this test' }), log: async (entry) => { logged.push(entry) }, now: NOW }
}

const digestOf = async (cwd: string) => (await locatePlan(cwd, 'comments')).digest

// What the person fills in on a confirmation; every other field is the target a grant binds.
const FILLED_IN = new Set(['reason', 'event', 'body', 'labels', 'assign', 'close', 'grant'])

/** `body` with a grant of its own target, as if its confirmation had been opened, unless it names one. */
function withGrant(ctx: DecisionContext, body: Record<string, unknown>): Record<string, unknown> {
  if ('grant' in body) return body
  const target = Object.fromEntries(Object.entries(body).filter(([key]) => !FILLED_IN.has(key)))
  return { ...body, grant: grantConfirmation(ctx, target).grant }
}

function decide(ctx: DecisionContext, body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return handleDecisionRequest(new Request(`${ORIGIN}/decide`, {
    method: 'POST',
    headers: { Host: '127.0.0.1:4501', Origin: ORIGIN, 'Content-Type': 'application/json', [DECISION_TOKEN_HEADER]: TOKEN, ...headers },
    body: JSON.stringify(withGrant(ctx, body)),
  }), loopback, ctx)
}

describe('decisionsOff (RFC 0040 §12)', () => {
  test('should open the listener only under GUREN_DECISIONS=1 and never under production', () => {
    expect(decisionsOff({})).toContain('GUREN_DECISIONS=1')
    expect(decisionsOff({ GUREN_DECISIONS: 'true' })).toContain('GUREN_DECISIONS=1')
    expect(decisionsOff({ GUREN_DECISIONS: '1', NODE_ENV: 'production' })).toContain('NODE_ENV=production')
    expect(decisionsOff({ GUREN_DECISIONS: '1' })).toBeUndefined()
  })
})

describe('the decisions listener', () => {
  test('should answer its own Host from a loopback peer on its two paths only', async () => {
    const ctx = context(await app('surface'), [], [])
    const get = (path: string, headers: Record<string, string>, peer = loopback) => handleDecisionRequest(new Request(`${ORIGIN}${path}`, { headers }), peer, ctx)

    expect((await get('/confirm?action=approve&plan=comments', { Host: 'localhost:4501' })).status).toBe(404)
    expect((await get('/confirm?action=approve&plan=comments', { Host: '127.0.0.1:4501' }, { requestIP: () => ({ address: '10.0.0.2' }) })).status).toBe(404)
    expect((await get('/_guren', { Host: '127.0.0.1:4501' })).status).toBe(404)
    expect((await get('/decide', { Host: '127.0.0.1:4501' })).status).toBe(404)
  })

  test('should serve a confirmation that holds the token and the digest, which nothing can frame or fetch', async () => {
    const cwd = await app('confirm')
    const calls: Call[] = []
    const response = await handleDecisionRequest(new Request(`${ORIGIN}/confirm?action=approve&plan=comments`, { headers: { Host: '127.0.0.1:4501' } }), loopback, context(cwd, calls, []))
    const html = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(response.headers.get('content-security-policy')).toMatch(/script-src 'sha256-[^']+';/u)
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin')
    expect(html).toContain(TOKEN)
    expect(html).toContain(await digestOf(cwd))
    // A navigation can cause this GET, so it starts no child: the dry run waits for the confirmed POST.
    expect(calls).toEqual([])
  })

  test('should not offer approval of a plan proposed in a pull request', async () => {
    const cwd = await app('confirm-proposed', loadApprovedCommentsPlan())
    const plan = PlanSchema.parse(loadApprovedCommentsPlan())
    await writePlanProposal(join(cwd, 'comments.plan.json'), { hash: planHash(plan), proposedAt: NOW().toISOString() })
    const proposed = await handleDecisionRequest(new Request(`${ORIGIN}/confirm?action=approve&plan=comments`, { headers: { Host: '127.0.0.1:4501' } }), loopback, context(cwd, [], []))
    expect(await proposed.text()).toContain('approve that pull request')
  })

  test('should refuse a decision without its exact Origin, its token or a JSON body, running nothing', async () => {
    const cwd = await app('refusals')
    const calls: Call[] = []
    const ctx = context(cwd, calls, [])
    const body = { action: 'approve', plan: 'comments', file: 'comments.plan.json', digest: await digestOf(cwd) }

    expect((await decide(ctx, body, { Origin: 'http://localhost:4000' })).status).toBe(403)
    expect((await decide(ctx, body, { Origin: 'http://127.0.0.1:4502' })).status).toBe(403)
    expect((await decide(ctx, body, { [DECISION_TOKEN_HEADER]: 'b'.repeat(64) })).status).toBe(403)
    expect((await decide(ctx, body, { 'Content-Type': 'text/plain' })).status).toBe(415)
    expect((await decide(ctx, { ...body, extra: true })).status).toBe(400)
    expect(calls).toEqual([])
  })

  test('should take a decision only with an unused grant its confirmation served for that exact target', async () => {
    const cwd = await app('grants')
    const calls: Call[] = []
    const ctx = context(cwd, calls, [])
    const digest = await digestOf(cwd)
    const target = { action: 'approve', plan: 'comments', file: 'comments.plan.json', digest }

    expect((await decide(ctx, { ...target, grant: '0'.repeat(32) })).status).toBe(403)
    const forClose = grantConfirmation(ctx, { ...target, action: 'close' }).grant
    expect((await decide(ctx, { ...target, grant: forClose })).status).toBe(403)
    const grant = grantConfirmation(ctx, target).grant
    expect((await decide(ctx, { ...target, grant })).status).toBe(200)
    expect((await decide(ctx, { ...target, grant })).status).toBe(403)
    expect(calls.filter((call) => !call.argv.includes('--dry-run'))).toHaveLength(1)
  })

  test('should run the command it builds after the dry run, without the dry-run flag, and log it', async () => {
    const cwd = await app('approve')
    const calls: Call[] = []
    const logged: DecisionLogEntry[] = []
    const previous = process.env.GUREN_PLAN_DRY_RUN
    process.env.GUREN_PLAN_DRY_RUN = '1'
    try {
      const response = await decide(context(cwd, calls, logged), { action: 'approve', plan: 'comments', file: 'comments.plan.json', digest: await digestOf(cwd) })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ outcome: 'done', message: 'plan:approve ran: approved abc.' })
    } finally {
      if (previous === undefined) delete process.env.GUREN_PLAN_DRY_RUN
      else process.env.GUREN_PLAN_DRY_RUN = previous
    }

    expect(calls.map((call) => call.argv)).toEqual([
      ['plan:approve', 'comments.plan.json', '--dry-run', '--json', '--app', cwd],
      ['plan:approve', 'comments.plan.json', '--json', '--app', cwd],
    ])
    expect(calls[0]!.env.GUREN_PLAN_DRY_RUN).toBe('1')
    expect(calls[1]!.env.GUREN_PLAN_DRY_RUN).toBeUndefined()
    expect(calls[1]!.env.GUREN_PLAN_EXPECT_DIGEST).toBe(await digestOf(cwd))
    const head = { at: NOW().toISOString(), action: 'approve' as const, target: 'comments.plan.json', digest: await digestOf(cwd) }
    expect(logged).toEqual([{ ...head, outcome: 'started' }, { ...head, outcome: 'done', message: 'plan:approve ran: approved abc.' }])
  })

  test('should refuse a plan that changed since its confirmation, and one the dry run refuses, running nothing', async () => {
    const cwd = await app('moved')
    const calls: Call[] = []
    const logged: DecisionLogEntry[] = []
    const moved = await decide(context(cwd, calls, logged), { action: 'approve', plan: 'comments', file: 'comments.plan.json', digest: '0'.repeat(64) })
    expect(moved.status).toBe(409)
    const elsewhere = await decide(context(cwd, calls, logged), { action: 'approve', plan: 'comments', file: 'docs/plans/comments/plan.json', digest: await digestOf(cwd) })
    expect(elsewhere.status).toBe(409)
    expect(calls).toEqual([])
    expect(logged.map((entry) => entry.outcome)).toEqual(['moved', 'moved'])

    const refusing = { exitCode: 1, stdout: '', stderr: ' ERROR  question q1 is unanswered' }
    const refused = await decide(context(cwd, calls, logged, refusing), { action: 'approve', plan: 'comments', file: 'comments.plan.json', digest: await digestOf(cwd) })
    expect(refused.status).toBe(409)
    expect((await refused.json()) as { message: string }).toMatchObject({ outcome: 'refused', message: 'The dry run would not go through: question q1 is unanswered' })
    expect(calls.filter((call) => !call.argv.includes('--dry-run'))).toEqual([])
  })

  test('should not run a decision whose start cannot be logged', async () => {
    const cwd = await app('unlogged')
    const calls: Call[] = []
    const ctx = { ...context(cwd, calls, []), log: async () => { throw new Error('disk full') } }
    const response = await decide(ctx, { action: 'approve', plan: 'comments', file: 'comments.plan.json', digest: await digestOf(cwd) })

    expect(response.status).toBe(500)
    expect(((await response.json()) as { message: string }).message).toContain('did not run: disk full')
    expect(calls.filter((call) => !call.argv.includes('--dry-run'))).toEqual([])
  })

  test('should pass a waiver\'s reason as one value and take only an element the plan declares', async () => {
    const cwd = await app('waive', loadApprovedCommentsPlan())
    const calls: Call[] = []
    const ctx = context(cwd, calls, [])
    const digest = await digestOf(cwd)

    expect((await decide(ctx, { action: 'waive', plan: 'comments', file: 'comments.plan.json', element: 'model.comment', digest })).status).toBe(400)
    expect((await decide(ctx, { action: 'waive', plan: 'comments', file: 'comments.plan.json', element: 'model.nothing', digest, reason: 'later' })).status).toBe(400)
    const response = await decide(ctx, { action: 'waive', plan: 'comments', file: 'comments.plan.json', element: 'model.comment', digest, reason: '--remove; rm -rf /' })
    expect(response.status).toBe(200)
    expect(calls.at(-1)!.argv).toEqual(['plan:waive', 'comments.plan.json', 'model.comment', '--reason=--remove; rm -rf /', '--json', '--app', cwd])
  })
})

describe('requireConfirmedPlan', () => {
  test('should refuse, inside the command, a plan read as anything but the confirmed one', async () => {
    const plan = PlanSchema.parse(loadApprovedCommentsPlan())
    const previous = process.env.GUREN_PLAN_EXPECT_DIGEST
    try {
      delete process.env.GUREN_PLAN_EXPECT_DIGEST
      expect(() => requireConfirmedPlan('comments.plan.json', plan)).not.toThrow()
      process.env.GUREN_PLAN_EXPECT_DIGEST = planDigest(plan)
      expect(() => requireConfirmedPlan('comments.plan.json', plan)).not.toThrow()
      process.env.GUREN_PLAN_EXPECT_DIGEST = '0'.repeat(64)
      expect(() => requireConfirmedPlan('comments.plan.json', plan)).toThrow('is not the plan that was confirmed')
    } finally {
      if (previous === undefined) delete process.env.GUREN_PLAN_EXPECT_DIGEST
      else process.env.GUREN_PLAN_EXPECT_DIGEST = previous
    }
  })
})

describe('the Dev Center and its decisions listener', () => {
  test('should say where the listener answers, and why not when it is closed', async () => {
    const off = createDevCenterHandler({ cwd: root, decisions: mountedDecisions({ cwd: root, log: async () => {}, env: {} }) })
    const offBody = await (await off.fetch(new Request('http://127.0.0.1/_guren/decisions.json'))).json() as { off: string }
    expect(offBody.off).toContain('GUREN_DECISIONS=1')

    const on = createDevCenterHandler({ cwd: root, decisions: () => ({ origin: ORIGIN }) })
    expect(await (await on.fetch(new Request('http://127.0.0.1/_guren/decisions.json'))).json()).toEqual({ schemaVersion: 1, origin: ORIGIN })
    expect(isDecisionsOrigin(ORIGIN)).toBe(true)
    expect(isDecisionsOrigin('http://localhost:4501')).toBe(false)
    expect(decisionConfirmUrl(ORIGIN, 'waive', 'comments', 'model.comment')).toBe(`${ORIGIN}/confirm?action=waive&plan=comments&element=model.comment`)
  })

  test('should open the listener with guren dev-center under GUREN_DECISIONS=1, publish it, and close it on stop', async () => {
    const cwd = await app('served')
    const result = await serveDevCenter({ cwd, env: { GUREN_DECISIONS: '1' } })
    if (!('serving' in result)) throw new Error('expected a new server')
    const { serving } = result
    try {
      const published = await (await fetch(`${serving.state.url}/decisions.json`)).json() as { origin?: string }
      expect(isDecisionsOrigin(published.origin)).toBe(true)
      expect((await fetch(`${published.origin}/nothing`)).status).toBe(404)
      await serving.stop()
      await expect(fetch(`${published.origin}/nothing`)).rejects.toThrow()
    } finally {
      await serving.stop()
    }
    expect(DECISIONS_LOG_FILE).toBe('.guren/dev-center/decisions.log')
  })

  test('should say how to restart a Dev Center started without the flag, which every later start reuses', async () => {
    const cwd = await app('served-without')
    const result = await serveDevCenter({ cwd, env: {} })
    if (!('serving' in result)) throw new Error('expected a new server')
    const { serving } = result
    try {
      expect(await decisionsMismatch(serving.state, {})).toBeUndefined()
      expect(await decisionsMismatch(serving.state, { GUREN_DECISIONS: '1' })).toContain('guren dev-center --stop')
      const again = await serveDevCenter({ cwd, env: { GUREN_DECISIONS: '1' } })
      expect('running' in again).toBe(true)
    } finally {
      await serving.stop()
    }
  })
})

describe('the decisions listener of a mounted Dev Center', () => {
  function fakeStart(events: string[], options: { failFirst?: boolean } = {}) {
    let calls = 0
    return (start: { unref?: boolean; active?: () => boolean }): DecisionsListener => {
      calls += 1
      if (options.failFirst && calls === 1) throw new Error('EMFILE')
      const origin = `http://127.0.0.1:${4600 + calls}`
      events.push(`start ${origin} unref=${start.unref} active=${start.active?.()}`)
      return { origin, stop: async () => { events.push(`stop ${origin}`) } }
    }
  }
  const on = { GUREN_DECISIONS: '1' }

  test('should open on the first read of its address, unreferenced, and answer the same one after', () => {
    const events: string[] = []
    const decisions = mountedDecisions({ cwd: join(root, 'mounted-on'), log: async () => {}, env: on, start: fakeStart(events) })
    expect(events).toEqual([])
    expect(decisions()).toEqual({ origin: 'http://127.0.0.1:4601' })
    expect(decisions()).toEqual({ origin: 'http://127.0.0.1:4601' })
    expect(events).toEqual(['start http://127.0.0.1:4601 unref=true active=true'])
  })

  test('should open nothing without the flag, under production, or while the application is not listening', () => {
    const events: string[] = []
    for (const env of [{}, { GUREN_DECISIONS: '1', NODE_ENV: 'production' }]) {
      expect('off' in mountedDecisions({ cwd: join(root, 'mounted-off'), log: async () => {}, env, start: fakeStart(events) })()).toBe(true)
    }
    const idle = mountedDecisions({ cwd: join(root, 'mounted-off'), log: async () => {}, env: on, active: () => false, start: fakeStart(events) })()
    expect(idle).toEqual({ off: 'The application is not listening, so no decisions listener is open; run the command in your terminal.' })
    expect(events).toEqual([])
  })

  test('should close the listener once the application stops listening, and refuse its requests from then on', () => {
    const events: string[] = []
    let listening = true
    let active: (() => boolean) | undefined
    const start = fakeStart(events)
    const decisions = mountedDecisions({ cwd: join(root, 'mounted-stop'), log: async () => {}, env: on, active: () => listening, start: (options) => { active = options.active; return start(options) } })
    expect(decisions()).toEqual({ origin: 'http://127.0.0.1:4601' })
    listening = false
    expect(active?.()).toBe(false)
    expect('off' in decisions()).toBe(true)
    expect(events).toEqual(['start http://127.0.0.1:4601 unref=true active=true', 'stop http://127.0.0.1:4601'])
  })

  test('should give the checkout to a reloaded handler, closing the old listener and refusing the old handler', () => {
    const events: string[] = []
    const cwd = join(root, 'mounted-reload')
    const start = fakeStart(events)
    const first = mountedDecisions({ cwd, log: async () => {}, env: on, start })
    expect(first()).toEqual({ origin: 'http://127.0.0.1:4601' })
    const reloaded = mountedDecisions({ cwd: `${cwd}/.`, log: async () => {}, env: on, start })
    expect(first()).toEqual({ off: 'A newer Dev Center replaced this one; reload the page.' })
    expect(reloaded()).toEqual({ origin: 'http://127.0.0.1:4602' })
    expect(events).toEqual(['start http://127.0.0.1:4601 unref=true active=true', 'stop http://127.0.0.1:4601', 'start http://127.0.0.1:4602 unref=true active=true'])
  })

  test('should say why when the listener cannot open, and try again on the next read', () => {
    const events: string[] = []
    const decisions = mountedDecisions({ cwd: join(root, 'mounted-failed'), log: async () => {}, env: on, start: fakeStart(events, { failFirst: true }) })
    expect(decisions()).toEqual({ off: 'The decisions listener could not open (EMFILE); run the command in your terminal.' })
    expect(decisions()).toEqual({ origin: 'http://127.0.0.1:4602' })
  })

  test('should open a real listener through the default handler, serve its confirmation, and close it once inactive', async () => {
    const cwd = await app('mounted-real')
    const previous = process.env.GUREN_DECISIONS
    process.env.GUREN_DECISIONS = '1'
    let listening = true
    try {
      const handler = createDevCenterHandler({ cwd, active: () => listening })
      const published = await (await handler.fetch(new Request('http://127.0.0.1/_guren/decisions.json'))).json() as { origin?: string }
      expect(isDecisionsOrigin(published.origin)).toBe(true)
      const confirmation = await fetch(decisionConfirmUrl(published.origin!, 'approve', 'comments'))
      expect(confirmation.status).toBe(200)
      expect(await confirmation.text()).toContain('comments.plan.json')
      const rebound = await (await handler.fetch(new Request('http://attacker.example/_guren/decisions.json'))).json() as { off?: string }
      expect(rebound.off).toContain('loopback host name')
      listening = false
      expect((await fetch(`${published.origin}/confirm`)).status).toBe(404)
      await Bun.sleep(50)
      await expect(fetch(`${published.origin}/confirm`)).rejects.toThrow()
    } finally {
      if (previous === undefined) delete process.env.GUREN_DECISIONS
      else process.env.GUREN_DECISIONS = previous
      listening = false
    }
  })
})
