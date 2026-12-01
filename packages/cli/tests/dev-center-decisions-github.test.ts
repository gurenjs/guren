import { describe, expect, test } from 'bun:test'

import { grantConfirmation } from '../src/dev-center-decision-page'
import { DECISION_TOKEN_HEADER, handleDecisionRequest, type DecisionContext, type DecisionLogEntry } from '../src/dev-center-decisions'
import { issueTriageConfirmUrl, pullReviewConfirmUrl } from '../src/dev-center-links'
import type { GhResult } from '../src/github-cli'

const ORIGIN = 'http://127.0.0.1:4601'
const TOKEN = 'c'.repeat(64)
const HEAD = 'a'.repeat(40)
const NEWER = 'b'.repeat(40)
const NOW = () => new Date('2026-12-01T09:00:00.000Z')
const loopback = { requestIP: () => ({ address: '127.0.0.1' }) }

interface Remote {
  pull?: { title: string; author: string; head: string; state: string; merged: boolean }
  issue?: { title: string; state: string; stateReason: string | null; labels: string[]; assignees: string[]; isPull: boolean }
  /** What the issue reads after a close; closed with the asked reason when absent. */
  closedAs?: { state: string; stateReason: string | null }
  /** Fails every write. */
  refuseWrites?: boolean
  repository?: string
}

/** `gh` answering the reads as `--jq` would print them, recording every call. */
function fakeGh(remote: Remote, calls: string[][]) {
  const ok = (value: unknown): GhResult => ({ ok: true, stdout: `${JSON.stringify(value)}\n` })
  return async (args: readonly string[]): Promise<GhResult> => {
    calls.push([...args])
    if (args[0] === 'repo') return { ok: true, stdout: `https://github.com/${remote.repository ?? 'acme/app'} ${remote.repository ?? 'acme/app'} main\n` }
    if (args.includes('--method') || args[0] === 'issue') {
      if (remote.refuseWrites) return { ok: false, stderr: 'HTTP 422: Can not approve your own pull request\nmore' }
      if (args[1] === 'close' && remote.issue) remote.issue = { ...remote.issue, ...(remote.closedAs ?? { state: 'closed', stateReason: args.at(-1) === '--reason=not planned' ? 'not_planned' : 'completed' }) }
      return { ok: true, stdout: '' }
    }
    const path = args.at(-1) ?? ''
    if (/\/pulls\/\d+$/u.test(path)) return remote.pull ? ok(remote.pull) : { ok: false, stderr: 'HTTP 404' }
    if (/\/issues\/\d+$/u.test(path)) return remote.issue ? ok(remote.issue) : { ok: false, stderr: 'HTTP 404' }
    return { ok: false, stderr: `unexpected: ${args.join(' ')}` }
  }
}

function context(remote: Remote, calls: string[][], logged: DecisionLogEntry[]): DecisionContext {
  return { cwd: '/app', origin: ORIGIN, token: TOKEN, run: async () => ({ exitCode: 1, stdout: '', stderr: 'no runner' }), gh: fakeGh(remote, calls), log: async (entry) => { logged.push(entry) }, now: NOW }
}

const open = (ctx: DecisionContext, url: string) => handleDecisionRequest(new Request(url, { headers: { Host: '127.0.0.1:4601' } }), loopback, ctx)

// What the person fills in on a confirmation; every other field is the target a grant binds.
const FILLED_IN = new Set(['reason', 'event', 'body', 'labels', 'assign', 'close', 'grant'])

/** `body` with a grant of its own target, as if its confirmation had been opened, unless it names one. */
function withGrant(ctx: DecisionContext, body: Record<string, unknown>): Record<string, unknown> {
  if ('grant' in body) return body
  const target = Object.fromEntries(Object.entries(body).filter(([key]) => !FILLED_IN.has(key)))
  return { ...body, grant: grantConfirmation(ctx, target).grant }
}

function decide(ctx: DecisionContext, body: Record<string, unknown>) {
  return handleDecisionRequest(new Request(`${ORIGIN}/decide`, {
    method: 'POST',
    headers: { Host: '127.0.0.1:4601', Origin: ORIGIN, 'Content-Type': 'application/json', [DECISION_TOKEN_HEADER]: TOKEN },
    body: JSON.stringify(withGrant(ctx, body)),
  }), loopback, ctx)
}

const writes = (calls: string[][]) => calls.filter((call) => call.includes('--method') || call[0] === 'issue')
const PULL = { title: 'Add comments', author: 'agent', head: HEAD, state: 'open', merged: false }
const ISSUE = { title: 'Comments break on mobile', state: 'open', stateReason: null, labels: [], assignees: [], isPull: false }

