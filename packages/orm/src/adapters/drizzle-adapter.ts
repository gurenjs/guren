import { and, asc, count, desc, eq, inArray, isNull, max, min, sql } from 'drizzle-orm'
import type { AnyColumn, SQL } from 'drizzle-orm'
import { DECIMAL_LITERAL } from '../increment-amount'
import type { IncrementValue } from '../increment-amount'
import { CONCURRENT_READS, DEFAULT_IN_LIST_SIZE } from '../internal-keys'
import type { AdapterQueryOptions, FindManyOptions, OrderByClause, PlainObject, WhereClause } from '../Model'
import type { AggregateFunction, ORMAdapterAdvanced, WhereCondition } from '../QueryBuilder'
import { runCompiledSelect, type SelectBounds } from './compiled-selects'
import { buildDrizzleConditions, resolveColumn } from './drizzle-conditions'
import { configureConnection, currentConnection, transactionInContext } from './drizzle-connection'
import type { DrizzleDatabase, DrizzleLikeSelect, DrizzleLikeInsertResult, DrizzleLikeUpdate, DrizzleLikeDelete } from './drizzle-types'
import { isPromiseLike } from './is-promise-like'

function withConditions(query: DrizzleLikeSelect, table: unknown, conditions: readonly WhereCondition[]): DrizzleLikeSelect {
  if (typeof query.where !== 'function') return query
  const clause = buildDrizzleConditions(table, [...conditions])
  return clause ? (query.where(clause) as DrizzleLikeSelect) : query
}

function withLimit(query: DrizzleLikeSelect, limit: number | undefined): DrizzleLikeSelect {
  return typeof query.limit === 'function' && limit !== undefined ? query.limit(limit) : query
}

function selectedColumns(table: unknown, fields: readonly string[]): Record<string, unknown> {
  const columns = table as DrizzleTableLike
  return Object.fromEntries(
    fields.map((field) => {
      if (!columns[field]) {
        throw new Error(`DrizzleAdapter: unknown column "${field}" on provided table.`)
      }
      return [field, columns[field]]
    }),
  )
}

/** Null for a clause no read is kept for: one with nothing to match, or naming an unknown column. */
function equalityConditions(table: unknown, where: WhereClause | undefined): WhereCondition[] | null {
  const entries = where && typeof where === 'object' ? Object.entries(where) : []
  if (entries.length === 0 || entries.some(([field]) => !(table as DrizzleTableLike)[field])) return null
  return entries.map(([field, value]) => ({ type: 'simple', field, operator: '=', value }))
}

/** Drivers report a count as a number, a bigint or a decimal string. */
function toCount(value: unknown): number {
  const total = Number(value ?? 0)
  return Number.isNaN(total) ? 0 : total
}

/** A drizzle 1.x column's `dataType` leads with its JS kind (`number int32`, `string numeric`); 0.x has only the kind. */
function columnKind(column: unknown): string {
  const dataType = (column as { dataType?: unknown }).dataType
  return typeof dataType === 'string' ? dataType.split(' ')[0] : ''
}

/**
 * Drivers disagree on an aggregate's wire type (postgres-js and mysql2 send
 * `sum(int)` as a decimal string, bun:sqlite as a number), so the column's kind
 * decides, never the driver.
 */
function decodeAggregate(fn: AggregateFunction, column: unknown, field: string, raw: unknown): unknown {
  const kind = columnKind(column)
  if (raw === null || raw === undefined) {
    if (fn !== 'sum') return null
    return kind === 'bigint' ? 0n : kind === 'string' ? '0' : 0
  }

  if (kind === 'number') {
    const value = Number(raw)
    // Only an integer literal can be rounded by Number(); a float column's large total is a legitimate value.
    if (typeof raw === 'string' && /^-?\d+$/.test(raw) && !Number.isSafeInteger(value)) {
      throw new RangeError(
        `DrizzleAdapter: ${fn}("${field}") is ${String(raw)}, past Number.MAX_SAFE_INTEGER; declare the column with mode: 'bigint'.`,
      )
    }
    return value
  }
  if (kind === 'bigint') {
    return fn === 'avg' ? String(raw) : typeof raw === 'bigint' ? raw : BigInt(String(raw))
  }
  if (kind === 'string') return String(raw)
  return raw
}

