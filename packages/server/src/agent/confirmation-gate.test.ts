import { describe, test, expect } from 'bun:test'

import {
  agentApprovalFingerprints,
  agentConfirmationAnswerableBy,
  agentConfirmationFingerprints,
  type AgentApprovalKeys,
  type AgentApprovalMatch,
  type AgentApprovalRequest,
  type AgentApprovalStore,
} from './approval'
import { deriveAgentTools, type DerivedAgentTool } from './derive'
import { gateApproval, gateConfirmation, type ApprovalGateContext } from './gate'
import { createAgentApprovalContext, createAgentConfirmationContext } from './pipeline'
import { Router } from '../mvc/Router'

const NOW = new Date('2026-11-29T12:00:00.000Z')
const UNKEYED: AgentApprovalKeys = { previous: [] }
const USER = { kind: 'user' as const, id: 7 }

/** Its own store, so the shared fixtures of `gate.test.ts` stay as they are. */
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
    record.consumedAt = NOW.toISOString()
    return true
  }
}

function confirmTool(): DerivedAgentTool {
  const router = new Router()
  router.post('/orders/:id/cancel', () => new Response('ok')).name('orders.cancel').agent({ confirm: true })
  return deriveAgentTools(router.definitions()).tools[0]!
}

function context(store: AgentApprovalStore, notified: AgentApprovalRequest[] = []): ApprovalGateContext {
  return {
    store,
    principal: USER,
    keys: UNKEYED,
    now: () => NOW,
    redact: (args) => args,
    notify: (request) => {
      notified.push(request)
    },
  }
}

describe('gateConfirmation', () => {
  test('should file one pending record, notify once, and name no approval tool to poll', async () => {
    const store = new MemoryStore()
    const notified: AgentApprovalRequest[] = []

    const first = await gateConfirmation(confirmTool(), { id: 5 }, context(store, notified))
    const second = await gateConfirmation(confirmTool(), { id: 5 }, context(store, notified))

    expect(first.allowed).toBe(false)
    if (first.allowed) return
    expect(first.reason).toBe('confirmation')
    expect(first.body?.status).toBe('pending')
    expect(first.body?.pollWith).toBeUndefined()
    expect(first.message).toContain('the user has been notified')
    expect(second.allowed).toBe(false)
    expect(store.records).toHaveLength(1)
    expect(notified).toHaveLength(1)
  })

  test('should let a call through once the user confirmed it, and only once', async () => {
    const store = new MemoryStore()
    await gateConfirmation(confirmTool(), { id: 5 }, context(store))
    store.records[0]!.status = 'approved'

    const confirmed = await gateConfirmation(confirmTool(), { id: 5 }, context(store))
    const again = await gateConfirmation(confirmTool(), { id: 5 }, context(store))

    expect(confirmed.allowed).toBe(true)
    expect(again.allowed).toBe(false)
    expect(store.records).toHaveLength(2)
  })

  test('should report a declined call as declined, without filing another record', async () => {
    const store = new MemoryStore()
    await gateConfirmation(confirmTool(), { id: 5 }, context(store))
    store.records[0]!.status = 'rejected'

    const verdict = await gateConfirmation(confirmTool(), { id: 5 }, context(store))

    expect(verdict.allowed).toBe(false)
    if (verdict.allowed) return
    expect(verdict.body?.status).toBe('rejected')
    expect(verdict.message).toContain('the user declined this exact call')
    expect(store.records).toHaveLength(1)
  })

  test('should refuse a call with no identified caller and record nothing', async () => {
    const store = new MemoryStore()

    const verdict = await gateConfirmation(confirmTool(), { id: 5 }, { ...context(store), principal: null })

    expect(verdict.allowed).toBe(false)
    if (verdict.allowed) return
    expect(verdict.reason).toBe('confirmation')
    expect(store.records).toEqual([])
  })
})

describe('confirmations and approvals stay apart', () => {
  test('should give the same arguments a different fingerprint for each kind, with no APP_KEY', async () => {
    const [approval] = await agentApprovalFingerprints({ id: 5 }, UNKEYED)
    const [confirmation] = await agentConfirmationFingerprints({ id: 5 }, UNKEYED)

    expect(confirmation).not.toBe(approval)
  })

  test('should never let a confirmed record pass the approval gate, even in one table', async () => {
    const store = new MemoryStore()
    await gateConfirmation(confirmTool(), { id: 5 }, context(store))
    store.records[0]!.status = 'approved'

    const verdict = await gateApproval(confirmTool(), { id: 5 }, context(store))

    expect(verdict.allowed).toBe(false)
    expect(store.records[0]!.consumedAt).toBeUndefined()
  })

  test('should refuse the approval store as the confirmation store', () => {
    const store = new MemoryStore()
    const config = { store, notify: () => {} }
    const approvals = createAgentApprovalContext(config, USER)

    expect(() => createAgentConfirmationContext(config, USER, { approvals })).toThrow(
      'The confirmation store is the approval store',
    )
    expect(createAgentConfirmationContext({ store: new MemoryStore(), notify: () => {} }, USER, { approvals })).toBeDefined()
  })
})

describe('agentConfirmationAnswerableBy', () => {
  test('should let only the principal the record was asked of answer it', async () => {
    const store = new MemoryStore()
    await gateConfirmation(confirmTool(), { id: 5 }, context(store))
    const record = store.records[0]!

    expect(agentConfirmationAnswerableBy(record, USER)).toBe(true)
    expect(agentConfirmationAnswerableBy(record, { kind: 'user', id: 8 })).toBe(false)
    expect(agentConfirmationAnswerableBy(record, { kind: 'user', id: '7' })).toBe(false)
    expect(agentConfirmationAnswerableBy(record, null)).toBe(false)
  })
})
