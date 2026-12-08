import { describe, expect, it } from 'bun:test'
import { Hono, type Context } from 'hono'
import { Router } from '../../src/mvc/Router'
import { Controller } from '../../src/mvc/Controller'

// The key `@guren/orm`'s Model answers under, saying its lookup may overlap another.
const CONCURRENT_LOOKUPS = Symbol.for('guren.orm.concurrentLookups')

class NotFound extends Error {
  statusCode = 404
}

interface Row {
  id: number
}

interface Tracker {
  inFlight: number
  maxInFlight: number
  order: string[]
}

/** A model whose `findOrFail` waits `delayMs` and finds ids 1 to 3; `overlaps` is what it answers the probe. */
function makeModel(name: string, tracker: Tracker, options: { delayMs?: number; overlaps?: boolean } = {}) {
  return {
    name,
    async findOrFail(id: unknown): Promise<Row> {
      tracker.inFlight += 1
      tracker.maxInFlight = Math.max(tracker.maxInFlight, tracker.inFlight)
      try {
        await Bun.sleep(options.delayMs ?? 2)
        tracker.order.push(`${name}:${String(id)}`)
        if (![1, 2, 3].includes(Number(id))) throw new NotFound(`${name} ${String(id)} not found`)
        return { id: Number(id) }
      } finally {
        tracker.inFlight -= 1
      }
    },
    [CONCURRENT_LOOKUPS]: () => options.overlaps ?? true,
  }
}

function newTracker(): Tracker {
  return { inFlight: 0, maxInFlight: 0, order: [] }
}

function mount(register: (router: Router) => void): Hono {
  const router = new Router()
  register(router)
  const app = new Hono()
  app.onError((err, c) => c.text(err.message, ((err as Partial<NotFound>).statusCode ?? 500) as 404 | 500))
  router.mount(app)
  return app
}

async function outcome(app: Hono, path: string): Promise<string> {
  const response = await app.request(path)
  return `${response.status} ${await response.text()}`
}

describe('route model bindings resolved together', () => {
  function app(tracker: Tracker, options: { postDelay?: number; overlaps?: boolean } = {}) {
    const Post = makeModel('Post', tracker, { delayMs: options.postDelay, overlaps: options.overlaps })
    const Comment = makeModel('Comment', tracker, { overlaps: options.overlaps })
    class CommentController extends Controller {
      async show() {
        return this.json({ post: this.model(Post), comment: this.model(Comment) })
      }
    }
    return mount((router) => router.get('/posts/:post/comments/:comment', { bind: { post: Post, comment: Comment } }, [CommentController, 'show']))
  }

  it('overlaps two route-level lookups and hands the action both records', async () => {
    const tracker = newTracker()
    expect(await outcome(app(tracker), '/posts/1/comments/2')).toBe('200 {"post":{"id":1},"comment":{"id":2}}')
    expect(tracker.maxInFlight).toBe(2)
  })

  it('reports the first parameter\'s 404 even when the second rejects first', async () => {
    const tracker = newTracker()
    expect(await outcome(app(tracker, { postDelay: 20 }), '/posts/98/comments/99')).toBe('404 Post 98 not found')
    expect(tracker.order).toEqual(['Comment:99', 'Post:98'])
  })

  it('reports the second parameter\'s 404 when only it misses', async () => {
    expect(await outcome(app(newTracker()), '/posts/1/comments/99')).toBe('404 Comment 99 not found')
  })

  it('resolves one at a time when a model does not allow overlap', async () => {
    const tracker = newTracker()
    expect(await outcome(app(tracker, { overlaps: false }), '/posts/1/comments/2')).toBe('200 {"post":{"id":1},"comment":{"id":2}}')
    expect(tracker.maxInFlight).toBe(1)
  })

  it('resolves one at a time when a model carries no probe', async () => {
    const tracker = newTracker()
    const Post = makeModel('Post', tracker)
    const Plain = { name: 'Plain', findOrFail: async (id: unknown) => { tracker.order.push(`Plain:${String(id)}`); return { id: Number(id) } } }
    class PlainController extends Controller {
      async show() {
        return this.json({ post: this.model(Post), plain: this.model(Plain) })
      }
    }
    const routed = mount((router) => router.get('/posts/:post/plain/:plain', { bind: { post: Post, plain: Plain } }, [PlainController, 'show']))
    expect(await outcome(routed, '/posts/1/plain/5')).toBe('200 {"post":{"id":1},"plain":{"id":5}}')
    expect(tracker.order).toEqual(['Post:1', 'Plain:5'])
  })

  it('resolves one at a time when a router-level custom resolver is bound', async () => {
    const tracker = newTracker()
    const Post = makeModel('Post', tracker)
    const seen: unknown[] = []
    class SlugController extends Controller {
      async show(_c: Context, post: Row, slug: string) {
        return this.json({ post, slug })
      }
    }
    const routed = mount((router) => {
      router.bind('post', Post).bind('slug', async (value: string) => {
        seen.push(tracker.order.length)
        return `slug:${value}`
      })
      router.get('/posts/:post/:slug', [SlugController, 'show'])
    })
    expect(await outcome(routed, '/posts/1/hello')).toBe('200 {"post":{"id":1},"slug":"slug:hello"}')
    expect(seen).toEqual([1])
  })

  it('passes router-level records positionally in path order and still reports a missing action first', async () => {
    const tracker = newTracker()
    const User = makeModel('User', tracker, { delayMs: 10 })
    const Post = makeModel('Post', tracker)
    class UserPostController extends Controller {
      async show(_c: Context, user: Row, post: Row) {
        return this.json({ user, post })
      }
    }
    const routed = mount((router) => {
      router.bind('user', User).bind('post', Post)
      router.get('/users/:user/posts/:post', [UserPostController, 'show'])
      router.get('/broken/:user/posts/:post', [UserPostController, 'missing' as never])
    })
    expect(await outcome(routed, '/users/2/posts/3')).toBe('200 {"user":{"id":2},"post":{"id":3}}')
    expect(tracker.maxInFlight).toBe(2)
    expect(await outcome(routed, '/broken/99/posts/3')).toBe('500 Controller method missing is not defined on UserPostController.')
  })
})
