import { applyAccessorsInPlace } from './attributes'
import { castInPlace } from './casts'
import { DEFAULT_IN_LIST_SIZE, RAW_RESULTS } from './internal-keys'
import type { Model, ModelQueryOptions, ORMAdapter, PlainObject, WhereClause } from './Model'
import type { EagerLoadConstraint, ORMAdapterAdvanced } from './QueryBuilder'
import type { RelationDefinition } from './relation-definitions'

/**
 * Written onto the records rather than onto copies: the parent rows hold them
 * by reference, and a nested loader has already keyed its own rows on them.
 * Keep in step with `[READ_TRANSFORMS]`: same casts-then-accessors order, and
 * the same rule that `projected` rows (a constraint's `select()` narrowed them)
 * skip the accessors, which would read a column that is not on them.
 */
export function applyRelatedReadTransforms(related: typeof Model, records: PlainObject[], projected: boolean): void {
  const casts = related.casts
  const accessors = projected ? undefined : related.accessors
  if (!casts && !accessors) return

  for (const record of records) {
    if (casts) castInPlace(record, casts)
    if (accessors) applyAccessorsInPlace(record, accessors)
  }
}

export function maxInListSize(adapter: ORMAdapter): number {
  const size = (adapter as ORMAdapterAdvanced).maxInListSize?.()
  return typeof size === 'number' && size >= 1 ? Math.floor(size) : DEFAULT_IN_LIST_SIZE
}

interface RelationCountPlan {
  related: Parameters<typeof resolveModelReference>[0]
  parentKey: string
  childKey: string
  where: Record<string, unknown>
  /** belongsTo yields 0 or 1, so the owner row only has to be shown to exist. */
  presenceOnly: boolean
}

export function relationCountPlan(definition: RelationDefinition, parentType: string): RelationCountPlan | undefined {
  switch (definition.type) {
    case 'hasMany':
    case 'hasOne':
      return {
        related: definition.related,
        parentKey: definition.localKey,
        childKey: definition.foreignKey,
        where: {},
        presenceOnly: false,
      }
    case 'morphMany':
      return {
        related: definition.related,
        parentKey: definition.localKey,
        childKey: `${definition.morphName}Id`,
        where: { [`${definition.morphName}Type`]: parentType },
        presenceOnly: false,
      }
    case 'belongsTo':
      return {
        related: definition.related,
        parentKey: definition.foreignKey,
        childKey: definition.ownerKey,
        where: {},
        presenceOnly: true,
      }
    default:
      return undefined
  }
}

/**
 * One row per owner key that exists, never a grouped COUNT: the answer is 0 or
 * 1, and the key column alone is all of the owner row anything here reads.
 */
export async function countOwnersPresent(
  related: typeof Model,
  ownerKey: string,
  keys: readonly unknown[],
  size: number,
  queryOptions?: ModelQueryOptions,
): Promise<Map<unknown, number>> {
  const rows = await loadByChunks(keys, size, (chunk) => related
    .newQuery(queryOptions)
    .where({ [ownerKey]: chunk } as WhereClause)
    .select(ownerKey)[RAW_RESULTS]() as Promise<PlainObject[]>)
  return new Map(rows.map((row) => [row[ownerKey], 1]))
}

export function distinctKeys(records: readonly PlainObject[], key: string): unknown[] {
  return Array.from(new Set(records.map((r) => r[key]).filter((v) => v != null)))
}

function chunkKeys(values: readonly unknown[], size: number): Array<readonly unknown[]> {
  if (values.length <= size) return [values]
  const chunks: unknown[][] = []
  for (let i = 0; i < values.length; i += size) {
    chunks.push(values.slice(i, i + size))
  }
  return chunks
}

export async function loadByChunks<T>(
  values: readonly unknown[],
  size: number,
  load: (chunk: readonly unknown[]) => Promise<T[]>,
): Promise<T[]> {
  const results: T[] = []
  for (const chunk of chunkKeys(values, size)) {
    for (const record of await load(chunk)) {
      results.push(record)
    }
  }
  return results
}

