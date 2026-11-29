process.env.APP_KEY = 'base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='

import { describe, test, expect } from 'bun:test'
import { z } from 'zod'

import type { AgentApprovalMatch, AgentApprovalRequest, AgentApprovalStore } from '../../src/agent/approval'
import { deriveAgentTools } from '../../src/agent/derive'
import { AgentToolDenied, type AgentToolInvoked } from '../../src/agent/events'
import {
  createAgentApprovalContext,
  createAgentConfirmationContext,
  createAgentInvocationPipeline,
  type AgentInvocationPipeline,
} from '../../src/agent/pipeline'
import { createApp } from '../../src/http/Application'
import { Controller } from '../../src/mvc/Controller'
import type { Router } from '../../src/mvc/Router'

/**
 * Deferred confirmation through a mounted router (RFC 0043 §2): a surface with
 * no person to ask now files a record, the principal answers it later, and the
 * same call then runs once.
 */
let archived: number[] = []

class PostController extends Controller {
  async archive() {
    const { id } = this.validateParams(z.object({ id: z.coerce.number() }))
    archived.push(id)
    return this.json({ archived: id })
  }
}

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

const register = (router: Router): void => {
  router
    .post('/posts/:id/archive', { body: z.object({ reason: z.string().min(3) }) }, [PostController, 'archive'])
    .name('posts.archive')
    .agent({ confirm: { message: 'This hides the post from readers.' } })
}

async function setup(store: MemoryStore, notified: AgentApprovalRequest[]): Promise<{
  pipeline: AgentInvocationPipeline
  tool: ReturnType<typeof deriveAgentTools>['tools'][number]
}> {
  const app = createApp({ routes: register })
  await app.boot()
  const [tool] = deriveAgentTools(app.router.definitions()).tools
  const principal = { kind: 'user' as const, id: 7 }
  const pipeline = createAgentInvocationPipeline({
    app,
    principal,
    abilities: ['tools:*'],
    surface: 'in-process',
    confirmations: createAgentConfirmationContext(
      {
        store,
        notify: (request) => {
          notified.push(request)
        },
      },
      principal,
    ),
  })
  return { pipeline, tool: tool! }
}

describe('a confirm tool on a surface with a confirmation store', () => {
  test('should file a record for the user and run nothing', async () => {
    archived = []
    const store = new MemoryStore()
    const notified: AgentApprovalRequest[] = []
    const { pipeline, tool } = await setup(store, notified)

    const result = await pipeline.invoke({ tool, args: { id: 5, reason: 'outdated' } })

    expect(result.status).toBe('denied')
    if (result.status !== 'denied') return
    expect(result.denial.reason).toBe('confirmation')
    expect(result.denial.body?.status).toBe('pending')
    expect(store.records).toHaveLength(1)
    expect(store.records[0]!.principalKey).toBe('user:n:7')
    expect(notified.map((request) => request.id)).toEqual([store.records[0]!.id])
    expect(archived).toEqual([])
  })

  test('should answer a call the route refuses with its validation errors, and file nothing', async () => {
    archived = []
    const store = new MemoryStore()
    const { pipeline, tool } = await setup(store, [])

    const result = await pipeline.invoke({ tool, args: { id: 5, reason: 'no' } })

    expect(result.status).toBe('executed')
    if (result.status !== 'executed') return
    expect(result.outcome.status).toBe(422)
    expect(store.records).toEqual([])
    expect(archived).toEqual([])
  })

  test('should run the call once after the user confirmed it', async () => {
    archived = []
    const store = new MemoryStore()
    const { pipeline, tool } = await setup(store, [])
    const args = { id: 5, reason: 'outdated' }
    await pipeline.invoke({ tool, args })
    store.records[0]!.status = 'approved'

    const confirmed = await pipeline.invoke({ tool, args })
    const again = await pipeline.invoke({ tool, args })

    expect(confirmed.status).toBe('executed')
    expect(again.status).toBe('denied')
    expect(archived).toEqual([5])
  })
})

describe('a tool declaring both confirm and approval', () => {
  const registerBoth = (router: Router): void => {
    router
      .post('/posts/:id/archive', { body: z.object({ reason: z.string().min(3) }) }, [PostController, 'archive'])
      .name('posts.archive')
      .agent({ confirm: true, approval: 'required' })
  }

  test('should keep the user\'s answer while an approver has yet to answer, and ask the user once', async () => {
    archived = []
    const confirmations = new MemoryStore()
    const approvals = new MemoryStore()
    const events: Array<AgentToolInvoked | AgentToolDenied> = []
    const app = createApp({ routes: registerBoth })
    await app.boot()
    const [tool] = deriveAgentTools(app.router.definitions()).tools
    const principal = { kind: 'user' as const, id: 7 }
    const approvalContext = createAgentApprovalContext({ store: approvals, notify: () => {} }, principal)
    const pipeline = createAgentInvocationPipeline({
      app,
      principal,
      abilities: ['tools:*'],
      surface: 'in-process',
      audit: (event) => {
        events.push(event)
      },
      ...(approvalContext ? { approvals: approvalContext } : {}),
      confirmations: createAgentConfirmationContext(
        { store: confirmations, notify: () => {} },
        principal,
        approvalContext ? { approvals: approvalContext } : {},
      ),
    })
    const args = { id: 5, reason: 'outdated' }

    const asked = await pipeline.invoke({ tool: tool!, args })
    expect(asked.status === 'denied' && asked.denial.reason).toBe('confirmation')
    expect(events.filter((event) => event instanceof AgentToolDenied)).toHaveLength(1)

    confirmations.records[0]!.status = 'approved'
    const waiting = await pipeline.invoke({ tool: tool!, args })
    expect(waiting.status === 'denied' && waiting.denial.reason).toBe('approval')
    expect(confirmations.records[0]!.consumedAt).toBeUndefined()

    approvals.records[0]!.status = 'approved'
    const ran = await pipeline.invoke({ tool: tool!, args })

    expect(ran.status).toBe('executed')
    expect(archived).toEqual([5])
    expect(confirmations.records).toHaveLength(1)
    expect(confirmations.records[0]!.consumedAt).toBeDefined()
    expect(approvals.records[0]!.consumedAt).toBeDefined()
  })
})
