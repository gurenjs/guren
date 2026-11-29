/**
 * The adapter-level checks a tool call passes before any HTTP request is
 * synthesized (RFC 0016 §5); what happens *inside* the dispatched request is
 * the application's verdict, reported as an invocation with its HTTP status and
 * never re-judged here. {@link gateToolCall} is synchronous and free of side
 * effects because `tools/list` calls it for every tool on every listing — an
 * approval check there would create a pending record and notify approvers once
 * per tool per client connect. The approval half is {@link gateApproval},
 * reached only from the call path.
 */
import {
  agentApprovalExpiredAt,
  agentApprovalFingerprints,
  agentConfirmationFingerprints,
  agentApprovalPrincipalKey,
  agentApprovalStatusAt,
  agentApprovalUsableAt,
  buildAgentApprovalRequest,
  type AgentApprovalKeys,
  type AgentApprovalRequest,
  type AgentApprovalStore,
} from './approval'
import type { DerivedAgentTool } from './derive'
import type { AgentPrincipal, AgentToolDenialReason } from './events'
import { deriveAppKey, parseAppKey } from '../encryption/app-key'
import { keepAlive, type Deferrer } from '../support/keep-alive'
import { APPROVAL_STATUS_TOOL_NAME } from './meta-tools'
import { scopesAllowTool } from './scopes'

export type GateVerdict =
  | { allowed: true }
  | {
      allowed: false
      reason: AgentToolDenialReason
      message: string
      /**
       * Rendered as the error result's JSON content. Only approval refusals
       * carry one: a caller told "this is pending" needs the id to poll with.
       * Measured against the SDK client, an `isError: true` result keeps its
       * `content` even for a tool declaring an `outputSchema` — which is what
       * makes a pending answer expressible on this protocol (RFC 0016 §5.4).
       */
      body?: Record<string, unknown>
    }

/**
 * How an unconfigured approval queue is described when no surface says it
 * better. The pipeline cannot know whether it was reached over MCP, from a
 * durable agent or from a test harness, and naming one surface's configuration
 * call would send most readers to a package they do not install. A surface that
 * knows says so through {@link ScopeGateOptions.configureHint}.
 */
export const DEFAULT_APPROVAL_CONFIGURE_HINT =
  'an approval queue on the invocation pipeline (approvals: { store, notify })'

/**
 * Whose scopes a refusal names when no surface says it better. Neutral because
 * a scope denial is not always about a token: a durable agent's principal is
 * minted from its registration and holds no credential, so naming "the token's
 * scopes" would send its operator looking for a token to widen.
 */
export const DEFAULT_SCOPE_SUBJECT = "The caller's scopes"

/** What {@link gateToolCall} and {@link gatePreflight} need beyond the scopes. */
export interface ScopeGateOptions {
  /** Whether an approval queue exists to turn a gated call into a request. */
  approvalsConfigured?: boolean
  /**
   * How *this* surface configures a queue, named in the fail-closed refusal —
   * `'mcpPlugin({ approvals: { store, notify } })'` for the App MCP endpoint,
   * else {@link DEFAULT_APPROVAL_CONFIGURE_HINT}. The trailing period belongs
   * to the sentence: pass the expression, not a sentence.
   */
  configureHint?: string
  /**
   * What a scope refusal calls the thing whose scopes fell short — `"The
   * token's scopes"` on a bearer surface, else {@link DEFAULT_SCOPE_SUBJECT}.
   * The subject of a sentence completed with " do not grant the tool …", so
   * pass a noun phrase and no trailing punctuation.
   */
  scopeSubject?: string
}

/** What {@link gateApproval} needs to answer for one call. */
export interface ApprovalGateContext {
  store: AgentApprovalStore
  principal: AgentPrincipal | null
  /** How long a new pending record stays answerable. */
  ttlMs?: number
  /** What fingerprints are keyed under. Defaults to {@link agentApprovalKeysFromEnv}. */
  keys?: AgentApprovalKeys
  now: () => Date
  /**
   * `redactAgentArguments(args, tool.redact)`, passed in so this module runs
   * exactly one redaction rule and defines none.
   */
  redact(args: Record<string, unknown>): Record<string, unknown>
  /**
   * Called once, only for a record this call created, and **never awaited**: a
   * channel that is down must not fail the call or lose the persisted record.
   * Implementations report their own failures and keep a slow channel alive
   * past the response where the runtime needs telling; see {@link notifyApprovers}.
   */
  notify(request: AgentApprovalRequest): void
}

