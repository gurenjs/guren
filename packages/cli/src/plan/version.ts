/** Apart from `schema.ts` so the rendered page can name it without bundling the validator. */
export const PLAN_VERSION = 3

/**
 * Every version this CLI reads. A version 1 plan holds no `providers`, `config`, `env` or
 * `navigation` section (RFC 0040 §5); a version 2 plan no `triggeredBy`, flow `event` node or
 * `expect.sideEffects` (RFC 0044 §4).
 */
export const SUPPORTED_PLAN_VERSIONS: readonly number[] = [1, 2, 3]

/** The version that reads `providers`, `config`, `env` and `navigation`: what a revision adding the first entry moves a version 1 plan to. */
export const ENTRY_SECTIONS_VERSION = 2

/** The version that reads the event flow: a side effect's `triggeredBy`, a flow's `event` node and a behaviour's `expect.sideEffects`. */
export const EVENT_FLOW_VERSION = 3

/** The shape {@link VERSIONED_CONTENT} reads, kept free of the schema so the page and the revision can use it. */
export interface VersionedPlanContent {
  providers?: unknown
  config?: unknown
  env?: unknown
  navigation?: unknown
  sideEffects?: ReadonlyArray<{ triggeredBy?: unknown }>
  flows?: ReadonlyArray<{ nodes: ReadonlyArray<{ kind: string }> }>
  tasks?: ReadonlyArray<{ acceptance: ReadonlyArray<{ expect: { sideEffects?: unknown } }> }>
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
]

/** The lowest version that reads everything `plan` holds, never below `from`. */
export function versionFor(plan: VersionedPlanContent, from: number): number {
  return VERSIONED_CONTENT.reduce((version, rule) => (rule.holds(plan).length > 0 ? Math.max(version, rule.version) : version), from)
}
