import { describe, expect, it } from 'bun:test'
import { Hono, type Context } from 'hono'
import { applyResponseHeaders, withStagedHeaders } from './response-headers'

async function send(handler: (c: Context) => Response): Promise<Response> {
  const app = new Hono()
  app.get('/', (c) => withStagedHeaders(c, handler(c)))
  return app.request('/')
}

describe('withStagedHeaders', () => {
  it.each([
    ['ctx.text()', (c: Context) => c.text('ok')],
    ['ctx.json()', (c: Context) => c.json('ok')],
    ['a raw response', () => new Response('ok')],
  ])('returns %s as the same object', async (_name, handler) => {
    let made: Response | undefined
    const response = await send((c) => (made = handler(c)))

    expect(response).toBe(made!)
    expect(await response.text()).toContain('ok')
  })

  it('adds staged headers to a raw response, whose own headers win', async () => {
    const response = await send((c) => {
      c.header('X-Staged', 'yes')
      c.header('Cache-Control', 'no-store')
      return new Response('raw', { status: 201, headers: { 'Cache-Control': 'public' } })
    })

    expect(response.status).toBe(201)
    expect(response.headers.get('X-Staged')).toBe('yes')
    expect(response.headers.get('Cache-Control')).toBe('public')
    expect(await response.text()).toBe('raw')
  })

  it('puts staged cookies ahead of the response\'s own', async () => {
    const response = await send((c) => {
      c.header('Set-Cookie', 'a=staged')
      return new Response('raw', { headers: { 'Set-Cookie': 'a=own' } })
    })

    expect(response.headers.getSetCookie()).toEqual(['a=staged', 'a=own'])
  })

  it('does not send a staged cookie twice when the context built the response', async () => {
    const response = await send((c) => {
      c.header('Set-Cookie', 'a=1')
      c.header('Set-Cookie', 'b=2', { append: true })
      return c.text('ok')
    })

    expect(response.headers.getSetCookie()).toEqual(['a=1', 'b=2'])
  })

  it('never writes to a bodyless response, which the app may return again', async () => {
    const shared = new Response(null, { status: 204 })
    const response = await send((c) => {
      c.header('Set-Cookie', 'user=1')
      return shared
    })

    expect(response).not.toBe(shared)
    expect(response.headers.getSetCookie()).toEqual(['user=1'])
    expect(shared.headers.getSetCookie()).toEqual([])
  })

  it.each([
    ['without headers', () => new Response(null)],
    ['with its own headers', () => new Response(null, { status: 202, headers: { 'X-Own': 'yes' } })],
  ])('keeps one user\'s headers out of the next response when a 2xx constant %s is returned again', async (_name, make) => {
    const shared = make()
    const app = new Hono()
    app.use('*', async (c, next) => {
      const user = c.req.query('user')!
      c.header('Set-Cookie', `sid=${user}`)
      await next()
      c.res.headers.set(`X-Late-${user}`, 'yes')
    })
    app.get('/', (c) => withStagedHeaders(c, shared))

    await app.request('/?user=alice')
    const response = await app.request('/?user=bob')

    expect(response.status).toBe(shared.status)
    expect(response.headers.getSetCookie()).toEqual(['sid=bob'])
    expect(response.headers.get('X-Late-alice')).toBeNull()
    expect(response.headers.get('X-Late-bob')).toBe('yes')
    expect(response.headers.get('X-Own')).toBe(make().headers.get('X-Own'))
  })

  it('copies a response whose headers are immutable, so a later write works', async () => {
    const upstream = new Response('proxied', { headers: { 'Content-Type': 'text/plain' } })
    const immutable = () => { throw new TypeError('immutable') }
    Object.assign(upstream.headers, { set: immutable, append: immutable, delete: immutable })
    const response = await send((c) => {
      c.header('X-Staged', 'yes')
      return upstream
    })

    response.headers.set('X-Later', 'yes')
    expect(response.headers.get('X-Staged')).toBe('yes')
    expect(await response.text()).toBe('proxied')
  })
})

describe('withStagedHeaders with a staged status', () => {
  it.each([101, 204, 304])('still adds staged headers when ctx.status(%d) was called', async (status) => {
    const response = await send((c) => {
      c.status(status as 204)
      c.header('X-Staged', 'yes')
      return new Response('raw')
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('X-Staged')).toBe('yes')
    expect(await response.text()).toBe('raw')
  })
})

describe('withStagedHeaders on a raw response without a content type', () => {
  it('adds the staged header and no content type', async () => {
    const response = await send((c) => {
      c.header('X-Staged', 'yes')
      return new Response(null)
    })

    expect(response.headers.get('X-Staged')).toBe('yes')
    expect(response.headers.get('Content-Type')).toBeNull()
  })
})

describe('applyResponseHeaders', () => {
  const applied = [['X-Frame-Options', 'SAMEORIGIN'], ['Referrer-Policy', 'no-referrer']] as const

  async function apply(headers: Record<string, string>): Promise<Response> {
    const app = new Hono()
    app.use('*', async (c, next) => {
      await next()
      applyResponseHeaders(c, applied)
    })
    app.get('/', () => new Response('ok', { headers }))
    return app.request('/')
  }

  it.each([
    ['no header', {}],
    ['a content type only', { 'Content-Type': 'text/css' }],
    ['one other header', { 'X-Other': '1' }],
    ['one cookie', { 'Set-Cookie': 'a=1' }],
  ])('sets every header on a response with %s', async (_name, headers: Record<string, string>) => {
    const response = await apply(headers)

    for (const [name, value] of [...applied, ...Object.entries(headers)]) expect(response.headers.get(name)).toBe(value)
  })

  it.each([
    ['alone', {}],
    ['beside a content type', { 'Content-Type': 'text/html' }],
  ])('keeps a header the response already carries, %s', async (_name, headers: Record<string, string>) => {
    const response = await apply({ ...headers, 'x-frame-options': 'DENY' })

    expect(response.headers.get('X-Frame-Options')).toBe('DENY')
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
  })
})
