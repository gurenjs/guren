/**
 * Acceptance-behaviour status from a `bun test --reporter=junit` report (RFC 0030 §6).
 * Pure: `plan:verify` runs the tests and hands over the report text.
 * Bun nests one `<testsuite>` per `describe`, so a full title is the chain of suite
 * names; `classname` is not read, since Bun writes it innermost-first with a
 * double-escaped separator. A file that fails to load and a test behind a failing
 * `beforeAll` are absent from the report, which reads as `pending`, never as passing.
 */

import { ID_PATTERN, type Plan } from './schema'
import { XmlSubsetError, parseXmlSubset, type XmlElement } from './xml-subset'

/** UTF-16 units. A report holds a line per test and no output, so this is a wrong file, not a big suite. */
export const JUNIT_MAX_CHARS = 32 * 1024 * 1024
export const JUNIT_MAX_ATTRIBUTE_CHARS = 1024 * 1024
export const JUNIT_MAX_DEPTH = 64

// A bracketed token no behaviour declares is an error only under this prefix: `[GET]` is not a mistyped id.
const ACCEPTANCE_ID_PREFIX = 'AC-'

/**
 * What a `plan:scaffold` test skeleton's `ready()` throws, and its `beforeAll` prints, when the application
 * does not boot: `tests:fail` reads a run whose output carries it as the environment's, never as a red run.
 */
export const SKELETON_BOOT_FAILED = 'Application boot failed:'

/** `ORDER_PAYLOAD_PREFIX` of `@guren/testing`'s `order.ts`, which the CLI cannot import; a test pins the two. */
export const ORDER_PAYLOAD_PREFIX = 'guren:order '

/** `ROW_DISPLAY_LIMIT` of `order.ts`, pinned by the same test: a longer row is no payload `assertOrdered()` or `assertRows()` wrote. */
export const ORDER_ROW_MAX_CHARS = 512

/** `ROWS_PAYLOAD_PREFIX` of `@guren/testing`'s `rows.ts`, pinned by a test as the order prefix is. */
export const ROWS_PAYLOAD_PREFIX = 'guren:rows '

/** `SHOWN_ROWS` of `rows.ts`: a violated `has` shows at most this many of the rows it read. */
export const ROWS_SHOWN_MAX = 5

/** An acceptance id by shape alone, the one grammar `plan:verify` and the docs checks read ids with. */
export function isAcceptanceId(token: string): boolean {
  return token.startsWith(ACCEPTANCE_ID_PREFIX) && ID_PATTERN.test(token)
}

/** A token comes from a test title, which no plan rule bounds, and an error's id is shown to a reader. */
const MAX_REPORTED_ID_CHARS = 256

/** A failure of the junit vocabulary, as against one the XML reader raises; both reach the caller as `blocked`. */
class JunitReportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'JunitReportError'
  }
}

export type AcceptanceStatus = 'pending' | 'failing' | 'passing'
export type AcceptanceCaseOutcome = 'passed' | 'failed' | 'skipped'

/** The `guren:order` line of a failed `assertOrdered()` (RFC 0046 §4), as `@guren/testing`'s `OrderFailure`. */
export interface OrderReport {
  outcome: 'violated' | 'unexercised' | 'unreadable'
  key?: string
  /** The direction the broken key was asserted in; on a violated order only. */
  direction?: 'asc' | 'desc'
  /** 1-based number of the row the failure is at: the earlier row of a violated pair. */
  at?: number
  rows: string[]
  reason?: string
}

/** The `guren:rows` line of a failed `assertRows()` (RFC 0047 §3), as `@guren/testing`'s `RowsFailure`. */
export interface RowsReport {
  outcome: 'violated' | 'unexercised' | 'unreadable'
  expected: 'has' | 'missing'
  /** The row the assertion was given, as the test wrote it. */
  pattern: Record<string, unknown>
  /** 1-based number of the row the failure is at. */
  at?: number
  /** How many rows were read. */
  count?: number
  rows: string[]
  reason?: string
}

export interface AcceptanceCase {
  /** `describe` names outermost first, then the test's own, joined by ` > `. */
  title: string
  /** As Bun wrote it: relative to the directory `bun test` ran in, or absolute if the path given was. */
  file: string
  outcome: AcceptanceCaseOutcome
  /** Absent on Bun 1.3.x, whose report carries no failure message. */
  order?: OrderReport
  rows?: RowsReport
}

export interface AcceptanceBehaviourStatus {
  id: string
  status: AcceptanceStatus
  cases: AcceptanceCase[]
  /** The first of its failed cases' order failures. */
  order?: OrderReport
  /** The first of its failed cases' rows failures. */
  rows?: RowsReport
}

