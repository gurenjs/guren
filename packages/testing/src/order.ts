/** Where the rows of an order expectation are read from. */
export type OrderRows = OrderObjectRows | OrderLineRows

/** Rows read from a response: an Inertia prop or a path into the JSON body. */
export type OrderObjectRows = { prop: string } | { json: string }

/** Rows read from the lines a console command wrote to its output. */
export interface OrderLineRows {
  lines: { separator: 'tab' | 'comma' | 'space'; fields: readonly string[] }
}

export interface OrderKey {
  key: string
  direction: 'asc' | 'desc'
  /** Parse a string value as a decimal number before comparing. */
  as?: 'number'
}

/** The object a plan states as `expect.order` (RFC 0046 §3). */
export interface OrderExpectation<R extends OrderRows = OrderRows> {
  rows: R
  by: readonly OrderKey[]
}

export type OrderOutcome = 'violated' | 'unexercised' | 'unreadable'

/** What the `guren:order` line of a failed assertion carries. */
export interface OrderFailure {
  outcome: OrderOutcome
  key?: string
  /** The direction the broken key was asserted in; on a violated order only. */
  direction?: 'asc' | 'desc'
  /** 1-based number of the row the failure is at: the earlier row of a violated pair. */
  at?: number
  rows: string[]
  /** Why the rows could not be read, or could not have shown a violation. */
  reason?: string
}

/**
 * Opens the last line of a failed assertion's message, followed by the JSON of an
 * `OrderFailure`. `guren plan:verify` reads it from the junit report (RFC 0046 §4).
 */
export const ORDER_PAYLOAD_PREFIX = 'guren:order '

/** A row in the message and the payload is cut here; `plan:verify` restates it to judge a payload. */
export const ROW_DISPLAY_LIMIT = 512

type Comparable = number | string

interface ReadRow {
  display: string
  values: Comparable[]
}

type Read = { rows: ReadRow[] } | { failure: OrderFailure }

const DECIMAL = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i

export function cut(text: string): string {
  return text.length > ROW_DISPLAY_LIMIT ? text.slice(0, ROW_DISPLAY_LIMIT) : text
}

/** A newline inside a value must not read as a second record in the message. */
export function escapeControls(text: string): string {
  let escaped = ''
  for (const char of text) {
    const code = char.charCodeAt(0)
    if (char === '\t') escaped += '\\t'
    else if (char === '\n') escaped += '\\n'
    else if (char === '\r') escaped += '\\r'
    else if (code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) {
      escaped += `\\u${code.toString(16).padStart(4, '0')}`
    } else escaped += char
  }
  return escaped
}

export function describeValue(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'an array'
  return typeof value === 'object' ? 'an object' : `a ${typeof value}`
}

function unreadable(reason: string, at?: number, key?: string, row?: string): { failure: OrderFailure } {
  return {
    failure: {
      outcome: 'unreadable',
      ...(key === undefined ? {} : { key }),
      ...(at === undefined ? {} : { at }),
      rows: row === undefined ? [] : [row],
      reason,
    },
  }
}

// Two integers past 2^53 may round to one number, which would read as a tie.
const INEXACT = 'is past the integers a number holds exactly'

function readNumber(value: number): { value: Comparable } | { problem: string } {
  if (!Number.isFinite(value)) return { problem: 'is not a finite number' }
  return Number.isInteger(value) && !Number.isSafeInteger(value) ? { problem: INEXACT } : { value }
}

// Distinct decimals of up to 15 significant digits are distinct numbers; past that two may round to one.
const EXACT_DIGITS = 15
// Below it a number keeps fewer digits, down to none.
const SMALLEST_NORMAL = 2.2250738585072014e-308