/** The key purpose fingerprints derive under, apart from every other `APP_KEY` use. */
export const AGENT_APPROVAL_KEY_PURPOSE = 'agent-approval'

/**
 * The app keyring, derived for {@link AGENT_APPROVAL_KEY_PURPOSE}. An unset or
 * invalid `APP_KEY` leaves new fingerprints unkeyed, so an app without one keeps
 * working. A previous key that does not parse is skipped: previous keys only
 * widen the lookup, so dropping one can cost a match and never grant a call.
 */
export function agentApprovalKeysFromEnv(
  env: Record<string, string | undefined> = typeof process === 'undefined' ? {} : process.env,
): AgentApprovalKeys {
  return keysFromEnv(env, AGENT_APPROVAL_KEY_PURPOSE)
}

/** The purpose deferred confirmation fingerprints derive under (RFC 0043 §2.1), apart from approvals'. */
export const AGENT_CONFIRMATION_KEY_PURPOSE = 'agent-confirmation'

/** {@link agentApprovalKeysFromEnv}, derived for {@link AGENT_CONFIRMATION_KEY_PURPOSE}. */
export function agentConfirmationKeysFromEnv(
  env: Record<string, string | undefined> = typeof process === 'undefined' ? {} : process.env,
): AgentApprovalKeys {
  return keysFromEnv(env, AGENT_CONFIRMATION_KEY_PURPOSE)
}

function keysFromEnv(env: Record<string, string | undefined>, purpose: string): AgentApprovalKeys {
  const derive = (raw: string): Uint8Array | undefined => {
    try {
      return deriveAppKey(parseAppKey(raw), purpose)
    } catch {
      return undefined
    }
  }
  const previous = (env.APP_PREVIOUS_KEYS ?? '')
    .split(',')
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map(derive)
    .filter((key): key is Uint8Array => key !== undefined)
  return { current: derive(env.APP_KEY ?? ''), previous }
}

/**
 * A failure may neither fail the tool call nor lose the record: it is persisted
 * before this runs, so a dead channel costs an approver an email. The warning
 * carries the request id, which is what finds the record sitting there
 * unannounced. Everything else about invoking a best-effort channel — which
 * failures are caught, and when `defer` runs — is {@link keepAlive}'s.
 */
export function notifyApprovers(
  notify: (request: AgentApprovalRequest) => void | Promise<void>,
  defer?: Deferrer,
): (request: AgentApprovalRequest) => void {
  return notifyRecipients(notify, defer, 'approval')
}

/** {@link notifyApprovers} for either kind of record, named in what it reports. */
export function notifyRecipients(
  notify: (request: AgentApprovalRequest) => void | Promise<void>,
  defer: Deferrer | undefined,
  kind: 'approval' | 'confirmation',
): (request: AgentApprovalRequest) => void {
  return (request) => {
    keepAlive(
      {
        run: () => notify(request),
        onFailure: (error) => warnNotifyFailure(request, error, kind),
        // Named per record: what a deferral failure costs is *this* request
        // sitting there unannounced.
        label: `${kind} notification for request ${request.id}`,
      },
      defer,
    )
  }
}

function warnNotifyFailure(request: AgentApprovalRequest, error: unknown, kind: 'approval' | 'confirmation'): void {
  console.warn(
    `[guren] ${kind} notification failed for request ${request.id} `
    + `(${request.tool}); the request is recorded and pending, but nobody was told: ${String(error)}`,
  )
}

/**
 * Scope and approval, in that order — a caller learns a tool needs approval only
 * once its token could invoke it, so an unauthorized probe cannot map which
 * tools are approval-gated. `approvalsConfigured` is synchronous because
 * `tools/list` asks it: with a queue an approval-gated tool *is* callable (the
 * call queues) and belongs in the catalogue; without one, listing it invites a refusal.
 */
