import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import type { Model } from '../src/Model'
import { comments, openDelayedSqlite, outcomeOf, posts, users } from './concurrent-reads-fixture'
import type { ReadControl } from './concurrent-reads-fixture'

describe('paginate() reads the COUNT and the page together', () => {
  let fixture: ReturnType<typeof openDelayedSqlite>
  let control: ReadControl
  let Post: typeof Model

  beforeEach(() => {
    fixture = openDelayedSqlite()
    control = fixture.control
    const { Base } = fixture
    const User = class extends Base { static override table = users }
    const Comment = class extends Base { static override table = comments }
    Post = class extends Base { static override table = posts }
    Post.belongsTo('author', User, 'authorId', 'id')
    Post.hasMany('comments', Comment, 'postId', 'id')
  })

  afterEach(async () => {
    await fixture.drain()
    fixture.close()
  })

  async function oneAtATimeAndTogether(run: () => Promise<unknown>) {
    control.concurrent = false
    const serial = await outcomeOf(run)
    const serialMax = control.maxInFlight
    await fixture.drain()
    control.concurrent = true
    const together = await outcomeOf(run)
    const togetherMax = control.maxInFlight
    await fixture.drain()
    return { serial, together, serialMax, togetherMax }
  }

  const pages: Array<[string, number, number]> = [
    ['the first page', 1, 2],
    ['a middle page', 2, 2],
    ['the last, short page', 4, 2],
    ['a page past the end', 9, 2],
    ['page 0', 0, 2],
    ['a negative page', -3, 2],
    ['a fractional page', 2.7, 2],
    ['NaN', Number.NaN, 2],
    ['Number.MAX_SAFE_INTEGER', Number.MAX_SAFE_INTEGER, 2],
    ['perPage 0', 2, 0],
    ['page 2 of a single page', 2, 50],
  ]

  for (const [label, page, perPage] of pages) {
    it(`returns the rows and meta of one at a time for ${label}`, async () => {
      control.delayMs = () => 1
      const { serial, together } = await oneAtATimeAndTogether(() => Post.paginate({ page, perPage, orderBy: 'id' }))
      expect(serial.startsWith('value')).toBe(true)
      expect(together).toBe(serial)
    })
  }

  it('matches on an empty result, in range and out of it', async () => {
    for (const page of [1, 3]) {
      const { serial, together } = await oneAtATimeAndTogether(() => Post.newQuery().where('authorId', 99).paginate(page, 2))
      expect(together).toBe(serial)
    }
  })

  it('overlaps the COUNT with the page in range, and eager-loads only the page it returns', async () => {
    control.delayMs = () => 2
    const run = () => Post.newQuery().where('authorId', 1).with('author', 'comments').orderBy('id', 'desc').paginate(2, 2)
    const { serial, together, serialMax, togetherMax } = await oneAtATimeAndTogether(run)
    expect(together).toBe(serial)
    expect(serialMax).toBe(1)
    expect(togetherMax).toBeGreaterThan(1)

    const outOfRange = () => Post.newQuery().where('authorId', 1).with('author', 'comments').orderBy('id', 'desc').paginate(7, 2)
    const second = await oneAtATimeAndTogether(outOfRange)
    expect(second.together).toBe(second.serial)
  })

  it('throws the COUNT failure when both queries fail', async () => {
    control.delayMs = (table) => (table === 'posts' ? 1 : 0)
    control.failOn = (_table, call) => new Error(`query ${call} failed`)
    const { serial, together } = await oneAtATimeAndTogether(() => Post.newQuery().where('authorId', 1).paginate(1, 2))
    expect(serial).toBe('error query 1 failed')
    expect(together).toBe(serial)
  })

  it('throws the page failure in range once the COUNT succeeded', async () => {
    control.failOn = (_table, call) => (call === 2 ? new Error('page failed') : undefined)
    const { serial, together } = await oneAtATimeAndTogether(() => Post.newQuery().orderBy('id').paginate(1, 2))
    expect(serial).toBe('error page failed')
    expect(together).toBe(serial)
  })

  it('never surfaces the early read of a page past the end', async () => {
    control.concurrent = true
    control.failOn = (_table, call) => (call === 2 ? new Error('early page failed') : undefined)
    const together = await outcomeOf(() => Post.newQuery().where('authorId', 1).orderBy('id').paginate(50, 2))
    await fixture.drain()
    control.concurrent = false
    control.failOn = () => undefined
    const serial = await outcomeOf(() => Post.newQuery().where('authorId', 1).orderBy('id').paginate(50, 2))
    expect(together).toBe(serial)
  })

  it('stays one at a time inside a transaction, ambient or explicit', async () => {
    control.delayMs = () => 2
    await Post.transaction(async () => {
      await Post.paginate({ page: 1, perPage: 2 })
    })
    expect(control.maxInFlight).toBe(1)

    await fixture.drain()
    await Post.transaction(async (trx) => {
      await Post.paginate({ page: 1, perPage: 2 }, { trx })
    })
    expect(control.maxInFlight).toBe(1)
  })
})
