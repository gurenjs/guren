/**
 * `appTools()` (RFC 0029 §2): the application's derived agent tools as model
 * tools, every call through `createAgentInvocationPipeline` under the
 * `'in-process'` surface. Scope, approval, redaction and audit are the
 * pipeline's; this module only decides which tools an agent may be handed.
 */
import {
  PORTABLE_AGENT_TOOL_NAME_PATTERN,
  agentApprovalFingerprints,
  agentApprovalKeysFromEnv,
  createAgentApprovalContext,
  createAgentCallBudget,
  createAgentConfirmationContext,
  createAgentInvocationPipeline,
  expandToolScopes,
  parseToolScope,
  type AgentInvocationDenial,
  type AgentInvocationPipeline,
  type AgentToolSchema,
  type Application,
  type DerivedAgentTool,
  type DerivedAgentToolAnnotations,
  type ScopedTool,
  type ToolCallOutcome,
} from '@guren/core'
import { jsonSchema, tool, type JSONSchema7, type ToolApprovalStatus, type Tool, type ToolSet } from 'ai'

import { resolveAgentName } from './agent'
import { describeNames } from './config'
import { readAgentContext, type AgentContext } from './context'
import { resolveRuntime, type AiRuntime } from './runtime'

/** A runtime-neutral tool: what an adapter for another agent runtime wraps. */
export interface AppToolDefinition {
  name: string
  description?: string
  /** JSON Schema, object root. */
  inputSchema: AgentToolSchema
  annotations: DerivedAgentToolAnnotations
  /**
   * One call through the invocation pipeline. Throws only when the dispatch itself broke.
   * `toolCallId` is the model's id for the call, which a confirmation in the conversation is bound to.
   */
  execute(args: Record<string, unknown>, options?: { toolCallId?: string }): Promise<unknown>
}

/** How a `confirm` tool is asked about in a conversation (RFC 0043 §1.1). */
interface LiveConfirmation {
  context: AgentContext
  /** The route's own rehearsal: whether a question may be asked at all. */
  rehearse(args: Record<string, unknown>): Promise<boolean>
  reason: string
}

const liveConfirmations = new WeakMap<Tool, LiveConfirmation>()

type ToolApprovalPolicy = (input: unknown, options: { toolCallId: string }) => Promise<ToolApprovalStatus>

/**
 * The `toolApproval` entries for a run that has a conversation to ask in: one per
 * `confirm` tool `appTools()` built for this agent, asking only after the route's
 * rehearsal passes. Undefined when the tools hold none.
 */
export function liveConfirmationPolicy(tools: ToolSet): Record<string, ToolApprovalPolicy> | undefined {
  const policy: Record<string, ToolApprovalPolicy> = {}
  for (const [name, candidate] of Object.entries(tools)) {
    const live = liveConfirmations.get(candidate)
    if (!live) continue
    policy[name] = async (input, { toolCallId }) => {
      // The SDK asks again when it resumes an approved call; that call is already answered.
      if (live.context.approvedToolCalls?.has(toolCallId)) return 'not-applicable'
      // A refused rehearsal reaches execute, where the pipeline answers with the route's refusal.
      if (!(await live.rehearse(input as Record<string, unknown>))) return 'not-applicable'
      return { type: 'user-approval', reason: live.reason }
    }
  }
  return Object.keys(policy).length > 0 ? policy : undefined
}

/** Whether `toolName` in `tools` is a `confirm` tool this module asks about in a conversation. */
export function isLiveConfirmationTool(tools: ToolSet, toolName: string): boolean {
  const candidate = Object.prototype.hasOwnProperty.call(tools, toolName) ? tools[toolName] : undefined
  return candidate !== undefined && liveConfirmations.has(candidate)
}

/**
 * Mark a tool call the user approved for the arguments they saw, so its `execute` runs
 * confirmed. A request whose arguments cannot be fingerprinted is marked for nothing.
 * @returns a function removing the mark, for the end of the answering run.
 */