export function gateToolCall(
  tool: DerivedAgentTool,
  abilities: readonly string[],
  options: ScopeGateOptions = {},
): GateVerdict {
  const scope = gatePreflight(tool, abilities, options)
  if (!scope.allowed) return scope

  if (tool.approval === 'required' && !options.approvalsConfigured) {
    // Fail closed, naming what is missing: an unconfigured queue must not look
    // like a working one.
    return {
      allowed: false,
      reason: 'approval',
      message:
        `The tool "${tool.toolName}" requires server-side approval, and this server has no `
        + 'approval queue configured. Nothing was executed. Configure one with '
        + `${options.configureHint ?? DEFAULT_APPROVAL_CONFIGURE_HINT}.`,
    }
  }

  return { allowed: true }
}

/**
 * The approval half (RFC 0016 §5.4 item 4). A lookup on tool + *raw* arguments'
 * fingerprint + principal: a pending or rejected match refuses without a second
 * record or notification (polling by re-calling would page approvers per poll);
 * a rejection blocks only while its record is live. Consumed *before* dispatch,
 * one attempt not one success: else concurrent calls pass and a crash is replayable.
 */
export async function gateApproval(
  tool: DerivedAgentTool,
  args: Record<string, unknown>,
  context: ApprovalGateContext,
): Promise<GateVerdict> {
  return spendNow(await gateRecord(APPROVAL_RECORDS, tool, args, context))
}

/**
 * The deferred confirmation half (RFC 0043 §2.2): {@link gateApproval}'s match,
 * create, notify and consume, against the confirmation store, with fingerprints of
 * their own (`agentConfirmationFingerprints`), so a record the principal answered
 * never passes for an approval. Reached only once the rehearsal has passed.
 */
export async function gateConfirmation(
  tool: DerivedAgentTool,
  args: Record<string, unknown>,
  context: ConfirmationGateContext,
): Promise<GateVerdict> {
  return spendNow(await holdConfirmation(tool, args, context))
}

/**
 * {@link gateConfirmation} without spending the answer: a usable record is held,
 * and the caller spends it once every later gate let the call through, so an
 * approval still pending does not use up the user's answer (RFC 0043 §2.2).
 */
export async function holdConfirmation(
  tool: DerivedAgentTool,
  args: Record<string, unknown>,
  context: ConfirmationGateContext,
): Promise<HeldVerdict> {
  return gateRecord(CONFIRMATION_RECORDS, tool, args, context)
}

/** A refusal, or a usable record whose `spend()` is the store's compare-and-set. */
export type HeldVerdict =
  | Extract<GateVerdict, { allowed: false }>
  | { allowed: true; spend(): Promise<GateVerdict> }

async function spendNow(verdict: HeldVerdict): Promise<GateVerdict> {
  return verdict.allowed ? verdict.spend() : verdict
}

/** {@link ApprovalGateContext} for the confirmation store; `keys` default to the confirmation purpose. */
export type ConfirmationGateContext = ApprovalGateContext

/** What tells the two kinds of record apart: the denial reason, the fingerprints, and every sentence. */
interface RecordKind {
  reason: 'approval' | 'confirmation'
  fingerprints(args: Record<string, unknown>, keys: AgentApprovalKeys): Promise<string[]>
  keysFromEnv(): AgentApprovalKeys
  /** Only approvals: `guren_approval_status` reads the approval store and no other. */
  pollWith?: string
  anonymous(tool: string): string
  pending(tool: string, request: AgentApprovalRequest, origin: 'created' | 'pending'): string
  rejected(tool: string): string
  spent(tool: string): string
}

