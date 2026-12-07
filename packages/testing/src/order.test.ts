import { describe, expect, it } from 'vitest'
import { ConsoleResult } from './console'
import { TestResponse } from './http'
import { ORDER_PAYLOAD_PREFIX } from './order'
import type { OrderExpectation, OrderFailure, OrderLineRows } from './order'
import { TestApp } from './test-app'

const SCHEDULED: OrderExpectation<OrderLineRows> = {
  rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } },
  by: [
    { key: 'publishedAt', direction: 'asc' },
    { key: 'id', direction: 'asc', as: 'number' },
  ],
}

function printed(...lines: string[]): ConsoleResult {
  return new ConsoleResult(0, lines, [])
}

function jsonResponse(body: unknown): TestResponse {
  return new TestResponse(
    new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } }),
  )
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

function payloadOf(message: string): OrderFailure {
  const last = message.split('\n').at(-1) ?? ''
  expect(last.startsWith(ORDER_PAYLOAD_PREFIX)).toBe(true)
  return JSON.parse(last.slice(ORDER_PAYLOAD_PREFIX.length)) as OrderFailure
}

describe('assertOrdered on a console result', () => {
  it('should pass when every key decides a pair and no pair is out of order', () => {
    const result = printed(
      '14\tThursday\t2026-12-10T09:00:00.000Z',
      '15\tThursday, later\t2026-12-10T09:00:00.000Z',
      '12\tFriday\t2026-12-11T09:00:00.000Z',
    )

    expect(result.assertOrdered(SCHEDULED)).toBe(result)
  })

  it('should name the two rows that break the order, and end with the payload line', () => {
    const message = thrownBy(() =>
      printed(
        '12\tFriday\t2026-12-11T09:00:00.000Z',
        '14\tThursday, later\t2026-12-10T09:00:00.000Z',
      ).assertOrdered(SCHEDULED),
    )

    expect(message).toBe(
      [
        'Order violated: publishedAt asc, at rows 1 and 2',
        '  1: 12\\tFriday\\t2026-12-11T09:00:00.000Z',
        '  2: 14\\tThursday, later\\t2026-12-10T09:00:00.000Z',
        'guren:order {"outcome":"violated","key":"publishedAt","direction":"asc","at":1,"rows":["12\\tFriday\\t2026-12-11T09:00:00.000Z","14\\tThursday, later\\t2026-12-10T09:00:00.000Z"]}',
      ].join('\n'),
    )
  })

  it('should report the tie-break key when rows equal on the first key are out of order', () => {
    const message = thrownBy(() =>
      printed(
        '15\tb\t2026-12-10T09:00:00.000Z',
        '14\ta\t2026-12-10T09:00:00.000Z',
        '12\tc\t2026-12-11T09:00:00.000Z',
      ).assertOrdered(SCHEDULED),
    )

    expect(payloadOf(message)).toMatchObject({ outcome: 'violated', key: 'id', at: 1 })
  })

  it('should fail as unexercised when no adjacent rows tie on the earlier key', () => {
    const message = thrownBy(() =>
      printed(
        '14\tThursday\t2026-12-10T09:00:00.000Z',
        '12\tFriday\t2026-12-11T09:00:00.000Z',
      ).assertOrdered(SCHEDULED),
    )

    expect(message.split('\n')[0]).toBe(
      'Order unexercised: no adjacent rows are equal on publishedAt and differ on id, so an implementation that ignores it would pass',
    )
    expect(payloadOf(message)).toMatchObject({ outcome: 'unexercised', key: 'id', rows: [] })
  })

  it('should fail as unexercised when every row is equal on the first key', () => {
    const message = thrownBy(() =>
      printed(
        '14\ta\t2026-12-10T09:00:00.000Z',
        '15\tb\t2026-12-10T09:00:00.000Z',
      ).assertOrdered(SCHEDULED),
    )

    expect(payloadOf(message)).toMatchObject({ outcome: 'unexercised', key: 'publishedAt' })
  })

  it.each([
    [[] as string[], '0 rows cannot break an order by publishedAt'],
    [['14\ta\t2026-12-10T09:00:00.000Z'], '1 row cannot break an order by publishedAt'],
  ])('should fail as unexercised with fewer than two rows', (lines, reason) => {
    const message = thrownBy(() => printed(...lines).assertOrdered(SCHEDULED))

    expect(message.split('\n')[0]).toBe(`Order unexercised: ${reason}`)
    expect(payloadOf(message)).toMatchObject({ outcome: 'unexercised', key: 'publishedAt' })
  })

  it('should drop blank lines before reading rows', () => {
    const result = printed(
      '',
      '14\ta\t2026-12-10T09:00:00.000Z',
      '   ',
      '15\tb\t2026-12-10T09:00:00.000Z',
      '12\tc\t2026-12-11T09:00:00.000Z',
    )

    expect(() => result.assertOrdered(SCHEDULED)).not.toThrow()
  })

  it('should fail as unreadable on a line whose field count is not the number of fields', () => {
    const message = thrownBy(() =>
      printed('14\ta\t2026-12-10T09:00:00.000Z', 'INFO  2 posts').assertOrdered(SCHEDULED),
    )

    expect(payloadOf(message)).toEqual({
      outcome: 'unreadable',
      at: 2,
      rows: ['INFO  2 posts'],
      reason: 'row 2 has 1 field, expected 3 (id, title, publishedAt)',
    })
  })

  it('should fail as unreadable when a field read as a number is not a finite number', () => {
    const message = thrownBy(() =>
      printed(
        '14\ta\t2026-12-10T09:00:00.000Z',
        'n/a\tb\t2026-12-10T09:00:00.000Z',
      ).assertOrdered(SCHEDULED),
    )

    expect(payloadOf(message)).toMatchObject({
      outcome: 'unreadable',
      key: 'id',
      at: 2,
      reason: 'row 2: id is "n/a", not a finite number',
    })
  })

  it('should read every key on every row, even where an earlier key decides the pair', () => {
    const message = thrownBy(() =>
      printed(
        '14\ta\t2026-12-10T09:00:00.000Z',
        'Infinity\tb\t2026-12-11T09:00:00.000Z',
      ).assertOrdered(SCHEDULED),
    )

    expect(payloadOf(message)).toMatchObject({ outcome: 'unreadable', key: 'id', at: 2 })
  })

  it.each([
    ['a decimal past the largest number', '1e400', 'row 2: id is "1e400", not a finite number'],
    ['an integer two ids could round to', '9007199254740993', 'row 2: id is past the integers a number holds exactly'],
    [
      'a decimal of more digits than a number keeps apart',
      '1.00000000000000002',
      'row 2: id is "1.00000000000000002", with more than 15 significant digits, which a number may round',
    ],
    ['a decimal a number rounds to zero', '1e-400', 'row 2: id is "1e-400", too small for a number to hold'],
  ])('should fail as unreadable on %s, which could read as a tie', (_, id, reason) => {
    const message = thrownBy(() =>
      printed(
        '14\ta\t2026-12-10T09:00:00.000Z',
        `${id}\tb\t2026-12-10T09:00:00.000Z`,
        '12\tc\t2026-12-11T09:00:00.000Z',
      ).assertOrdered(SCHEDULED),
    )

    expect(payloadOf(message)).toMatchObject({ outcome: 'unreadable', key: 'id', at: 2, reason })
  })

  it('should refuse a key named twice in `by`', () => {
    expect(() =>
      printed('1', '2').assertOrdered({
        rows: { lines: { separator: 'tab', fields: ['id'] } },
        by: [
          { key: 'id', direction: 'asc' },
          { key: 'id', direction: 'desc' },
        ],
      }),
    ).toThrow('`by` names id twice')
  })

  it('should fail as unreadable when a key of `by` is not one of the fields', () => {
    const message = thrownBy(() =>
      printed('1\ta', '2\tb').assertOrdered({
        rows: { lines: { separator: 'tab', fields: ['id', 'title'] } },
        by: [{ key: 'publishedAt', direction: 'asc' }],
      }),
    )

    expect(payloadOf(message)).toMatchObject({ outcome: 'unreadable', key: 'publishedAt' })
  })

  it('should compare a field as a string by code unit unless it is read as a number', () => {
    const fields = { lines: { separator: 'comma', fields: ['views'] } } as const
    const result = printed('9', '10')

    expect(() =>
      result.assertOrdered({ rows: fields, by: [{ key: 'views', direction: 'asc', as: 'number' }] }),
    ).not.toThrow()
    expect(
      payloadOf(
        thrownBy(() => result.assertOrdered({ rows: fields, by: [{ key: 'views', direction: 'asc' }] })),
      ),
    ).toMatchObject({ outcome: 'violated', key: 'views', at: 1, rows: ['9', '10'] })
  })

  it('should hold a descending key to descending rows', () => {
    const expectation: OrderExpectation<OrderLineRows> = {
      rows: { lines: { separator: 'space', fields: ['name', 'score'] } },
      by: [{ key: 'score', direction: 'desc', as: 'number' }],
    }

    expect(() => printed('ada   30', '  grace 20').assertOrdered(expectation)).not.toThrow()
    expect(
      payloadOf(thrownBy(() => printed('ada 20', 'grace 30').assertOrdered(expectation))),
    ).toMatchObject({ outcome: 'violated', key: 'score', at: 1 })
  })

  it('should cut a row at 512 characters and escape control characters in the readable lines', () => {
    const long = `2\t${'x'.repeat(600)}`
    const message = thrownBy(() =>
      printed('3\ta\rb', long).assertOrdered({
        rows: { lines: { separator: 'tab', fields: ['id', 'title'] } },
        by: [{ key: 'id', direction: 'asc', as: 'number' }],
      }),
    )

    expect(message.split('\n')[1]).toBe('  1: 3\\ta\\rb')
    expect(payloadOf(message).rows).toEqual(['3\ta\rb', long.slice(0, 512)])
  })

  it('should refuse rows a console result does not have', () => {
    const expectation = { rows: { prop: 'posts' }, by: SCHEDULED.by } as unknown as OrderExpectation<OrderLineRows>

    expect(() => printed().assertOrdered(expectation)).toThrow('rows: { lines: … }')
  })
})

