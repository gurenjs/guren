import type { PlanAcceptance, PlanDraft, PlanSeedRow } from './schema'

/** A seeded row as one line of prose, for readers that print a behaviour's setup (RFC 0048 §1). */
export function seedRowText(row: PlanSeedRow): string {
  const values = [...(row.values ?? []).map((value) => `${value.name} = ${value.json}`), ...(row.refs ?? []).map((ref) => `${ref.name} = ${ref.row}.${ref.column ?? 'id'}`)]
  return `the ${row.model} row "${row.as}"${values.length > 0 ? ` with ${values.join(', ')}` : ''}`
}

/** A behaviour's setup: the prose `given`, then each seeded row. Empty only when the behaviour starts from nothing. */
export function behaviourSetup(behaviour: Pick<PlanAcceptance, 'given' | 'seed'>): string[] {
  return [...behaviour.given, ...(behaviour.seed ?? []).map(seedRowText)]
}

/** The seeded row a behaviour signs in as: the one its actor names (RFC 0048 §3). `guest` and a command's test sign in as nobody. */
export function actorRow(behaviour: Pick<PlanAcceptance, 'actor' | 'seed' | 'command'>): PlanSeedRow | undefined {
  if (behaviour.actor === 'guest' || behaviour.command !== undefined) return undefined
  return behaviour.seed?.filter((row) => row.as === behaviour.actor).at(-1)
}

/** Whether some behaviour signs in as a seeded row, which is when `plan:seed-actor` needs the introspected app. */
export function planSignsInAsSeededRow(plan: Pick<PlanDraft, 'tasks'>): boolean {
  return plan.tasks.some((task) => task.acceptance.some((behaviour) => actorRow(behaviour) !== undefined))
}

/** The models a behaviour seeds rows of, each once, in the order the rows name them. */
export function seededModels(behaviour: Pick<PlanAcceptance, 'seed'>): string[] {
  return [...new Set((behaviour.seed ?? []).map((row) => row.model))]
}
