import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import { z } from 'zod'
import {
  Application,
  Controller,
  Router,
  defineNavigation,
  prototype,
  setInertiaSharedProps,
  type PrototypeFixture,
  type PrototypeServerContext,
} from '../src'

class RealController extends Controller {
  async index() {
    return this.json({ real: true })
  }
}

interface DemoState {
  posts: { id: number; title: string }[]
}

function fixture(overrides: Partial<PrototypeFixture> = {}): PrototypeFixture {
  const seed: DemoState = { posts: [{ id: 1, title: 'Seeded' }] }
  return {
    manifest: {},
    shared: { auth: { user: { id: 1, name: 'Demo' } }, demo: true },
    state: () => seed,
    // `routes` is declared `(ctx: never) => unknown` so a client-typed fixture
    // stays assignable; a handler written here names its context instead.
    routes: {
      'posts.index': ({ state, page, query }: PrototypeServerContext) =>
        page({ id: 'posts/Index' }, { posts: (state as DemoState).posts, q: query.q ?? null }),
      'posts.show': ({ state, params, page, notFound }: PrototypeServerContext) => {
        const post = (state as DemoState).posts.find((item) => item.id === Number(params.id))
        return post ? page({ id: 'posts/Show' }, { post }) : notFound()
      },
      'posts.store': ({ state, body, redirect, errors, flash }: PrototypeServerContext) => {
        const title = (body as { title?: string }).title
        if (!title) return errors({ title: 'Title is required.' })
        const posts = (state as DemoState).posts
        const post = { id: posts.length + 1, title }
        posts.push(post)
        flash('success', 'Created')
        return redirect('posts.show', { id: post.id })
      },
      away: ({ location }: PrototypeServerContext) => location('https://example.com/'),
    },
    ...overrides,
  }
}

function registerRoutes(router: Router): void {
  router.get('/posts', prototype).name('posts.index')
  router.get('/posts/:id', prototype).name('posts.show')
  router.post('/posts', { name: 'posts.store', body: z.object({ title: z.string() }) }, prototype)
  router.get('/away', prototype).name('away')
  router.get('/real', [RealController, 'index']).name('real')
}

async function bootApp(options: { fixture?: PrototypeFixture; prototype?: boolean; routes?: (router: Router) => void } = {}) {
  const loaded = options.fixture ?? fixture()
  const app = new Application({
    routes: options.routes ?? registerRoutes,
    prototype: options.prototype === false ? undefined : async () => ({ default: loaded }),
  })
  await app.boot()
  return app
}

const inertiaGet = (url: string) => new Request(url, { headers: { 'X-Inertia': 'true' } })

const originalNodeEnv = process.env.NODE_ENV
const originalOverride = process.env.GUREN_PROTOTYPE_ROUTES

afterEach(() => {
  setInertiaSharedProps(null)
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV
  else process.env.NODE_ENV = originalNodeEnv
  if (originalOverride === undefined) delete process.env.GUREN_PROTOTYPE_ROUTES
  else process.env.GUREN_PROTOTYPE_ROUTES = originalOverride
})

