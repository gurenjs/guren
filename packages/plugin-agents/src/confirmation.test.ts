process.env.APP_KEY = 'base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='

import { Database } from 'bun:sqlite'
import { describe, test, expect } from 'bun:test'
import { z } from 'zod'
import {
  createApp,
  deriveAgentTools,
  type AgentApprovalMatch,
  type AgentApprovalRequest,
  type AgentApprovalStore,
  type Router,
} from '@guren/core'

import { freezeAgentRegistrations, type AgentRuntime } from './latch'
import { PendingCallLedger, type LedgerSql, type LedgerSqlValue } from './ledger'
import { agentsPlugin } from './plugin'
import { createAgentToolClient } from './tool-client'

/**
 * Deferred confirmation on the durable surface (RFC 0043 §2.4): a `confirm` tool's
 * call parks as a confirmation, its status is read from the confirmation store,
 * and the ledger keeps which store each row belongs to.
 */
class MemoryStore implements AgentApprovalStore {
  readonly records: AgentApprovalRequest[] = []

  async create(request: AgentApprovalRequest): Promise<void> {
    this.records.push(request)
  }

  async find(id: string): Promise<AgentApprovalRequest | null> {
    return this.records.find((record) => record.id === id) ?? null
  }

  async findMatch(match: AgentApprovalMatch): Promise<AgentApprovalRequest | null> {
    const matched = this.records.filter(
      (record) =>
        record.tool === match.tool
        && record.fingerprint === match.fingerprint
        && record.principalKey === match.principalKey
        && record.consumedAt === undefined,
    )
    return matched[matched.length - 1] ?? null
  }

  async consume(id: string): Promise<boolean> {
    const record = this.records.find((candidate) => candidate.id === id)
    if (!record || record.consumedAt !== undefined) return false
    record.consumedAt = new Date().toISOString()
    return true
  }
}

let cancelled: number[] = []

function registerRoutes(router: Router): void {
  router
    .post('/orders/:id/cancel', { params: z.object({ id: z.coerce.number() }) }, ({ params }) => {
      cancelled.push(params.id)
      return Response.json({ cancelled: params.id })
    })
    .name('orders.cancel')
    .agent({ description: 'Cancel an order', confirm: true })
}

async function runtimeWith(confirmations?: MemoryStore): Promise<AgentRuntime> {
  const app = createApp({ routes: registerRoutes })
  await app.boot()
  return {
    app,
    tools: deriveAgentTools(app.router.definitions()).tools,
    registrations: freezeAgentRegistrations(new Map([
      ['Clerk', { name: 'clerk', abilities: ['tool:orders.cancel'] }],
    ])),
    ...(confirmations ? { confirmations: { store: confirmations, notify: () => {} } } : {}),
  }
}

describe('a durable agent calling a confirm tool', () => {
  test('should park the call as a confirmation the user answers, and run it once they confirm', async () => {
    cancelled = []
    const confirmations = new MemoryStore()
    const client = createAgentToolClient({ runtime: await runtimeWith(confirmations), agentName: 'clerk', instanceId: 'a' })

    const parked = await client.call('orders.cancel', { id: 5 })

    expect(parked.pending).toBe(true)
    if (!parked.pending) return
    expect(parked.kind).toBe('confirmation')
    expect(confirmations.records[0]!.kind).toBe('confirmation')
    expect(cancelled).toEqual([])

    const waiting = await client.status(parked.requestId, 'confirmation')
    expect(waiting.found && waiting.report.status).toBe('pending')

    confirmations.records[0]!.status = 'approved'
    const ran = await client.call('orders.cancel', { id: 5 })

    expect(ran.ok).toBe(true)
    expect(cancelled).toEqual([5])
  })

  test('should look a confirmation up in the confirmation store only', async () => {
    const confirmations = new MemoryStore()
    const client = createAgentToolClient({ runtime: await runtimeWith(confirmations), agentName: 'clerk', instanceId: 'a' })
    const parked = await client.call('orders.cancel', { id: 6 })
    if (!parked.pending) throw new Error('the fixture tool did not park')

    const asApproval = await client.status(parked.requestId)

    expect(asApproval.unavailable).toBe(true)
  })

  test('should refuse the call, naming what to configure, without a confirmation store', async () => {
    const client = createAgentToolClient({ runtime: await runtimeWith(), agentName: 'clerk', instanceId: 'a' })

    const result = await client.call('orders.cancel', { id: 7 })

    expect(result.denied).toBe(true)
    if (!result.denied) return
    expect(result.reason).toBe('confirmation')
    expect(result.message).toContain('confirmations: { store, notify } in config/agents.ts')
  })
})

describe('agentsPlugin({ confirmations })', () => {
  test('should refuse to boot with the approval store as the confirmation store', async () => {
    const store = new MemoryStore()
    const app = createApp({
      routes: registerRoutes,
      providers: [
        agentsPlugin({
          agents: {},
          approvals: { store, notify: () => {} },
          confirmations: { store, notify: () => {} },
        }),
      ],
    })

    await expect(app.boot()).rejects.toThrow('The confirmation store is the approval store')
  })
})

describe('PendingCallLedger kind', () => {
  const cipher = { encrypt: (text: string) => text, decrypt: (text: string) => text }
  const sqlOver = (db: Database): LedgerSql => (strings, ...values) =>
    db.query(strings.join('?')).all(...(values as Array<string | number | null>)) as Array<Record<string, LedgerSqlValue>>

  test('should read a row an earlier release wrote, with no kind column, as an approval', () => {
    const db = new Database(':memory:')
    db.run(`CREATE TABLE guren_pending_tool_calls (
      request_id TEXT PRIMARY KEY,
      tool TEXT NOT NULL,
      args TEXT NOT NULL,
      requested_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      checks INTEGER NOT NULL DEFAULT 0
    )`)
    db.run(`INSERT INTO guren_pending_tool_calls VALUES ('old', 'posts.destroy', '{"id":1}', '2026-11-29T00:00:00.000Z', '2026-11-29T01:00:00.000Z', 0)`)
    const ledger = new PendingCallLedger(sqlOver(db), cipher)

    ledger.record({
      requestId: 'new',
      kind: 'confirmation',
      tool: 'orders.cancel',
      args: { id: 5 },
      requestedAt: '2026-11-29T00:01:00.000Z',
      expiresAt: '2026-11-29T01:01:00.000Z',
    })

    expect(ledger.all().map((call) => [call.requestId, call.kind])).toEqual([
      ['old', 'approval'],
      ['new', 'confirmation'],
    ])
  })
})