export type AcceptanceError =
  | { kind: 'id-in-several-files'; id: string; files: string[] }
  /** One per id and file; `title` is the first case that carried it. `id` is cut short past 256 characters. */
  | { kind: 'undeclared-id'; id: string; file: string; title: string }

/**
 * Only `judged` carries verdicts. `invalid` keeps what was seen under another name,
 * for showing beside the errors: a status in `observed` verifies nothing.
 */
export type AcceptanceReport =
  | { state: 'blocked'; reason: string }
  | { state: 'invalid'; errors: AcceptanceError[]; observed: AcceptanceBehaviourStatus[] }
  | { state: 'judged'; behaviours: AcceptanceBehaviourStatus[] }

/** The behaviours marked `alreadyHolds` (RFC 0030 §1): the one reading of the mark `tests:fail`, the Stop hook and the scaffold share. */
export function alreadyHoldingIds(plan: Pick<Plan, 'tasks'>): Set<string> {
  return new Set(plan.tasks.flatMap((task) => task.acceptance.filter((behaviour) => behaviour.alreadyHolds === true).map((behaviour) => behaviour.id)))
}

/** Distinct, in the order the tasks declare them: an id under two tasks is `validate`'s to report, not a second behaviour. */
export function planAcceptanceIds(plan: Pick<Plan, 'tasks'>): string[] {
  return [...new Set(plan.tasks.flatMap((task) => task.acceptance.map((behaviour) => behaviour.id)))]
}

/**
 * `junit` is the report's text, or `undefined` when no report was written. A case
 * naming two declared ids counts for both. "Executed" is "carries no `<skipped>`":
 * Bun writes `time="0"` for fast passing cases too, and marks a case filtered out
 * by `-t` as skipped, so a filtered run reads as failing.
 */
export function acceptanceStatus(junit: string | undefined, declaredIds: readonly string[]): AcceptanceReport {
  if (junit === undefined) return { state: 'blocked', reason: 'no junit report was written' }

  let cases: JunitCase[]
  try {
    cases = readJunitCases(junit)
  } catch (error) {
    if (error instanceof XmlSubsetError || error instanceof JunitReportError) {
      return { state: 'blocked', reason: error.message }
    }
    throw error
  }

  const declared = new Set(declaredIds)
  const casesById = new Map<string, AcceptanceCase[]>()
  const undeclared = new Map<string, AcceptanceError>()

  for (const junitCase of cases) {
    let title: string | undefined
    for (const token of junitCase.tokens) {
      const isDeclared = declared.has(token)
      if (!isDeclared && !isAcceptanceId(token)) continue

      title ??= junitCase.title()
      if (isDeclared) {
        // A behaviour's own object, since `cases` reaches a caller and every field is writable.
        const entry: AcceptanceCase = { title, file: junitCase.file, outcome: junitCase.outcome }
        if (junitCase.order) entry.order = { ...junitCase.order, rows: [...junitCase.order.rows] }
        if (junitCase.rows) entry.rows = copyRowsReport(junitCase.rows)
        const list = casesById.get(token)
        if (list) list.push(entry)
        else casesById.set(token, [entry])
      } else {
        // A NUL cannot occur in a plan id, so the key cannot collide across (id, file) pairs.
        const key = `${token}\0${junitCase.file}`
        if (!undeclared.has(key)) {
          undeclared.set(key, { kind: 'undeclared-id', id: reportedId(token), file: junitCase.file, title })
        }
      }
    }
  }

  const errors = [...undeclared.values()]
  const behaviours = [...declared].map((id): AcceptanceBehaviourStatus => {
    const own = casesById.get(id) ?? []
    const files = [...new Set(own.map((entry) => entry.file))]
    if (files.length > 1) errors.push({ kind: 'id-in-several-files', id, files })
    const order = own.find((entry) => entry.order !== undefined)?.order
    const rows = own.find((entry) => entry.rows !== undefined)?.rows
    return { id, status: statusOf(own), cases: own, ...(order ? { order } : {}), ...(rows ? { rows } : {}) }
  })

  return errors.length > 0 ? { state: 'invalid', errors, observed: behaviours } : { state: 'judged', behaviours }
}

// `…` is outside the id grammar, so a cut id can never be read back as one.
function reportedId(token: string): string {
  return token.length > MAX_REPORTED_ID_CHARS ? `${token.slice(0, MAX_REPORTED_ID_CHARS)}…` : token
}

function statusOf(cases: readonly AcceptanceCase[]): AcceptanceStatus {
  if (cases.length === 0) return 'pending'
  return cases.every((entry) => entry.outcome === 'passed') ? 'passing' : 'failing'
}

