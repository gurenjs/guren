import { Param, sql } from 'drizzle-orm'
import type { SimpleCondition, WhereCondition } from '../QueryBuilder'
import { resolveColumn } from './drizzle-conditions'
import type { DrizzleDatabase, DrizzleLikeSelect } from './drizzle-types'

interface CompiledSelect {
  execute(values: Record<string, unknown>): Promise<unknown[]>
}

type CompiledTables = WeakMap<object, Map<string, CompiledSelect>>

/** Shapes kept per table. A read past it is built as it would be without the cache. */
const MAX_SHAPES = 100
/** An IN list is a shape per length. */
const MAX_LIST_LENGTH = 32
const VALUE_OPERATORS: ReadonlySet<SimpleCondition['operator']> = new Set(['=', '!=', '>', '<', '>=', '<='])

const databases = new WeakMap<object, CompiledTables>()

/**
 * Keeps the statements drizzle builds for `db`'s reads. Building one is most of
 * what a small read costs in process (about 40 of 85 µs on Bun 1.4.5). A
 * transaction's handle is another object, so its reads are built every time.
 */
export function compileSelectsOn(db: object): void {
  databases.set(db, new WeakMap())
}

function isScalar(value: unknown): boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean' || value instanceof Date
}

/**
 * A custom type's `toDriver` may answer with SQL (`lower(...)`), which drizzle writes
 * into the statement. Behind a placeholder it would be sent as the parameter instead.
 */
function isCustomColumn(table: unknown, field: string): boolean {
  return (resolveColumn(table, field) as { columnType?: string }).columnType === 'PgCustomColumn'
}

function isCompilable(table: unknown, condition: WhereCondition): condition is SimpleCondition {
  if (condition.type !== 'simple' || isCustomColumn(table, condition.field)) return false
  if (VALUE_OPERATORS.has(condition.operator)) return isScalar(condition.value)
  return condition.operator === 'in'
    && Array.isArray(condition.value)
    && condition.value.length > 0
    && condition.value.length <= MAX_LIST_LENGTH
    && condition.value.every(isScalar)
}

export interface SelectBounds {
  limit?: number
  offset?: number
}

/**
 * The rows of a select whose statement depends only on `shape`, on which bounds it
 * has and on the field, operator and list length of each condition, or `undefined`
 * for one that must be built. `build` gets a placeholder for each value, encoded by
 * its column as the value itself would be, and one for each bound.
 */
export function runCompiledSelect(
  db: DrizzleDatabase,
  table: unknown,
  shape: readonly unknown[],
  conditions: readonly WhereCondition[] | null,
  bounds: SelectBounds,
  build: (conditions: readonly WhereCondition[], bounds: SelectBounds) => DrizzleLikeSelect,
): Promise<unknown[]> | undefined {
  const tables = databases.get(db)
  if (!tables || !conditions?.every((condition): condition is SimpleCondition => isCompilable(table, condition))) return undefined
  // Drizzle leaves a negative limit out of the statement.
  if (bounds.limit !== undefined && !(bounds.limit >= 0)) return undefined

  const key = JSON.stringify([
    shape,
    conditions.map(({ field, operator, value }) => [field, operator, Array.isArray(value) ? value.length : 0]),
    Object.keys(bounds),
  ])
  let compiled = tables.get(table as object)
  if (!compiled) {
    compiled = new Map()
    tables.set(table as object, compiled)
  }

  let select = compiled.get(key)
  if (!select) {
    if (compiled.size >= MAX_SHAPES) return undefined
    const query = build(withPlaceholders(table, conditions), {
      ...('limit' in bounds ? { limit: placeholder('limit') } : {}),
      ...('offset' in bounds ? { offset: placeholder('offset') } : {}),
    })
    // `false` is what drizzle passes for a query it does not keep. With a name it asks
    // the client to prepare the statement whatever `withPreparedStatements` allows.
    select = (query as unknown as { prepare(name: false): CompiledSelect }).prepare(false)
    compiled.set(key, select)
  }

  return select.execute({ ...conditions.flatMap((condition) => condition.value), ...bounds })
}

function withPlaceholders(table: unknown, conditions: readonly SimpleCondition[]): SimpleCondition[] {
  let index = 0
  return conditions.map((condition) => {
    const column = resolveColumn(table, condition.field)
    const next = (): Param => new Param(placeholder(index++), column)
    return { ...condition, value: Array.isArray(condition.value) ? condition.value.map(next) : next() }
  })
}

/** Typed as the number it stands for: drizzle's `limit()` and `offset()` take either. */
function placeholder(name: string | number): number {
  return sql.placeholder(String(name)) as unknown as number
}
