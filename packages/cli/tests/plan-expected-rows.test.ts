import { describe, expect, test } from 'bun:test'

import { judgeBehaviourRequests } from '../src/plan/behaviour-requests'
import { PlanDraftSchema, type PlanDraft } from '../src/plan/schema'
import { validatePlan } from '../src/plan/validate'
import { versionFor } from '../src/plan/version'
import { loadCommentsPlan, planAppState } from './plan-fixture'

/** The rows a behaviour expects listed or left out (RFC 0047 §2): plan version 6. */
const value = (name: string, json: string): { name: string; json: string } => ({ name, json })
const LISTED = { rows: { prop: 'comments' }, has: [value('body', '"Still here"')] }
const HIDDEN = { rows: { prop: 'comments' }, missing: [value('body', '"Spam"')] }

/** The comments fixture at `version`, its first behaviour expecting the post page (200) with `rows`, and whatever `edit` changes. */
function document(version: number, rows: unknown[] = [LISTED, HIDDEN], edit: (plan: Record<string, any>) => void = () => {}): Record<string, any> {
  const plan = { ...structuredClone(loadCommentsPlan()), planVersion: version } as Record<string, any>
  Object.assign(plan.tasks[0].acceptance[0].expect, { status: 200, inertia: 'view.posts.show', rows })
  edit(plan)
  return plan
}

/** The same fixture with a console command and a behaviour that runs it, expecting `rows` of its lines. */
function commandDocument(rows: unknown[]): Record<string, any> {
  const plan = { ...structuredClone(loadCommentsPlan()), planVersion: 6 } as Record<string, any>
  plan.commands = [{ id: 'command.postsScheduled', command: 'guren make:command PostsScheduled --command posts:scheduled', reason: 'the ops team lists the scheduled posts' }]
  plan.tasks.push({
    id: 'task.scheduled',
    entity: 'Post',
    summary: 'List the scheduled posts.',
    covers: [],
    acceptance: [
      {
        id: 'AC-scheduled-1',
        description: 'posts:scheduled leaves out a post published last week.',
        kind: 'success',
        actor: 'ops',
        command: 'command.postsScheduled',
        given: ['a scheduled post and one published last week'],
        expect: { exitCode: 0, rows },
      },
    ],
  })
  return plan
}

const parse = (input: Record<string, unknown>): PlanDraft => PlanDraftSchema.parse(input)
const issues = (input: Record<string, unknown>): string[] => {
  const parsed = PlanDraftSchema.safeParse(input)
  return parsed.success ? [] : parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
}
const KEYS = ['plan:rows-source', 'plan:rows-fields', 'plan:rows-missing', 'plan:rows-given']
const findings = (input: Record<string, unknown>): Array<[string, string, string | undefined, string]> =>
  validatePlan(parse(input), planAppState())
    .filter((result) => KEYS.includes(result.key))
    .map((result) => [result.key, result.status, result.elementId, result.message])
const messages = (input: Record<string, unknown>): string[] => findings(input).map((entry) => entry[3])

describe('the plan schema at version 6', () => {
  test('should refuse expect.rows below version 6, naming what needs it', () => {
    expect(issues(document(5))).toEqual(['tasks.acceptance.expect.rows: needs planVersion 6'])
  })

  test('should read a version 6 plan, and leave a behaviour that expects no rows without the member', () => {
    expect(parse(document(6)).tasks[0]?.acceptance[0]?.expect.rows).toEqual([LISTED, HIDDEN])
    expect(parse({ ...loadCommentsPlan(), planVersion: 6 }).tasks[0]?.acceptance[0]?.expect.rows).toBeUndefined()
  })

  test('should refuse an empty list of entries and an empty row', () => {
    expect(issues(document(6, [])).length).toBeGreaterThan(0)
    expect(issues(document(6, [{ rows: { prop: 'comments' }, has: [] }])).length).toBeGreaterThan(0)
    expect(issues(document(6, [{ rows: { prop: 'comments' }, missing: [value('body', 'not json')] }])).length).toBeGreaterThan(0)
  })

  test('should move a plan up to version 6 for expect.rows, never down', () => {
    expect(versionFor({ tasks: [{ acceptance: [{ expect: { rows: [LISTED] } }] }] }, 1)).toBe(6)
    expect(versionFor({ tasks: [{ acceptance: [{ expect: { order: {} } }] }] }, 1)).toBe(4)
  })
})

