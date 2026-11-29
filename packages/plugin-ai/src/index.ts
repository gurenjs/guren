/**
 * `@guren/plugin-ai`: in-process AI agents (RFC 0029). An `Agent` calls a model
 * configured in `config/ai.ts` and reaches the application only through
 * `appTools()`, which runs every call through the agent invocation pipeline.
 */
export { Agent, agent, bindAgent, isPausedTurn, resolveAgentName } from './agent'
export type {
  AgentCallSettings,
  AgentClass,
  AgentPrincipalInput,
  AgentAnswer,
  AgentAnswers,
  AgentResponse,
  AgentSource,
  AnonymousAgentOptions,
  AppTools,
  BoundAgent,
  ContinueCondition,
  InferAgentOutput,
  PromptOptions,
  QueuedAgentRun,
  QueueOptions,
} from './agent'

export { ChatAnswerSchema, ChatRequestSchema, ChatTurnSchema } from './chat'
export type { ChatAnswerTurn, ChatRequest, ChatTurn } from './chat'
export { toUIMessages } from './ui-messages'
export type { ToUIMessagesOptions } from './ui-messages'
export { AGENT_CHUNK_EVENT } from './protocol'

export { appToolDefinitions, appTools } from './app-tools'
export type { AppToolDefinition, AppToolDenial, AppToolError } from './app-tools'

export { addUsage, computeCostUsd, sumCosts, usageOf } from './cost'
export type { UsageSource, UsageStep } from './cost'

export { DatabaseConversationStore, MemoryConversationStore } from './conversations'
export type { ConversationDrivers, ConversationsConfig, ConversationStore, StoredConversation } from './conversations'

export { defineAiConfig } from './config'
export type { AiConfig, AiConfigDefinition, AiEvaluationModel, AiProviderConfig, InferProviders } from './config'

export type { AiManager, BoundAgentFactory } from './manager'

export { embed, embedMany, evaluate, image } from './models'
export type { EmbedManyOptions, EmbedOptions, EvaluateOptions, ImageOptions, ModelResolution } from './models'

export { AgentResponded, RunAgentJob } from './queue'
export type { QueuedAgentResponse, RunAgentPayload } from './queue'

export { aiPlugin } from './plugin'
export type { AiPluginConfig } from './plugin'

export type {
  AgentToolInput,
  AgentToolName,
  AgentToolOutput,
  AgentToolScope,
  AiAgentName,
  AiAgents,
  AiEvaluationAnswer,
  AiEvaluationQuestion,
  AiEvaluationQuestions,
  AiEvaluationResult,
  AiProviderName,
  AiPricing,
  AiProviders,
  AiUsage,
  AppAgentTools,
  Granted,
} from './types'

// What an agent class file needs from the AI SDK, so it imports one package.
export { Output, stepCountIs, tool } from 'ai'
export type { UIMessage } from 'ai'