/**
 * Every `[token]` in the text, delimiters stripped, in one pass. The id is compared
 * whole and literally, which is what keeps `AC-comments-1` out of `[AC-comments-10]`
 * and a `.` in an id from matching any character.
 */
export function bracketedTokens(text: string): string[] {
  const tokens: string[] = []
  let open = -1
  for (let index = text.indexOf('['); index !== -1 && index < text.length; index++) {
    const char = text[index]
    if (char === '[') {
      open = index
    } else if (char === ']') {
      if (open !== -1 && index > open + 1) tokens.push(text.slice(open + 1, index))
      open = -1
    }
  }
  return tokens
}

interface JunitCase {
  /** Distinct tokens of the describe chain and the case's own name. */
  tokens: ReadonlySet<string>
  title: () => string
  file: string
  outcome: AcceptanceCaseOutcome
  order?: OrderReport
  rows?: RowsReport
}

const REPORT_EXTRAS = ['properties', 'system-out', 'system-err']

/**
 * What each element this reader walks may hold; an element with no entry is not walked.
 * The page's `idMap()` is the one null-prototype map keyed by a plan id; this is a second
 * one, keyed by an element name the report chose, where `<constructor>` would otherwise
 * read back as an inherited function and pass for a vocabulary this never declared.
 */
const CHILDREN_OF: Record<string, ReadonlySet<string>> = Object.assign(
  Object.create(null) as Record<string, ReadonlySet<string>>,
  {
    testsuites: new Set(['testsuite', ...REPORT_EXTRAS]),
    testsuite: new Set(['testsuite', 'testcase', ...REPORT_EXTRAS]),
    testcase: new Set(['failure', 'error', 'skipped', ...REPORT_EXTRAS]),
  },
)

function allowedChildren(parent: XmlElement): XmlElement[] {
  const allowed = CHILDREN_OF[parent.name]
  for (const child of parent.children) {
    if (!allowed?.has(child.name)) {
      throw new JunitReportError(`<${child.name}> inside <${parent.name}> is not part of the report format`)
    }
  }
  return parent.children
}

function readJunitCases(text: string): JunitCase[] {
  // The name length and the reference span are left to `XML_SUBSET_LIMITS`: the report
  // format bounds neither, so this reader would only be restating the reader's own value.
  const root = parseXmlSubset(text, {
    maxChars: JUNIT_MAX_CHARS,
    maxAttributeChars: JUNIT_MAX_ATTRIBUTE_CHARS,
    maxDepth: JUNIT_MAX_DEPTH,
  })
  if (root.name !== 'testsuites') throw new JunitReportError(`the root element is <${root.name}>, not <testsuites>`)

  const cases: JunitCase[] = []
  const visit = (suite: XmlElement, describes: readonly string[], inherited: ReadonlySet<string>): void => {
    for (const child of allowedChildren(suite)) {
      if (child.name === 'testsuite') {
        const name = requiredAttribute(child, 'name')
        visit(child, [...describes, name], new Set([...inherited, ...bracketedTokens(name)]))
      } else if (child.name === 'testcase') {
        cases.push(readCase(child, describes, inherited))
      }
    }
  }
  // A direct child of <testsuites> is the test file, named by its path, and no part of a title.
  for (const file of allowedChildren(root)) {
    if (file.name === 'testsuite') visit(file, [], new Set())
  }
  return cases
}

function readCase(element: XmlElement, describes: readonly string[], inherited: ReadonlySet<string>): JunitCase {
  let outcome: AcceptanceCaseOutcome = 'passed'
  let order: OrderReport | undefined
  let rows: RowsReport | undefined
  for (const child of allowedChildren(element)) {
    if (child.name === 'failure' || child.name === 'error') {
      outcome = 'failed'
      const message = child.attributes.get('message')
      order ??= message === undefined ? undefined : readOrderPayload(message)
      rows ??= message === undefined ? undefined : readRowsPayload(message)
    } else if (child.name === 'skipped' && outcome === 'passed') outcome = 'skipped'
  }
  const name = requiredAttribute(element, 'name')
  const own = bracketedTokens(name)
  return {
    tokens: own.length === 0 ? inherited : new Set([...inherited, ...own]),
    title: () => [...describes, name].join(' > '),
    file: requiredAttribute(element, 'file'),
    outcome,
    ...(order ? { order } : {}),
    ...(rows ? { rows } : {}),
  }
}

/**
 * The message's last line, when it opens with the prefix and holds the shape `assertOrdered()` writes
 * there. Anything else is no order failure, never a blocked report: a test may throw any message.
 */