export async function approveToolCall(agent: object, toolCallId: string, input: unknown): Promise<() => void> {
  const context = readAgentContext(agent)
  const fingerprint = isRecord(input) ? await fingerprintOf(input) : undefined
  if (fingerprint === undefined) return () => {}
  const marks = (context.approvedToolCalls ??= new Map())
  marks.set(toolCallId, fingerprint)
  return () => {
    if (marks.get(toolCallId) === fingerprint) marks.delete(toolCallId)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** What the model reads when a gate refused the call. Nothing was executed. */
export interface AppToolDenial {
  denied: AgentInvocationDenial['reason']
  message: string
  /** The approval gate's body (`status`, `requestId`, `expiresAt`, ...), when it refused. */
  approval?: Record<string, unknown>
}

/** What the model reads when the route answered with an error status. */
export interface AppToolError {
  error: true
  status: number
  body: unknown
}

const CALLS_PER_MINUTE = 60

const warnedNonPortable = new Set<string>()

export function appToolDefinitions(agent: object, names: readonly string[]): AppToolDefinition[] {
  const context = readAgentContext(agent)
  const runtime = resolveRuntime(context.container, `${resolveAgentName(context.cls)} calls appTools(), which`)
  const derived = runtime.tools()
  const scoped = derived.map(toScopedTool)
  const granted = expandToolScopes(context.cls.scopes, scoped)
  const selected = selectTools(context, derived, new Set(granted), [...new Set(names)])
  const pipeline = (context.pipeline ??= buildPipeline(context, runtime, effectiveAbilities(context, scoped, granted)))

  return selected.map((derivedTool) => ({
    name: derivedTool.toolName,
    ...(derivedTool.description !== undefined ? { description: derivedTool.description } : {}),
    inputSchema: derivedTool.inputSchema,
    annotations: derivedTool.annotations,
    execute: async (args, options) => {
      // Only the call the user approved, once, and for the arguments they saw.
      const expected = derivedTool.confirm !== undefined && options?.toolCallId !== undefined
        ? context.approvedToolCalls?.get(options.toolCallId)
        : undefined
      if (expected !== undefined) context.approvedToolCalls!.delete(options!.toolCallId!)
      const actual = expected !== undefined ? await fingerprintOf(args) : undefined
      const confirmed = actual !== undefined && actual === expected ? actual : undefined
      return toToolResult(
        derivedTool,
        await pipeline.invoke({ tool: derivedTool, args, ...(confirmed ? { confirmed } : {}) }),
      )
    },
  }))
}

/** The pipeline's own fingerprint of the arguments; one that cannot be computed confirms nothing. */
async function fingerprintOf(args: Record<string, unknown>): Promise<string | undefined> {
  try {
    return (await agentApprovalFingerprints(args, agentApprovalKeysFromEnv()))[0]
  } catch {
    return undefined
  }
}

export function appTools(agent: object, names: readonly string[]): Record<string, Tool> {
  // First, so a missing plugin or an ungranted name fails with the construction error.
  const definitions = appToolDefinitions(agent, names)
  const context = readAgentContext(agent)
  const derived = new Map(resolveRuntime(context.container, 'appTools()').tools().map((entry) => [entry.toolName, entry]))
  return Object.fromEntries(
    definitions.map((definition) => {
      warnIfNonPortable(definition.name)
      const built = tool({
        description: definition.description,
        inputSchema: jsonSchema(definition.inputSchema as JSONSchema7),
        execute: (args: unknown, options: { toolCallId: string }) =>
          definition.execute(args as Record<string, unknown>, { toolCallId: options.toolCallId }),
      })
      const confirm = derived.get(definition.name)?.confirm
      if (confirm) {
        liveConfirmations.set(built, {
          context,
          rehearse: async (args) => {
            const result = await context.pipeline!.invoke({ tool: derived.get(definition.name)!, args, preflight: true })
            return result.status === 'executed' && !result.outcome.isError
          },
          reason: confirm.message ?? `Run "${definition.name}"?`,
        })
      }
      return [definition.name, built]
    }),
  )
}


/**
 * Every problem at once, as one construction error (RFC 0029 §2.2): a name no
 * route derives, a name the class's scopes do not grant, a write under `as(null)`.
 */
function selectTools(
  context: AgentContext,
  derived: readonly DerivedAgentTool[],
  granted: ReadonlySet<string>,
  names: readonly string[],
): DerivedAgentTool[] {
  const agentName = resolveAgentName(context.cls)
  const scopes = context.cls.scopes
  const problems: string[] = []

  for (const entry of scopes) {
    if (!parseToolScope(entry)) {
      problems.push(
        `static scopes entry "${entry}" is not in the scope grammar (tool:<name>, tools:<prefix>.*, `
        + 'tools:read, tools:*), so it grants nothing.',
      )
    }
  }

  const selected: DerivedAgentTool[] = []
  for (const name of names) {
    const found = derived.find((candidate) => candidate.toolName === name)
    if (!found) {
      problems.push(
        `no route derives the tool "${name}". Tools this application exposes: `
        + `${describeNames(derived.map((candidate) => candidate.toolName))}.`,
      )
      continue
    }
    if (!granted.has(name)) {
      problems.push(
        `the tool "${name}" is not granted by static scopes (${describeNames(scopes)}). `
        + `Add 'tool:${name}' to ${agentName}.scopes.`,
      )
      continue
    }
    if (context.principal === null && !found.annotations.readOnlyHint) {
      problems.push(
        `the tool "${name}" is not declared read-only, and this run is as(null). An anonymous run `
        + 'carries no identity for a write to be authorized or approved against; bind one with as(user).',
      )
      continue
    }
    selected.push(found)
  }

  if (problems.length > 0) {
    throw new Error(`${agentName}.appTools() cannot be built:\n${problems.map((line) => `  - ${line}`).join('\n')}`)
  }
  return selected
}

function buildPipeline(
  context: AgentContext,
  runtime: AiRuntime,
  abilities: string[],
): AgentInvocationPipeline {
  const { container, principal } = context
  const app = container.make<Application>('app')
  const approvals = createAgentApprovalContext(runtime.approvals, principal)
  // Only a user can be asked later (RFC 0043 §2.3): a service principal has nobody to answer for it.
  const askable = principal?.kind === 'user'
  const confirmations = askable
    ? createAgentConfirmationContext(runtime.confirmations, principal, approvals ? { approvals } : {})
    : undefined
  // Per bound instance: a floor on one run's burst rate, bounding a model that
  // loops on a failing tool. Same meter as `@guren/plugin-agents`' (RFC 0017 §4).
  const budget = createAgentCallBudget({
    callsPerMinute: CALLS_PER_MINUTE,
    message: (limit) =>
      `This agent has already made ${limit} tool calls in the last minute, which is its budget. `
      + 'Nothing was executed.',
  })

  return createAgentInvocationPipeline({
    // `boot()` is idempotent; after a failed boot it retries rather than
    // dispatching into a half-assembled app, as `agentsPlugin` does.
    app: {
      fetch: async (request, env, executionCtx) => {
        await app.boot()
        return app.fetch(request, env, executionCtx)
      },
    },
    principal,
    abilities,
    surface: 'in-process',
    audit: runtime.audit(),
    ...(approvals ? { approvals } : {}),
    approvalConfigureHint: 'aiPlugin({ approvals: { store, notify } })',
    ...(confirmations ? { confirmations } : {}),
    ...(askable ? { confirmationConfigureHint: 'aiPlugin({ confirmations: { store, notify } })' } : {}),
    scopeSubject: "The agent's scopes",
    interpose: budget,
    origin: applicationOrigin(context),
    handoff: 'seam',
  })
}

/**
 * The class's scopes, narrowed by the principal's own abilities when it carries
 * any: intersected as *tools*, never as strings, since `tools:posts.*` and
 * `tool:posts.show` share a tool and no string. Consent narrows; it never widens.
 */
function effectiveAbilities(context: AgentContext, scoped: readonly ScopedTool[], granted: readonly string[]): string[] {
  const abilities = context.principal?.abilities
  const consented = abilities ? new Set(expandToolScopes(abilities, scoped)) : undefined
  return granted.filter((name) => !consented || consented.has(name)).map((name) => `tool:${name}`)
}

/**
 * The validated env's `APP_URL`, so host-authorization middleware sees the app's
 * real host. Without one, `http://localhost`, which such middleware must admit,
 * as it must for `guren tool:call` and durable agents.
 */
function applicationOrigin(context: AgentContext): string {
  const env = context.container.makeOptional('env') as Readonly<Record<string, unknown>> | undefined
  const url = env?.APP_URL
  if (typeof url === 'string' && URL.canParse(url)) return new URL(url).origin
  return 'http://localhost'
}

function toScopedTool(derivedTool: DerivedAgentTool): ScopedTool {
  return { name: derivedTool.toolName, readOnly: derivedTool.annotations.readOnlyHint }
}

function toToolResult(
  derivedTool: DerivedAgentTool,
  result: Awaited<ReturnType<AgentInvocationPipeline['invoke']>>,
): unknown {
  if (result.status === 'failed') {
    // Thrown into the tool: the AI SDK reports it to the model as a tool error.
    throw new Error(`The tool "${derivedTool.toolName}" could not be dispatched: ${result.message}`)
  }
  if (result.status === 'denied') {
    const { reason, message, body } = result.denial
    return { denied: reason, message, ...(body ? { approval: body } : {}) } satisfies AppToolDenial
  }
  const body = outcomeBody(result.outcome)
  return result.outcome.isError
    ? ({ error: true, status: result.outcome.status, body } satisfies AppToolError)
    : body
}

function outcomeBody(outcome: ToolCallOutcome): unknown {
  if (outcome.structuredContent) return outcome.structuredContent
  const text = outcome.content.map((part) => part.text).join('\n')
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

/**
 * Anthropic and OpenAI reject a tool name outside `[A-Za-z0-9_-]{1,64}`, so a
 * dotted route name works against a mock and fails against those providers.
 * Warned, not refused: other providers accept it. `agent.toolName` is the fix.
 */
function warnIfNonPortable(name: string): void {
  if (PORTABLE_AGENT_TOOL_NAME_PATTERN.test(name) || warnedNonPortable.has(name)) return
  warnedNonPortable.add(name)
  console.warn(
    `[@guren/plugin-ai] The tool name "${name}" is outside [A-Za-z0-9_-]{1,64}, which some model providers `
    + '(Anthropic, OpenAI) reject. Set agent.toolName on its route to a portable name.',
  )
}