describe('prototype routes (RFC 0021 Part 2)', () => {
  it('registers with and without contract options and reports prototype in definitions()', () => {
    const router = new Router()
    registerRoutes(router)

    const definitions = router.definitions()
    const index = definitions.find((route) => route.name === 'posts.index')!
    const store = definitions.find((route) => route.name === 'posts.store')!
    const real = definitions.find((route) => route.name === 'real')!

    expect(index.prototype).toBe(true)
    expect(index.controller).toBeUndefined()
    expect(store.prototype).toBe(true)
    expect(store.schemas?.body).toBeDefined()
    expect(real.prototype).toBeUndefined()
    expect(real.controller).toEqual({ name: 'RealController', action: 'index' })
  })

  it('renders a full page with the document defaults bound by createApp({ inertia })', async () => {
    const app = new Application({
      routes: registerRoutes,
      prototype: async () => ({ default: fixture() }),
      inertia: { document: { head: '<meta name="app" content="bound">' } },
    })
    await app.boot()

    const response = await app.fetch(
      new Request('http://example.com/posts', { headers: { Accept: 'text/html' } }),
    )
    const html = await response.text()

    expect(response.status).toBe(200)
    expect(html).toContain('<meta name="app" content="bound">')
  })

  it('answers a page from the fixture with the fixture shared props under the real ones', async () => {
    setInertiaSharedProps(async () => ({ auth: { user: null }, fromServer: 1 }))
    const app = await bootApp()

    const response = await app.fetch(inertiaGet('http://example.com/posts?q=x'))

    expect(response.status).toBe(200)
    expect(response.headers.get('x-inertia')).toBe('true')
    const page = await response.json()
    expect(page.component).toBe('posts/Index')
    expect(page.url).toBe('/posts?q=x')
    expect(page.props.posts).toEqual([{ id: 1, title: 'Seeded' }])
    expect(page.props.q).toBe('x')
    // The session-backed resolver replaced the fixture's demo user; the fixture's own key stayed.
    expect(page.props.auth).toEqual({ user: null })
    expect(page.props.fromServer).toBe(1)
    expect(page.props.demo).toBe(true)
  })

  it('leaves controller routes untouched', async () => {
    const app = await bootApp()

    const response = await app.fetch(new Request('http://example.com/real'))

    expect(await response.json()).toEqual({ real: true })
  })

  it('redirects with 303 to the named route after a mutating fixture', async () => {
    const app = await bootApp()

    const response = await app.fetch(
      new Request('http://example.com/posts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'New' }),
      }),
    )

    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/posts/2')

    const shown = await app.fetch(inertiaGet('http://example.com/posts/2'))
    expect((await shown.json()).props.post).toEqual({ id: 2, title: 'New' })
  })

  it('enforces the route body schema before the fixture runs', async () => {
    const app = await bootApp()

    const response = await app.fetch(
      new Request('http://example.com/posts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 42 }),
      }),
    )

    expect(response.status).toBe(422)
  })

  it('turns errors() into the ValidationException path', async () => {
    const app = await bootApp()

    const response = await app.fetch(
      new Request('http://example.com/posts', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ title: '' }),
      }),
    )

    expect(response.status).toBe(422)
    expect((await response.json()).errors).toEqual({ title: ['Title is required.'] })
  })

  it('answers notFound() with a 404, or the configured page', async () => {
    const plain = await bootApp()
    expect((await plain.fetch(inertiaGet('http://example.com/posts/99'))).status).toBe(404)

    const withPage = await bootApp({ fixture: fixture({ notFoundPage: { id: 'errors/NotFound' } }) })
    const response = await withPage.fetch(inertiaGet('http://example.com/posts/99'))
    expect(response.status).toBe(404)
    expect((await response.json()).component).toBe('errors/NotFound')
  })

  it('answers location() as an Inertia location visit or a plain redirect', async () => {
    const app = await bootApp()

    const inertia = await app.fetch(inertiaGet('http://example.com/away'))
    expect(inertia.status).toBe(409)
    expect(inertia.headers.get('x-inertia-location')).toBe('https://example.com/')

    const plain = await app.fetch(new Request('http://example.com/away'))
    expect(plain.status).toBe(302)
    expect(plain.headers.get('location')).toBe('https://example.com/')
  })

  it('fails the boot for an unnamed prototype route', async () => {
    await expect(bootApp({ routes: (router) => { router.get('/anon', prototype) } })).rejects.toThrow(
      'GET /anon uses the prototype handler but has no name',
    )
  })

  it('fails the boot when the fixture has no entry for a prototype route', async () => {
    await expect(bootApp({ routes: (router) => { router.get('/orphan', prototype).name('orphan') } })).rejects.toThrow(
      'no entry for GET /orphan (orphan)',
    )
  })

  it('fails the boot when createApp() has no prototype option', async () => {
    await expect(bootApp({ prototype: false })).rejects.toThrow('has no `prototype` option')
  })

  it('refuses prototype routes in production unless GUREN_PROTOTYPE_ROUTES=1', async () => {
    process.env.NODE_ENV = 'production'
    delete process.env.GUREN_PROTOTYPE_ROUTES
    await expect(bootApp()).rejects.toThrow('still answer from the prototype fixture')

    process.env.GUREN_PROTOTYPE_ROUTES = '1'
    const app = await bootApp()
    expect((await app.fetch(inertiaGet('http://example.com/posts'))).status).toBe(200)
  })

  it('never loads the fixture for an app with no prototype routes', async () => {
    let loaded = false
    const app = new Application({
      routes: (router) => { router.get('/real', [RealController, 'index']) },
      prototype: async () => {
        loaded = true
        return fixture()
      },
    })
    await app.boot()

    expect(loaded).toBe(false)
  })
})

