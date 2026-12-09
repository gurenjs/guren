/**
 * What a seeded row of a plan model may set and must set (RFC 0048 §2, §3): the model's attributes as
 * the plan leaves them, read from the plan for an added model and from the application's table for any
 * other. `plan:seed-values` and `plan:seed-required` judge a seed by it, and the tests scaffold writes
 * an `unwritten()` value for each required attribute a seed leaves out.
 */

import { isAutoIncrementPrimaryKey } from '../schema-columns'
import { findTable, isUnreadable, type PlanAppState } from './app-state'
import type { PlanColumn, PlanDraft, PlanModel } from './schema'

/** A plan model's attributes as the plan leaves them: its columns, the table's other columns under their planned names, and the ones an insert needs. */
export type SeedAttributes = { known: Set<string>; required: string[]; opaque: boolean; planned: PlanColumn[] } | { unreadable: string } | { missing: string }

export function seedAttributes(model: PlanModel, tables: PlanAppState['tables']): SeedAttributes {
  const planned = model.columns.filter((column) => column.change.kind !== 'drop')
  const needs = (column: PlanColumn, keys: number): boolean => !column.nullable && column.default === undefined && !isAutoIncrementPrimaryKey(column, keys)
  if (model.change.kind === 'add') {
    const keys = planned.filter((column) => column.primaryKey).length
    return { known: new Set(planned.map((column) => column.name)), required: planned.filter((column) => needs(column, keys)).map((column) => column.name), opaque: false, planned }
  }
  const lookup = model.tableRenamedFrom ?? model.table
  if (isUnreadable(tables)) return { unreadable: tables.unreadable }
  // A rename an implementation already applied leaves the table under its new name.
  const table = findTable(tables, lookup, null) ?? (model.tableRenamedFrom === undefined ? undefined : findTable(tables, model.table, null))
  if (table === undefined) return { missing: lookup }
  const gone = new Set(model.columns.flatMap((column) => column.change.kind === 'drop' ? [column.name] : column.change.kind === 'rename' ? [column.change.from] : []))
  const renamed = new Map(planned.flatMap((column) => column.change.kind === 'rename' ? [[column.change.from, column.name] as const] : []))
  const dropped = new Set(model.columns.flatMap((column) => column.change.kind === 'drop' ? [column.name] : []))
  const required = new Set((table.required ?? []).filter((name) => !dropped.has(name)).map((name) => renamed.get(name) ?? name))
  for (const column of planned) {
    if (column.change.kind === 'existing') continue
    if (column.nullable || column.default !== undefined) required.delete(column.name)
    // A rename keeps the column's builder, runtime default included, which the table's reading already carries.
    else if (column.change.kind === 'rename') continue
    // An altered key may be filled on insert (serial, identity), which the plan's column does not say.
    else if (column.change.kind === 'add' ? needs(column, 0) : !column.primaryKey) required.add(column.name)
  }
  return {
    known: new Set([...planned.map((column) => column.name), ...table.columns.filter((name) => !gone.has(name))]),
    required: [...required],
    opaque: table.opaqueColumns === true,
    planned,
  }
}

/** The attributes an insert of each root model a seed names needs, by model id; a model whose attributes cannot be read is absent. */
export function seedRequiredColumns(plan: PlanDraft, tables: PlanAppState['tables']): Record<string, string[]> {
  const seeded = new Set(plan.tasks.flatMap((task) => task.acceptance.flatMap((behaviour) => (behaviour.seed ?? []).map((row) => row.model))))
  const required: Record<string, string[]> = {}
  for (const model of plan.models) {
    if (!seeded.has(model.id) || model.module !== undefined) continue
    const read = seedAttributes(model, tables)
    if ('required' in read) required[model.id] = read.required
  }
  return required
}
