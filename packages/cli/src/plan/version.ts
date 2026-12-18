/** Apart from `schema.ts` so the rendered page can name it without bundling the validator. */
export const PLAN_VERSION = 8

/**
 * Every version this CLI reads. Each holds none of what a later one reads: 2 `providers`, `config`, `env`,
 * `navigation` (RFC 0040 §5); 3 `triggeredBy`, a flow `event` node, `expect.sideEffects` (RFC 0044 §4);
 * 4 a behaviour's `command`, `expect.exitCode`, `expect.order` (RFC 0046 §3); 5 `screens` (RFC 0040 §5);
 * 6 `expect.rows` (RFC 0047 §2) and `stamps` (RFC 0040 §5); 7 a behaviour's `seed` (RFC 0048 §1); 8 an action's
 * `noBody` and `authorization.anyUser` (RFC 0030 §1).
 */
export const SUPPORTED_PLAN_VERSIONS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8]

/** The version that reads `providers`, `config`, `env` and `navigation`: what a revision adding the first entry moves a version 1 plan to. */
export const ENTRY_SECTIONS_VERSION = 2

/** The version that reads the event flow: a side effect's `triggeredBy`, a flow's `event` node and a behaviour's `expect.sideEffects`. */
export const EVENT_FLOW_VERSION = 3

/** The version that reads a behaviour's `command`, `expect.exitCode` and `expect.order`. */
export const COMMAND_BEHAVIOUR_VERSION = 4

/** The version that reads `screens`, the order that builds a plan's added screens first. */
export const SCREENS_FIRST_VERSION = 5

/** The version that reads a behaviour's `expect.rows`. */
export const EXPECTED_ROWS_VERSION = 6

/** The version that reads `stamps`, the context a revision of a proposed plan took beside its baseline. */
export const REVISION_STAMPS_VERSION = 6

/** The version that reads a behaviour's `seed`. */
export const SEEDED_ROWS_VERSION = 7

/** The version that reads an action's `noBody` and `authorization.anyUser`. */
export const ACTION_DECLARATIONS_VERSION = 8

/** The shape {@link VERSIONED_CONTENT} reads, kept free of the schema so the page and the revision can use it. */
export interface VersionedPlanContent {
  providers?: unknown
  config?: unknown
  env?: unknown
  navigation?: unknown
  screens?: unknown
  stamps?: unknown
  sideEffects?: ReadonlyArray<{ triggeredBy?: unknown }>
  flows?: ReadonlyArray<{ nodes: ReadonlyArray<{ kind: string }> }>
  controllers?: ReadonlyArray<{ actions: ReadonlyArray<{ noBody?: unknown; authorization: { anyUser?: unknown } }> }>
  tasks?: ReadonlyArray<{ acceptance: ReadonlyArray<{ command?: unknown; seed?: unknown; expect: { sideEffects?: unknown; exitCode?: unknown; order?: unknown; rows?: unknown } }> }>
}

/**
 * The one rule for which version a plan's content needs (RFC 0044 §4): the schema refuses a plan
 * below it, and a revision moves a plan up to the lowest version that holds its content, never down.
 */
export const VERSIONED_CONTENT: ReadonlyArray<{ version: number; holds: (plan: VersionedPlanContent) => string[] }> = [
  {
    version: ENTRY_SECTIONS_VERSION,
    holds: (plan) => (['providers', 'config', 'env', 'navigation'] as const).filter((key) => plan[key] !== undefined),
  },
  {
    version: EVENT_FLOW_VERSION,
    holds: (plan) => [
      ...((plan.sideEffects ?? []).some((effect) => effect.triggeredBy !== undefined) ? ['sideEffects.triggeredBy'] : []),
      ...((plan.flows ?? []).some((flow) => flow.nodes.some((node) => node.kind === 'event')) ? ['flows.nodes (event)'] : []),
      ...((plan.tasks ?? []).some((task) => task.acceptance.some((behaviour) => behaviour.expect.sideEffects !== undefined)) ? ['tasks.acceptance.expect.sideEffects'] : []),
    ],
  },
  {
    version: COMMAND_BEHAVIOUR_VERSION,
    holds: (plan) => {
      const behaviours = (plan.tasks ?? []).flatMap((task) => task.acceptance)
      return [
        ...(behaviours.some((behaviour) => behaviour.command !== undefined) ? ['tasks.acceptance.command'] : []),
        ...(behaviours.some((behaviour) => behaviour.expect.exitCode !== undefined) ? ['tasks.acceptance.expect.exitCode'] : []),
        ...(behaviours.some((behaviour) => behaviour.expect.order !== undefined) ? ['tasks.acceptance.expect.order'] : []),
      ]
    },
  },
  {
    version: SCREENS_FIRST_VERSION,
    holds: (plan) => (plan.screens === undefined ? [] : ['screens']),
  },
  {
    version: EXPECTED_ROWS_VERSION,
    holds: (plan) =>
      (plan.tasks ?? []).some((task) => task.acceptance.some((behaviour) => behaviour.expect.rows !== undefined)) ? ['tasks.acceptance.expect.rows'] : [],
  },
  {
    version: REVISION_STAMPS_VERSION,
    holds: (plan) => (plan.stamps === undefined ? [] : ['stamps']),
  },
  {
    version: SEEDED_ROWS_VERSION,
    holds: (plan) => ((plan.tasks ?? []).some((task) => task.acceptance.some((behaviour) => behaviour.seed !== undefined)) ? ['tasks.acceptance.seed'] : []),
  },
  {
    version: ACTION_DECLARATIONS_VERSION,
    holds: (plan) => {
      const actions = (plan.controllers ?? []).flatMap((controller) => controller.actions)
      return [
        ...(actions.some((action) => action.noBody !== undefined) ? ['controllers.actions.noBody'] : []),
        ...(actions.some((action) => action.authorization.anyUser !== undefined) ? ['controllers.actions.authorization.anyUser'] : []),
      ]
    },
  },
]

/** The lowest version that reads everything `plan` holds, never below `from`. */
export function versionFor(plan: VersionedPlanContent, from: number): number {
  return VERSIONED_CONTENT.reduce((version, rule) => (rule.holds(plan).length > 0 ? Math.max(version, rule.version) : version), from)
}
