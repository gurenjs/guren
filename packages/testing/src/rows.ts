import { cut, describeValue, escapeControls, splitLine } from './order'
import type { OrderLineRows, OrderObjectRows, OrderOutcome, OrderRows } from './order'

/** A JSON value, as a pattern states it and as a row is compared against it. */
export type RowValue = null | boolean | number | string | readonly RowValue[] | { readonly [key: string]: RowValue }

/** Dot paths into a row, each with the value the row holds there. */
export type RowPattern = Readonly<Record<string, RowValue>>

/** The object a plan states as one entry of `expect.rows` (RFC 0047 §2). */
export interface RowsExpectation<R extends OrderRows = OrderRows> {
  rows: R
  /** A row that matches it must be among the rows. */
  has?: RowPattern
  /** No row may match it. */
  missing?: RowPattern
}

export type RowsOutcome = OrderOutcome

/** What the `guren:rows` line of a failed assertion carries. */
export interface RowsFailure {
  outcome: RowsOutcome
  expected: 'has' | 'missing'
  pattern: RowPattern
  /** 1-based number of the row the failure is at. */
  at?: number
  /** How many rows were read. */
  count?: number
  rows: string[]
  /** Why the rows could not be read, or could not have shown a violation. */
  reason?: string
}

/**
 * Opens the last line of a failed assertion's message, followed by the JSON of a
 * `RowsFailure`. `guren plan:verify` reads it from the junit report (RFC 0047 §3).
 */
export const ROWS_PAYLOAD_PREFIX = 'guren:rows '

const SHOWN_ROWS = 5

type Expected = RowsFailure['expected']

interface Source {
  rows: unknown[]
  /** Fields of a printed line are named literally: a name may hold a dot. */
  literal?: boolean
  /** Where the rows of a paginated object read as one row are, for the failure. */
  pageHint?: string
}

type SourceRead = { source: Source } | { failure: Omit<RowsFailure, 'expected' | 'pattern'> }

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Own properties only: `constructor` must not read as present on every row. */
function readPath(value: unknown, path: string): { found: true; value: unknown } | { found: false } {
  let current = value
  for (const part of path.split('.')) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, part)) return { found: false }
    current = (current as Record<string, unknown>)[part]
  }
  return { found: true, value: current }
}

function isJsonValue(value: unknown): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return Object.keys(value).length === value.length && value.every(isJsonValue)
  if (!isRecord(value)) return false
  const prototype = Object.getPrototypeOf(value) as unknown
  return (prototype === Object.prototype || prototype === null) && Object.values(value).every(isJsonValue)
}

function checkPattern(pattern: RowPattern, expected: Expected): void {
  if (!isRecord(pattern) || Object.keys(pattern).length === 0) {
    throw new Error(`assertRows(): \`${expected}\` names no path`)
  }
  for (const [path, value] of Object.entries(pattern)) {
    if (path.split('.').some((part) => part === '')) {
      throw new Error(`assertRows(): \`${expected}\` has the path "${path}", with an empty segment`)
    }
    if (!isJsonValue(value)) {
      throw new Error(
        `assertRows(): \`${expected}\` holds ${value === undefined ? 'undefined' : describeValue(value)} at "${path}", not a JSON value`,
      )
    }
  }
}

function patternsOf(expectation: RowsExpectation): [Expected, RowPattern][] {
  const patterns: [Expected, RowPattern][] = []
  if (expectation.has !== undefined) patterns.push(['has', expectation.has])
  if (expectation.missing !== undefined) patterns.push(['missing', expectation.missing])
  if (patterns.length === 0) throw new Error('assertRows(): give `has`, `missing` or both')
  for (const [expected, pattern] of patterns) checkPattern(pattern, expected)
  return patterns
}

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameJson(item, b[index]))
  }
  if (!isRecord(a) || !isRecord(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameJson(a[key], b[key]))
}

function display(values: Record<string, unknown>): string {
  return cut(JSON.stringify(values) ?? 'undefined')
}

/** The meta of the cursor paginator, the Resource paginator and the ORM's `paginate()`. */
function furtherPage(holder: unknown): { page?: number } | undefined {
  if (!isRecord(holder)) return undefined
  const nested = isRecord(holder.pagination) ? holder.pagination.meta : undefined
  return furtherPageIn(holder.meta) ?? furtherPageIn(nested)
}

function furtherPageIn(meta: unknown): { page?: number } | undefined {
  if (!isRecord(meta)) return undefined
  const current = typeof meta.currentPage === 'number' ? meta.currentPage : undefined
  const further =
    meta.hasMore === true ||
    (current !== undefined && typeof meta.lastPage === 'number' && current < meta.lastPage) ||
    (current !== undefined && typeof meta.totalPages === 'number' && current < meta.totalPages)
  return further ? { page: current } : undefined
}

function looksPaginated(value: Record<string, unknown>): boolean {
  return Array.isArray(value.data) && (isRecord(value.meta) || (isRecord(value.pagination) && isRecord(value.pagination.meta)))
}

