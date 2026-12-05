import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createApp, defineMiddleware, prototype, type PrototypeServerContext, type Router } from '@guren/core'
import { PROTOTYPE_FIXTURES_OFF_HEADER, TestApp } from './test-app'

/** An app with two routes still on the fixture, one behind middleware that refuses a marked caller, one with a body contract. */
function prototypeApp() {
  const loads: number[] = []
  const blocked = defineMiddleware(async (c, next) => {
    if (c.req.header('X-Block')) return c.text('blocked', 403)
    await next()
  })
  const app = createApp({
    routes: (router: Router) => {
      router.get('/posts/new', prototype).name('posts.create').middleware(blocked)
      router.post('/posts', { name: 'posts.store', body: z.object({ title: z.string().min(1) }) }, prototype)
    },
    prototype: async () => {
      loads.push(1)
      return {
        default: {
          manifest: {},
          routes: {
            'posts.create': ({ location }: PrototypeServerContext) => location('https://example.com/fixture'),
            'posts.store': ({ redirect }: PrototypeServerContext) => redirect('posts.create'),
          },
        },
      }
    },
  })
  return { app, loads }
}

const originalTesting = process.env.GUREN_TESTING

afterEach(() => {
  if (originalTesting === undefined) delete process.env.GUREN_TESTING
  else process.env.GUREN_TESTING = originalTesting
})

describe('TestApp.fromApp(app, { prototypeFixtures: false }) (RFC 0040 §5)', () => {
  it('answers a route on its fixture 501 after its middleware and contract, and loads no fixture at boot', async () => {
    const { app, loads } = prototypeApp()
    const http = await TestApp.fromApp(app, { prototypeFixtures: false })

    expect(loads).toHaveLength(0)
    await http.get('/posts/new').assertStatus(501)
    await http.withHeaders({ 'X-Block': '1' }).get('/posts/new').assertStatus(403)
    await http.post('/posts', { title: '' }).assertStatus(422)
    await http.post('/posts', { title: 'Hello' }).assertStatus(501)
    // A second spelling of the mark would be joined into "off, off"; the TestApp writes its own last.
    await http.withHeaders({ 'x-guren-prototype-fixtures': 'off' }).get('/posts/new').assertStatus(501)
    await http.withHeaders({ 'x-guren-prototype-fixtures': 'on' }).get('/posts/new').assertStatus(501)
    expect(loads).toHaveLength(0)
  })

  it('leaves the fixture to a TestApp of the same app taken without the option, in either order', async () => {
    const first = prototypeApp()
    const off = await TestApp.fromApp(first.app, { prototypeFixtures: false })
    const on = await TestApp.fromApp(first.app)
    await on.get('/posts/new').assertStatus(302).assertHeader('Location', 'https://example.com/fixture')
    await off.get('/posts/new').assertStatus(501)
    expect(first.loads).toHaveLength(1)

    const second = prototypeApp()
    const plain = await TestApp.fromApp(second.app, 'http://localhost')
    expect(second.loads).toHaveLength(1)
    const marked = await TestApp.fromApp(second.app, { prototypeFixtures: false })
    await marked.get('/posts/new').assertStatus(501)
    await plain.get('/posts/new').assertStatus(302)
  })

  it('honours the mark only under GUREN_TESTING', async () => {
    const { app } = prototypeApp()
    await TestApp.fromApp(app)
    delete process.env.GUREN_TESTING

    const response = await app.fetch(new Request('http://localhost/posts/new', { headers: { [PROTOTYPE_FIXTURES_OFF_HEADER]: 'off' } }))

    expect(response.status).toBe(302)
  })

  it('refuses an app that cannot turn its fixture off, rather than let the fixture answer', async () => {
    const app = { async boot() {}, fetch: () => new Response('fixture') }
    delete process.env.GUREN_TESTING

    await expect(TestApp.fromApp(app, { prototypeFixtures: false })).rejects.toThrow('deferPrototypeFixture()')
    expect(process.env.GUREN_TESTING).toBeUndefined()
  })
})
