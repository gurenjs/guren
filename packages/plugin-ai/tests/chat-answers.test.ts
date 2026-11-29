import { describe, expect, test } from 'bun:test'
import { createUIMessageStreamResponse, type UIMessage, type UIMessageChunk } from 'ai'

import { ChatAnswerSchema, ChatRequestSchema, ChatTurnSchema } from '../src'
import { createChatTransport } from '../src/client'

/**
 * The answer half of the chat body (RFC 0043 §1.2): once `addToolApprovalResponse()`
 * answered the last assistant message's questions, the transport posts those answers
 * and nothing of the transcript.
 */
function recordingTransport(conversation: string | null) {
  const bodies: unknown[] = []
  const transport = createChatTransport('/chat', {
    conversation,
    fetch: async (_input, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      return createUIMessageStreamResponse({
        stream: new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: 'start' })
            controller.enqueue({ type: 'finish' })
            controller.close()
          },
        }),
      })
    },
  })
  return { transport, bodies }
}

async function send(transport: ReturnType<typeof createChatTransport>, messages: UIMessage[]): Promise<void> {
  const stream = await transport.sendMessages({
    trigger: 'submit-message',
    chatId: 'chat',
    messageId: undefined,
    abortSignal: undefined,
    messages,
  })
  const reader = stream.getReader()
  while (!(await reader.read()).done) {
    // Drained so the request settles.
  }
}

const asked: UIMessage = { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Cancel both.' }] }

function answered(approvals: Array<{ id: string; approved: boolean; reason?: string }>): UIMessage {
  return {
    id: 'a1',
    role: 'assistant',
    parts: approvals.map((approval, index) => ({
      type: 'dynamic-tool' as const,
      toolName: 'orders_cancel',
      toolCallId: `call-${index}`,
      state: 'approval-responded' as const,
      input: { id: index },
      approval,
    })),
  }
}

describe('createChatTransport() with answers', () => {
  test('should post the answers on the last assistant message, and no transcript', async () => {
    const { transport, bodies } = recordingTransport('conv-1')

    await send(transport, [asked, answered([{ id: 'ap-1', approved: true }, { id: 'ap-2', approved: false, reason: 'Not that one.' }])])

    expect(bodies).toEqual([{
      conversation: 'conv-1',
      answers: [{ approval: 'ap-1', approved: true }, { approval: 'ap-2', approved: false, reason: 'Not that one.' }],
    }])
    expect(ChatRequestSchema.safeParse(bodies[0]).success).toBe(true)
  })

  test('should post only the last step\'s answers, never one an earlier step already sent', async () => {
    const { transport, bodies } = recordingTransport('conv-1')
    const spent = answered([{ id: 'ap-old', approved: true }])
    const fresh = answered([{ id: 'ap-new', approved: false }])
    const twoSteps: UIMessage = {
      id: 'a1',
      role: 'assistant',
      parts: [{ type: 'step-start' }, ...spent.parts, { type: 'step-start' }, ...fresh.parts],
    }

    await send(transport, [asked, twoSteps])

    expect(bodies).toEqual([{ conversation: 'conv-1', answers: [{ approval: 'ap-new', approved: false }] }])
  })

  test('should still post a user turn as a message', async () => {
    const { transport, bodies } = recordingTransport('conv-1')

    await send(transport, [asked])

    expect(bodies).toEqual([{ conversation: 'conv-1', message: 'Cancel both.' }])
  })

  test('should refuse to post answers with no conversation they wait in', async () => {
    const { transport } = recordingTransport(null)

    await expect(send(transport, [asked, answered([{ id: 'ap-1', approved: true }])])).rejects.toThrow(
      'no conversation they wait in',
    )
  })
})

describe('ChatRequestSchema', () => {
  test('should take either body, and refuse answers with no conversation', () => {
    expect(ChatTurnSchema.safeParse({ conversation: null, message: 'Hi' }).success).toBe(true)
    expect(ChatAnswerSchema.safeParse({ conversation: null, answers: [{ approval: 'a', approved: true }] }).success).toBe(false)
    expect(ChatAnswerSchema.safeParse({ conversation: 'c', answers: [] }).success).toBe(false)
    expect(ChatRequestSchema.safeParse({ conversation: 'c', answers: [{ approval: 'a', approved: false }] }).success).toBe(true)
    // Neither arm may take a body carrying both, which would drop the other half unseen.
    expect(ChatRequestSchema.safeParse({ conversation: 'c', message: 'Hi', answers: [{ approval: 'a', approved: false }] }).success)
      .toBe(false)
  })
})