/** `json: ''` is the body itself; a `prop` path is always a path, as `assertOrdered()` reads it. */
function readObjectSource(root: unknown, path: string, where: string, emptyIsRoot: boolean): SourceRead {
  const read = emptyIsRoot && path === '' ? { found: true as const, value: root } : readPath(root, path)
  if (!read.found) return { failure: { outcome: 'unreadable', rows: [], reason: `${where} is missing` } }
  const segments = path.split('.')
  if (Array.isArray(read.value) && segments.at(-1) === 'data') {
    let holder: unknown = root
    if (segments.length > 1) {
      const up = readPath(root, segments.slice(0, -1).join('.'))
      holder = up.found ? up.value : undefined
    }
    const further = furtherPage(holder)
    if (further) {
      const page = further.page === undefined ? 'one page' : `page ${further.page}`
      return {
        failure: {
          outcome: 'unexercised',
          count: read.value.length,
          rows: [],
          reason: `${where} is ${page} of a paginated list with a further page, so a row the test names may be on another page`,
        },
      }
    }
  }
  if (Array.isArray(read.value)) return { source: { rows: read.value } }
  if (isRecord(read.value)) {
    const hint = looksPaginated(read.value) ? (path === '' ? 'data' : `${path}.data`) : undefined
    return { source: { rows: [read.value], ...(hint === undefined ? {} : { pageHint: hint }) } }
  }
  return {
    failure: { outcome: 'unreadable', rows: [], reason: `${where} holds ${describeValue(read.value)}, not an array or an object` },
  }
}

function headline(failure: RowsFailure, where: string): string {
  if (failure.outcome !== 'violated') return `Rows ${failure.outcome}: ${failure.reason}`
  if (failure.expected === 'missing') {
    return `Rows violated: ${where} holds a row the test expects it to leave out, at row ${failure.at}`
  }
  const count = failure.count ?? 0
  return `Rows violated: ${where} holds no row the test expects, among ${count} row${count === 1 ? '' : 's'}`
}

function failureMessage(failure: RowsFailure, where: string): string {
  const first = failure.at ?? 1
  // JSON.stringify leaves U+2028 and U+2029 raw, and a reader splitting lines on them would cut the payload.
  const payload = JSON.stringify(failure).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
  return [
    escapeControls(headline(failure, where)),
    `  ${failure.expected}: ${escapeControls(JSON.stringify(failure.pattern))}`,
    ...failure.rows.map((row, offset) => `  ${first + offset}: ${escapeControls(row)}`),
    ROWS_PAYLOAD_PREFIX + payload,
  ].join('\n')
}

function fail(failure: RowsFailure, where: string): never {
  throw new Error(failureMessage(failure, where))
}

function failureOf(
  expected: Expected,
  pattern: RowPattern,
  facts: Omit<RowsFailure, 'expected' | 'pattern'>,
): RowsFailure {
  const { outcome, at, count, rows, reason } = facts
  return {
    outcome,
    expected,
    pattern,
    ...(at === undefined ? {} : { at }),
    ...(count === undefined ? {} : { count }),
    rows,
    ...(reason === undefined ? {} : { reason }),
  }
}

/** Every path of the pattern, read on every row; a row that does not hold one is unreadable. */
function readValues(
  source: Source,
  pattern: RowPattern,
): { values: Record<string, unknown>[] } | { failure: Omit<RowsFailure, 'expected' | 'pattern'> } {
  const paths = Object.keys(pattern)
  const values: Record<string, unknown>[] = []
  for (const [index, row] of source.rows.entries()) {
    if (!isRecord(row)) {
      return {
        failure: {
          outcome: 'unreadable',
          at: index + 1,
          count: source.rows.length,
          rows: [cut(JSON.stringify(row) ?? 'undefined')],
          reason: `row ${index + 1} is ${describeValue(row)}, not an object`,
        },
      }
    }
    // No prototype: an own `__proto__` field of a row must land as a value, not reach the setter.
    const read = Object.create(null) as Record<string, unknown>
    for (const path of paths) {
      const found = source.literal
        ? Object.hasOwn(row, path)
          ? { found: true as const, value: row[path] }
          : { found: false as const }
        : readPath(row, path)
      if (!found.found) {
        const hint = source.pageHint === undefined ? '' : `; the rows of a paginated list are at "${source.pageHint}"`
        return {
          failure: {
            outcome: 'unreadable',
            at: index + 1,
            count: source.rows.length,
            rows: [display(read)],
            reason: `row ${index + 1} does not hold ${path}${hint}`,
          },
        }
      }
      read[path] = found.value
    }
    values.push(read)
  }
  return { values }
}

