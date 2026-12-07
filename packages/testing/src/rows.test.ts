import { describe, expect, it } from 'vitest'
import { ConsoleResult } from './console'
import { TestResponse } from './http'
import { ROWS_PAYLOAD_PREFIX } from './rows'
import type { RowsExpectation, RowsFailure } from './rows'
import type { OrderLineRows } from './order'
import { TestApp } from './test-app'

const SCHEDULED: OrderLineRows = { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } }

const comments = [
  { id: 1, body: 'Still here', author: { name: 'Ada' }, deletedAt: null },
  { id: 2, body: 'Spam', author: { name: 'Bob' }, deletedAt: null },
]

function jsonResponse(body: unknown): TestResponse {
  return new TestResponse(new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } }))
}

function page(props: Record<string, unknown>, extra: Record<string, unknown> = {}): TestResponse {
  return jsonResponse({ component: 'posts/Show', props, ...extra })
}

function printed(...lines: string[]): ConsoleResult {
  return new ConsoleResult(0, lines, [])
}

function thrownBy(run: () => unknown): string {
  try {
    run()
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('Expected the assertion to throw')
}

async function rejectedBy(run: () => PromiseLike<unknown>): Promise<string> {
  try {
    await run()
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('Expected the assertion to reject')
}

function payloadOf(message: string): RowsFailure {
  const last = message.split('\n').at(-1) ?? ''
  expect(last.startsWith(ROWS_PAYLOAD_PREFIX)).toBe(true)
  return JSON.parse(last.slice(ROWS_PAYLOAD_PREFIX.length)) as RowsFailure
}

describe('assertRows on a response', () => {
  it('should pass when a row matches has and none matches missing', async () => {
    const response = page({ comments })

    await expect(
      response.assertRows({ rows: { prop: 'comments' }, has: { body: 'Still here' }, missing: { body: 'Gone' } }),
    ).resolves.toBe(response)
  })

  it('should name the row a missing pattern matches, and end with the payload line', async () => {
    const message = await rejectedBy(() =>
      page({ comments }).assertRows({ rows: { prop: 'comments' }, missing: { body: 'Spam' } }),
    )

    expect(message).toBe(
      [
        'Rows violated: the Inertia prop "comments" holds a row the test expects it to leave out, at row 2',
        '  missing: {"body":"Spam"}',
        '  2: {"body":"Spam"}',
        'guren:rows {"outcome":"violated","expected":"missing","pattern":{"body":"Spam"},"at":2,"count":2,"rows":["{\\"body\\":\\"Spam\\"}"]}',
      ].join('\n'),
    )
  })

  it('should show the first five rows when no row matches has', async () => {
    const many = Array.from({ length: 7 }, (_, index) => ({ id: index + 1, body: `Comment ${index + 1}` }))
    const message = await rejectedBy(() =>
      page({ comments: many }).assertRows({ rows: { prop: 'comments' }, has: { body: 'Absent' } }),
    )

    expect(message.split('\n')[0]).toBe('Rows violated: the Inertia prop "comments" holds no row the test expects, among 7 rows')
    expect(payloadOf(message)).toEqual({
      outcome: 'violated',
      expected: 'has',
      pattern: { body: 'Absent' },
      count: 7,
      rows: [1, 2, 3, 4, 5].map((n) => `{"body":"Comment ${n}"}`),
    })
  })

  it('should fail a has on no rows as violated', async () => {
    const message = await rejectedBy(() => page({ comments: [] }).assertRows({ rows: { prop: 'comments' }, has: { id: 1 } }))

    expect(payloadOf(message)).toEqual({ outcome: 'violated', expected: 'has', pattern: { id: 1 }, count: 0, rows: [] })
  })

  it('should fail a missing on no rows as unexercised', async () => {
    const message = await rejectedBy(() =>
      page({ comments: [] }).assertRows({ rows: { prop: 'comments' }, missing: { body: 'Spam' } }),
    )

    expect(payloadOf(message)).toEqual({
      outcome: 'unexercised',
      expected: 'missing',
      pattern: { body: 'Spam' },
      count: 0,
      rows: [],
      reason: 'the Inertia prop "comments" holds no rows, so an implementation that lists nothing would pass',
    })
  })

  it('should read an object as one row', async () => {
    const response = page({ post: { title: 'Hello', author: { name: 'Ada' } } })

    await expect(response.assertRows({ rows: { prop: 'post' }, has: { title: 'Hello', 'author.name': 'Ada' } })).resolves.toBe(
      response,
    )
    const message = await rejectedBy(() => response.assertRows({ rows: { prop: 'post' }, missing: { title: 'Hello' } }))
    expect(payloadOf(message)).toMatchObject({ outcome: 'violated', at: 1, count: 1, rows: ['{"title":"Hello"}'] })
  })

  it('should fail a row that does not hold a path of the pattern as unreadable', async () => {
    const message = await rejectedBy(() => page({ comments }).assertRows({ rows: { prop: 'comments' }, missing: { bdy: 'Spam' } }))

    expect(payloadOf(message)).toEqual({
      outcome: 'unreadable',
      expected: 'missing',
      pattern: { bdy: 'Spam' },
      at: 1,
      count: 2,
      rows: ['{}'],
      reason: 'row 1 does not hold bdy',
    })
  })

  it('should read only own properties', async () => {
    const message = await rejectedBy(() =>
      page({ comments }).assertRows({ rows: { prop: 'comments' }, missing: { constructor: 'Object' } }),
    )

    expect(payloadOf(message).reason).toBe('row 1 does not hold constructor')
  })

  it('should compare a null the row holds as a value', async () => {
    const message = await rejectedBy(() => page({ comments }).assertRows({ rows: { prop: 'comments' }, missing: { deletedAt: null } }))

    expect(payloadOf(message)).toMatchObject({ outcome: 'violated', at: 1 })
  })

  it('should compare nested values as JSON, with object keys in any order and nothing coerced', async () => {
    const response = page({ comments: [{ id: 1, author: { name: 'Ada' }, tags: ['a', 'b'], meta: { a: 2, b: 1 } }] })

    await expect(
      response.assertRows({
        rows: { prop: 'comments' },
        has: { 'author.name': 'Ada', tags: ['a', 'b'], meta: { b: 1, a: 2 } },
      }),
    ).resolves.toBe(response)
    await expect(response.assertRows({ rows: { prop: 'comments' }, has: { id: '1' } })).rejects.toThrow('Rows violated')
    await expect(response.assertRows({ rows: { prop: 'comments' }, has: { tags: ['b', 'a'] } })).rejects.toThrow('Rows violated')
  })

  it('should read every pattern before judging either, so a violated has cannot hide an unreadable missing', async () => {
    const message = await rejectedBy(() =>
      page({ comments }).assertRows({ rows: { prop: 'comments' }, has: { body: 'Absent' }, missing: { typo: 1 } }),
    )

    expect(payloadOf(message)).toMatchObject({ outcome: 'unreadable', expected: 'missing', reason: 'row 1 does not hold typo' })
  })

  it('should compare an own __proto__ field of a row as a value', async () => {
    const response = new TestResponse(new Response('[{"__proto__":"x"}]'))

    await expect(response.assertRows({ rows: { json: '' }, has: JSON.parse('{"__proto__":"x"}') })).resolves.toBe(response)
    await expect(response.assertRows({ rows: { json: '' }, missing: JSON.parse('{"__proto__":"x"}') })).rejects.toThrow(
      'Rows violated',
    )
  })

  it('should read an empty prop path as a key, not as the props object', async () => {
    const message = await rejectedBy(() => page({ status: 'draft' }).assertRows({ rows: { prop: '' }, has: { status: 'draft' } }))

    expect(payloadOf(message).reason).toBe('the Inertia prop "" is missing')
  })

  it('should judge has before missing when a call carries both', async () => {
    const message = await rejectedBy(() =>
      page({ comments }).assertRows({ rows: { prop: 'comments' }, has: { body: 'Absent' }, missing: { body: 'Spam' } }),
    )

    expect(payloadOf(message).expected).toBe('has')
  })

  it('should fail a deferred prop as unreadable', async () => {
    const response = page({}, { deferredProps: { default: ['comments'] } })
    const message = await rejectedBy(() => response.assertRows({ rows: { prop: 'comments' }, has: { id: 1 } }))

    expect(payloadOf(message)).toEqual({
      outcome: 'unreadable',
      expected: 'has',
      pattern: { id: 1 },
      rows: [],
      reason:
        'the Inertia prop "comments" is deferred (group "default"): the first response does not carry it, so request it with a partial reload and assert on that response',
    })
  })

  it.each([
    ['a Resource paginator', { currentPage: 1, lastPage: 2 }, 'page 1'],
    ['the ORM paginator', { currentPage: 2, totalPages: 3, hasMore: true }, 'page 2'],
    ['a cursor paginator', { hasMore: true, nextCursor: 'abc' }, 'one page'],
  ])('should fail rows with a further page of %s as unexercised', async (_, meta, which) => {
    const response = page({ posts: { data: [{ id: 1, title: 'First' }], meta } })
    const message = await rejectedBy(() => response.assertRows({ rows: { prop: 'posts.data' }, has: { title: 'First' } }))

    expect(payloadOf(message)).toEqual({
      outcome: 'unexercised',
      expected: 'has',
      pattern: { title: 'First' },
      count: 1,
      rows: [],
      reason: `the Inertia prop "posts.data" is ${which} of a paginated list with a further page, so a row the test names may be on another page`,
    })
  })

  it('should read the meta under pagination, and pass on the last page', async () => {
    const further = page({ posts: { data: [{ id: 1 }], pagination: { meta: { currentPage: 1, lastPage: 2 } } } })
    await expect(further.assertRows({ rows: { prop: 'posts.data' }, has: { id: 1 } })).rejects.toThrow('Rows unexercised')

    const last = page({ posts: { data: [{ id: 1 }], meta: { currentPage: 2, lastPage: 2, hasMore: false } } })
    await expect(last.assertRows({ rows: { prop: 'posts.data' }, has: { id: 1 } })).resolves.toBe(last)
  })

  it('should find a further page in pagination.meta beside an empty meta', async () => {
    const response = jsonResponse({ data: [{ id: 1 }], meta: {}, pagination: { meta: { currentPage: 1, totalPages: 2 } } })

    await expect(response.assertRows({ rows: { json: 'data' }, missing: { id: 9 } })).rejects.toThrow('Rows unexercised')
  })

  it('should fail a data path that holds no array as unreadable, whatever its meta says', async () => {
    const message = await rejectedBy(() =>
      jsonResponse({ data: 3, meta: { hasMore: true } }).assertRows({ rows: { json: 'data' }, has: { id: 1 } }),
    )

    expect(payloadOf(message)).toMatchObject({
      outcome: 'unreadable',
      reason: 'the JSON body at "data" holds a number, not an array or an object',
    })
  })

  it('should point at the data path when the paginated object itself is read as a row', async () => {
    const response = page({ posts: { data: [{ id: 1, title: 'First' }], meta: { currentPage: 1, lastPage: 1 } } })
    const message = await rejectedBy(() => response.assertRows({ rows: { prop: 'posts' }, has: { title: 'First' } }))

    expect(payloadOf(message).reason).toBe('row 1 does not hold title; the rows of a paginated list are at "posts.data"')
  })

  it('should read rows from the JSON body', async () => {
    const list = jsonResponse([{ id: 1 }, { id: 2 }])
    await expect(list.assertRows({ rows: { json: '' }, has: { id: 2 } })).resolves.toBe(list)

    const paginated = jsonResponse({ data: [{ id: 1 }], meta: { currentPage: 1, lastPage: 3 } })
    const message = await rejectedBy(() => paginated.assertRows({ rows: { json: 'data' }, missing: { id: 9 } }))
    expect(payloadOf(message).reason).toBe(
      'the JSON body at "data" is page 1 of a paginated list with a further page, so a row the test names may be on another page',
    )
  })

  it.each([
    [{ prop: 'nope' }, { comments }, 'the Inertia prop "nope" is missing'],
    [{ prop: 'count' }, { count: 3 }, 'the Inertia prop "count" holds a number, not an array or an object'],
  ])('should fail a source that holds no rows as unreadable', async (rows, props, reason) => {
    const message = await rejectedBy(() => page(props).assertRows({ rows, has: { id: 1 } }))

    expect(payloadOf(message)).toEqual({ outcome: 'unreadable', expected: 'has', pattern: { id: 1 }, rows: [], reason })
  })

  it('should fail a row that is not an object as unreadable', async () => {
    const message = await rejectedBy(() => page({ tags: ['a', 'b'] }).assertRows({ rows: { prop: 'tags' }, has: { name: 'a' } }))

    expect(payloadOf(message)).toMatchObject({ outcome: 'unreadable', at: 1, rows: ['"a"'], reason: 'row 1 is a string, not an object' })
  })

  it('should fail a body that is not JSON as unreadable', async () => {
    const response = new TestResponse(new Response('<html></html>'))
    const message = await rejectedBy(() => response.assertRows({ rows: { prop: 'comments' }, missing: { id: 1 } }))

    expect(payloadOf(message)).toEqual({
      outcome: 'unreadable',
      expected: 'missing',
      pattern: { id: 1 },
      rows: [],
      reason: 'the response body is not JSON',
    })
  })

  it.each([
    [{ rows: { prop: 'comments' } }, 'assertRows(): give `has`, `missing` or both'],
    [{ rows: { prop: 'comments' }, has: {} }, 'assertRows(): `has` names no path'],
    [{ rows: { prop: 'comments' }, missing: { 'author.': 'Ada' } }, 'assertRows(): `missing` has the path "author.", with an empty segment'],
    [{ rows: { prop: 'comments' }, has: { id: undefined } }, 'assertRows(): `has` holds undefined at "id", not a JSON value'],
  ])('should reject an expectation it cannot judge', async (expectation, message) => {
    await expect(page({ comments }).assertRows(expectation as unknown as RowsExpectation<{ prop: string }>)).rejects.toThrow(
      message,
    )
  })

  it('should chain after assertInertia() on a pending response', async () => {
    const app = TestApp.fromFetch(() => Response.json({ component: 'posts/Show', props: { comments } }))

    const response = await app
      .json()
      .get('/posts/1')
      .assertInertia('posts/Show')
      .assertRows({ rows: { prop: 'comments' }, has: { body: 'Still here' } })
      .assertRows({ rows: { prop: 'comments' }, missing: { body: 'Gone' } })

    expect(response.status).toBe(200)
    await expect(
      app.json().get('/posts/1').assertRows({ rows: { prop: 'comments' }, missing: { body: 'Spam' } }),
    ).rejects.toThrow('Rows violated: the Inertia prop "comments" holds a row the test expects it to leave out, at row 2')
  })
})

describe('assertRows on a console result', () => {
  const output = ['12\tFriday\t2026-12-11T09:00:00.000Z', '14\tPublished last week\t2026-12-01T09:00:00.000Z']

  it('should read the printed lines as rows of fields', () => {
    const result = printed(...output)

    expect(result.assertRows({ rows: SCHEDULED, has: { title: 'Friday' } })).toBe(result)
    const message = thrownBy(() => result.assertRows({ rows: SCHEDULED, missing: { title: 'Published last week' } }))
    expect(message.split('\n')[0]).toBe("Rows violated: the command's output holds a row the test expects it to leave out, at row 2")
    expect(payloadOf(message)).toEqual({
      outcome: 'violated',
      expected: 'missing',
      pattern: { title: 'Published last week' },
      at: 2,
      count: 2,
      rows: ['{"title":"Published last week"}'],
    })
  })

  it.each([
    [{ name: 'Friday' }, 'name is not one of the fields (id, title, publishedAt)'],
    [{ id: 12 }, 'id is a number in the pattern, and a field of a line is a string'],
  ])('should fail a pattern no line can hold as unreadable', (has, reason) => {
    const message = thrownBy(() => printed(...output).assertRows({ rows: SCHEDULED, has }))

    expect(payloadOf(message)).toEqual({ outcome: 'unreadable', expected: 'has', pattern: has, rows: [], reason })
  })

  it('should read a field by its literal name, and the first column of a name declared twice', () => {
    const dotted = printed('Ada')
    expect(dotted.assertRows({ rows: { lines: { separator: 'tab', fields: ['author.name'] } }, has: { 'author.name': 'Ada' } })).toBe(
      dotted,
    )

    const twice = printed('first\tsecond')
    expect(twice.assertRows({ rows: { lines: { separator: 'tab', fields: ['name', 'name'] } }, has: { name: 'first' } })).toBe(twice)
  })

  it('should fail a line with the wrong number of fields as unreadable', () => {
    const message = thrownBy(() => printed('12\tFriday').assertRows({ rows: SCHEDULED, missing: { id: '12' } }))

    expect(payloadOf(message)).toEqual({
      outcome: 'unreadable',
      expected: 'missing',
      pattern: { id: '12' },
      at: 1,
      count: 1,
      rows: ['12\tFriday'],
      reason: 'row 1 has 2 fields, expected 3 (id, title, publishedAt)',
    })
  })

  it('should fail a missing on no lines as unexercised', () => {
    const message = thrownBy(() => printed('', '  ').assertRows({ rows: SCHEDULED, missing: { id: '12' } }))

    expect(payloadOf(message)).toMatchObject({ outcome: 'unexercised', count: 0 })
  })

  it('should reject a response source', () => {
    expect(() =>
      printed(...output).assertRows({ rows: { prop: 'posts' } as unknown as OrderLineRows, has: { id: '12' } }),
    ).toThrow('assertRows(): a console result is read with `rows: { lines: … }`')
  })
})