describe("prototype: { inProduction: 'skip' } (RFC 0040 §5)", () => {
  class PostController extends Controller {
    async show() {
      return this.json({ shown: this.ctx.req.param('id') })
    }
  }

  class HomeController extends Controller {
    async index() {
      return this.inertia('Home' as never, {} as never)
    }
  }

  const routeMiddlewareCalls: string[] = []

  function skipRoutes(router: Router): void {
    router.get('/posts/new', prototype).name('posts.create').middleware(async (_c, next) => {
      routeMiddlewareCalls.push('posts.create')
      await next()
    })
    router.post('/posts', { name: 'posts.store', body: z.object({ title: z.string().min(1) }) }, prototype)
    router.get('/posts/:id', [PostController, 'show']).name('posts.show')
    router.get('/real', [RealController, 'index']).name('real')
    router.get('/', [HomeController, 'index']).name('home')
  }

  function skipApp(extra: { config?: NonNullable<ConstructorParameters<typeof Application>[0]>['config'] } = {}) {
    const loads: string[] = []
    const app = new Application({
      routes: skipRoutes,
      prototype: {
        load: async () => {
          loads.push('loaded')
          return { default: fixture({ routes: {
            'posts.create': ({ page }: PrototypeServerContext) => page({ id: 'posts/Create' }, {}),
            'posts.store': ({ redirect }: PrototypeServerContext) => redirect('posts.create'),
          } }) }
        },
        inProduction: 'skip',
      },
      ...extra,
    })
    return { app, loads }
  }

  it('boots in production, answers each prototype route 404 before its route middleware, and lets no later route take it', async () => {
    process.env.NODE_ENV = 'production'
    delete process.env.GUREN_PROTOTYPE_ROUTES
    routeMiddlewareCalls.length = 0
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { app, loads } = skipApp()
      await app.boot()

      expect(loads).toEqual([])
      expect(app.darkPrototypeRoutes()).toEqual([
        { method: 'GET', path: '/posts/new', name: 'posts.create' },
        { method: 'POST', path: '/posts', name: 'posts.store' },
      ])
      const messages = (warn.mock.calls as unknown[][]).map((call) => String(call[0]))
      expect(messages.some((message) => message.includes('GET /posts/new (posts.create)') && message.includes('answer 404'))).toBe(true)

      const dark = await app.fetch(inertiaGet('http://example.com/posts/new'))
      expect(dark.status).toBe(404)
      expect(await dark.text()).not.toContain('shown')
      expect(routeMiddlewareCalls).toEqual([])

      // An empty body would fail the contract with 422; the dark route answers before the contract runs.
      const store = await app.fetch(new Request('http://example.com/posts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }))
      expect(store.status).toBe(404)

      expect(await (await app.fetch(new Request('http://example.com/posts/7'))).json()).toEqual({ shown: '7' })
      expect((await app.fetch(new Request('http://example.com/real'))).status).toBe(200)
    } finally {
      warn.mockRestore()
    }
  })

  it('still serves the fixture outside production and under GUREN_PROTOTYPE_ROUTES=1', async () => {
    delete process.env.NODE_ENV
    const dev = skipApp()
    await dev.app.boot()
    expect(dev.loads).toEqual(['loaded'])
    expect(dev.app.darkPrototypeRoutes()).toEqual([])
    expect((await dev.app.fetch(inertiaGet('http://example.com/posts/new'))).status).toBe(200)

    process.env.NODE_ENV = 'production'
    process.env.GUREN_PROTOTYPE_ROUTES = '1'
    const forced = skipApp()
    await forced.app.boot()
    expect(forced.app.darkPrototypeRoutes()).toEqual([])
    expect((await forced.app.fetch(inertiaGet('http://example.com/posts/new'))).status).toBe(200)
  })

  it("keeps refusing in production when the option is the loader alone or says 'refuse'", async () => {
    process.env.NODE_ENV = 'production'
    delete process.env.GUREN_PROTOTYPE_ROUTES
    const refuse = new Application({
      routes: skipRoutes,
      prototype: { load: async () => ({ default: fixture() }), inProduction: 'refuse' },
    })
    await expect(refuse.boot()).rejects.toThrow("inProduction: 'skip'")
  })

  it('states the choice on each prototype route of the manifest and on no other route', async () => {
    const { app } = skipApp()
    const manifest = await app.introspect()
    const byName = (name: string) => manifest.routes.find((route) => route.name === name)

    expect(byName('posts.create')?.prototypeInProduction).toBe('skip')
    expect(byName('posts.show')).not.toHaveProperty('prototypeInProduction')

    const plain = await new Application({ routes: skipRoutes, prototype: async () => ({ default: fixture() }) }).introspect()
    expect(plain.routes.find((route) => route.name === 'posts.create')?.prototypeInProduction).toBe('refuse')
  })

  it('hides a navigation entry whose route this process does not serve', async () => {
    process.env.NODE_ENV = 'production'
    delete process.env.GUREN_PROTOTYPE_ROUTES
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { app } = skipApp({ config: [defineNavigation([{ label: 'New post', route: 'posts.create' }, { label: 'Real', route: 'real' }])] })
      await app.boot()

      const messages = (warn.mock.calls as unknown[][]).map((call) => String(call[0]))
      expect(messages.some((message) => message.includes('"New post" is hidden') && message.includes('prototype fixture'))).toBe(true)
      const page = await app.fetch(inertiaGet('http://example.com/'))
      expect(page.status).toBe(200)
      const navigation = ((await page.json()) as { props: { navigation: Array<{ label: string }> } }).props.navigation
      expect(navigation.map((item) => item.label)).toEqual(['Real'])
    } finally {
      warn.mockRestore()
    }
  })
})

