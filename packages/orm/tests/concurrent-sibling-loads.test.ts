import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { Model } from '../src/Model'
import type { PlainObject } from '../src/Model'
import { comments, likes, openDelayedSqlite, outcomeOf, postTags, posts, tags, users } from './concurrent-reads-fixture'
import type { ReadControl } from './concurrent-reads-fixture'

describe('sibling eager loads and counts in flight together', () => {
  let fixture: ReturnType<typeof openDelayedSqlite>
  let control: ReadControl
  let User: typeof Model
  let Post: typeof Model

  beforeEach(() => {
    fixture = openDelayedSqlite()
    control = fixture.control
    const { Base } = fixture
    User = class extends Base { static override table = users }
    Post = class extends Base { static override table = posts }
    const Comment = class extends Base { static override table = comments }
    const Tag = class extends Base { static override table = tags }
    const Like = class extends Base { static override table = likes }
    User.hasMany('posts', Post, 'authorId', 'id')
    User.hasMany('comments', Comment, 'authorId', 'id')
    Post.belongsTo('author', User, 'authorId', 'id')
    Post.hasMany('comments', Comment, 'postId', 'id')
    Post.belongsToMany('tags', Tag, postTags, 'postId', 'tagId')
    Post.hasMany('likes', Like, 'postId', 'id')
    Comment.belongsTo('author', User, 'authorId', 'id')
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
    return { serial, together, serialMax, togetherMax: control.maxInFlight }
  }

  it('returns the same records, relation values and key order as one at a time', async () => {
    control.delayMs = (table) => (table === 'users' ? 6 : 1)
    const runs: Array<() => Promise<unknown>> = [
      () => Post.with(['author', 'comments', 'tags', 'likes']),
      () => Post.with(['tags', 'comments.author', 'author.posts']),
      () => User.with(['posts.comments', 'posts.tags', 'comments']),
      () => Post.newQuery().with('likes', 'author', { tags: (q) => q.where('name', '!=', 't2') }).orderBy('id', 'desc').get(),
      () => Post.withCount(['comments', 'likes', 'author']),
    ]
    for (const run of runs) {
      const { serial, together, serialMax, togetherMax } = await oneAtATimeAndTogether(run)
      expect(together).toBe(serial)
      expect(serialMax).toBe(1)
      expect(togetherMax).toBeGreaterThan(1)
      await fixture.drain()
    }
  })

  it('throws the failure the first failing sibling in declaration order raises, whichever rejects first', async () => {
    control.delayMs = (table) => (table === 'comments' ? 25 : 1)
    control.failOn = (table) => (table === 'comments' ? new Error('comments failed') : table === 'tags' ? new Error('tags failed') : undefined)
    const { serial, together } = await oneAtATimeAndTogether(() => Post.with(['author', 'comments', 'tags']))
    expect(serial).toBe('error comments failed')
    expect(together).toBe(serial)
  })

  it('reports an unknown relation the way the loop does', async () => {
    const { serial, together } = await oneAtATimeAndTogether(() => Post.with(['author', 'nope', 'comments', 'zzz'] as never))
    expect(serial).toContain('unknown relation "nope"')
    expect(together).toBe(serial)
  })

  it('leaves the records holding exactly what the loop leaves when a sibling fails', async () => {
    control.failOn = (table) => (table === 'post_tags' ? new Error('pivot failed') : undefined)
    const partial = async () => {
      const rows = (await Post.newQuery().orderBy('id').get()).map((row) => ({ ...row })) as PlainObject[]
      const error = await outcomeOf(() => Post.loadRelationsInto(rows, ['author', 'comments.author', 'tags', 'likes']))
      return `${error} ${JSON.stringify(rows)}`
    }
    const { serial, together } = await oneAtATimeAndTogether(partial)
    expect(serial).toContain('pivot failed')
    expect(together).toBe(serial)
  })

  it('stays one at a time inside a transaction, ambient or explicit', async () => {
    control.delayMs = () => 2
    await Post.transaction(async () => {
      await Post.with(['author', 'comments', 'tags'])
      await Post.withCount(['comments', 'likes'])
    })
    expect(control.maxInFlight).toBe(1)

    await fixture.drain()
    await Post.transaction(async (trx) => {
      await Post.with(['author', 'comments', 'tags'], undefined, { trx })
    })
    expect(control.maxInFlight).toBe(1)
  })

  it('stays one at a time when a loader is overridden', async () => {
    control.delayMs = () => 2
    class CustomPost extends Post {
      protected static override async loadBelongsTo(...args: Parameters<typeof Model.loadBelongsTo>): Promise<boolean> {
        return super.loadBelongsTo(...args)
      }
    }
    CustomPost.belongsTo('author', User, 'authorId', 'id')
    CustomPost.hasMany('comments', Post, 'authorId', 'id')
    await CustomPost.with(['author', 'comments'])
    expect(control.maxInFlight).toBe(1)
  })

  it('stays one at a time when a sibling reads the key another writes', async () => {
    control.delayMs = () => 2
    class Odd extends fixture.Base { static override table = posts }
    Odd.belongsTo('authorId', User, 'authorId', 'id')
    Odd.belongsTo('owner', User, 'authorId', 'id')
    const { serial, together, togetherMax } = await oneAtATimeAndTogether(() => Odd.with(['authorId', 'owner'] as never))
    expect(together).toBe(serial)
    expect(togetherMax).toBe(1)
  })

  it('stays one at a time on an adapter that does not allow overlap', async () => {
    control.concurrent = false
    control.delayMs = () => 2
    await Post.with(['author', 'comments', 'tags'])
    expect(control.maxInFlight).toBe(1)
  })
})
