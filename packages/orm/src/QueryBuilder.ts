import { and, asc, desc } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { buildDrizzleConditions, resolveColumn } from './adapters/drizzle-conditions'
import { signedAmount } from './increment-amount'
import type { IncrementValue } from './increment-amount'
import { BULK_DELETE, PHYSICAL_DELETE, PREPARED_UPDATE, RAW_RESULTS, READ_TRANSFORMS, SEAL_SCOPES } from './internal-keys'
import { DEFAULT_PAGINATION_SIZE } from './Model'
import { readsMayOverlap } from './concurrent-reads'
import { ModelNotFoundException } from './ModelNotFoundException'
import { groupConditionSequence } from './where-conditions'
import type {
  AdapterQueryOptions,
  FindManyOptions,
  Model,
  ORMAdapter,
  OrderByClause,
  OrderDirection,
  PaginatedResult,
  ModelPaginationMeta,
  PlainObject,
} from './Model'

type FieldKey<TRecord extends PlainObject> = keyof TRecord & string

export type AggregateFunction = 'sum' | 'avg' | 'min' | 'max'

/**
 * A sum comes back in the column's own kind: drizzle types `numeric`/`decimal`
 * as `string` so no digit is lost, and a sum of one stays exact the same way.
 */
export type SumValue<TValue> = unknown extends TValue
  ? number | bigint | string
  : NonNullable<TValue> extends number
    ? number
    : NonNullable<TValue> extends bigint
      ? bigint
      : NonNullable<TValue> extends string
        ? string
        : never

/** An average is fractional, so only a `number` column's stays a `number`; exact kinds render as a decimal string. */
export type AvgValue<TValue> = unknown extends TValue
  ? number | string
  : NonNullable<TValue> extends number
    ? number
    : NonNullable<TValue> extends bigint | string
      ? string
      : never

/**
 * Columns `sum()`/`avg()` accept; any name on an untyped record (`withTrashed()`'s).
 * A text column is a `string` too, which the type cannot tell from `numeric`.
 */
export type NumericFieldKey<TRecord extends PlainObject> = string extends keyof TRecord
  ? string
  : {
      [K in FieldKey<TRecord>]: [SumValue<TRecord[K]>] extends [never] ? never : K
    }[FieldKey<TRecord>]

/**
 * What `increment()`/`decrement()` add: a plain number, or the column's own
 * kind ({@link SumValue}), so a `numeric`/`decimal` column takes a decimal string.
 * A text column is a `string` too; the adapter refuses that one at runtime.
 */
export type IncrementAmount<TValue> = [SumValue<TValue>] extends [never] ? never : SumValue<TValue> | number

type DrizzleSelectable = { select: (...args: any[]) => any } // eslint-disable-line @typescript-eslint/no-explicit-any

/** A Drizzle select builder as `toDrizzle(query)` needs it: something to add a where clause to. */
export type DrizzleWhereable = { where: (...args: any[]) => unknown } // eslint-disable-line @typescript-eslint/no-explicit-any

type DrizzlePageable = {
  orderBy: (...columns: SQL[]) => unknown
  limit: (limit: number) => unknown
  offset: (offset: number) => unknown
}

/** What `toDrizzle()` promises of `select().from(table)`; hand it a query of your own for joins. */
export interface DrizzleSelectQuery<TRow> extends PromiseLike<TRow[]> {
  where(clause: SQL | undefined): this
  orderBy(...columns: Array<SQL | SQL.Aliased | object>): this
  limit(limit: number): this
  offset(offset: number): this
}

export type WhereOperator = '=' | '!=' | '>' | '<' | '>=' | '<=' | 'like' | 'in' | 'not in' | 'is null' | 'is not null'

// The database scans every row an offset skips, so a deeper page waits for the COUNT and reads the clamped page.
const MAX_SPECULATIVE_OFFSET = 10_000

const VALUELESS_OPERATOR_HELPERS: Readonly<Record<string, 'whereNull' | 'whereNotNull'>> = {
  'is null': 'whereNull',
  'is not null': 'whereNotNull',
}

export interface SimpleCondition {
  type: 'simple'
  field: string
  operator: WhereOperator
  value: unknown
}

export interface GroupCondition {
  type: 'group'
  boolean: 'and' | 'or'
  conditions: WhereCondition[]
}

export type WhereCondition = SimpleCondition | GroupCondition

/**
 * Composes a parenthesized condition group. Only the conditions added on the
 * nested builder are read back — ordering, limits, eager loads and terminal
 * calls made inside the callback are not part of the group.
 */
export type WhereGroupCallback<TRecord extends PlainObject = PlainObject> = (
  query: QueryBuilder<TRecord>,
) => void

export interface QueryBuilderOptions {
  orderBy: Array<{ column: string; direction: OrderDirection }>
  limitValue?: number
  offsetValue?: number
  selectFields?: readonly string[]
  trx?: unknown
}

/**
 * What one execution narrows, without writing it onto the builder: a `first()`
 * or a `paginate()` that mutated `options` would leave the builder describing
 * its own last page.
 */
interface QueryOverrides {
  limit?: number
  offset?: number
  select?: readonly string[]
  orderBy?: QueryBuilderOptions['orderBy']
}

/**
 * A callback that further constrains the query that fetches an eager-loaded
 * relation. Registered through the object form of {@link QueryBuilder.with}.
 */
export type EagerLoadConstraint = (q: QueryBuilder) => void

/**
 * Constraint callbacks keyed by the relation path they constrain, naming the
 * exact level: `posts` the head, `posts.comments` the leaf.
 */