describe('deferPrototypeFixture() and the fixtures-off mark (RFC 0040 §5)', () => {
  const originalTesting = process.env.GUREN_TESTING
  afterEach(() => {
    if (originalTesting === undefined) delete process.env.GUREN_TESTING
    else process.env.GUREN_TESTING = originalTesting
  })

  function deferredApp(loaded: PrototypeFixture = fixture()) {
    const loads: string[] = []
    const app = new Application({
      routes: registerRoutes,
      prototype: async () => {
        loads.push('loaded')
        return { default: loaded }
      },
    })
    app.deferPrototypeFixture()
    return { app, loads }
  }

  it('loads the fixture on the first request that reads it, once, rather than at boot', async () => {
    const { app, loads } = deferredApp()
    await app.boot()
    expect(loads).toEqual([])

    const [first, second] = await Promise.all([
      app.fetch(inertiaGet('http://example.com/posts')),
      app.fetch(inertiaGet('http://example.com/posts/1')),
    ])

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(loads).toEqual(['loaded'])
  })

  it('loads a deferred fixture again on the next request after a failed load', async () => {
    let attempts = 0
    const app = new Application({
      routes: registerRoutes,
      prototype: async () => {
        attempts += 1
        if (attempts === 1) throw new Error('fixture module failed to evaluate')
        return { default: fixture() }
      },
    })
    app.deferPrototypeFixture()
    await app.boot()

    expect((await app.fetch(inertiaGet('http://example.com/posts'))).status).toBe(500)
    expect((await app.fetch(inertiaGet('http://example.com/posts'))).status).toBe(200)
    expect(attempts).toBe(2)
  })

  it('fails the request, not the boot, on an entry the deferred fixture lacks', async () => {
    const { app } = deferredApp(fixture({ routes: {} }))
    await app.boot()

    expect((await app.fetch(inertiaGet('http://example.com/posts'))).status).toBe(500)
  })

  it('answers a marked request 501 after the contract under GUREN_TESTING, and ignores the mark otherwise', async () => {
    const { app, loads } = deferredApp()
    await app.boot()
    const marked = (body: unknown) => new Request('http://example.com/posts', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Guren-Prototype-Fixtures': 'off' },
      body: JSON.stringify(body),
    })

    process.env.GUREN_TESTING = '1'
    expect((await app.fetch(marked({ title: 42 }))).status).toBe(422)
    expect((await app.fetch(marked({ title: 'New' }))).status).toBe(501)
    expect(loads).toEqual([])

    delete process.env.GUREN_TESTING
    expect((await app.fetch(marked({ title: 'New' }))).status).toBe(303)
    expect(loads).toEqual(['loaded'])
  })
})