describe('plan:rows-source', () => {
  test('should pass a has and a missing of a prop the expected page declares', () => {
    expect(findings(document(6))).toEqual([])
  })

  test('should fail rows read from where the behaviour\'s target does not put them, as an order does', () => {
    expect(messages(document(6, [{ rows: { lines: { separator: 'tab', fields: ['id'] } }, has: [value('id', '"1"')] }]))).toEqual([
      'Behaviour "AC-comments-1" reads its rows from printed lines, which only a console command writes; it requests a route.',
    ])
    expect(messages(document(6, [{ ...LISTED, rows: { json: 'data' } }]))).toEqual([
      'Behaviour "AC-comments-1" reads its rows from a JSON body and expects a page (expect.inertia), whose rows are a prop.',
    ])
  })

  test('should report a source problem once for two entries of the same source', () => {
    const lines = { lines: { separator: 'tab', fields: ['id'] } }
    expect(messages(document(6, [{ rows: lines, has: [value('id', '"1"')] }, { rows: lines, has: [value('id', '"2"')] }]))).toEqual([
      'Behaviour "AC-comments-1" reads its rows from printed lines, which only a console command writes; it requests a route.',
    ])
  })

  test('should warn on rows beside a redirect, which seldom carries any', () => {
    const plan = document(6, [], (draft) => {
      delete draft.tasks[0].acceptance[0].expect.rows
      draft.tasks[0].acceptance[2].expect.rows = [{ rows: { json: 'data' }, has: [value('id', '1')] }]
    })
    expect(findings(plan)).toEqual([
      ['plan:rows-source', 'warn', 'AC-comments-3', 'Behaviour "AC-comments-3" expects rows and a redirect, whose response seldom carries rows; its test passes only if the redirect\'s body holds them.'],
    ])
  })

  test('should fail rows beside a status that forbids a body, and warn beside another 3xx', () => {
    const at = (status: number): Array<[string, string]> => findings(document(6, [LISTED], (draft) => {
      draft.tasks[0].acceptance[0].expect.status = status
    })).map((entry) => [entry[1], entry[3]])
    for (const status of [204, 205, 304]) {
      expect(at(status)).toEqual([['fail', `Behaviour "AC-comments-1" expects rows and the status ${status}, whose response has no body.`]])
    }
    expect(at(302)).toEqual([['warn', 'Behaviour "AC-comments-1" expects rows and the status 302, whose response seldom carries rows; its test passes only if that body holds them.']])
  })

  test('should warn on rows beside validation errors, which a custom renderer may answer with rows', () => {
    const plan = document(6, [], (draft) => {
      delete draft.tasks[0].acceptance[0].expect.rows
      draft.tasks[0].acceptance[1].expect.rows = [{ rows: { json: 'data' }, has: [value('id', '1')] }]
    })
    expect(findings(plan)).toEqual([
      ['plan:rows-source', 'warn', 'AC-comments-2', 'Behaviour "AC-comments-2" expects rows and validation errors (expect.errors); a validation failure answers { message, errors }, so its test passes only if the application renders rows beside them.'],
    ])
  })

  test('should fail a name with an empty segment and a number too large to read, which assertRows() refuses', () => {
    expect(messages(document(6, [{ rows: { prop: 'comments.data' }, has: [value('author.', '"Ada"')] }]))).toEqual([
      'Behaviour "AC-comments-1" names "author." in expect.rows[0], a name with an empty segment, which assertRows() refuses.',
    ])
    expect(messages(document(6, [{ rows: { prop: 'comments.data' }, has: [value('score', '{"value":1e309}')] }]))).toEqual([
      'Behaviour "AC-comments-1" gives "score" in expect.rows[0] a number too large to read as one, which assertRows() refuses.',
    ])
  })

  test('should fail an entry with neither has nor missing, a name twice, and a __proto__ segment', () => {
    expect(messages(document(6, [{ rows: { prop: 'comments' } }]))).toEqual([
      'Behaviour "AC-comments-1" states neither has nor missing in expect.rows[0].',
    ])
    expect(messages(document(6, [{ rows: { prop: 'comments' }, has: [value('body', '"a"'), value('body', '"b"')] }]))).toEqual([
      'Behaviour "AC-comments-1" names "body" twice in the has of expect.rows[0].',
    ])
    expect(messages(document(6, [{ rows: { prop: 'comments.data' }, has: [value('author.__proto__', '"x"')] }]))).toEqual([
      'Behaviour "AC-comments-1" names "author.__proto__" in expect.rows[0], and a test cannot spell a __proto__ segment as a literal key.',
    ])
  })

  test('should fail a name outside the fields of the lines, and a value that is no string', () => {
    const lines = { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } }
    expect(messages(commandDocument([{ rows: lines, missing: [value('slug', '"x"')] }])).slice(0, 1)).toEqual([
      'Behaviour "AC-scheduled-1" names "slug" in expect.rows[0], which is not one of the fields of its lines (id, title, publishedAt).',
    ])
    expect(messages(commandDocument([{ rows: lines, has: [value('id', '12')] }]))).toEqual([
      'Behaviour "AC-scheduled-1" gives "id" in expect.rows[0] a value that is not a string, and a field of a printed line is one.',
    ])
  })

  test('should fail a printed value holding the separator its line is split on', () => {
    const lines = { lines: { separator: 'comma', fields: ['id', 'title'] } }
    expect(messages(commandDocument([{ rows: lines, has: [value('title', '"Hello, world"')] }]))).toEqual([
      'Behaviour "AC-scheduled-1" gives "title" in expect.rows[0] a value holding the separator of its lines, which a field split from a line never holds.',
    ])
    expect(messages(commandDocument([{ rows: { lines: { separator: 'tab', fields: ['id', 'title'] } }, has: [value('title', '"Hello, world"')] }]))).toEqual([])
  })

  test('should fail a missing that a has of the same source requires, comparing values as JSON', () => {
    const plan = document(6, [
      { rows: { prop: 'comments' }, has: [value('body', '"Spam"'), value('id', '1')] },
      { rows: { prop: 'comments' }, missing: [value('body', ' "Spam" ')] },
    ])
    expect(messages(plan)).toEqual([
      'Behaviour "AC-comments-1" expects the rows of expect.rows[1] to leave out a row that a has of the same source requires, which no response satisfies.',
    ])
  })
})