describe('assertOrdered on a response', () => {
  const comments = [
    { id: 3, body: 'first', author: { name: 'Ada' } },
    { id: 5, body: 'second', author: { name: 'Grace' } },
  ]

  it('should read rows from a dot path into the Inertia props', async () => {
    const response = jsonResponse({ component: 'posts/Show', props: { post: { comments } } })

    await expect(
      response.assertOrdered({ rows: { prop: 'post.comments' }, by: [{ key: 'id', direction: 'asc' }] }),
    ).resolves.toBe(response)
  })

  it('should report the values of the `by` keys as the rows of a violation', async () => {
    const response = jsonResponse({ component: 'posts/Show', props: { comments } })

    const message = await rejectedBy(() =>
      response.assertOrdered({ rows: { prop: 'comments' }, by: [{ key: 'id', direction: 'desc' }] }),
    )

    expect(message.split('\n').slice(0, 3)).toEqual([
      'Order violated: id desc, at rows 1 and 2',
      '  1: {"id":3}',
      '  2: {"id":5}',
    ])
    expect(payloadOf(message)).toEqual({ outcome: 'violated', key: 'id', direction: 'desc', at: 1, rows: ['{"id":3}', '{"id":5}'] })
  })

  it('should read rows from the JSON body, by path or as the body itself', async () => {
    const by = [{ key: 'id', direction: 'asc' }] as const

    await expect(jsonResponse({ data: comments }).assertOrdered({ rows: { json: 'data' }, by })).resolves.toBeDefined()
    await expect(jsonResponse(comments).assertOrdered({ rows: { json: '' }, by })).resolves.toBeDefined()
  })

  it('should parse a string value only when the key is read as a number', async () => {
    const response = jsonResponse([{ price: '9.50' }, { price: '10.00' }])

    await expect(
      response.assertOrdered({ rows: { json: '' }, by: [{ key: 'price', direction: 'asc', as: 'number' }] }),
    ).resolves.toBeDefined()
    expect(
      payloadOf(
        await rejectedBy(() =>
          response.assertOrdered({ rows: { json: '' }, by: [{ key: 'price', direction: 'asc' }] }),
        ),
      ),
    ).toMatchObject({ outcome: 'violated', key: 'price' })
  })

  it('should not count the zeros around a decimal as its digits', async () => {
    const response = jsonResponse([{ price: '0.000000000000000000095' }, { price: '9.50000000000000000000' }])

    await expect(
      response.assertOrdered({ rows: { json: '' }, by: [{ key: 'price', direction: 'asc', as: 'number' }] }),
    ).resolves.toBeDefined()
  })

  it('should fail as unreadable on a number beside a string, also when the key is read as a number', async () => {
    const message = await rejectedBy(() =>
      jsonResponse([{ price: 1 }, { price: '2' }, { price: 3 }]).assertOrdered({
        rows: { json: '' },
        by: [{ key: 'price', direction: 'asc', as: 'number' }],
      }),
    )

    expect(payloadOf(message)).toMatchObject({
      outcome: 'unreadable',
      key: 'price',
      at: 2,
      reason: 'row 2: price is a string, and a number on row 1',
    })
  })

  it.each([
    ['a path that holds no array', { data: { items: comments } }, 'the JSON body at "data" holds an object, not an array'],
    ['a path that holds nothing', { items: comments }, 'the JSON body at "data" is missing'],
    ['a row that is not an object', { data: [comments[0], 7] }, 'row 2 is a number, not an object'],
    ['a missing key', { data: [comments[0], { body: 'x' }] }, 'row 2: id is missing'],
    ['a null', { data: [comments[0], { id: null }] }, 'row 2: id is null, not a number or a string'],
    ['two values of different types', { data: [comments[0], { id: '5' }] }, 'row 2: id is a string, and a number on row 1'],
  ])('should fail as unreadable on %s', async (_, body, reason) => {
    const message = await rejectedBy(() =>
      jsonResponse(body).assertOrdered({ rows: { json: 'data' }, by: [{ key: 'id', direction: 'asc' }] }),
    )

    expect(message.split('\n')[0]).toBe(`Order unreadable: ${reason}`)
    expect(payloadOf(message)).toMatchObject({ outcome: 'unreadable', reason })
  })

  it('should fail as unreadable on a body that is not JSON', async () => {
    const response = new TestResponse(new Response('<html></html>'))

    const message = await rejectedBy(() =>
      response.assertOrdered({ rows: { json: '' }, by: [{ key: 'id', direction: 'asc' }] }),
    )

    expect(payloadOf(message)).toEqual({ outcome: 'unreadable', rows: [], reason: 'the response body is not JSON' })
  })

  it('should chain after assertInertia() on a pending response', async () => {
    const page = { component: 'posts/Show', props: { comments } }
    const app = TestApp.fromFetch(() => Response.json(page))

    const response = await app
      .json()
      .get('/posts/1')
      .assertInertia('posts/Show')
      .assertOrdered({ rows: { prop: 'comments' }, by: [{ key: 'id', direction: 'asc' }] })

    expect(response.status).toBe(200)
    await expect(
      app
        .json()
        .get('/posts/1')
        .assertOrdered({ rows: { prop: 'comments' }, by: [{ key: 'id', direction: 'desc' }] }),
    ).rejects.toThrow('Order violated: id desc, at rows 1 and 2')
  })
})