const APPROVAL_RECORDS: RecordKind = {
  reason: 'approval',
  fingerprints: agentApprovalFingerprints,
  keysFromEnv: () => agentApprovalKeysFromEnv(),
  pollWith: APPROVAL_STATUS_TOOL_NAME,
  // An approval is granted to *someone* and spent by matching that someone.
  // `agentApprovalPrincipalKey` answers `'anonymous'` for every unidentified
  // caller, so one could spend an approval granted to another and read their
  // pending actions through `guren_approval_status`.
  anonymous: (tool) =>
    `The tool "${tool}" requires approval, and this request carries no identified `
    + 'caller. An approval is granted to a principal and spent by one, so it cannot be bound '
    + 'to an anonymous call. Nothing was executed and no request was recorded.',
  pending: (tool, request, origin) =>
    `The tool "${tool}" requires approval. Nothing was executed. `
    + (origin === 'created'
      ? 'A request was created and the approvers have been notified. '
      : 'A request for this exact call is already waiting. ')
    + `Check it with ${APPROVAL_STATUS_TOOL_NAME} using requestId "${request.id}". `
    + 'Once it is approved, repeat this call with the same arguments to perform it.',
  rejected: (tool) =>
    `The tool "${tool}" requires approval, and this exact call was rejected. Nothing was `
    + 'executed, and polling will not change that. Do not repeat the call with these arguments.',
  spent: (tool) =>
    `The tool "${tool}" requires approval, and the approval for this exact call was `
    + 'already used by another call. Nothing was executed. Ask again to request a new one.',
}

const CONFIRMATION_RECORDS: RecordKind = {
  reason: 'confirmation',
  fingerprints: agentConfirmationFingerprints,
  keysFromEnv: () => agentConfirmationKeysFromEnv(),
  anonymous: (tool) =>
    `The tool "${tool}" asks the calling user to confirm before it runs, and this call carries `
    + 'no identified caller to ask. Nothing was executed and no request was recorded.',
  pending: (tool, _request, origin) =>
    `The tool "${tool}" asks the calling user to confirm before it runs. Nothing was executed. `
    + (origin === 'created'
      ? 'A request was created and the user has been notified. '
      : 'A request for this exact call is already waiting for the user. ')
    + 'Once they confirm, repeat this call with the same arguments to perform it.',
  rejected: (tool) =>
    `The tool "${tool}" asks the calling user to confirm before it runs, and the user declined `
    + 'this exact call. Nothing was executed, and polling will not change that. Do not repeat the '
    + 'call with these arguments.',
  spent: (tool) =>
    `The tool "${tool}" asks the calling user to confirm before it runs, and the confirmation for `
    + 'this exact call was already used by another call. Nothing was executed. Ask again to '
    + 'request a new one.',
}

/**
 * A lookup on tool + *raw* arguments' fingerprint + principal: a pending or rejected
 * match refuses without a second record or notification (polling by re-calling would
 * page people per poll); a rejection blocks only while its record is live. Consumed
 * *before* dispatch, one attempt not one success: else concurrent calls pass and a
 * crash is replayable.
 */