function connection() {
  const runtime = currentConnection()
  if (!runtime) throw new Error('DrizzleAdapter: database has not been configured. Call DrizzleAdapter.configure(db).')
  return runtime
}

async function resolveList(result: DrizzleLikeSelect): Promise<unknown[]> {
  if (isPromiseLike(result)) {
    return result as unknown as Promise<unknown[]>
  }

  if (typeof result.all === 'function') {
    return result.all()
  }

  if (typeof result.get === 'function') {
    const item = await result.get()
    return item ? [item] : []
  }

  return []
}

type DrizzleTableLike = Record<string, unknown>

function resolveWhere(table: unknown, where?: WhereClause): unknown {
  if (!where || typeof where !== 'object') {
    return where
  }

  const tableRecord = table as DrizzleTableLike
  const clauses = Object.entries(where)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => {
      const column = tableRecord[key] as AnyColumn | undefined

      if (!column) {
        throw new Error(`DrizzleAdapter: unknown column "${key}" on provided table.`)
      }

      if (Array.isArray(value)) {
        return inArray(column, value)
      }

      if (value === null) {
        return isNull(column)
      }

      return eq(column, value)
    })
    .filter(Boolean)

  if (clauses.length === 0) {
    return undefined
  }

  if (clauses.length === 1) {
    return clauses[0]
  }

  return and(...clauses)
}

function resolveOrder(table: unknown, orderBy?: OrderByClause): unknown[] | undefined {
  if (!orderBy || orderBy.length === 0) {
    return undefined
  }

  const tableRecord = table as DrizzleTableLike
  return orderBy.map(({ column, direction }) => {
    const columnRef = tableRecord[column] as AnyColumn | undefined

    if (!columnRef) {
      throw new Error(`DrizzleAdapter: unknown column "${column}" on provided table.`)
    }

    return direction === 'desc' ? desc(columnRef) : asc(columnRef)
  })
}

async function resolveSingle(result: DrizzleLikeSelect): Promise<unknown | null> {
  if (isPromiseLike(result)) {
    const list = (await (result as unknown as Promise<unknown[]>)) ?? []
    return Array.isArray(list) ? list[0] ?? null : (list ?? null)
  }

  if (typeof result.get === 'function') {
    const item = await result.get()
    return item ?? null
  }

  if (typeof result.all === 'function') {
    const list = await result.all()
    return list[0] ?? null
  }

  return null
}

async function resolveMutation(result: DrizzleLikeInsertResult | DrizzleLikeUpdate | DrizzleLikeDelete): Promise<unknown> {
  if (isPromiseLike(result)) {
    return result as unknown as Promise<unknown>
  }

  if ('returning' in result && typeof result.returning === 'function') {
    const rows = await result.returning()
    return Array.isArray(rows) ? rows[0] ?? rows : rows
  }

  if ('run' in result && typeof result.run === 'function') {
    return result.run()
  }

  return result
}

/**
 * Eagerly call `.returning()` if available: bun-sqlite's query builders are
 * thenable, so `resolveMutation`'s `isPromiseLike` check would otherwise win
 * first and the driver would hand back a RunResult instead of rows.
 */
async function resolveWithReturning<T>(query: unknown): Promise<{ usedReturning: boolean; row: T | undefined }> {
  if (query && typeof query === 'object' && 'returning' in query && typeof (query as Record<string, unknown>).returning === 'function') {
    const rows = await (query as { returning: () => Promise<unknown> }).returning()
    return {
      usedReturning: true,
      row: (Array.isArray(rows) ? rows[0] : rows) as T | undefined,
    }
  }
  return { usedReturning: false, row: undefined }
}

/** A string-typed column that still holds a number: `numeric`/`decimal` (unsigned too) and a bigint in string mode. */
const NUMERIC_STRING_DETAILS = new Set(['numeric', 'unumeric', 'int64', 'uint64'])

/**
 * Refuses `column + amount` where SQL would not add: SQLite stores `'one' + 1`
 * as `1` and `1.5` in an integer column, both without an error. `dataType` is
 * `number int32`, `number uint32`, `bigint int64`, `string numeric`, `string`,
 * `boolean`, `object date`, …; a `custom` column is the database's to judge.
 */