describe('reviewing a pull request from the decisions listener (RFC 0040 §12)', () => {
  test('should confirm the head the review will be bound to, and refuse a closed pull request', async () => {
    const page = await open(context({ pull: PULL }, [], []), pullReviewConfirmUrl(ORIGIN, 12))
    const html = await page.text()
    expect(html).toContain(HEAD)
    expect(html).toContain(TOKEN)
    expect(html).toContain('github.com/acme/app')

    const merged = await open(context({ pull: { ...PULL, state: 'closed', merged: true } }, [], []), pullReviewConfirmUrl(ORIGIN, 12))
    const mergedHtml = await merged.text()
    expect(mergedHtml).toContain('is merged')
    expect(mergedHtml).not.toContain(TOKEN)

    const moved = await open(context({ pull: { ...PULL, head: NEWER } }, [], []), pullReviewConfirmUrl(ORIGIN, 12, HEAD))
    const movedHtml = await moved.text()
    expect(movedHtml).toContain('gained a commit since the change page read its evidence')
    expect(movedHtml).not.toContain(TOKEN)
  })

  test('should post the review bound to the confirmed head, the text as one value, and log it', async () => {
    const calls: string[][] = []
    const logged: DecisionLogEntry[] = []
    const text = 'event=APPROVE\n@/etc/passwd -f body=x'
    const response = await decide(context({ pull: PULL }, calls, logged), { action: 'pr-review', repository: 'github.com/acme/app', pull: 12, head: HEAD, event: 'request-changes', body: text })

    expect(response.status).toBe(200)
    expect(writes(calls)).toEqual([['api', '--hostname', 'github.com', '--method', 'POST', 'repos/acme/app/pulls/12/reviews', '-f', `commit_id=${HEAD}`, '-f', 'event=REQUEST_CHANGES', '-f', `body=${text}`]])
    expect(logged.map((entry) => [entry.outcome, entry.target, entry.head, entry.detail])).toEqual([
      ['started', 'github.com/acme/app#12', HEAD, 'request-changes'],
      ['done', 'github.com/acme/app#12', HEAD, 'request-changes'],
    ])
  })

  test('should refuse a pull request that gained a commit or closed, another repository, and changes requested with no text', async () => {
    const calls: string[][] = []
    const logged: DecisionLogEntry[] = []
    const base = { action: 'pr-review', repository: 'github.com/acme/app', pull: 12, head: HEAD, event: 'approve' }

    expect((await decide(context({ pull: { ...PULL, head: NEWER } }, calls, logged), base)).status).toBe(409)
    expect((await decide(context({ pull: { ...PULL, state: 'closed' } }, calls, logged), base)).status).toBe(409)
    expect((await decide(context({ pull: PULL, repository: 'acme/fork' }, calls, logged), base)).status).toBe(409)
    expect((await decide(context({ pull: PULL }, calls, logged), { ...base, event: 'request-changes', body: '  ' })).status).toBe(400)
    expect(writes(calls)).toEqual([])
    expect(logged.map((entry) => entry.outcome)).toEqual(['started', 'moved', 'started', 'moved', 'refused'])
  })

  test('should report what gh refused, on its first line', async () => {
    const response = await decide(context({ pull: PULL, refuseWrites: true }, [], []), { action: 'pr-review', repository: 'github.com/acme/app', pull: 12, head: HEAD, event: 'approve' })

    expect(response.status).toBe(502)
    expect(((await response.json()) as { message: string }).message).toBe('gh refused the review: HTTP 422: Can not approve your own pull request')
  })
})

describe('triaging an issue from the decisions listener', () => {
  test('should confirm an open issue and refuse a pull request or a closed issue', async () => {
    expect(await (await open(context({ issue: ISSUE }, [], []), issueTriageConfirmUrl(ORIGIN, 5))).text()).toContain('Triage #5')
    expect(await (await open(context({ issue: { ...ISSUE, isPull: true } }, [], []), issueTriageConfirmUrl(ORIGIN, 5))).text()).toContain('is a pull request')
    expect(await (await open(context({ issue: { ...ISSUE, state: 'closed' } }, [], []), issueTriageConfirmUrl(ORIGIN, 5))).text()).toContain('is closed')
  })

  test('should add labels, assign the person and close it, each value inside its flag', async () => {
    const calls: string[][] = []
    const response = await decide(context({ issue: { ...ISSUE } }, calls, []), { action: 'issue-triage', repository: 'github.com/acme/app', issue: 5, labels: ['bug', '--remove-label=x', 'needs "review"', 'bug'], assign: true, close: 'not planned' })

    expect(response.status).toBe(200)
    expect(writes(calls)).toEqual([
      ['issue', 'edit', '5', '--repo', 'github.com/acme/app', '--add-label="bug","--remove-label=x","needs ""review"""', '--add-assignee=@me'],
      ['issue', 'close', '5', '--repo', 'github.com/acme/app', '--reason=not planned'],
    ])
  })

  test('should report a close GitHub applied with another reason, which gh reports as success', async () => {
    const response = await decide(context({ issue: { ...ISSUE }, closedAs: { state: 'closed', stateReason: 'completed' } }, [], []), { action: 'issue-triage', repository: 'github.com/acme/app', issue: 5, labels: [], assign: false, close: 'not planned' })

    expect(response.status).toBe(409)
    expect(((await response.json()) as { message: string }).message).toBe('Issue #5 reads closed as completed after the close, not closed as not planned.')
  })

  test('should refuse a triage that changes nothing, a label holding a comma, and an issue closed since', async () => {
    const calls: string[][] = []
    const base = { action: 'issue-triage', repository: 'github.com/acme/app', issue: 5, labels: [], assign: false }

    expect((await decide(context({ issue: ISSUE }, calls, []), base)).status).toBe(400)
    expect((await decide(context({ issue: ISSUE }, calls, []), { ...base, labels: ['a,b'] })).status).toBe(400)
    expect((await decide(context({ issue: { ...ISSUE, state: 'closed' } }, calls, []), { ...base, assign: true })).status).toBe(409)
    expect(writes(calls)).toEqual([])
  })
})
