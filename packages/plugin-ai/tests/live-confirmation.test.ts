// Set before anything imports @guren/core: the fixture mounts CSRF middleware,
// which needs a signing key.
process.env.APP_KEY = 'base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='

import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import type { Router } from '@guren/core'

import { Agent, type AgentResponse, type AgentToolScope } from '../src'
import { bootHarness } from './fixture'

/**
 * A `confirm` tool asked about in the conversation (RFC 0043 §1): the turn ends on
 * the question, the user's answer resumes it, and only an approved call runs.
 */
let cancelled: number[] = []

function confirmRoute(router: Router): void {
  router
    .post('/orders/:id/cancel', { params: z.object({ id: z.coerce.number().int().positive() }) }, ({ params }) => {
      cancelled.push(params.id)
      return Response.json({ cancelled: params.id })
    })
    .name('orders.cancel')
    .agent({ toolName: 'orders_cancel', description: 'Cancel an order', confirm: { message: 'This cancels the order.' } })
}

class Clerk extends Agent {
  static override agentName = 'clerk'
  static override scopes: readonly AgentToolScope[] = ['tool:orders_cancel']
  instructions = 'Cancel orders.'

  override tools() {
    return this.appTools(['orders_cancel'])
  }
}

const USER = { id: 7 }

function approvalRequests(response: AgentResponse<string>): Array<{ approvalId: string; toolCallId: string }> {
  return response.steps.flatMap((step) =>
    step.content.flatMap((part) =>
      part.type === 'tool-approval-request' ? [{ approvalId: part.approvalId, toolCallId: part.toolCall.toolCallId }] : []))
}

async function askedInConversation(input: Record<string, unknown> = { id: 5 }) {
  cancelled = []
  const h = await bootHarness({ routes: confirmRoute, conversations: { driver: 'memory' } })
  h.script([{ toolCalls: [{ name: 'orders_cancel', input }] }, { text: 'Done.' }])
  const clerk = h.manager.agent(Clerk).as(USER)
  const asked = await clerk.prompt('Cancel the order.', { conversation: true })
  return { h, clerk, asked, conversation: asked.conversationId! }
}

describe('a confirm tool in a conversation', () => {
  test('should end the turn on the question, running nothing', async () => {
    const { clerk, asked, conversation } = await askedInConversation()

    expect(approvalRequests(asked)).toHaveLength(1)
    expect(cancelled).toEqual([])
    const shown = await clerk.history(conversation)
    const parts = shown!.flatMap((message) => message.parts)
    expect(parts.some((part) => 'state' in part && part.state === 'approval-requested')).toBe(true)
  })

  test('should run the call once the user approves it', async () => {
    const { clerk, asked, conversation } = await askedInConversation()
    const [request] = approvalRequests(asked)

    const answered = await clerk.continue(conversation).prompt({ approval: request!.approvalId, approved: true })

    expect(cancelled).toEqual([5])
    expect(answered.text).toBe('Done.')
  })

  test('should run nothing when the user declines', async () => {
    const { clerk, asked, conversation } = await askedInConversation()
    const [request] = approvalRequests(asked)

    await clerk.continue(conversation).prompt({ approval: request!.approvalId, approved: false, reason: 'Not now.' })

    expect(cancelled).toEqual([])
  })

  test('should refuse an answer to a confirmation that is not waiting', async () => {
    const { clerk, asked, conversation } = await askedInConversation()
    const [request] = approvalRequests(asked)

    await expect(clerk.continue(conversation).prompt({ approval: 'unknown', approved: true })).rejects.toThrow(
      'has no confirmation "unknown" waiting in this conversation',
    )
    await clerk.continue(conversation).prompt({ approval: request!.approvalId, approved: true })
    await expect(clerk.continue(conversation).prompt({ approval: request!.approvalId, approved: true })).rejects.toThrow(
      'waiting in this conversation',
    )
    expect(cancelled).toEqual([5])
  })

  test('should refuse an answer with no conversation', async () => {
    const { clerk, asked } = await askedInConversation()
    const [request] = approvalRequests(asked)

    await expect(clerk.prompt({ approval: request!.approvalId, approved: true })).rejects.toThrow(
      'was given an answer with no conversation',
    )
    expect(cancelled).toEqual([])
  })

  test('should not ask about a call the route would refuse', async () => {
    const { asked } = await askedInConversation({ id: -1 })

    expect(approvalRequests(asked)).toEqual([])
    const outputs = asked.steps.flatMap((step) => step.toolResults.map((result) => result.output))
    expect(outputs).toHaveLength(1)
    expect((outputs[0] as { error: boolean; status: number }).status).toBe(422)
    expect(cancelled).toEqual([])
  })
})