function assertAddable(column: AnyColumn, field: string, amount: IncrementValue): void {
  const dataType = (column as { dataType?: unknown }).dataType
  if (typeof dataType !== 'string') return
  const [kind, detail = ''] = dataType.split(' ')
  const refused = kind === 'string' ? !NUMERIC_STRING_DETAILS.has(detail) : kind === 'boolean' || kind === 'object' || kind === 'array'
  if (refused) {
    throw new TypeError(`DrizzleAdapter: cannot add to "${field}", a ${dataType} column; increment() and decrement() take a numeric column.`)
  }
  const fractional = typeof amount === 'number' ? !Number.isInteger(amount) : typeof amount === 'string' && amount.includes('.')
  if (fractional && /^u?int\d/.test(detail)) {
    throw new TypeError(`DrizzleAdapter: cannot add ${String(amount)} to "${field}", an integer column.`)
  }
}

/** `String(number)` of a finite number, a bigint, or a decimal string: digits, one point, an exponent. */
const NUMERIC_LITERAL = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/

/**
 * The amount as a SQL literal. A bound amount reaches each driver in its own
 * encoding: D1 takes no bigint, the Data API sends one as a string, and MySQL
 * reads a bound string as a double, which a `decimal` column cannot afford.
 */
function amountLiteral(amount: IncrementValue): SQL {
  const literal = String(amount)
  if (typeof amount === 'string' ? !DECIMAL_LITERAL.test(literal) : !NUMERIC_LITERAL.test(literal)) {
    throw new TypeError(`DrizzleAdapter: increment amount ${JSON.stringify(literal)} is not a numeric literal.`)
  }
  return sql.raw(literal)
}

/**
 * Where each driver reports the rows a write matched: postgres-js and bun-sql
 * `count` (on the result array itself), node-postgres and neon `rowCount`,
 * mysql2 and pglite `affectedRows`, libsql `rowsAffected`, bun:sqlite and
 * better-sqlite3 `changes`, D1 `meta.changes`, the Data API `numberOfRecordsUpdated`.
 */
const AFFECTED_ROW_KEYS = ['count', 'rowCount', 'affectedRows', 'rowsAffected', 'changes', 'numberOfRecordsUpdated'] as const

function readAffectedRows(value: unknown): number | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  for (const key of AFFECTED_ROW_KEYS) {
    if (typeof record[key] === 'number') return record[key]
  }
  const meta = record.meta as Record<string, unknown> | null | undefined
  return typeof meta?.changes === 'number' ? meta.changes : undefined
}

/**
 * Runs a write that has no RETURNING and resolves to the driver's count. The
 * result's own keys come first: postgres-js resolves to an array carrying
 * `count`, mysql2 to `[ResultSetHeader, fields]`. Throws after the write when
 * the driver reports no count, rather than answer with a guess.
 */
async function countAffectedRows(query: DrizzleLikeUpdate | DrizzleLikeDelete): Promise<number> {
  const result = await resolveMutation(query)
  const affected = readAffectedRows(result) ?? (Array.isArray(result) ? readAffectedRows(result[0]) : undefined)
  if (affected === undefined) {
    throw new Error('DrizzleAdapter: the write ran, but the driver reported no count of the rows it changed.')
  }
  return affected
}

/**
 * Runs an update and counts the rows it changed: the RETURNING rows where the
 * dialect has them (`column` keeps each one small), else the driver's count.
 */
async function countChangedRows(query: DrizzleLikeUpdate, column: AnyColumn): Promise<number> {
  if (typeof query.returning === 'function') {
    return (await query.returning({ value: column })).length
  }
  return countAffectedRows(query)
}