async function gateRecord(
  kind: RecordKind,
  tool: DerivedAgentTool,
  args: Record<string, unknown>,
  context: ApprovalGateContext,
): Promise<HeldVerdict> {
  if (context.principal === null) {
    return { allowed: false, reason: kind.reason, message: kind.anonymous(tool.toolName) }
  }

  const [fingerprint, ...older] = await kind.fingerprints(args, context.keys ?? kind.keysFromEnv())
  const principalKey = agentApprovalPrincipalKey(context.principal)
  const now = context.now()

  // One query per fingerprint until one matches, the current one first: a
  // record filed since the last rotation answers in a single lookup.
  let existing = await context.store.findMatch({ tool: tool.toolName, fingerprint: fingerprint!, principalKey })
  for (const candidate of older) {
    if (existing) break
    existing = await context.store.findMatch({ tool: tool.toolName, fingerprint: candidate, principalKey })
  }

  // A confirmation never answers for an approval, should the fingerprints ever meet.
  if (existing && kind.reason === 'approval' && existing.kind === 'confirmation') existing = null

  if (existing) {
    if (agentApprovalUsableAt(existing, now)) {
      const usable = existing
      return {
        allowed: true,
        spend: async () => {
          if (await context.store.consume(usable.id)) return { allowed: true }
          // Another call spent this record between the lookup and here. Refused
          // without filing a new request: `usable` is the pre-race copy, so
          // falling through would read it as "no usable match" and open a fresh
          // record and notification for every losing call.
          return recordRefusal(kind, 'spent', kind.spent(tool.toolName), usable)
        },
      }
    }

    const status = agentApprovalStatusAt(existing, now)
    if (status === 'pending') return pendingVerdict(kind, tool, existing, 'pending')
    // Expiry is asked separately, and only here. `agentApprovalStatusAt` reports
    // a rejection forever, which is right for `guren_approval_status` but as a
    // *block* would denylist that exact call for that principal permanently,
    // with no remedy short of deleting the row.
    if (status === 'rejected' && !agentApprovalExpiredAt(existing, now)) {
      return recordRefusal(
        kind,
        'rejected',
        kind.rejected(tool.toolName),
        existing,
        existing.resolvedAt ? { resolvedAt: existing.resolvedAt } : {},
      )
    }
  }

  const request = buildAgentApprovalRequest(
    {
      tool: tool.toolName,
      input: context.redact(args),
      fingerprint: fingerprint!,
      principal: context.principal,
      ttlMs: context.ttlMs,
      ...(kind.reason === 'confirmation' ? { kind: 'confirmation' as const } : {}),
    },
    now,
  )
  // Persisted first, then announced: a notification for a record that does not
  // exist sends someone to a request they cannot answer.
  await context.store.create(request)
  context.notify(request)

  return pendingVerdict(kind, tool, request, 'created')
}

/**
 * One builder for the three refusals, so the fields an agent parses cannot come
 * to differ between them. Every refusal states that nothing was executed in the
 * message *and* the body: an error plus a tool name is exactly the shape an
 * agent retries.
 */
function recordRefusal(
  kind: RecordKind,
  status: 'pending' | 'rejected' | 'spent',
  message: string,
  request: AgentApprovalRequest,
  extra: Record<string, unknown> = {},
): Extract<GateVerdict, { allowed: false }> {
  return {
    allowed: false,
    reason: kind.reason,
    message,
    body: {
      status,
      requestId: request.id,
      tool: request.tool,
      requestedAt: request.requestedAt,
      expiresAt: request.expiresAt,
      executed: false,
      ...extra,
    },
  }
}

/**
 * The refusal for a call that is waiting on a person. `pollWith` rides only
 * here, and only for approvals: this is the one answer a caller should come back
 * to, where a rejection is told not to poll and a spent record to ask again.
 */
function pendingVerdict(
  kind: RecordKind,
  tool: DerivedAgentTool,
  request: AgentApprovalRequest,
  origin: 'created' | 'pending',
): Extract<GateVerdict, { allowed: false }> {
  return recordRefusal(
    kind,
    'pending',
    kind.pending(tool.toolName, request, origin),
    request,
    kind.pollWith ? { pollWith: kind.pollWith } : {},
  )
}

/**
 * The scope half alone — what `guren_preflight` checks before rehearsing a call
 * (RFC 0016 §5.4). Checking requires the *same* scope as calling, or the
 * companion becomes a probe of tools the token cannot call. Approval is not
 * applied: a rehearsal executes nothing, and approval gates an ability rather
 * than knowledge; never reaching {@link gateApproval}, it files and pages nothing.
 */
export function gatePreflight(
  tool: DerivedAgentTool,
  abilities: readonly string[],
  options: ScopeGateOptions = {},
): GateVerdict {
  if (!scopesAllowTool(abilities, scopedShape(tool))) {
    return {
      allowed: false,
      reason: 'scope',
      message:
        `${options.scopeSubject ?? DEFAULT_SCOPE_SUBJECT} do not grant the tool "${tool.toolName}".`,
    }
  }

  return { allowed: true }
}

/** The two fields the scope grammar judges a tool by. */
export function scopedShape(tool: DerivedAgentTool): { name: string; readOnly: boolean } {
  return { name: tool.toolName, readOnly: tool.annotations.readOnlyHint }
}