export type EagerLoadConstraints = ReadonlyMap<string, EagerLoadConstraint>

/**
 * Fluent query builder for the Guren ORM. Thenable, so awaiting a builder
 * resolves to the result of `get()`.
 *
 * @example
 * const active = await User.where('active', true)
 */
export class QueryBuilder<
  TRecord extends PlainObject = PlainObject,
  TResult extends PlainObject = TRecord,
> {
  private conditions: WhereCondition[] = []
  private scopeConditions: WhereCondition[] = []
  /** Fold this up wherever a nested builder's conditions are (pushCallbackGroup). */
  private droppedUndefinedFilters = false
  private options: QueryBuilderOptions = { orderBy: [] }
  private modelClass: typeof Model
  private table: unknown
  private adapter: ORMAdapter
  private eagerLoad: string[] = []
  private eagerLoadConstraints: Map<string, EagerLoadConstraint> = new Map()

  constructor(modelClass: typeof Model, options: { trx?: unknown } = {}) {
    this.modelClass = modelClass
    this.table = modelClass.resolveTable()
    this.adapter = modelClass.getAdapter()
    this.options.trx = options.trx
  }

  /**
   * Add a where condition (AND): `where(field, value)`,
   * `where(field, operator, value)`, `where(object)` for several equality
   * checks, or `where(callback)` for a parenthesized group.
   */
  where(callback: WhereGroupCallback<TRecord>): this
  where<TKey extends FieldKey<TRecord>>(field: TKey, value: TRecord[TKey]): this
  where<TKey extends FieldKey<TRecord>>(field: TKey, operator: WhereOperator, value: unknown): this
  where(conditions: Partial<Record<FieldKey<TRecord>, unknown>>): this
  where(
    fieldOrConditions: FieldKey<TRecord> | Partial<Record<FieldKey<TRecord>, unknown>> | WhereGroupCallback<TRecord>,
    operatorOrValue?: unknown,
    value?: unknown,
  ): this {
    if (typeof fieldOrConditions === 'function') {
      this.pushCallbackGroup(fieldOrConditions, 'and')
      return this
    }

    if (typeof fieldOrConditions === 'object' && fieldOrConditions !== null) {
      this.conditions.push(...this.simpleConditionsFrom(fieldOrConditions))
      return this
    }

    const field = fieldOrConditions as string

    if (arguments.length === 2) {
      this.refuseOperatorAsValue('where', field, operatorOrValue)
      this.addSimpleCondition(field, Array.isArray(operatorOrValue) ? 'in' : '=', operatorOrValue)
    } else {
      this.addSimpleCondition(field, operatorOrValue as WhereOperator, value)
    }

    return this
  }

  /**
   * Same overloads as `where()`, joined with OR. With a callback the group is
   * parenthesized whole: `(preceding conditions) OR (callback group)`.
   */
  orWhere(callback: WhereGroupCallback<TRecord>): this
  orWhere<TKey extends FieldKey<TRecord>>(field: TKey, value: TRecord[TKey]): this
  orWhere<TKey extends FieldKey<TRecord>>(field: TKey, operator: WhereOperator, value: unknown): this
  orWhere(conditions: Partial<Record<FieldKey<TRecord>, unknown>>): this
  orWhere(
    fieldOrConditions: FieldKey<TRecord> | Partial<Record<FieldKey<TRecord>, unknown>> | WhereGroupCallback<TRecord>,
    operatorOrValue?: unknown,
    value?: unknown,
  ): this {
    if (typeof fieldOrConditions === 'function') {
      this.pushCallbackGroup(fieldOrConditions, 'or')
      return this
    }

    const orConditions: SimpleCondition[] = []

    if (typeof fieldOrConditions === 'object' && fieldOrConditions !== null) {
      orConditions.push(...this.simpleConditionsFrom(fieldOrConditions))
    } else {
      const field = fieldOrConditions as string

      if (arguments.length === 2) {
        this.refuseOperatorAsValue('orWhere', field, operatorOrValue)
        orConditions.push({ type: 'simple', field, operator: Array.isArray(operatorOrValue) ? 'in' : '=', value: operatorOrValue })
      } else {
        orConditions.push({ type: 'simple', field, operator: operatorOrValue as WhereOperator, value })
      }
    }

    if (orConditions.length > 0) {
      this.conditions.push({
        type: 'group',
        boolean: 'or',
        conditions: orConditions,
      })
    }

    return this
  }

  whereNull(field: FieldKey<TRecord>): this {
    this.addSimpleCondition(field, 'is null', null)
    return this
  }

  whereNotNull(field: FieldKey<TRecord>): this {
    this.addSimpleCondition(field, 'is not null', null)
    return this
  }

  whereIn<TKey extends FieldKey<TRecord>>(field: TKey, values: readonly TRecord[TKey][]): this {
    this.addSimpleCondition(field, 'in', values)
    return this
  }

  whereNotIn<TKey extends FieldKey<TRecord>>(field: TKey, values: readonly TRecord[TKey][]): this {
    this.addSimpleCondition(field, 'not in', values)
    return this
  }

  /** Can be called multiple times to sort by multiple columns. */
  orderBy(field: FieldKey<TRecord>, direction: OrderDirection = 'asc'): this {
    this.options.orderBy.push({ column: field, direction })
    return this
  }

  limit(n: number): this {
    this.options.limitValue = n
    return this
  }

  offset(n: number): this {
    this.options.offsetValue = n
    return this
  }

  /**
   * Narrows the row to these columns. The model's accessors are then skipped:
   * one reading a column `fields` left out would fabricate a value from
   * `undefined`. Casts still apply to the columns that are there.
   */
  select<TKey extends FieldKey<TRecord>>(...fields: readonly TKey[]): QueryBuilder<TRecord, Pick<TRecord, TKey>> {
    this.options.selectFields = [...fields]
    return this as unknown as QueryBuilder<TRecord, Pick<TRecord, TKey>>
  }

  /** Apply a named query scope defined on the model. */
  scope(name: string): this {
    const modelScopes = (this.modelClass as typeof Model & { scopes?: Record<string, (q: QueryBuilder<any>) => QueryBuilder<any>> }).scopes // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!modelScopes || typeof modelScopes[name] !== 'function') {
      throw new Error(`${this.modelClass.name}: unknown scope "${name}".`)
    }
    modelScopes[name](this)
    return this
  }

  /**
   * Eager-load relationships by name, dot path, or an object of constraint
   * callbacks, each run after the foreign-key filter on exactly the level its key
   * names. Pitfalls: a top-level `orWhere()` ORs against the foreign-key filter
   * (group it); `select()` must keep the relation's key column or the relation is
   * empty; `limit()` caps the whole result set, not each parent's share.
   */
  with(...relations: (string | Record<string, EagerLoadConstraint>)[]): this {
    for (const rel of relations) {
      if (typeof rel === 'string') {
        if (!this.eagerLoad.includes(rel)) this.eagerLoad.push(rel)
      } else {
        for (const [name, constraint] of Object.entries(rel)) {
          if (!this.eagerLoad.includes(name)) this.eagerLoad.push(name)
          this.eagerLoadConstraints.set(name, constraint)
        }
      }
    }
    return this
  }

  async get(): Promise<TResult[]> {
    return this.fetch()
  }

  /**
   * Runs the query and hands back the rows as the adapter read them. Symbol-keyed
   * and never re-exported: a named public method here would be a supported way to
   * read past a model's casts.
   */
  async [RAW_RESULTS](): Promise<TResult[]> {
    return this.fetchRaw()
  }

  /** The one read pipeline: rows, then eager loads, then the model's transforms. */
  private async fetch(overrides?: QueryOverrides): Promise<TResult[]> {
    return this.finishRows(this.executeQuery(overrides))
  }

  private async finishRows(rows: Promise<TResult[]>): Promise<TResult[]> {
    const results = await this.loadEagerRelations(await rows)
    const projected = (this.options.selectFields?.length ?? 0) > 0
    return this.modelClass[READ_TRANSFORMS](results, projected)
  }

  /**
   * The COUNT, and the rows of whichever page it settles on. Where the adapter
   * allows and the offset is shallow, the requested page's rows are read beside the
   * COUNT; they stand only when that page is in range, else the clamped page is read
   * after the COUNT, as it always is otherwise. Eager loads run on the rows that stand only.
   */
  private readPage(requested: number, perPage: number): { total: Promise<number>; rows(page: number): Promise<TResult[]> } {
    const total = this.count()
    const pageRows = (page: number) => this.fetch({ limit: perPage, offset: (page - 1) * perPage })
    const offset = (requested - 1) * perPage
    if (!Number.isSafeInteger(offset) || offset > MAX_SPECULATIVE_OFFSET || !readsMayOverlap(this.adapter, { trx: this.options.trx })) {
      return { total, rows: pageRows }
    }

    const early = this.executeQuery({ limit: perPage, offset })
    // Discarded unread when the COUNT fails or the page is out of range.
    early.catch(() => undefined)
    return { total, rows: (page) => page === requested ? this.finishRows(early) : pageRows(page) }
  }

  private async fetchRaw(overrides?: QueryOverrides): Promise<TResult[]> {
    // Eager loads first: a loader matches child rows to their parents on the raw
    // key values, and a cast on either side would stop the two from matching.
    return this.loadEagerRelations(await this.executeQuery(overrides))
  }

  async first(): Promise<TResult | null> {
    // Same contract as Model.find(): an evaporated filter would hand back an
    // arbitrary row rather than the "no match" the caller asked about.
    if (this.filtersEvaporated()) return null
    const results = await this.fetch({ limit: 1 })
    return results[0] ?? null
  }

  /** @throws ModelNotFoundException (404) if no record matches. */
  async firstOrFail(): Promise<TResult> {
    const record = await this.first()
    if (record === null) {
      throw new ModelNotFoundException(this.modelClass.name)
    }
    return record
  }

  async count(): Promise<number> {
    if (typeof this.adapter.count === 'function' && !this.hasConditions()) {
      return this.adapter.count(this.table, undefined, { trx: this.options.trx })
    }

    const advancedAdapter = this.adapter as ORMAdapterAdvanced
    if (typeof advancedAdapter.countAdvanced === 'function') {
      return advancedAdapter.countAdvanced(this.table, this.effectiveConditions(), { trx: this.options.trx })
    }

    const results = await this.executeQuery()
    return results.length
  }

  /**
   * @internal Row count per distinct value of `field`, as one grouped COUNT
   * where the adapter issues it. Without `countByAdvanced` the rows are loaded
   * and counted here, narrowed to that one column where the adapter can project
   * and whole where it cannot.
   */
  async countBy(field: FieldKey<TRecord>): Promise<Map<unknown, number>> {
    const advancedAdapter = this.adapter as ORMAdapterAdvanced
    const counts = new Map<unknown, number>()

    if (typeof advancedAdapter.countByAdvanced === 'function') {
      const rows = await advancedAdapter.countByAdvanced(this.table, field, this.effectiveConditions(), { trx: this.options.trx })
      for (const { key, count } of rows) counts.set(key, count)
      return counts
    }

    for (const row of await this.executeQuery({ select: [field] })) {
      const key = (row as PlainObject)[field]
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return counts
  }

  /**
   * Sum of `field` over the matching rows, in the column's own kind (see
   * {@link SumValue}); no rows sum to that kind's zero. Like `count()`, it
   * ignores `limit()`/`offset()`. A throw from an integer column means the
   * total is past `Number.MAX_SAFE_INTEGER`: declare the column in bigint mode.
   */
  async sum<TKey extends NumericFieldKey<TRecord>>(field: TKey): Promise<SumValue<TRecord[TKey]>> {
    return this.aggregate('sum', field) as Promise<SumValue<TRecord[TKey]>>
  }

  /** Average of `field` over the matching rows; `null` when none match. */
  async avg<TKey extends NumericFieldKey<TRecord>>(field: TKey): Promise<AvgValue<TRecord[TKey]> | null> {
    return this.aggregate('avg', field) as Promise<AvgValue<TRecord[TKey]> | null>
  }

  /** Smallest `field` over the matching rows, decoded as the column is; `null` when none match. */
  async min<TKey extends FieldKey<TRecord>>(field: TKey): Promise<NonNullable<TRecord[TKey]> | null> {
    return this.aggregate('min', field) as Promise<NonNullable<TRecord[TKey]> | null>
  }

  /** Largest `field` over the matching rows, decoded as the column is; `null` when none match. */
  async max<TKey extends FieldKey<TRecord>>(field: TKey): Promise<NonNullable<TRecord[TKey]> | null> {
    return this.aggregate('max', field) as Promise<NonNullable<TRecord[TKey]> | null>
  }

  /** Whether any row matches. Reads at most one row and runs no casts, accessors or eager loads. */
  async exists(): Promise<boolean> {
    if (this.filtersEvaporated()) return false
    const rows = await this.executeQuery({ limit: 1, orderBy: [] })
    return rows.length > 0
  }

  /**
   * The model's conditions, global scopes included, as one Drizzle `SQL`
   * fragment for a hand-built query; `undefined` when there are none. Combine
   * it with `and()`: a second `.where()` on a Drizzle builder replaces the first.
   * @example db.select().from(posts).where(and(Post.newQuery().toSql(), gt(posts.views, 100)))
   */
  toSql(): SQL | undefined {
    return buildDrizzleConditions(this.table, this.effectiveConditions())
  }

  /**
   * A Drizzle select carrying {@link toSql}, `orderBy()`, `limit()` and `offset()`; a later `.where()` is AND-ed with the conditions.
   * No argument: `select().from(table)` narrowed by `select()`, on this builder's `trx`, else the open transaction, else the database.
   * With a query (`db.select({ ... }).from(posts).leftJoin(...)`): that query, keeping its Drizzle type and selection.
   * Rows are Drizzle's either way: no casts, accessors or eager loads.
   */
  toDrizzle(): DrizzleSelectQuery<TResult>
  toDrizzle<TQuery extends DrizzleWhereable>(query: TQuery): TQuery
  toDrizzle(query?: DrizzleWhereable): unknown {
    const target = query ?? this.selectFromTable()
    if (!target || typeof target.where !== 'function') {
      throw new Error(`${this.modelClass.name}: toDrizzle() needs a Drizzle select; what it reached has no where().`)
    }

    const scoped = this.toSql()
    const replaceWhere = target.where.bind(target)
    // Drizzle keeps one `config.where`: applying the scopes over a where() the caller already made would drop it.
    const existing = (target as { config?: { where?: SQL } }).config?.where
    if (scoped) replaceWhere(and(existing, scoped))
    Object.defineProperty(target, 'where', {
      configurable: true,
      writable: true,
      value: (clause: SQL | undefined | ((fields: unknown) => SQL | undefined)) =>
        replaceWhere(typeof clause === 'function' ? (fields: unknown) => and(scoped, clause(fields)) : and(scoped, clause)),
    })

    const { orderBy, limitValue, offsetValue } = this.options
    const pageable = target as DrizzleWhereable & DrizzlePageable
    if (orderBy.length > 0) {
      pageable.orderBy(...orderBy.map(({ column, direction }) => (direction === 'desc' ? desc : asc)(resolveColumn(this.table, column))))
    }
    if (limitValue !== undefined) pageable.limit(limitValue)
    if (offsetValue !== undefined) pageable.offset(offsetValue)
    return target
  }

  private selectFromTable(): DrizzleWhereable | undefined {
    const fields = this.options.selectFields
    const selection = fields && fields.length > 0
      ? Object.fromEntries(fields.map((field) => [field, resolveColumn(this.table, field)]))
      : undefined
    const query = this.resolveDrizzleDatabase().select(selection)?.from?.(this.table)
    return (this.adapter as ORMAdapterAdvanced).queueExecution?.(query, { trx: this.options.trx }) ?? query
  }

  private resolveDrizzleDatabase(): DrizzleSelectable {
    const advancedAdapter = this.adapter as ORMAdapterAdvanced & { getDatabase?: () => DrizzleSelectable }
    const handle = advancedAdapter.executor?.({ trx: this.options.trx }) ?? advancedAdapter.getDatabase?.()
    if (!handle || typeof (handle as Partial<DrizzleSelectable>).select !== 'function') {
      throw new Error(
        `${this.modelClass.name}: the configured adapter exposes no Drizzle database; pass a query instead: toDrizzle(db.select().from(table)).`,
      )
    }
    return handle as DrizzleSelectable
  }

  private async aggregate(fn: AggregateFunction, field: string): Promise<unknown> {
    const advancedAdapter = this.adapter as ORMAdapterAdvanced
    if (typeof advancedAdapter.aggregateAdvanced !== 'function') {
      throw new Error(`${this.modelClass.name}: ${fn}() needs an adapter that implements aggregateAdvanced.`)
    }
    // As in first(): a filter the caller wrote and lost matches nothing. The
    // sum still goes to the adapter, which alone knows the zero of the column's kind.
    const evaporated = this.filtersEvaporated()
    if (evaporated && fn !== 'sum') return null
    const conditions: WhereCondition[] = evaporated
      ? [{ type: 'simple', field, operator: 'in', value: [] }]
      : this.effectiveConditions()
    return advancedAdapter.aggregateAdvanced(this.table, fn, field, conditions, { trx: this.options.trx })
  }

  /**
   * Takes positional arguments or the same options object as
   * `Model.paginate()`, so the two APIs stay interchangeable.
   */
  async paginate(page?: number, perPage?: number): Promise<PaginatedResult<TResult>>
  async paginate(options: { page?: number; perPage?: number }): Promise<PaginatedResult<TResult>>
  async paginate(
    pageOrOptions: number | { page?: number; perPage?: number } = 1,
    perPageArg = DEFAULT_PAGINATION_SIZE,
  ): Promise<PaginatedResult<TResult>> {
    const page = typeof pageOrOptions === 'object' ? pageOrOptions.page ?? 1 : pageOrOptions
    const perPage = typeof pageOrOptions === 'object' ? pageOrOptions.perPage ?? DEFAULT_PAGINATION_SIZE : perPageArg
    const sanitizedPage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1
    const sanitizedPerPage = Number.isFinite(perPage) && perPage >= 1 ? Math.floor(perPage) : DEFAULT_PAGINATION_SIZE

    const reading = this.readPage(sanitizedPage, sanitizedPerPage)
    const total = await reading.total
    const totalPages = total === 0 ? 1 : Math.max(1, Math.ceil(total / sanitizedPerPage))
    const currentPage = Math.min(sanitizedPage, totalPages)
    const offset = (currentPage - 1) * sanitizedPerPage

    const data = await reading.rows(currentPage)

    const from = total === 0 ? 0 : offset + 1
    const to = total === 0 ? 0 : offset + data.length

    const meta: ModelPaginationMeta = {
      total,
      perPage: sanitizedPerPage,
      currentPage,
      totalPages,
      hasMore: currentPage < totalPages,
      from,
      to: Math.min(to, total),
    }

    return { data, meta }
  }

  /**
   * Bulk update. Mass-assignment protection and persistence preparation apply
   * exactly as in `Model.update()`; per-record hooks and observers are skipped.
   * `set` holds the columns the server chooses (RFC 0031); `data` is untyped
   * here, so a key in both is refused at runtime only, by `filterFillable()`.
   * `returning: false` sends no RETURNING and resolves to the rows matched.
   */
  async update(data: PlainObject, options: { set?: PlainObject; returning: false }): Promise<number>
  async update(data: PlainObject, options: { set?: PlainObject; returning: true }): Promise<TRecord>
  async update(data: PlainObject, options: { set?: PlainObject; returning: boolean }): Promise<TRecord | number>
  async update(data: PlainObject, options?: { set?: PlainObject }): Promise<TRecord>
  async update(data: PlainObject, options?: { set?: PlainObject; returning?: boolean }): Promise<TRecord | number> {
    return this.runBulkUpdate(data, true, options?.set, options?.returning)
  }

  /**
   * Bulk update bypassing mass-assignment protection. Trusted server-side data
   * only, never raw request input. `returning: false` as in `update()`.
   */
  async forceUpdate(data: PlainObject, options: { returning: false }): Promise<number>
  async forceUpdate(data: PlainObject, options: { returning: true }): Promise<TRecord>
  async forceUpdate(data: PlainObject, options: { returning: boolean }): Promise<TRecord | number>
  async forceUpdate(data: PlainObject): Promise<TRecord>
  async forceUpdate(data: PlainObject, options?: { returning?: boolean }): Promise<TRecord | number> {
    return this.runBulkUpdate(data, false, undefined, options?.returning)
  }

  private async runBulkUpdate(data: PlainObject, applyFillable: boolean, set?: PlainObject, returning?: boolean): Promise<TRecord | number> {
    const model = this.modelClass as typeof Model
    const filtered = applyFillable ? model.filterFillable(data, set) : { ...data }
    const payload = await model.prepareBulkPersistencePayload(filtered)
    return this[PREPARED_UPDATE](payload, { returning })
  }

  /**
   * Bulk update with an already-filtered, already-prepared payload, so
   * `Model.update()` can borrow the builder's global-scope-carrying
   * `conditions` without running mutators twice (double-hashing a hashed
   * column). Symbol-keyed and never re-exported: a named public method here
   * would be a supported way to bypass mass-assignment protection entirely.
   */
  async [PREPARED_UPDATE](payload: PlainObject, options: { returning: false }): Promise<number>
  async [PREPARED_UPDATE](payload: PlainObject, options?: { returning?: boolean }): Promise<TRecord>
  async [PREPARED_UPDATE](payload: PlainObject, options?: { returning?: boolean }): Promise<TRecord | number> {
    const adapter = this.assertWritable('update')

    if (options?.returning === false) {
      if (typeof adapter.updateCountAdvanced !== 'function') {
        throw new Error(`${this.modelClass.name}: update({ returning: false }) needs an adapter that implements updateCountAdvanced.`)
      }
      return adapter.updateCountAdvanced(this.table, this.effectiveConditions(), payload, { trx: this.options.trx })
    }

    if (typeof adapter.updateAdvanced === 'function') {
      return adapter.updateAdvanced(this.table, this.effectiveConditions(), payload, { trx: this.options.trx }) as Promise<TRecord>
    }

    return adapter.update(this.table, this.simpleWhereFor('update'), payload, { trx: this.options.trx }) as Promise<TRecord>
  }

  /**
   * `field = field + amount` in one statement, so concurrent calls lose no
   * count; resolves to the number of rows changed. Scopes apply as in
   * `update()`; `fillable`, mutators and hooks do not, since code names the
   * column. A `NULL` stays `NULL`.
   */
  async increment<TKey extends NumericFieldKey<TRecord>>(field: TKey, amount?: IncrementAmount<TRecord[TKey]>): Promise<number> {
    return this.addToColumn('increment', field, amount)
  }

  /**
   * `increment()` with `amount` subtracted. A condition makes it a guard.
   * @example await Product.where({ id }).where('stock', '>=', 2).decrement('stock', 2) // 0: not enough stock
   */
  async decrement<TKey extends NumericFieldKey<TRecord>>(field: TKey, amount?: IncrementAmount<TRecord[TKey]>): Promise<number> {
    return this.addToColumn('decrement', field, amount)
  }

  private async addToColumn(method: 'increment' | 'decrement', field: string, amount: unknown): Promise<number> {
    const signed = signedAmount(`${this.modelClass.name}.${method}`, amount === undefined ? 1 : amount, method === 'decrement')
    const adapter = this.assertWritable('update')
    if (typeof adapter.incrementAdvanced !== 'function') {
      throw new Error(`${this.modelClass.name}: ${method}() needs an adapter that implements incrementAdvanced.`)
    }
    return adapter.incrementAdvanced(this.table, this.effectiveConditions(), field, signed, { trx: this.options.trx })
  }

  /**
   * The object-where a basic adapter takes; a condition the flat object cannot
   * carry (an OR group, an operator, two values on one field) refuses rather
   * than writing with it dropped.
   */
  private simpleWhereFor(operation: 'update' | 'delete'): Record<string, unknown> {
    const simpleWhere = this.toSimpleWhereClause()
    if (!simpleWhere) throw new Error(`Advanced conditions require an adapter that supports ${operation}Advanced.`)
    return simpleWhere
  }

  /** Returns the adapter narrowed to the operation, so no call site needs a non-null assertion. */
  private assertWritable<K extends 'update' | 'delete'>(operation: K): ORMAdapterAdvanced & Required<Pick<ORMAdapter, K>> {
    if (!this.adapter[operation]) throw new Error(`Configured adapter does not support ${operation} operations.`)
    this.assertWriteOptions()
    this.assertFiltersSurvived(operation)
    return this.adapter as ORMAdapterAdvanced & Required<Pick<ORMAdapter, K>>
  }

  private assertWriteOptions(): void {
    if (this.options.limitValue !== undefined || this.options.offsetValue !== undefined || this.options.orderBy.length > 0) {
      throw new Error('Bulk writes do not support limit(), offset(), or orderBy(). Select the intended IDs first and write with whereIn().')
    }
  }

  /**
   * Bulk delete; hooks and observers do not run. `returning: false` asks for
   * no RETURNING and resolves to the number of rows deleted (on a SoftDeletes
   * model, the rows marked deleted).
   */
  async delete(options: { returning: false }): Promise<number>
  async delete(options?: { returning?: boolean }): Promise<number | PlainObject | void>
  async delete(options?: { returning?: boolean }): Promise<number | PlainObject | void> {
    const model = this.modelClass as typeof Model & {
      [BULK_DELETE]?: (query: QueryBuilder<TRecord, TResult>, options?: { returning?: boolean }) => Promise<number | PlainObject | void>
    }
    if (model[BULK_DELETE]) return model[BULK_DELETE](this, options)
    return this[PHYSICAL_DELETE](options)
  }

  async [PHYSICAL_DELETE](options?: { returning?: boolean }): Promise<number | PlainObject | void> {
    const adapter = this.assertWritable('delete')

    if (options?.returning === false) {
      if (typeof adapter.deleteCountAdvanced !== 'function') {
        throw new Error(`${this.modelClass.name}: delete({ returning: false }) needs an adapter that implements deleteCountAdvanced.`)
      }
      return adapter.deleteCountAdvanced(this.table, this.effectiveConditions(), { trx: this.options.trx })
    }

    if (typeof adapter.deleteAdvanced === 'function') {
      return adapter.deleteAdvanced(this.table, this.effectiveConditions(), { trx: this.options.trx })
    }

    return adapter.delete(this.table, this.simpleWhereFor('delete'), { trx: this.options.trx })
  }

  /** Makes the builder awaitable, resolving to `get()`. */
  then<TResult1 = TResult[], TResult2 = never>(
    onfulfilled?: ((value: TResult[]) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.get().then(onfulfilled, onrejected)
  }

  catch<TCatch = never>(
    onrejected?: ((reason: unknown) => TCatch | PromiseLike<TCatch>) | null,
  ): Promise<TResult[] | TCatch> {
    return this.get().catch(onrejected)
  }

  getConditions(): WhereCondition[] {
    return this.effectiveConditions()
  }

  /**
   * Freezes the conditions applied so far as this model's global scopes, to be
   * AND-ed around the caller's expression from here on. Left in the same list,
   * a top-level `orWhere()` folds them into its left arm (see
   * `normalizeConditionSequence`) and the query loses tenant isolation and
   * soft-delete filtering.
   */
  [SEAL_SCOPES](): this {
    this.scopeConditions.push(...this.conditions)
    this.conditions = []
    return this
  }

  getOptions(): QueryBuilderOptions {
    return { ...this.options }
  }

  /**
   * The nested builder skips global scopes on purpose: the outer builder
   * already carries them, and re-applying them inside every group would
   * duplicate — or, inside an OR group, weaken — their filters.
   */
  private pushCallbackGroup(callback: WhereGroupCallback<TRecord>, boolean: 'and' | 'or'): void {
    const nested = new QueryBuilder<TRecord>(this.modelClass, { trx: this.options.trx })
    callback(nested)
    // The flag has to outlive the nested builder: a group whose every filter
    // evaporated pushes no node at all, and the write guard would see nothing.
    this.droppedUndefinedFilters ||= nested.droppedUndefinedFilters
    const grouped = groupConditionSequence(nested.conditions, boolean)
    if (grouped) this.conditions.push(grouped)
  }

  private simpleConditionsFrom(criteria: Record<string, unknown>): SimpleCondition[] {
    const conditions: SimpleCondition[] = []
    for (const [field, value] of Object.entries(criteria)) {
      if (value === undefined) {
        this.droppedUndefinedFilters = true
        continue
      }
      // Array values mean IN — mirrors the adapter's object-where contract
      conditions.push({ type: 'simple', field, operator: Array.isArray(value) ? 'in' : '=', value })
    }
    return conditions
  }

  private hasConditions(): boolean {
    return this.scopeConditions.length > 0 || this.conditions.length > 0
  }

  /** Flat list, for the basic-adapter conversion that cannot read group nodes. */
  private allConditions(): WhereCondition[] {
    return this.scopeConditions.length === 0 ? this.conditions : [...this.scopeConditions, ...this.conditions]
  }

  /** Global scopes AND the caller's expression, never folded into it. */
  private effectiveConditions(): WhereCondition[] {
    if (this.scopeConditions.length === 0) return this.conditions
    const caller = groupConditionSequence(this.conditions)
    return caller ? [...this.scopeConditions, caller] : [...this.scopeConditions]
  }

  /**
   * `where({})` and a deliberately unfiltered builder are untouched: only a
   * filter the caller wrote and then lost counts.
   */
  private filtersEvaporated(): boolean {
    return this.droppedUndefinedFilters && this.conditions.length === 0
  }

  private assertFiltersSurvived(operation: 'update' | 'delete'): void {
    if (!this.filtersEvaporated()) return
    throw new Error(
      `${this.modelClass.name}: refusing to ${operation} unfiltered — every value in the where clause was undefined.`,
    )
  }

  /**
   * `where(field, 'is null')` type-checks through the `(field, value)` overload on
   * any string column and compiles to `field = 'is null'`, silently dropping the
   * NULL rows. A value-taking token (`'like'`) is left alone: it can be real data.
   */
  private refuseOperatorAsValue(method: 'where' | 'orWhere', field: string, value: unknown): void {
    if (typeof value !== 'string' || !Object.hasOwn(VALUELESS_OPERATOR_HELPERS, value)) return
    const helper = `${VALUELESS_OPERATOR_HELPERS[value]}('${field}')`
    const threeArgument = `${method}('${field}', '${value}', null)`
    const fix = method === 'where' ? `Use ${helper} or ${threeArgument}` : `Use ${threeArgument}, the OR form of ${helper}`
    throw new Error(
      `${this.modelClass.name}: ${method}('${field}', '${value}') would compare ${field} to the string '${value}'. `
      + `${fix}; to match that string, write ${method}('${field}', '=', '${value}').`,
    )
  }

  private addSimpleCondition(field: string, operator: WhereOperator, value: unknown): void {
    this.conditions.push({
      type: 'simple',
      field,
      operator,
      value,
    })
  }

  private async executeQuery(overrides: QueryOverrides = {}): Promise<TResult[]> {
    const advancedAdapter = this.adapter as ORMAdapterAdvanced
    const limit = overrides.limit ?? this.options.limitValue
    const offset = overrides.offset ?? this.options.offsetValue
    const orderBy = overrides.orderBy ?? this.options.orderBy

    if (typeof advancedAdapter.findManyAdvanced === 'function') {
      return advancedAdapter.findManyAdvanced<TResult>(this.table, this.effectiveConditions(), {
        orderBy: orderBy.length > 0 ? (orderBy as OrderByClause) : undefined,
        limit,
        offset,
        select: overrides.select ?? this.options.selectFields,
      }, { trx: this.options.trx })
    }

    // Passing a null conversion on as `where: undefined` would drop every
    // condition — global scopes included — and return the whole table.
    const simpleWhere = this.toSimpleWhereClause()
    if (simpleWhere === null) {
      throw new Error(
        `${this.modelClass.name}: this query uses conditions the configured adapter cannot express `
        + `(it implements neither findManyAdvanced nor countAdvanced). Running it would drop every `
        + `condition, including any global scope, and return unfiltered rows.`,
      )
    }
    return this.adapter.findMany<TResult>(this.table, {
      where: simpleWhere as FindManyOptions<TResult>['where'],
      orderBy: orderBy.length > 0 ? (orderBy as OrderByClause) : undefined,
      limit,
      offset,
    }, { trx: this.options.trx })
  }

  /**
   * The flat object a basic adapter's WhereClause takes: `{}` for no conditions
   * at all, null when the conditions are too complex for it.
   */
  private toSimpleWhereClause(): Record<string, unknown> | null {
    const conditions = this.allConditions()
    const result: Record<string, unknown> = {}

    for (const condition of conditions) {
      if (condition.type !== 'simple') {
        return null // Cannot convert OR groups to simple where
      }

      let value: unknown
      if (condition.operator === '=' || condition.operator === 'in') {
        value = condition.value
      } else if (condition.operator === 'is null') {
        value = null
      } else {
        return null // Cannot convert comparison operators to simple where
      }

      // A flat object holds one value per field, so a second condition on the
      // same field would overwrite the first: a global scope pinning
      // `tenantId` replaced by a caller's own `where('tenantId', …)` hands them
      // another tenant's rows. Only a repeat of the same value collapses.
      if (condition.field in result && !Object.is(result[condition.field], value)) {
        return null
      }

      result[condition.field] = value
    }

    return result
  }

  /**
   * Paths are delegated to Model.loadRelationsInto, which recurses the
   * relation chain. The builder's `trx` goes with them: a relation read off
   * the pool while its parents came from an open transaction gets a null
   * relation back on Postgres/MySQL, the parents being uncommitted.
   */
  private readonly loadEagerRelations = async (results: TResult[]): Promise<TResult[]> => {
    if (this.eagerLoad.length === 0 || results.length === 0) return results

    const copies = results.map((r) => ({ ...r }))

    // Every path goes in at once so the loader can group them by head.
    await this.modelClass.loadRelationsInto(
      copies as PlainObject[],
      this.eagerLoad,
      { trx: this.options.trx },
      this.eagerLoadConstraints,
    )

    return copies as TResult[]
  }
}

/** Optional adapter methods needed for full QueryBuilder support. */
export interface ORMAdapterAdvanced extends ORMAdapter {
  findManyAdvanced?<TRecord extends PlainObject = PlainObject>(
    table: unknown,
    conditions: WhereCondition[],
    options: {
      orderBy?: OrderByClause
      limit?: number
      offset?: number
      select?: readonly string[]
    },
    queryOptions?: AdapterQueryOptions,
  ): Promise<TRecord[]>
  // oxlint-disable-next-line no-unused-vars -- phantom type parameter, kept because it is part of the public signature
  countAdvanced?<TRecord extends PlainObject = PlainObject>(
    table: unknown,
    conditions: WhereCondition[],
    queryOptions?: AdapterQueryOptions,
  ): Promise<number>
  /**
   * Keys the adapter admits in one IN list, from the bound-variable limit the
   * driver it holds sets. Without it, the ORM uses the figure every dialect it
   * supports admits.
   */
  maxInListSize?(): number
  /**
   * `SELECT fn(field)` under `conditions`, decoded in the column's own kind
   * ({@link SumValue}, {@link AvgValue}); a sum over no rows is that kind's
   * zero, the other functions `null`.
   */
  aggregateAdvanced?(
    table: unknown,
    fn: AggregateFunction,
    field: string,
    conditions: WhereCondition[],
    queryOptions?: AdapterQueryOptions,
  ): Promise<unknown>
  /** The handle a query built outside the ORM runs on: `trx`, else the open transaction, else the database. */
  executor?(queryOptions?: AdapterQueryOptions): unknown
  /**
   * Makes awaiting a query built on {@link executor} wait, as the adapter's own
   * calls do, for a transaction the caller is not inside where the driver shares
   * one connection. Patches `query` in place and returns it.
   */
  queueExecution?<TQuery>(query: TQuery, queryOptions?: AdapterQueryOptions): TQuery
  /** `SELECT field, COUNT(*) ... GROUP BY field` under `conditions`. */
  countByAdvanced?(
    table: unknown,
    field: string,
    conditions: WhereCondition[],
    queryOptions?: AdapterQueryOptions,
  ): Promise<Array<{ key: unknown; count: number }>>
  updateAdvanced?<TRecord extends PlainObject = PlainObject>(
    table: unknown,
    conditions: WhereCondition[],
    data: PlainObject,
    writeOptions?: AdapterQueryOptions,
  ): Promise<TRecord>
  /**
   * `updateAdvanced()` with no RETURNING, resolving to the number of rows the
   * statement matched as the driver reports it. Backs `update({ returning: false })`.
   */
  updateCountAdvanced?(
    table: unknown,
    conditions: WhereCondition[],
    data: PlainObject,
    writeOptions?: AdapterQueryOptions,
  ): Promise<number>
  /**
   * `UPDATE ... SET field = field + amount` under `conditions`, resolving to
   * the number of rows changed. A string `amount` is a decimal literal.
   */
  incrementAdvanced?(
    table: unknown,
    conditions: WhereCondition[],
    field: string,
    amount: IncrementValue,
    writeOptions?: AdapterQueryOptions,
  ): Promise<number>
  // oxlint-disable-next-line no-unused-vars -- phantom type parameter, kept because it is part of the public signature
  deleteAdvanced?<TRecord extends PlainObject = PlainObject>(
    table: unknown,
    conditions: WhereCondition[],
    writeOptions?: AdapterQueryOptions,
  ): Promise<number | PlainObject | void>
  /** `deleteAdvanced()` with no RETURNING, resolving to the number of rows deleted. Backs `delete({ returning: false })`. */
  deleteCountAdvanced?(
    table: unknown,
    conditions: WhereCondition[],
    writeOptions?: AdapterQueryOptions,
  ): Promise<number>
}