function readDecimal(text: string, parsed: number): { value: Comparable } | { problem: string } {
  const read = readNumber(parsed)
  if ('problem' in read || /^[+-]?\d+$/.test(text)) return read
  const digits = text.replace(/e.*$/i, '').replace(/\D/g, '').replace(/^0+|0+$/g, '')
  const quoted = cut(JSON.stringify(text))
  if (parsed === 0 ? digits !== '' : Math.abs(parsed) < SMALLEST_NORMAL) {
    return { problem: `is ${quoted}, too small for a number to hold` }
  }
  if (digits.length > EXACT_DIGITS) {
    return { problem: `is ${quoted}, with more than ${EXACT_DIGITS} significant digits, which a number may round` }
  }
  return read
}

function readValue(raw: unknown, spec: OrderKey): { value: Comparable } | { problem: string } {
  if (raw === undefined) return { problem: 'is missing' }
  if (typeof raw === 'number') return readNumber(raw)
  if (spec.as === 'number') {
    if (typeof raw !== 'string') return { problem: `is ${describeValue(raw)}, not a finite number` }
    const text = raw.trim()
    const parsed = DECIMAL.test(text) ? Number(text) : Number.NaN
    if (!Number.isFinite(parsed)) return { problem: `is ${cut(JSON.stringify(raw))}, not a finite number` }
    return readDecimal(text, parsed)
  }
  if (typeof raw === 'string') return { value: raw }
  return { problem: `is ${describeValue(raw)}, not a number or a string` }
}

function sortsBefore(a: Comparable, b: Comparable): boolean {
  return typeof a === 'number' && typeof b === 'number' ? a < b : String(a) < String(b)
}

export function splitLine(line: string, separator: OrderLineRows['lines']['separator']): string[] {
  if (separator === 'tab') return line.split('\t')
  if (separator === 'comma') return line.split(',')
  return line.replace(/^ +| +$/g, '').split(/ +/)
}

function readRows(
  count: number,
  by: readonly OrderKey[],
  display: (index: number) => string,
  field: (index: number, key: string) => unknown,
): Read {
  const rows: ReadRow[] = []
  // As the rows hold them, before `as: 'number'` parses: `1` beside `"2"` is two types.
  const firstTypes: string[] = []
  for (let index = 0; index < count; index++) {
    const values: Comparable[] = []
    for (const spec of by) {
      const raw = field(index, spec.key)
      const read = readValue(raw, spec)
      if ('problem' in read) {
        return unreadable(`row ${index + 1}: ${spec.key} ${read.problem}`, index + 1, spec.key, display(index))
      }
      const first = firstTypes[values.length]
      if (index === 0) firstTypes.push(typeof raw)
      else if (first !== typeof raw) {
        return unreadable(
          `row ${index + 1}: ${spec.key} is a ${typeof raw}, and a ${first} on row 1`,
          index + 1,
          spec.key,
          display(index),
        )
      }
      values.push(read.value)
    }
    rows.push({ display: display(index), values })
  }
  return { rows }
}

function readLineRows(stdout: readonly string[], expectation: OrderExpectation<OrderLineRows>): Read {
  const { separator, fields } = expectation.rows.lines
  for (const spec of expectation.by) {
    if (!fields.includes(spec.key)) {
      return unreadable(`${spec.key} is not one of the fields (${fields.join(', ')})`, undefined, spec.key)
    }
  }
  const lines = stdout.filter((line) => line.trim() !== '')
  const split = lines.map((line) => splitLine(line, separator))
  for (const [index, parts] of split.entries()) {
    if (parts.length !== fields.length) {
      return unreadable(
        `row ${index + 1} has ${parts.length} field${parts.length === 1 ? '' : 's'}, expected ${fields.length} (${fields.join(', ')})`,
        index + 1,
        undefined,
        cut(lines[index]),
      )
    }
  }
  return readRows(
    lines.length,
    expectation.by,
    (index) => cut(lines[index]),
    (index, key) => split[index][fields.indexOf(key)],
  )
}

