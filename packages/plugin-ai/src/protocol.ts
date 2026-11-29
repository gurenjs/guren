/** The wire contract between `stream()` and `createChatTransport()`; imports nothing, so the client entry can share it. */
export const CONVERSATION_HEADER = 'X-Guren-Conversation'

/** The broadcast event `broadcast()` publishes each UI-message chunk as. */
export const AGENT_CHUNK_EVENT = 'AgentChunk'

/** Set by the worker on its own prompt: a queued run asks nobody in a conversation (RFC 0043 §1). */
export const WORKER_RUN = Symbol('guren.ai.workerRun')
