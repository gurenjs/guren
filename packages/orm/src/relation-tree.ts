import type { ModelQueryOptions, PlainObject } from './Model'
import type { EagerLoadConstraints } from './QueryBuilder'
import type { RelationDefinition } from './relation-definitions'
import { applyRelatedReadTransforms, resolveModelReference } from './relation-records'

export function groupRelationPaths(relationNames: readonly string[]): Map<string, string[]> {
  const groups = new Map<string, string[]>()
  for (const path of relationNames) {
    const [head, ...rest] = path.split('.')
    const tails = groups.get(head) ?? []
    groups.set(head, tails)

    // A bare path contributes no tail, so `posts` alongside `posts.comments`
    // loads `posts` once. A trailing dot does contribute one — an empty tail
    // — so `posts.` still reaches the unknown-relation throw.
    if (rest.length > 0) {
      const tail = rest.join('.')
      if (!tails.includes(tail)) {
        tails.push(tail)
      }
    }
  }
  return groups
}

/** The keys of the parent row a relation's loader reads. */
export function parentKeysRead(definition: RelationDefinition): string[] {
  switch (definition.type) {
    case 'hasMany':
    case 'hasOne':
    case 'hasManyThrough':
    case 'morphMany':
      return [definition.localKey]
    case 'belongsTo':
      return [definition.foreignKey]
    case 'belongsToMany':
      return [definition.parentKey]
    case 'morphTo':
      return [`${definition.morphName}Type`, `${definition.morphName}Id`]
  }
}

/**
 * One loader per sibling, all in flight at once when `together`. Each writes onto
 * views of the records (reads fall through to the record itself), copied back in
 * sibling order up to the first failure, so the records end with the keys, key
 * order and partial state a loop awaiting each in turn leaves.
 */
export async function loadSiblings<T>(
  records: PlainObject[],
  siblings: readonly T[],
  together: boolean,
  load: (records: PlainObject[], sibling: T) => Promise<void>,
): Promise<void> {
  if (!together || siblings.length < 2) {
    for (const sibling of siblings) await load(records, sibling)
    return
  }

  const views = siblings.map(() => records.map((record) => Object.create(record) as PlainObject))
  const outcomes = await Promise.allSettled(siblings.map((sibling, index) => load(views[index], sibling)))
  for (const [index, outcome] of outcomes.entries()) {
    views[index].forEach((view, position) => {
      for (const key of Object.keys(view)) records[position][key] = view[key]
    })
    if (outcome.status === 'rejected') throw outcome.reason
  }
}

export async function loadRelationChildren({
  modelName, records, definition, head, tails, projected, currentPath, queryOptions, constraints,
}: {
  modelName: string
  records: PlainObject[]
  definition: RelationDefinition
  head: string
  tails: readonly string[]
  projected: boolean
  currentPath: string
  queryOptions?: ModelQueryOptions
  constraints?: EagerLoadConstraints
}): Promise<void> {
  if (tails.length > 0 && definition.type === 'morphTo') {
    throw new Error(
      `${modelName}: nested eager loading through morphTo relation "${head}" is not supported.`,
    )
  }

  // morphTo rows come from several models at once, so its own loader is what
  // applies each row's transforms.
  if (definition.type === 'morphTo') {
    return
  }

  // Deduplicated on identity: belongsTo and belongsToMany hand several
  // parents the same child object, which must not be transformed twice.
  const children: PlainObject[] = []
  const seen = new Set<PlainObject>()
  for (const record of records) {
    const value = record[head]
    const items = Array.isArray(value) ? value : value != null ? [value] : []
    for (const item of items) {
      if (item && typeof item === 'object' && !seen.has(item as PlainObject)) {
        seen.add(item as PlainObject)
        children.push(item as PlainObject)
      }
    }
  }

  if (children.length === 0) {
    return
  }

  const related = await resolveModelReference(definition.related)
  if (tails.length > 0) {
    await related.loadRelationsInto(children, tails, queryOptions, constraints, currentPath)
  }
  // After the recursion: the grandchildren were keyed on these rows' raw values.
  applyRelatedReadTransforms(related, children, projected)
}