describe('plan:rows-fields', () => {
  test('should fail a name the resource of the prop does not declare, and judge only its first segment', () => {
    expect(findings(document(6, [{ rows: { prop: 'comments' }, has: [value('hidden', 'true'), value('body.length', '4')] }]))).toEqual([
      [
        'plan:rows-fields',
        'fail',
        'AC-comments-1',
        'Behaviour "AC-comments-1" names "hidden" in expect.rows[0], and the resource "CommentResource" of the prop "comments" has no field "hidden" (id, body, createdAt).',
      ],
    ])
  })

  test('should read a resource with no fields as declaring none', () => {
    const plan = document(6, [LISTED], (draft) => {
      draft.resources.find((resource: { id: string }) => resource.id === 'resource.comment').fields = []
    })
    expect(findings(plan).map((entry) => entry[0])).toEqual(['plan:rows-fields'])
  })

  test('should not judge a path below the prop', () => {
    expect(findings(document(6, [{ rows: { prop: 'comments.data' }, has: [value('hidden', 'true')] }]))).toEqual([])
  })
})

describe('plan:rows-missing and plan:rows-given', () => {
  test('should fail a missing with no database row beside it', () => {
    const plan = document(6, [], (draft) => {
      delete draft.tasks[0].acceptance[0].expect.rows
      delete draft.tasks[0].acceptance[1].expect.errors
      Object.assign(draft.tasks[0].acceptance[1].expect, { status: 200, inertia: 'view.posts.show', rows: [HIDDEN] })
    })
    expect(findings(plan)).toEqual([
      [
        'plan:rows-missing',
        'fail',
        'AC-comments-2',
        'Behaviour "AC-comments-2" expects rows to be left out and neither seeds them nor states a database row with has, so its test passes whether or not that row was ever created.',
      ],
    ])
  })

  test('should warn on rows with no given', () => {
    const plan = document(6, [LISTED, HIDDEN], (draft) => {
      draft.tasks[0].acceptance[0].given = []
    })
    expect(findings(plan)).toEqual([
      ['plan:rows-given', 'warn', 'AC-comments-1', 'Behaviour "AC-comments-1" expects rows and gives no setup; a test can only show which rows are listed on rows it created.'],
    ])
  })
})

describe('plan:verify before it reads assertRows()', () => {
  test('should fail a behaviour that expects rows without a run', () => {
    const scan = { cases: new Map(), opaqueTitles: [], bodiless: new Map(), unparsed: [] }
    expect(judgeBehaviourRequests(parse(document(6)), ['AC-comments-1'], scan, new Map()).unreadRows).toEqual([
      '[AC-comments-1] expects rows, and this CLI does not read an assertRows() call yet',
    ])
  })
})
