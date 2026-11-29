// Set before anything imports @guren/core: the fixture mounts CSRF middleware,
// which needs a signing key.
process.env.APP_KEY = 'base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='

import { describe, expect, test } from 'bun:test'
import { Output } from 'ai'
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

class Looping extends Clerk {
  static override agentName = 'looping'
  override continueWhen = () => true
}

class Typed extends Clerk {
  static override agentName = 'typed'
  output = Output.object({ schema: z.object({ ok: z.boolean() }) })
}

const USER = { id: 7 }

function approvalRequests(response: Pick<AgentResponse<unknown>, 'steps'>): Array<{ approvalId: string; toolCallId: string }> {
  return response.steps.flatMap((step) =>
    step.content.flatMap((part) =>
      part.type === 'tool-approval-request' ? [{ approvalId: part.approvalId, toolCallId: part.toolCall.toolCallId }] : []))
}

async function askedInConversation(input: Record<string, unknown> = { id: 5 }) {
  cancelled = []
  const h = await bootHarness({ routes: confirmRoute, conversations: { driver: 'memory' } })
  const model = h.script([{ toolCalls: [{ name: 'orders_cancel', input }] }, { text: 'Done.' }])
  const clerk = h.manager.agent(Clerk).as(USER)
  const asked = await clerk.prompt('Cancel the order.', { conversation: true })
  return { model, clerk, asked, conversation: asked.conversationId! }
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

  test('should run nothing when the user declines, and store the refusal for the model', async () => {
    const { model, clerk, asked, conversation } = await askedInConversation()
    const [request] = approvalRequests(asked)

    await clerk.continue(conversation).prompt({ approval: request!.approvalId, approved: false, reason: 'Not now.' })

    expect(cancelled).toEqual([])
    const shown = await clerk.history(conversation)
    expect(shown!.flatMap((message) => message.parts).some((part) => 'state' in part && part.state === 'output-denied')).toBe(true)
    // The resumed model call carries the refusal in place of a result.
    expect(JSON.stringify(model.doGenerateCalls.at(-1)!.prompt)).toContain('execution-denied')
  })

  test('should take every question of a step in one call, and run only the approved ones', async () => {
    cancelled = []
    const h = await bootHarness({ routes: confirmRoute, conversations: { driver: 'memory' } })
    h.script([
      { toolCalls: [{ name: 'orders_cancel', input: { id: 1 } }, { name: 'orders_cancel', input: { id: 2 } }] },
      { text: 'Done.' },
    ])
    const clerk = h.manager.agent(Clerk).as(USER)
    const asked = await clerk.prompt('Cancel both.', { conversation: true })
    const [first, second] = approvalRequests(asked)
    const conversation = asked.conversationId!

    await expect(clerk.continue(conversation).prompt({ approval: first!.approvalId, approved: true })).rejects.toThrow(
      `Unanswered: ${second!.approvalId}`,
    )
    expect(cancelled).toEqual([])

    await clerk.continue(conversation).prompt([
      { approval: first!.approvalId, approved: true },
      { approval: second!.approvalId, approved: false },
    ])

    expect(cancelled).toEqual([1])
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

  test('should spend the answer once the call ran, even when the model then fails', async () => {
    const { model, clerk, asked, conversation } = await askedInConversation()
    const [request] = approvalRequests(asked)
    model.doGenerate = async () => {
      throw new Error('provider down')
    }

    await expect(clerk.continue(conversation).prompt({ approval: request!.approvalId, approved: true })).rejects.toThrow('provider down')

    expect(cancelled).toEqual([5])
    await expect(clerk.continue(conversation).prompt({ approval: request!.approvalId, approved: true })).rejects.toThrow(
      'waiting in this conversation',
    )
    const shown = await clerk.history(conversation)
    expect(shown!.flatMap((message) => message.parts).some((part) => 'state' in part && part.state === 'output-available')).toBe(true)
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

  test('should stop on the question rather than continue the turn', async () => {
    cancelled = []
    const h = await bootHarness({ routes: confirmRoute, conversations: { driver: 'memory' } })
    h.script([{ toolCalls: [{ name: 'orders_cancel', input: { id: 4 } }] }, { text: 'Done.' }])

    const asked = await h.manager.agent(Looping).as(USER).prompt('Cancel it.', { conversation: true })

    expect(approvalRequests(asked)).toHaveLength(1)
    expect(cancelled).toEqual([])
  })

  test('should not ask for an agent whose output is structured, which refuses the call instead', async () => {
    cancelled = []
    const h = await bootHarness({ routes: confirmRoute, conversations: { driver: 'memory' } })
    h.script([{ toolCalls: [{ name: 'orders_cancel', input: { id: 5 } }] }, { text: '{"ok":false}' }])

    const response = await h.manager.agent(Typed).as(USER).prompt('Cancel it.', { conversation: true })

    expect(approvalRequests(response)).toEqual([])
    expect(response.output).toEqual({ ok: false })
    expect(cancelled).toEqual([])
  })

  test('should not ask in a conversation a service principal owns', async () => {
    cancelled = []
    const h = await bootHarness({ routes: confirmRoute, conversations: { driver: 'memory' } })
    h.script([{ toolCalls: [{ name: 'orders_cancel', input: { id: 3 } }] }, { text: 'Done.' }])

    const response = await h.manager.agent(Clerk).as({ kind: 'service', id: 'nightly' }).prompt('Cancel it.', { conversation: true })

    expect(approvalRequests(response)).toEqual([])
    const outputs = response.steps.flatMap((step) => step.toolResults.map((result) => result.output))
    expect((outputs[0] as { denied: string }).denied).toBe('confirmation')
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