export const DrizzleAdapter: ORMAdapterAdvanced & {
  configure(db: DrizzleDatabase): void
  getDatabase<TDatabase extends DrizzleDatabase = DrizzleDatabase>(): TDatabase
  [CONCURRENT_READS](queryOptions?: AdapterQueryOptions): boolean
} = {
  configure: configureConnection,

  getDatabase<TDatabase extends DrizzleDatabase = DrizzleDatabase>(): TDatabase {
    return connection().database as TDatabase
  },

  // Never inside a transaction: whether one transaction handle takes statements
  // in parallel, and what a failing one does to the rest, differs per driver.
  [CONCURRENT_READS](queryOptions?: AdapterQueryOptions): boolean {
    return !queryOptions?.trx && !transactionInContext()
  },

  maxInListSize(): number {
    return currentConnection()?.maxInListSize() ?? DEFAULT_IN_LIST_SIZE
  },

  async findMany<TRecord extends PlainObject = PlainObject>(
    table: unknown,
    options?: FindManyOptions<TRecord>,
    queryOptions?: AdapterQueryOptions,
  ): Promise<TRecord[]> {
    return connection().run(queryOptions, async (db) => {
      let query = db.select().from(table)
      const { where, orderBy, limit, offset } = options ?? {}

      if (typeof query.where === 'function') {
        const clause = resolveWhere(table, where)
        if (clause) {
          query = query.where(clause) as DrizzleLikeSelect
        }
      }

      if (typeof query.orderBy === 'function') {
        const clauses = resolveOrder(table, orderBy as OrderByClause)
        if (clauses && clauses.length > 0) {
          query = query.orderBy(...clauses) as DrizzleLikeSelect
        }
      }

      if (typeof query.limit === 'function' && typeof limit === 'number') {
        query = query.limit(limit) as DrizzleLikeSelect
      }

      if (typeof query.offset === 'function' && typeof offset === 'number') {
        query = query.offset(offset) as DrizzleLikeSelect
      }

      const rows = await resolveList(query)
      return rows as TRecord[]
    })
  },

  async count<TRecord extends PlainObject = PlainObject>(
    table: unknown,
    where?: WhereClause<TRecord>,
    queryOptions?: AdapterQueryOptions,
  ): Promise<number> {
    return connection().run(queryOptions, async (db) => {
      let query = db.select({ value: count() }).from(table)

      if (typeof query.where === 'function') {
        const clause = resolveWhere(table, where)
        if (clause) {
          query = query.where(clause) as DrizzleLikeSelect
        }
      }

      const rows = await resolveList(query)
      return toCount((rows[0] as { value?: unknown } | undefined)?.value)
    })
  },

  async findUnique<TRecord extends PlainObject = PlainObject>(
    table: unknown,
    where: WhereClause<TRecord>,
    queryOptions?: AdapterQueryOptions,
  ): Promise<TRecord | null> {
    return connection().run(queryOptions, async (db) => {
      // `find(value, key)` reaches here with non-unique keys, so bound the read.
      const compiled = runCompiledSelect(db, table, ['findUnique'], equalityConditions(table, where), { limit: 1 }, (conditions, { limit }) =>
        withLimit(withConditions(db.select().from(table), table, conditions), limit))
      if (compiled) return ((await compiled)[0] as TRecord | undefined) ?? null

      let query = db.select().from(table)

      if (typeof query.where === 'function') {
        const clause = resolveWhere(table, where)
        if (clause) {
          query = query.where(clause) as DrizzleLikeSelect
        }
      }

      const row = await resolveSingle(withLimit(query, 1))
      if (row == null) {
        return null
      }

      return row as TRecord
    })
  },

  async create<TRecord = PlainObject>(
    table: unknown,
    data: PlainObject,
    writeOptions?: AdapterQueryOptions,
  ): Promise<TRecord> {
    return connection().run(writeOptions, async (db) => {
      const query = db.insert(table).values(data)
      const { usedReturning, row } = await resolveWithReturning<TRecord>(query)
      if (usedReturning) return row as TRecord
      const result = await resolveMutation(query)
      return result as TRecord
    })
  },

  async update<TRecord extends PlainObject = PlainObject>(
    table: unknown,
    where: WhereClause<TRecord>,
    data: PlainObject,
    writeOptions?: AdapterQueryOptions,
  ): Promise<TRecord> {
    return connection().run(writeOptions, async (db) => {
      if (!db.update) {
        throw new Error('DrizzleAdapter: configured database does not support updates.')
      }

      const clause = resolveWhere(table, where)
      const finalQuery = clause ? db.update(table).set(data).where(clause) : db.update(table).set(data)
      const { usedReturning, row } = await resolveWithReturning<TRecord>(finalQuery)
      if (usedReturning) return row as TRecord
      const result = await resolveMutation(finalQuery)
      return result as TRecord
    })
  },

  async delete<TRecord extends PlainObject = PlainObject>(
    table: unknown,
    where: WhereClause<TRecord>,
    writeOptions?: AdapterQueryOptions,
  ): Promise<number | PlainObject | void> {
    return connection().run(writeOptions, async (db) => {
      if (!db.delete) {
        throw new Error('DrizzleAdapter: configured database does not support deletes.')
      }

      const clause = resolveWhere(table, where)
      const finalQuery = clause ? db.delete(table).where(clause) : db.delete(table)
      const { usedReturning, row } = await resolveWithReturning<PlainObject>(finalQuery)
      if (usedReturning) return row
      const result = await resolveMutation(finalQuery)
      return result as number | PlainObject | void
    })
  },

  async findManyAdvanced<TRecord extends PlainObject = PlainObject>(
    table: unknown,
    conditions: WhereCondition[],
    options: {
      orderBy?: OrderByClause
      limit?: number
      offset?: number
      select?: string[]
    },
    queryOptions?: AdapterQueryOptions,
  ): Promise<TRecord[]> {
    return connection().run(queryOptions, async (db) => {
      const { select, orderBy, limit, offset } = options
      const build = (bound: readonly WhereCondition[], bounds: SelectBounds): DrizzleLikeSelect => {
        const source = select && select.length > 0 ? db.select(selectedColumns(table, select)) : db.select()
        let query = withConditions(source.from(table), table, bound)

        if (typeof query.orderBy === 'function') {
          const clauses = resolveOrder(table, orderBy)
          if (clauses && clauses.length > 0) {
            query = query.orderBy(...clauses) as DrizzleLikeSelect
          }
        }

        query = withLimit(query, bounds.limit)
        if (typeof query.offset === 'function' && bounds.offset !== undefined) {
          query = query.offset(bounds.offset) as DrizzleLikeSelect
        }
        return query
      }

      const bounds: SelectBounds = {
        ...(typeof limit === 'number' ? { limit } : {}),
        // Drizzle writes no OFFSET for 0 or NaN, so neither is a bound of the statement.
        ...(typeof offset === 'number' && offset ? { offset } : {}),
      }
      const compiled = runCompiledSelect(db, table, ['findMany', select, orderBy], conditions, bounds, build)
      return (await (compiled ?? resolveList(build(conditions, bounds)))) as TRecord[]
    })
  },

  // oxlint-disable-next-line no-unused-vars -- phantom type parameter, kept because it is part of the public signature
  async countAdvanced<TRecord extends PlainObject = PlainObject>(
    table: unknown,
    conditions: WhereCondition[],
    queryOptions?: AdapterQueryOptions,
  ): Promise<number> {
    return connection().run(queryOptions, async (db) => {
      const build = (bound: readonly WhereCondition[]): DrizzleLikeSelect =>
        withConditions(db.select({ value: count() }).from(table), table, bound)
      const compiled = runCompiledSelect(db, table, ['count'], conditions, {}, build)
      const rows = await (compiled ?? resolveList(build(conditions)))
      return toCount((rows[0] as { value?: unknown } | undefined)?.value)
    })
  },

  async aggregateAdvanced(
    table: unknown,
    fn: AggregateFunction,
    field: string,
    conditions: WhereCondition[],
    queryOptions?: AdapterQueryOptions,
  ): Promise<unknown> {
    return connection().run(queryOptions, async (db) => {
      const column = resolveColumn(table, field)
      const expression = fn === 'min' ? min(column) : fn === 'max' ? max(column) : sql`${sql.raw(fn)}(${column})`
      const query = withConditions(db.select({ value: expression }).from(table), table, conditions)
      const rows = (await resolveList(query)) as Array<{ value?: unknown }>
      return decodeAggregate(fn, column, field, rows[0]?.value ?? null)
    })
  },

  executor(queryOptions?: AdapterQueryOptions): unknown {
    return connection().executor(queryOptions)
  },

  queueExecution<TQuery>(query: TQuery, queryOptions?: AdapterQueryOptions): TQuery {
    return connection().queueExecution(query, queryOptions)
  },

  async countByAdvanced(
    table: unknown,
    field: string,
    conditions: WhereCondition[],
    queryOptions?: AdapterQueryOptions,
  ): Promise<Array<{ key: unknown; count: number }>> {
    return connection().run(queryOptions, async (db) => {
      const column = (table as DrizzleTableLike)[field]
      if (!column) {
        throw new Error(`DrizzleAdapter: unknown column "${field}" on provided table.`)
      }

      let query = withConditions(db.select({ key: column, value: count() }).from(table), table, conditions)

      if (typeof query.groupBy !== 'function') {
        throw new Error('DrizzleAdapter: configured database does not support groupBy().')
      }
      query = query.groupBy(column)

      const rows = (await resolveList(query)) as Array<{ key: unknown; value?: unknown }>
      return rows.map(({ key, value }) => ({ key, count: toCount(value) }))
    })
  },

  async updateAdvanced<TRecord extends PlainObject = PlainObject>(
    table: unknown,
    conditions: WhereCondition[],
    data: PlainObject,
    writeOptions?: AdapterQueryOptions,
  ): Promise<TRecord> {
    return connection().run(writeOptions, async (db) => {
      if (!db.update) {
        throw new Error('DrizzleAdapter: configured database does not support updates.')
      }

      const clause = buildDrizzleConditions(table, conditions)
      const finalQuery = clause ? db.update(table).set(data).where(clause) : db.update(table).set(data)
      const { usedReturning, row } = await resolveWithReturning<TRecord>(finalQuery)
      if (usedReturning) return row as TRecord
      const result = await resolveMutation(finalQuery)
      return result as TRecord
    })
  },

  async updateCountAdvanced(
    table: unknown,
    conditions: WhereCondition[],
    data: PlainObject,
    writeOptions?: AdapterQueryOptions,
  ): Promise<number> {
    return connection().run(writeOptions, async (db) => {
      if (!db.update) {
        throw new Error('DrizzleAdapter: configured database does not support updates.')
      }

      const clause = buildDrizzleConditions(table, conditions)
      return countAffectedRows(clause ? db.update(table).set(data).where(clause) : db.update(table).set(data))
    })
  },

  async incrementAdvanced(
    table: unknown,
    conditions: WhereCondition[],
    field: string,
    amount: IncrementValue,
    writeOptions?: AdapterQueryOptions,
  ): Promise<number> {
    return connection().run(writeOptions, async (db) => {
      if (!db.update) {
        throw new Error('DrizzleAdapter: configured database does not support updates.')
      }
      const delta = amountLiteral(amount)
      const column = resolveColumn(table, field)
      assertAddable(column, field, amount)
      const data = { [field]: sql`${column} + ${delta}` }
      const clause = buildDrizzleConditions(table, conditions)
      return countChangedRows(clause ? db.update(table).set(data).where(clause) : db.update(table).set(data), column)
    })
  },

  // oxlint-disable-next-line no-unused-vars -- phantom type parameter, kept because it is part of the public signature
  async deleteAdvanced<TRecord extends PlainObject = PlainObject>(
    table: unknown,
    conditions: WhereCondition[],
    writeOptions?: AdapterQueryOptions,
  ): Promise<number | PlainObject | void> {
    return connection().run(writeOptions, async (db) => {
      if (!db.delete) {
        throw new Error('DrizzleAdapter: configured database does not support deletes.')
      }

      const clause = buildDrizzleConditions(table, conditions)
      const finalQuery = clause ? db.delete(table).where(clause) : db.delete(table)
      const { usedReturning, row } = await resolveWithReturning<PlainObject>(finalQuery)
      if (usedReturning) return row
      const result = await resolveMutation(finalQuery)
      return result as number | PlainObject | void
    })
  },

  async deleteCountAdvanced(
    table: unknown,
    conditions: WhereCondition[],
    writeOptions?: AdapterQueryOptions,
  ): Promise<number> {
    return connection().run(writeOptions, async (db) => {
      if (!db.delete) {
        throw new Error('DrizzleAdapter: configured database does not support deletes.')
      }

      const clause = buildDrizzleConditions(table, conditions)
      return countAffectedRows(clause ? db.delete(table).where(clause) : db.delete(table))
    })
  },

  async transaction<TResult>(callback: (trx: unknown) => Promise<TResult>): Promise<TResult> {
    return connection().transaction(callback)
  },
}