export function readOrderPayload(message: string): OrderReport | undefined {
  const line = message.trimEnd().split('\n').pop() ?? ''
  if (!line.startsWith(ORDER_PAYLOAD_PREFIX)) return undefined
  let value: unknown
  try {
    value = JSON.parse(line.slice(ORDER_PAYLOAD_PREFIX.length))
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { outcome, key, direction, at, rows, reason, ...rest } = value as Record<string, unknown>
  if (Object.keys(rest).length > 0) return undefined
  if (key !== undefined && typeof key !== 'string') return undefined
  if (reason !== undefined && typeof reason !== 'string') return undefined
  if (direction !== undefined && direction !== 'asc' && direction !== 'desc') return undefined
  if (at !== undefined && !(typeof at === 'number' && Number.isSafeInteger(at) && at >= 1)) return undefined
  if (!Array.isArray(rows) || !rows.every((row) => isBoundedText(row, ORDER_ROW_MAX_CHARS))) return undefined
  // Each outcome as `order.ts` writes it: `judge()` for the first two, `unreadable()` for the last.
  const shaped =
    outcome === 'violated'
      ? key !== undefined && direction !== undefined && at !== undefined && rows.length === 2 && reason === undefined
      : outcome === 'unexercised'
        ? key !== undefined && reason !== undefined && direction === undefined && at === undefined && rows.length === 0
        : outcome === 'unreadable' && reason !== undefined && direction === undefined && rows.length <= 1
  if (!shaped) return undefined
  return {
    outcome: outcome as OrderReport['outcome'],
    ...(key === undefined ? {} : { key }),
    ...(direction === undefined ? {} : { direction }),
    ...(at === undefined ? {} : { at }),
    rows: rows as string[],
    ...(reason === undefined ? {} : { reason }),
  }
}

/** A behaviour's own copy, since a report reaches a caller and every field is writable. */
export function copyRowsReport(report: RowsReport): RowsReport {
  return { ...report, pattern: structuredClone(report.pattern), rows: [...report.rows] }
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

/**
 * The message's last line, when it opens with the prefix and holds the shape `assertRows()` writes there.
 * Anything else is no rows failure, never a blocked report: a test may throw any message.
 */
export function readRowsPayload(message: string): RowsReport | undefined {
  const line = message.trimEnd().split('\n').pop() ?? ''
  if (!line.startsWith(ROWS_PAYLOAD_PREFIX)) return undefined
  let value: unknown
  try {
    value = JSON.parse(line.slice(ROWS_PAYLOAD_PREFIX.length))
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { outcome, expected, pattern, at, count, rows, reason, ...rest } = value as Record<string, unknown>
  if (Object.keys(rest).length > 0) return undefined
  if (expected !== 'has' && expected !== 'missing') return undefined
  if (typeof pattern !== 'object' || pattern === null || Array.isArray(pattern) || Object.keys(pattern).length === 0) return undefined
  // `assertRows()` refuses a path with an empty segment before it writes a payload.
  if (Object.keys(pattern).some((path) => path.split('.').includes(''))) return undefined
  if (reason !== undefined && typeof reason !== 'string') return undefined
  if (at !== undefined && !isPositiveInteger(at)) return undefined
  if (count !== undefined && !(typeof count === 'number' && Number.isSafeInteger(count) && count >= 0)) return undefined
  if (!Array.isArray(rows) || !rows.every((row) => isBoundedText(row, ORDER_ROW_MAX_CHARS))) return undefined
  // Each outcome as `rows.ts` writes it: `judgeRows()` for the first two, a source or a row it cannot read for the last.
  const within = at === undefined || (count !== undefined && at <= count)
  const shaped =
    outcome === 'violated'
      ? reason === undefined && count !== undefined && within && (expected === 'has' ? at === undefined && rows.length === Math.min(count, ROWS_SHOWN_MAX) : at !== undefined && rows.length === 1)
      : outcome === 'unexercised'
        ? reason !== undefined && count !== undefined && at === undefined && rows.length === 0
        : // A row it could not read is shown with its number; a source it could not read shows none.
          outcome === 'unreadable' && reason !== undefined && within && (at === undefined) === (count === undefined) && rows.length === (at === undefined ? 0 : 1)
  if (!shaped) return undefined
  return {
    outcome: outcome as RowsReport['outcome'],
    expected,
    pattern: pattern as Record<string, unknown>,
    ...(at === undefined ? {} : { at }),
    ...(count === undefined ? {} : { count }),
    rows: rows as string[],
    ...(reason === undefined ? {} : { reason }),
  }
}

function isBoundedText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max
}

function requiredAttribute(element: XmlElement, name: string): string {
  const value = element.attributes.get(name)
  if (value === undefined) throw new JunitReportError(`a <${element.name}> has no ${name} attribute`)
  return value
}
