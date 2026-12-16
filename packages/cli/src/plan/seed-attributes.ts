/**
 * What a seeded row of a plan model may set and must set (RFC 0048 §2, §3): the model's attributes as
 * the plan leaves them, read from the plan for an added model and from the application's table for any
 * other. `plan:seed-values` and `plan:seed-required` judge a seed by it, and the tests scaffold writes
 * each value as the literal its attribute takes and an `unwritten()` one for a required attribute left out.
 */

import { isAutoIncrementPrimaryKey } from '../schema-columns'
import { findTable, isUnreadable, type PlanAppState, type PlanAppTable } from './app-state'
import type { SchemaDialect } from '../schema-parser'
import type { ModelCreateOptions } from './model-create-options'
import type { PlanColumn, PlanDraft, PlanModel } from './schema'
import { planColumnLiteral, type SeedLiteral } from './seed-literals'

/** A plan model's attributes as the plan leaves them: its columns, the table's other columns under their planned names, and the ones an insert needs. */
export type SeedAttributes =
  | { known: Set<string>; required: string[]; opaque: boolean; planned: PlanColumn[]; literals: Record<string, SeedLiteral>; nullable: string[]; unique: string[][]; createOnly?: string[]; dialect?: SchemaDialect }
  | { unreadable: string }
  | { missing: string }

/** An existing model's readable create options, by its class name before or after a rename; none for an added model, which the scaffold writes without them. */
export function modelCreateOptions(model: PlanModel, create: PlanAppState['modelCreate']): ModelCreateOptions | undefined {
  if (model.change.kind === 'add') return { optional: [], require: [] }
  return (model.change.kind === 'rename' ? create?.[model.change.from] : undefined) ?? create?.[model.name]
}

/** `options` reshapes what an insert needs and may set (`optionalOnCreate`, `requireOnCreate`); without it the table alone decides. */
export function seedAttributes(model: PlanModel, tables: PlanAppState['tables'], options?: ModelCreateOptions): SeedAttributes {
  const reshaped = options === undefined || 'unreadable' in options ? undefined : options
  const read = tableAttributes(model, tables)
  if (!('required' in read) || reshaped === undefined) return read
  const fields = reshaped.fields ?? {}
  return {
    ...read,
    known: new Set([...read.known, ...reshaped.require, ...Object.keys(fields)]),
    required: [...new Set([...read.required.filter((name) => !reshaped.optional.includes(name)), ...reshaped.require])],
    // A column of the same name keeps its own literal.
    literals: { ...fields, ...read.literals },
    createOnly: Object.keys(fields).filter((name) => !Object.hasOwn(read.literals, name)),
  }
}

function tableAttributes(model: PlanModel, tables: PlanAppState['tables']): SeedAttributes {
  const planned = model.columns.filter((column) => column.change.kind !== 'drop')
  const needs = (column: PlanColumn, keys: number): boolean => !column.nullable && column.default === undefined && !isAutoIncrementPrimaryKey(column, keys)
  const dialect = isUnreadable(tables) ? undefined : tables.find((table) => table.module === null)?.dialect
  // Only a `date` reads back as another type on another dialect (a Date on MySQL).
  const literalOf = (column: PlanColumn): SeedLiteral | undefined =>
    dialect === undefined && column.type === 'date' ? undefined : planColumnLiteral(dialect ?? 'pg', column.type)
  const plannedLiterals = (columns: PlanColumn[]): Array<[string, SeedLiteral]> => columns.flatMap((column) => {
    const literal = literalOf(column)
    return literal === undefined ? [] : [[column.name, literal]]
  })
  // A plan's key spans every column it marks, and a single-column unique is the column's own flag.
  const plannedUnique = (columns: PlanColumn[]): string[][] => {
    const keys = columns.filter((column) => column.primaryKey).map((column) => column.name)
    return distinctSets([
      ...(keys.length > 0 ? [keys] : []),
      ...columns.filter((column) => column.unique).map((column) => [column.name]),
      ...model.indexes.filter((index) => index.unique).map((index) => index.columns),
    ])
  }
  if (model.change.kind === 'add') {
    const keys = planned.filter((column) => column.primaryKey).length
    return {
      known: new Set(planned.map((column) => column.name)),
      required: planned.filter((column) => needs(column, keys)).map((column) => column.name),
      opaque: false,
      planned,
      literals: Object.fromEntries(plannedLiterals(planned)),
      nullable: planned.filter((column) => column.nullable).map((column) => column.name),
      unique: plannedUnique(planned),
      ...(dialect === undefined ? {} : { dialect }),
    }
  }
  const lookup = model.tableRenamedFrom ?? model.table
  if (isUnreadable(tables)) return { unreadable: tables.unreadable }
  // A rename an implementation already applied leaves the table under its new name; a SQL name wins over an unrelated export's identifier.
  const named = (name: string): PlanAppTable | undefined => tables.find((candidate) => candidate.module === null && candidate.tableName === name) ?? findTable(tables, name, null)
  const table = named(lookup) ?? (model.tableRenamedFrom === undefined ? undefined : named(model.table))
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
  const changed = planned.filter((column) => column.change.kind === 'add' || column.change.kind === 'alter')
  const changedLiterals = new Set(plannedLiterals(changed).map(([name]) => name))
  const key = plannedKey(table.primaryKey ?? [], changed, dropped, renamed)
  return {
    known: new Set([...planned.map((column) => column.name), ...table.columns.filter((name) => !gone.has(name))]),
    required: [...required],
    opaque: table.opaqueColumns === true,
    planned,
    // An added or altered column takes the plan's type; any other keeps its builder, so its mode, as the table reads it, decides the literal.
    literals: Object.fromEntries([
      ...Object.entries(table.literals ?? {}).filter(([name]) => !dropped.has(name)).map(([name, literal]) => [renamed.get(name) ?? name, literal] as const),
      ...plannedLiterals(changed),
    ].filter(([name]) => !changed.some((column) => column.name === name) || changedLiterals.has(name))),
    nullable: [
      ...(table.nullable ?? []).filter((name) => !dropped.has(name)).map((name) => renamed.get(name) ?? name).filter((name) => !changed.some((column) => column.name === name)),
      ...changed.filter((column) => column.nullable).map((column) => column.name),
    ],
    // A changed column's own unique flag replaces what the table had; a set losing a dropped column is gone.
    unique: distinctSets([
      ...(key.length > 0 ? [key] : []),
      ...(table.unique ?? [])
        .filter((set) => !set.some((name) => dropped.has(name)))
        .map((set) => set.map((name) => renamed.get(name) ?? name))
        .filter((set) => set.length > 1 || !changed.some((column) => column.name === set[0])),
      ...changed.filter((column) => column.unique).map((column) => [column.name]),
      ...model.indexes.filter((index) => index.unique).map((index) => index.columns),
    ]),
    ...(table.dialect === undefined ? {} : { dialect: table.dialect }),
  }
}

