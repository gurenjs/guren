import type { PlanAcceptance, PlanSeedRow } from './schema'

/** A seeded row as one line of prose, for readers that print a behaviour's setup (RFC 0048 §1). */
export function seedRowText(row: PlanSeedRow): string {
  const values = [...(row.values ?? []).map((value) => `${value.name} = ${value.json}`), ...(row.refs ?? []).map((ref) => `${ref.name} = ${ref.row}.${ref.column ?? 'id'}`)]
  return `the ${row.model} row "${row.as}"${values.length > 0 ? ` with ${values.join(', ')}` : ''}`
}

/** A behaviour's setup: the prose `given`, then each seeded row. Empty only when the behaviour starts from nothing. */
export function behaviourSetup(behaviour: Pick<PlanAcceptance, 'given' | 'seed'>): string[] {
  return [...behaviour.given, ...(behaviour.seed ?? []).map(seedRowText)]
}
