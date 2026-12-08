import { afterEach, describe, expect, it } from 'bun:test'
import { Hono } from 'hono'
import { createCsrfMiddleware, getCsrfToken, verifyCsrfToken } from '../../../src/http/middleware/csrf'

const KEY_A = `base64:${Buffer.alloc(32, 1).toString('base64')}`
const KEY_B = `base64:${Buffer.alloc(32, 2).toString('base64')}`

const originalEnv = { ...process.env }

afterEach(() => {
  process.env = { ...originalEnv }
})

function useKeys(appKey: string, previousKeys?: string): void {
  process.env.APP_KEY = appKey
  if (previousKeys === undefined) delete process.env.APP_PREVIOUS_KEYS
  else process.env.APP_PREVIOUS_KEYS = previousKeys
}

function statelessApp() {
  const app = new Hono()
  app.use(createCsrfMiddleware())
  app.get('/issue', (c) => c.json({ token: getCsrfToken(c) }))
  app.get('/verify', (c) => c.json({ valid: verifyCsrfToken(c, c.req.query('token')) }))
  return app
}

async function issue(app: Hono): Promise<{ token: string; cookie: string }> {
  const res = await app.request('/issue')
  const { token } = (await res.json()) as { token: string }
  const cookie = (res.headers.getSetCookie?.() ?? []).map((value) => value.split(';')[0]).join('; ')
  return { token, cookie }
}

async function verifies(app: Hono, issued: { token: string; cookie: string }): Promise<boolean> {
  const res = await app.request(`/verify?token=${encodeURIComponent(issued.token)}`, {
    headers: { Cookie: issued.cookie },
  })
  return ((await res.json()) as { valid: boolean }).valid
}

describe('CSRF signing key follows APP_KEY', () => {
  it('rejects a token signed under another key and accepts it again once that key is back', async () => {
    const app = statelessApp()
    useKeys(KEY_A)
    const issued = await issue(app)
    expect(await verifies(app, issued)).toBe(true)

    useKeys(KEY_B)
    expect(await verifies(app, issued)).toBe(false)

    useKeys(KEY_A)
    expect(await verifies(app, issued)).toBe(true)
  })

  it('accepts a token signed under a key that APP_PREVIOUS_KEYS now lists', async () => {
    const app = statelessApp()
    useKeys(KEY_A)
    const issued = await issue(app)

    useKeys(KEY_B, KEY_A)
    expect(await verifies(app, issued)).toBe(true)

    useKeys(KEY_B)
    expect(await verifies(app, issued)).toBe(false)
  })

  it('refuses an invalid APP_KEY on every request, not only the first', async () => {
    const app = statelessApp()
    useKeys('not-a-key')
    expect((await app.request('/issue')).status).toBe(500)
    expect((await app.request('/issue')).status).toBe(500)
  })
})