function judge(
  read: { values: Record<string, unknown>[] },
  expected: Expected,
  pattern: RowPattern,
  where: string,
): RowsFailure | undefined {
  const count = read.values.length
  const matches = (values: Record<string, unknown>): boolean =>
    Object.entries(pattern).every(([path, value]) => sameJson(values[path], value))
  if (expected === 'has') {
    if (read.values.some(matches)) return undefined
    return failureOf(expected, pattern, { outcome: 'violated', count, rows: read.values.slice(0, SHOWN_ROWS).map(display) })
  }
  if (count === 0) {
    return failureOf(expected, pattern, {
      outcome: 'unexercised',
      count,
      rows: [],
      reason: `${where} holds no rows, so an implementation that lists nothing would pass`,
    })
  }
  const index = read.values.findIndex(matches)
  if (index === -1) return undefined
  return failureOf(expected, pattern, { outcome: 'violated', at: index + 1, count, rows: [display(read.values[index])] })
}

function check(read: SourceRead, patterns: [Expected, RowPattern][], where: string): void {
  if ('failure' in read) {
    const [expected, pattern] = patterns[0]
    fail(failureOf(expected, pattern, read.failure), where)
  }
  // Every pattern is read on every row before either is judged, so a violated `has` cannot hide an unreadable `missing`.
  const reads = patterns.map(([expected, pattern]) => {
    const values = readValues(read.source, pattern)
    if ('failure' in values) fail(failureOf(expected, pattern, values.failure), where)
    return values
  })
  for (const [index, [expected, pattern]] of patterns.entries()) {
    const failure = judge(reads[index], expected, pattern, where)
    if (failure) fail(failure, where)
  }
}

function deferredGroup(body: unknown, prop: string): string | undefined {
  const deferred = isRecord(body) ? body.deferredProps : undefined
  if (!isRecord(deferred)) return undefined
  const name = prop.split('.')[0]
  return Object.entries(deferred).find(([, names]) => Array.isArray(names) && names.includes(name))?.[0]
}

/**
 * Throws unless the rows of an Inertia prop or a path into the JSON body hold a row
 * matching `has` and none matching `missing`. `read` is undefined for a body that is not JSON.
 */
export function assertResponseRows(read: { body: unknown } | undefined, expectation: RowsExpectation<OrderObjectRows>): void {
  const patterns = patternsOf(expectation)
  const { rows } = expectation
  if ('prop' in rows) {
    const where = `the Inertia prop "${rows.prop}"`
    if (read === undefined) return check(unreadableRead('the response body is not JSON'), patterns, where)
    const group = deferredGroup(read.body, rows.prop)
    if (group !== undefined) {
      const name = rows.prop.split('.')[0]
      return check(
        unreadableRead(
          `the Inertia prop "${name}" is deferred (group "${group}"): the first response does not carry it, so request it with a partial reload and assert on that response`,
        ),
        patterns,
        where,
      )
    }
    const props = readPath(read.body, 'props')
    return check(readObjectSource(props.found ? props.value : undefined, rows.prop, where, false), patterns, where)
  }
  if ('json' in rows) {
    const where = rows.json === '' ? 'the JSON body' : `the JSON body at "${rows.json}"`
    if (read === undefined) return check(unreadableRead('the response body is not JSON'), patterns, where)
    return check(readObjectSource(read.body, rows.json, where, true), patterns, where)
  }
  throw new Error('assertRows(): a response is read with `rows: { prop: … }` or `rows: { json: … }`')
}

function unreadableRead(reason: string): SourceRead {
  return { failure: { outcome: 'unreadable', rows: [], reason } }
}

/** Throws unless the printed lines, read as rows of fields, hold a row matching `has` and none matching `missing`. */
export function assertLineRows(stdout: readonly string[], expectation: RowsExpectation<OrderLineRows>): void {
  const patterns = patternsOf(expectation)
  const { separator, fields } = expectation.rows.lines
  const where = "the command's output"
  for (const [expected, pattern] of patterns) {
    for (const [path, value] of Object.entries(pattern)) {
      const problem = !fields.includes(path)
        ? `${path} is not one of the fields (${fields.join(', ')})`
        : typeof value !== 'string'
          ? `${path} is ${describeValue(value)} in the pattern, and a field of a line is a string`
          : undefined
      if (problem !== undefined) fail(failureOf(expected, pattern, { outcome: 'unreadable', rows: [], reason: problem }), where)
    }
  }
  const lines = stdout.filter((line) => line.trim() !== '')
  const rows: Record<string, string>[] = []
  for (const [index, line] of lines.entries()) {
    const parts = splitLine(line, separator)
    if (parts.length !== fields.length) {
      const [expected, pattern] = patterns[0]
      fail(
        failureOf(expected, pattern, {
          outcome: 'unreadable',
          at: index + 1,
          count: lines.length,
          rows: [cut(line)],
          reason: `row ${index + 1} has ${parts.length} field${parts.length === 1 ? '' : 's'}, expected ${fields.length} (${fields.join(', ')})`,
        }),
        where,
      )
    }
    // The first column of a name wins, as `assertOrdered()` reads it by `fields.indexOf()`.
    const row = Object.create(null) as Record<string, string>
    for (const [position, field] of fields.entries()) {
      if (!Object.hasOwn(row, field)) row[field] = parts[position]
    }
    rows.push(row)
  }
  check({ source: { rows, literal: true } }, patterns, where)
}
