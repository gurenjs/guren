// Set before anything imports @guren/core: the fixture mounts CSRF middleware,
// which needs a signing key.
process.env.APP_KEY = 'base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='

import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import type { Router } from '@guren/core'

import { Agent, type AgentToolScope } from '../src'
import { MemoryApprovalStore, bootHarness } from './fixture'

/**
 * A `confirm` tool through `appTools()` (RFC 0043 §2.4): with a confirmation store
 * the call waits for the user it acts for, and runs once they confirm; without one
 * it is refused with what to configure.
 */
let cancelled: number[] = []

function confirmRoute(router: Router): void {
  router
    .post('/orders/:id/cancel', { params: z.object({ id: z.coerce.number() }) }, ({ params }) => {
      cancelled.push(params.id)
      return Response.json({ cancelled: params.id })
    })
    .name('orders.cancel')
    .agent({ toolName: 'orders_cancel', description: 'Cancel an order', confirm: true })
}

class Clerk extends Agent {
  static override agentName = 'clerk'
  static override scopes: readonly AgentToolScope[] = ['tool:orders_cancel']
  instructions = 'Cancel orders.'

  override tools() {
    return this.appTools(['orders_cancel'])
  }
}

function onlyOutput(response: { steps: Array<{ toolResults: Array<{ output: unknown }> }> }): unknown {
  const outputs = response.steps.flatMap((step) => step.toolResults.map((result) => result.output))
  expect(outputs).toHaveLength(1)
  return outputs[0]
}

describe('appTools() with a confirmation store', () => {
  test('should ask the user later and run the call once they confirm', async () => {
    cancelled = []
    const confirmations = new MemoryApprovalStore()
    const h = await bootHarness({ routes: confirmRoute, plugin: { confirmations: { store: confirmations, notify: () => {} } } })
    const call = [{ toolCalls: [{ name: 'orders_cancel', input: { id: 5 } }] }, { text: 'ok' }]

    h.script(call)
    const asked = onlyOutput(await h.manager.agent(Clerk).as({ id: 7 }).prompt('Cancel order 5.')) as {
      denied: string
      approval: { status: string }
    }

    expect(asked.denied).toBe('confirmation')
    expect(asked.approval.status).toBe('pending')
    expect(confirmations.records).toHaveLength(1)
    expect(confirmations.records[0]!.kind).toBe('confirmation')
    expect(confirmations.records[0]!.principalKey).toBe('user:n:7')
    expect(cancelled).toEqual([])

    confirmations.records[0]!.status = 'approved'
    h.script(call)
    const ran = onlyOutput(await h.manager.agent(Clerk).as({ id: 7 }).prompt('Cancel order 5.'))

    expect(ran).toEqual({ cancelled: 5 })
    expect(cancelled).toEqual([5])
  })
})

describe('appTools() for a service principal', () => {
  test('should refuse the call even with a confirmation store, since nobody can answer for a service', async () => {
    cancelled = []
    const confirmations = new MemoryApprovalStore()
    const h = await bootHarness({ routes: confirmRoute, plugin: { confirmations: { store: confirmations, notify: () => {} } } })
    h.script([{ toolCalls: [{ name: 'orders_cancel', input: { id: 8 } }] }, { text: 'ok' }])

    const output = onlyOutput(await h.manager.agent(Clerk).as({ kind: 'service', id: 'nightly' }).prompt('Cancel order 8.')) as {
      denied: string
      message: string
    }

    expect(output.denied).toBe('confirmation')
    expect(output.message).not.toContain('aiPlugin({ confirmations')
    expect(confirmations.records).toEqual([])
    expect(cancelled).toEqual([])
  })
})

describe('appTools() without a confirmation store', () => {
  test('should refuse the call and name aiPlugin({ confirmations })', async () => {
    cancelled = []
    const h = await bootHarness({ routes: confirmRoute })
    h.script([{ toolCalls: [{ name: 'orders_cancel', input: { id: 6 } }] }, { text: 'ok' }])

    const output = onlyOutput(await h.manager.agent(Clerk).as({ id: 7 }).prompt('Cancel order 6.')) as {
      denied: string
      message: string
    }

    expect(output.denied).toBe('confirmation')
    expect(output.message).toContain('aiPlugin({ confirmations: { store, notify } })')
    expect(cancelled).toEqual([])
  })
})

describe('aiPlugin({ confirmations })', () => {
  test('should refuse to boot with the approval store as the confirmation store', async () => {
    const store = new MemoryApprovalStore()

    await expect(
      bootHarness({ plugin: { approvals: { store, notify: () => {} }, confirmations: { store, notify: () => {} } } }),
    ).rejects.toThrow('The confirmation store is the approval store')
  })
})
