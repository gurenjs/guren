import { z } from 'zod'

/**
 * The body `createChatTransport()` posts: one user turn and the conversation it belongs to, never a
 * transcript. The store supplies history (RFC 0029 §4); `null` asks `stream()` to start a conversation.
 */
export const ChatTurnSchema = z.object({
  conversation: z.string().min(1).nullable(),
  message: z.string().min(1),
})

export type ChatTurn = z.infer<typeof ChatTurnSchema>

/**
 * The body `createChatTransport()` posts once the user answered the confirmations a step asked
 * (RFC 0043 §1.2): the conversation they wait in and one answer per question, passed to `stream()`.
 */
export const ChatAnswerSchema = z.object({
  conversation: z.string().min(1),
  answers: z
    .array(z.object({ approval: z.string().min(1), approved: z.boolean(), reason: z.string().max(1000).optional() }))
    .min(1),
})

export type ChatAnswerTurn = z.infer<typeof ChatAnswerSchema>

/**
 * Either body: a chat route validates with this and passes `turn.message` or `turn.answers` to `stream()`.
 * Both arms are strict, so a body carrying a message and answers is refused rather than read as one of them.
 */
export const ChatRequestSchema = z.union([ChatTurnSchema.strict(), ChatAnswerSchema.strict()])

export type ChatRequest = z.infer<typeof ChatRequestSchema>