function readObjectRows(value: unknown, where: string, by: readonly OrderKey[]): Read {
  if (!Array.isArray(value)) {
    return unreadable(value === undefined ? `${where} is missing` : `${where} holds ${describeValue(value)}, not an array`)
  }
  const display = (index: number): string => {
    const row = value[index] as unknown
    if (row === null || typeof row !== 'object' || Array.isArray(row)) return cut(JSON.stringify(row) ?? 'undefined')
    const record = row as Record<string, unknown>
    return cut(JSON.stringify(Object.fromEntries(by.map((spec) => [spec.key, record[spec.key]]))))
  }
  for (const [index, row] of value.entries()) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      return unreadable(`row ${index + 1} is ${describeValue(row)}, not an object`, index + 1, undefined, display(index))
    }
  }
  return readRows(value.length, by, display, (index, key) => (value[index] as Record<string, unknown>)[key])
}

function judge(rows: ReadRow[], by: readonly OrderKey[]): OrderFailure | undefined {
  const exercised = by.map(() => false)
  for (let index = 1; index < rows.length; index++) {
    const earlier = rows[index - 1]
    const later = rows[index]
    const decided = by.findIndex((_, position) => earlier.values[position] !== later.values[position])
    if (decided === -1) continue
    exercised[decided] = true
    const ascending = sortsBefore(earlier.values[decided], later.values[decided])
    if (ascending !== (by[decided].direction === 'asc')) {
      return { outcome: 'violated', key: by[decided].key, direction: by[decided].direction, at: index, rows: [earlier.display, later.display] }
    }
  }
  const idle = exercised.indexOf(false)
  if (idle === -1) return undefined
  const key = by[idle].key
  const earlierKeys = by.slice(0, idle).map((spec) => spec.key)
  const reason =
    rows.length < 2
      ? `${rows.length} row${rows.length === 1 ? '' : 's'} cannot break an order by ${key}`
      : `no adjacent rows ${earlierKeys.length > 0 ? `are equal on ${earlierKeys.join(', ')} and ` : ''}differ on ${key}, so an implementation that ignores it would pass`
  return { outcome: 'unexercised', key, rows: [], reason }
}

function headline(failure: OrderFailure): string {
  if (failure.outcome === 'violated') {
    const at = failure.at ?? 0
    return `Order violated: ${failure.key} ${failure.direction}, at rows ${at} and ${at + 1}`
  }
  return `Order ${failure.outcome}: ${failure.reason}`
}

function failureMessage(failure: OrderFailure): string {
  const first = failure.at ?? 1
  return [
    headline(failure),
    ...failure.rows.map((row, offset) => `  ${first + offset}: ${escapeControls(row)}`),
    ORDER_PAYLOAD_PREFIX + JSON.stringify(failure),
  ].join('\n')
}

function check(read: Read, by: readonly OrderKey[]): void {
  if (by.length === 0) throw new Error('assertOrdered(): `by` names no key')
  const twice = by.find((spec, index) => by.findIndex((other) => other.key === spec.key) !== index)
  if (twice) throw new Error(`assertOrdered(): \`by\` names ${twice.key} twice`)
  const failure = 'failure' in read ? read.failure : judge(read.rows, by)
  if (failure) throw new Error(failureMessage(failure))
}

/** Throws unless the lines, read as rows of fields, could have broken the order and do not. */
export function assertLinesOrdered(stdout: readonly string[], expectation: OrderExpectation<OrderLineRows>): void {
  check(readLineRows(stdout, expectation), expectation.by)
}

/** The failure of a source no rows can be read from at all, such as a body that is not JSON. */
export function unreadableOrder(reason: string): Error {
  return new Error(failureMessage(unreadable(reason).failure))
}

/** Throws unless `value`, read as an array of objects, could have broken the order and does not. */
export function assertObjectsOrdered(value: unknown, where: string, by: readonly OrderKey[]): void {
  check(readObjectRows(value, where, by), by)
}
