import { describe, expect, it } from 'bun:test'
import { Hono, type Context } from 'hono'
import { withStagedHeaders } from './response-headers'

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