/** The key as the plan leaves it: an unstated `primaryKey` keeps a column where the table has it, a stated one adds or removes it. */
function plannedKey(key: readonly string[], changed: readonly PlanColumn[], dropped: ReadonlySet<string>, renamed: ReadonlyMap<string, string>): string[] {
  if (key.some((name) => dropped.has(name))) return []
  const kept = key.map((name) => renamed.get(name) ?? name).filter((name) => changed.find((column) => column.name === name)?.primaryKey !== false)
  return [...kept, ...changed.filter((column) => column.primaryKey === true && !kept.includes(column.name)).map((column) => column.name)]
}

function distinctSets(sets: string[][]): string[][] {
  const seen = new Set<string>()
  return sets.filter((set) => {
    const key = JSON.stringify([...set].sort())
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** What the tests scaffold writes a seeded row of a root model from (RFC 0048 §3). */
export interface SeedModelFacts {
  /** The attributes an insert needs. */
  required: readonly string[]
  /** The literal each attribute whose type reads takes; a value of any other is left to write by hand. */
  literals: Readonly<Record<string, SeedLiteral>>
  /** The attributes a seeded `null` may be written for. */
  nullable: readonly string[]
  /** The attributes with a literal that only the create payload takes (an authenticatable model's `password`), which no inserted row holds; absent when there are none. */
  createOnly?: readonly string[]
  /** Whether the insert returns the row, which a later row's reference, the sign-in or a path parameter reads; MySQL has no RETURNING, so `forceCreate()` gives the driver's result. */
  returnsRow: boolean
  /** Each set of attributes two rows may not share (a key, a unique column or index); absent when none is known. */
  unique?: ReadonlyArray<readonly string[]>
}

/**
 * The facts of each root model a seed names, by model id; a model whose attributes cannot be read is
 * absent, and its rows are left to write by hand. An existing model's create options reshape what an
 * insert needs; one whose options do not read, or that the reading has no entry for, is absent too.
 */
export function seedModelFacts(plan: PlanDraft, tables: PlanAppState['tables'], create: PlanAppState['modelCreate']): Record<string, SeedModelFacts> {
  const seeded = new Set(plan.tasks.flatMap((task) => task.acceptance.flatMap((behaviour) => (behaviour.seed ?? []).map((row) => row.model))))
  const facts: Record<string, SeedModelFacts> = {}
  for (const model of plan.models) {
    if (!seeded.has(model.id) || model.module !== undefined) continue
    const options = modelCreateOptions(model, create)
    if (options === undefined || 'unreadable' in options) continue
    const read = seedAttributes(model, tables, options)
    if (!('required' in read)) continue
    facts[model.id] = {
      required: read.required,
      literals: read.literals,
      nullable: read.nullable,
      returnsRow: read.dialect !== undefined && read.dialect !== 'mysql',
      ...(read.createOnly?.length ? { createOnly: read.createOnly } : {}),
      ...(read.unique.length > 0 ? { unique: read.unique } : {}),
    }
  }
  return facts
}