/**
 * The related rows behind one eager load, and whether the constraint narrowed
 * them with `select()`. The callback runs on `whole`, which decides whether the
 * keys may be split; chunked, it runs once more per executed chunk. A top-level
 * `orWhere()` in it widens the foreign-key filter, so a loader that groups on
 * something weaker (morphMany, on the morph id) filters the rows itself.
 */
export async function loadRelatedRecords(
  related: typeof Model,
  keys: readonly unknown[],
  clause: (chunk: readonly unknown[]) => Record<string, unknown>,
  queryOptions?: ModelQueryOptions,
  constraint?: EagerLoadConstraint,
): Promise<{ records: PlainObject[]; projected: boolean }> {
  // Raw: the caller groups these rows on a key column the related model may
  // cast, and the parent values it matches them against are raw.
  const rows = (chunk: readonly unknown[]): Promise<PlainObject[]> => {
    const query = related.newQuery(queryOptions).where(clause(chunk) as WhereClause)
    constraint?.(query)
    return query[RAW_RESULTS]() as Promise<PlainObject[]>
  }

  const size = maxInListSize(related.getAdapter())
  const whole = related.newQuery(queryOptions).where(clause(keys) as WhereClause)
  constraint?.(whole)
  const options = whole.getOptions()
  const projected = (options.selectFields?.length ?? 0) > 0

  // `limit`, `offset` and `orderBy` describe the whole result set, so a split IN
  // list would answer a different question per chunk — and a parent set large
  // enough can push that one list past the driver's limit.
  const describesWholeSet = options.limitValue !== undefined || options.offsetValue !== undefined || options.orderBy.length > 0
  if (keys.length <= size || describesWholeSet) {
    return { records: (await whole[RAW_RESULTS]()) as PlainObject[], projected }
  }

  return { records: await loadByChunks(keys, size, rows), projected }
}

export async function countByChunks(
  values: readonly unknown[],
  size: number,
  count: (chunk: readonly unknown[]) => Promise<Map<unknown, number>>,
): Promise<Map<unknown, number>> {
  // Chunks hold disjoint key sets, so no key is counted twice.
  return new Map(await loadByChunks(values, size, async (chunk) => Array.from(await count(chunk))))
}

type ModelReference = typeof Model | (() => typeof Model | Promise<typeof Model>)

// What each lazy reference resolved to. `() => import('./User.js')` runs the module
// loader on every call, and a hot reload evaluates a new thunk with the new module.
const resolvedReferences = new WeakMap<() => unknown, typeof Model>()

function isModelClass(reference: ModelReference | Promise<typeof Model>): reference is typeof Model {
  // Every Model class inherits a static `newQuery`; a thunk has none. Checked by
  // shape so this module needs no value import of Model, which imports it.
  return typeof (reference as { newQuery?: unknown }).newQuery === 'function'
}

export async function resolveModelReference(reference: ModelReference): Promise<typeof Model> {
  if (isModelClass(reference)) {
    return reference
  }

  const known = resolvedReferences.get(reference)
  if (known) return known

  const model = await reference()
  resolvedReferences.set(reference, model)
  return model
}

// The model each loaded morphTo row came from, keyed by the row object the loader assigns.
const morphTargets = new WeakMap<object, typeof Model>()

export function rememberMorphTarget(row: object, model: typeof Model): void {
  morphTargets.set(row, model)
}

export function knownMorphTarget(row: unknown): typeof Model | undefined {
  return row !== null && typeof row === 'object' ? morphTargets.get(row) : undefined
}

/**
 * The model a reference names. A thunk no load has resolved is called: rows can
 * reach the serializer without a load in this process (a cache, a job payload).
 * An asynchronous one yields `undefined` this time and is remembered once it settles.
 */
export function knownModelReference(reference: ModelReference): typeof Model | undefined {
  if (isModelClass(reference)) return reference
  const known = resolvedReferences.get(reference)
  if (known) return known

  const result = reference()
  if (isModelClass(result)) {
    resolvedReferences.set(reference, result)
    return result
  }
  // A rejection surfaces on the next load of the relation, which awaits the reference.
  result.then((model) => resolvedReferences.set(reference, model), () => undefined)
  return undefined
}
