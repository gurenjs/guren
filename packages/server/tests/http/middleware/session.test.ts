import { afterEach, describe, expect, it, setSystemTime, spyOn, type Mock } from 'bun:test'
import { Hono } from 'hono'
import { withEnv } from '../../support/env'
import {
  createSessionMiddleware,
  getSessionFromContext,
  MemorySessionStore,
  type Session,
  type SessionData,
  type SessionStore,
} from '../../../src/http/middleware/session'

const APP_KEY = 'base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='

process.env.APP_KEY = APP_KEY
delete process.env.APP_PREVIOUS_KEYS

describe('MemorySessionStore', () => {
  it('reads and writes session data', async () => {
    const store = new MemorySessionStore()

    await store.write('session-1', { user: 'Alice' }, 3600)
    const data = await store.read('session-1')

    expect(data).toEqual({ user: 'Alice' })
  })

  it('returns undefined for non-existent sessions', async () => {
    const store = new MemorySessionStore()

    const data = await store.read('non-existent')

    expect(data).toBeUndefined()
  })

  it('destroys session data', async () => {
    const store = new MemorySessionStore()

    await store.write('session-1', { user: 'Alice' }, 3600)
    await store.destroy('session-1')
    const data = await store.read('session-1')

    expect(data).toBeUndefined()
  })

  it('expires sessions after TTL', async () => {
    let currentTime = 1000
    const store = new MemorySessionStore(() => currentTime)

    await store.write('session-1', { user: 'Alice' }, 60) // 60 seconds TTL

    currentTime = 1000 + 59 * 1000
    expect(await store.read('session-1')).toEqual({ user: 'Alice' })

    currentTime = 1000 + 61 * 1000
    expect(await store.read('session-1')).toBeUndefined()
  })

  it('refreshes the TTL of a live entry via touch', async () => {
    let currentTime = 1000
    const store = new MemorySessionStore(() => currentTime)

    await store.write('session-1', { user: 'Alice' }, 60)
    currentTime = 1000 + 50 * 1000
    await store.touch('session-1', 60)

    // Past the original expiry, still alive thanks to the refresh.
    currentTime = 1000 + 90 * 1000
    expect(await store.read('session-1')).toEqual({ user: 'Alice' })
  })

  it('never revives an expired entry via touch', async () => {
    let currentTime = 1000
    const store = new MemorySessionStore(() => currentTime)

    await store.write('session-1', { user: 'Alice' }, 60)
    currentTime = 1000 + 61 * 1000
    await store.touch('session-1', 3600)

    expect(await store.read('session-1')).toBeUndefined()
  })

  it('returns a copy of session data to prevent mutation', async () => {
    const store = new MemorySessionStore()

    await store.write('session-1', { count: 1 }, 3600)
    const data1 = await store.read('session-1')
    if (data1) {
      data1.count = 999
    }

    const data2 = await store.read('session-1')
    expect(data2).toEqual({ count: 1 })
  })
})

describe('MemorySessionStore sweep of abandoned sessions', () => {
  const SEED = 4_000_000_000_000
  const SWEEP_INTERVAL_MS = 60_000

  class CountingStore extends MemorySessionStore {
    get count(): number {
      return this.entryCount
    }
  }

  it('removes an expired entry nobody reads again on a write after the interval', async () => {
    let clock = SEED
    const store = new CountingStore(() => clock)

    await store.write('abandoned', { user: 'Alice' }, 5)
    clock = SEED + SWEEP_INTERVAL_MS
    await store.write('fresh', { user: 'Bob' }, 3600)

    expect(store.count).toBe(1)
    expect(await store.read('fresh')).toEqual({ user: 'Bob' })
  })

  it('keeps a live entry through the sweep', async () => {
    let clock = SEED
    const store = new CountingStore(() => clock)

    await store.write('live', { user: 'Alice' }, 3600)
    await store.write('abandoned', { user: 'Carol' }, 5)
    clock = SEED + SWEEP_INTERVAL_MS
    await store.write('fresh', { user: 'Bob' }, 3600)

    expect(store.count).toBe(2)
    expect(await store.read('live')).toEqual({ user: 'Alice' })
  })

  it('does not walk the map on a write before the interval has passed', async () => {
    let clock = SEED
    const store = new CountingStore(() => clock)

    await store.write('abandoned', { user: 'Alice' }, 5)
    clock = SEED + SWEEP_INTERVAL_MS - 1
    await store.write('fresh', { user: 'Bob' }, 3600)

    expect(store.count).toBe(2)
  })

  it('sweeps from touch too, leaving the touched entry as touch alone would', async () => {
    let clock = SEED
    const store = new CountingStore(() => clock)

    await store.write('live', { user: 'Alice' }, 3600)
    await store.write('abandoned', { user: 'Carol' }, 5)
    clock = SEED + SWEEP_INTERVAL_MS
    await store.touch('live', 3600)

    expect(store.count).toBe(1)
    clock = SEED + 3600 * 1000 + 1
    expect(await store.read('live')).toEqual({ user: 'Alice' })
  })
})

describe('createSessionMiddleware', () => {
  function createTestApp(options?: Parameters<typeof createSessionMiddleware>[0]) {
    const app = new Hono()
    app.use(createSessionMiddleware(options))
    return app
  }

  it('creates a new session when no cookie is present', async () => {
    const app = createTestApp()
    let sessionId: string | undefined
    let isNew: boolean | undefined

    app.get('/test', (c) => {
      const session = getSessionFromContext(c)
      sessionId = session?.id
      isNew = session?.isNew
      return c.text('ok')
    })

    const res = await app.request('/test')

    expect(res.status).toBe(200)
    expect(sessionId).toBeDefined()
    expect(isNew).toBe(true)

    // An untouched new session is not persisted and issues no cookie.
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('issues a cookie once a new session stores data', async () => {
    const app = createTestApp()

    app.get('/test', (c) => {
      getSessionFromContext(c)?.set('visited', true)
      return c.text('ok')
    })

    const res = await app.request('/test')

    expect(res.headers.get('set-cookie')).toContain('guren.session=')
  })

  it('reuses existing session when cookie is present', async () => {
    const store = new MemorySessionStore()
    const app = createTestApp({ store })
    let isNew: boolean | undefined

    app.get('/create', (c) => {
      const session = getSessionFromContext(c)
      session?.set('visited', true)
      return c.text('ok')
    })

    app.get('/check', (c) => {
      const session = getSessionFromContext(c)
      isNew = session?.isNew
      return c.json({ visited: session?.get('visited') })
    })

    const res1 = await app.request('/create')
    const cookie = res1.headers.get('set-cookie')
    const sessionCookie = cookie?.split(';')[0]

    const res2 = await app.request('/check', {
      headers: { Cookie: sessionCookie ?? '' },
    })

    expect(res2.status).toBe(200)
    const body = await res2.json()
    expect(body).toEqual({ visited: true })
    expect(isNew).toBe(false)
  })

  it('creates a new session when cookie signature is tampered', async () => {
    const store = new MemorySessionStore()
    const app = createTestApp({ store })

    app.get('/set', (c) => {
      const session = getSessionFromContext(c)
      session?.set('visited', true)
      return c.text('ok')
    })

    app.get('/check', (c) => c.json(getSessionFromContext(c)?.all() ?? {}))

    const res1 = await app.request('/set')
    const cookie = res1.headers.get('set-cookie')?.split(';')[0] ?? ''
    const tampered = `${cookie}x`

    const res2 = await app.request('/check', {
      headers: { Cookie: tampered },
    })

    expect(await res2.json()).toEqual({})
  })

  it('creates a new session when receiving an unsigned legacy cookie', async () => {
    const store = new MemorySessionStore()
    const app = createTestApp({ store })

    app.get('/check', (c) => c.json({ isNew: getSessionFromContext(c)?.isNew }))

    const res = await app.request('/check', {
      headers: { Cookie: 'guren.session=legacy-session-id' },
    })

    expect(await res.json()).toEqual({ isNew: true })
  })

  it('allows session.get and session.set', async () => {
    const app = createTestApp()

    app.get('/set', (c) => {
      const session = getSessionFromContext(c)
      session?.set('name', 'Alice')
      session?.set('count', 42)
      return c.text('set')
    })

    app.get('/get', (c) => {
      const session = getSessionFromContext(c)
      return c.json({
        name: session?.get('name'),
        count: session?.get('count'),
        missing: session?.get('missing'),
      })
    })

    const res1 = await app.request('/set')
    const cookie = res1.headers.get('set-cookie')?.split(';')[0]

    const res2 = await app.request('/get', {
      headers: { Cookie: cookie ?? '' },
    })

    const body = await res2.json()
    // session.get() returns undefined for missing keys, which becomes absent in JSON
    expect(body).toEqual({ name: 'Alice', count: 42 })
  })

  it('supports session.all() to get all data', async () => {
    const app = createTestApp()

    app.get('/test', (c) => {
      const session = getSessionFromContext(c)
      session?.set('a', 1)
      session?.set('b', 2)
      return c.json(session?.all())
    })

    const res = await app.request('/test')
    const body = await res.json()

    expect(body).toEqual({ a: 1, b: 2 })
  })

  it('supports session.has() to check for keys', async () => {
    const app = createTestApp()

    app.get('/test', (c) => {
      const session = getSessionFromContext(c)
      session?.set('exists', 'yes')
      return c.json({
        hasExists: session?.has('exists'),
        hasMissing: session?.has('missing'),
      })
    })

    const res = await app.request('/test')
    const body = await res.json()

    expect(body).toEqual({ hasExists: true, hasMissing: false })
  })

  it('supports session.forget() to remove a key', async () => {
    const store = new MemorySessionStore()
    const app = createTestApp({ store })

    app.get('/set', (c) => {
      const session = getSessionFromContext(c)
      session?.set('keep', 'yes')
      session?.set('remove', 'soon')
      return c.text('set')
    })

    app.get('/forget', (c) => {
      const session = getSessionFromContext(c)
      session?.forget('remove')
      return c.json(session?.all())
    })

    const res1 = await app.request('/set')
    const cookie = res1.headers.get('set-cookie')?.split(';')[0]

    const res2 = await app.request('/forget', {
      headers: { Cookie: cookie ?? '' },
    })

    const body = await res2.json()
    expect(body).toEqual({ keep: 'yes' })
  })

  it('supports session.flush() to clear all data', async () => {
    const store = new MemorySessionStore()
    const app = createTestApp({ store })

    app.get('/set', (c) => {
      const session = getSessionFromContext(c)
      session?.set('a', 1)
      session?.set('b', 2)
      return c.text('set')
    })

    app.get('/flush', (c) => {
      const session = getSessionFromContext(c)
      session?.flush()
      return c.json(session?.all())
    })

    const res1 = await app.request('/set')
    const cookie = res1.headers.get('set-cookie')?.split(';')[0]

    const res2 = await app.request('/flush', {
      headers: { Cookie: cookie ?? '' },
    })

    const body = await res2.json()
    expect(body).toEqual({})
  })

  it('supports session.invalidate() to destroy session', async () => {
    const store = new MemorySessionStore()
    const app = createTestApp({ store })

    app.get('/set', (c) => {
      const session = getSessionFromContext(c)
      session?.set('secret', 'data')
      return c.text('set')
    })

    app.get('/invalidate', (c) => {
      const session = getSessionFromContext(c)
      session?.invalidate()
      return c.text('invalidated')
    })

    const res1 = await app.request('/set')
    const cookie = res1.headers.get('set-cookie')?.split(';')[0]

    const res2 = await app.request('/invalidate', {
      headers: { Cookie: cookie ?? '' },
    })

    const setCookie = res2.headers.get('set-cookie')
    expect(setCookie).toContain('Max-Age=0')
  })

  it('supports session.regenerate() to create new ID', async () => {
    const store = new MemorySessionStore()
    const app = createTestApp({ store })
    let originalId: string | undefined
    let regeneratedId: string | undefined

    app.get('/set', (c) => {
      const session = getSessionFromContext(c)
      originalId = session?.id
      session?.set('user', 'Alice')
      return c.text('set')
    })

    app.get('/regenerate', (c) => {
      const session = getSessionFromContext(c)
      session?.regenerate()
      regeneratedId = session?.id
      return c.json({ user: session?.get('user') })
    })

    const res1 = await app.request('/set')
    const cookie = res1.headers.get('set-cookie')?.split(';')[0]

    const res2 = await app.request('/regenerate', {
      headers: { Cookie: cookie ?? '' },
    })

    const body = await res2.json()
    expect(body).toEqual({ user: 'Alice' })
    expect(regeneratedId).toBeDefined()
    expect(regeneratedId).not.toBe(originalId)
  })

  it('respects custom cookie name', async () => {
    const app = createTestApp({ cookieName: 'my_session' })

    app.get('/test', (c) => {
      getSessionFromContext(c)?.set('visited', true)
      return c.text('ok')
    })

    const res = await app.request('/test')
    const setCookie = res.headers.get('set-cookie')

    expect(setCookie).toContain('my_session=')
  })

  it('respects cookie options', async () => {
    const app = createTestApp({
      cookiePath: '/api',
      cookieSecure: false,
      cookieSameSite: 'Strict',
      cookieHttpOnly: true,
    })

    app.get('/test', (c) => {
      getSessionFromContext(c)?.set('visited', true)
      return c.text('ok')
    })

    const res = await app.request('/test')
    const setCookie = res.headers.get('set-cookie')

    expect(setCookie).toContain('Path=/api')
    expect(setCookie).toContain('SameSite=Strict')
    expect(setCookie).toContain('HttpOnly')
  })
})

describe('session write volume', () => {
  function createSpiedStore() {
    const store = new MemorySessionStore()
    return {
      store,
      writes: spyOn(store, 'write'),
      touches: spyOn(store, 'touch'),
      destroys: spyOn(store, 'destroy'),
    }
  }

  // A store without touch support exercises the full-write fallback.
  function createNoTouchStore() {
    const inner = new MemorySessionStore()
    const store: SessionStore = {
      read: (id) => inner.read(id),
      write: (id, data, ttlSeconds) => inner.write(id, data, ttlSeconds),
      destroy: (id) => inner.destroy(id),
    }
    return { store, writes: spyOn(store, 'write') }
  }

  // Hono forbids adding routes once a request has been handled, so every
  // route is registered up front and /login establishes the session.
  function createCountingApp(store: SessionStore) {
    const app = new Hono()
    app.use('*', createSessionMiddleware({ store }))
    app.get('/login', (c) => {
      getSessionFromContext(c)?.set('userId', 7)
      return c.text('ok')
    })
    app.get('/page', (c) => c.text('ok'))
    app.get('/update', (c) => {
      getSessionFromContext(c)?.set('theme', 'dark')
      return c.text('ok')
    })
    app.get('/flash', (c) => {
      getSessionFromContext(c)?.flash('status', 'saved')
      return c.text('ok')
    })
    app.get('/rotate', (c) => {
      getSessionFromContext(c)?.regenerate()
      return c.text('ok')
    })
    return app
  }

  async function establishSession(app: Hono, writes: Mock<SessionStore['write']>): Promise<string> {
    const res = await app.request('/login')
    const cookie = res.headers.get('set-cookie')?.split(';')[0]
    if (!cookie) throw new Error('expected session cookie')
    writes.mockClear()
    return cookie
  }

  it('performs zero store operations for an anonymous GET that never touches the session', async () => {
    const { store, writes, touches, destroys } = createSpiedStore()
    const app = createCountingApp(store)

    await app.request('/page')
    await app.request('/page')

    expect(writes).toHaveBeenCalledTimes(0)
    expect(touches).toHaveBeenCalledTimes(0)
    expect(destroys).toHaveBeenCalledTimes(0)
  })

  it('refreshes an unchanged session with touch instead of a full write', async () => {
    const { store, writes, touches } = createSpiedStore()
    const app = createCountingApp(store)
    const cookie = await establishSession(app, writes)

    const res = await app.request('/page', { headers: { Cookie: cookie } })

    expect(writes).toHaveBeenCalledTimes(0)
    expect(touches).toHaveBeenCalledTimes(1)
    // The rolling cookie is still refreshed.
    expect(res.headers.get('set-cookie')).toContain('guren.session=')
  })

  it('falls back to a full write for stores without touch support', async () => {
    const { store, writes } = createNoTouchStore()
    const app = createCountingApp(store)
    const cookie = await establishSession(app, writes)

    await app.request('/page', { headers: { Cookie: cookie } })

    expect(writes).toHaveBeenCalledTimes(1)
  })

  it('writes once when session data changes', async () => {
    const { store, writes, touches } = createSpiedStore()
    const app = createCountingApp(store)
    const cookie = await establishSession(app, writes)

    await app.request('/update', { headers: { Cookie: cookie } })

    expect(writes).toHaveBeenCalledTimes(1)
    expect(touches).toHaveBeenCalledTimes(0)
  })

  it('writes while flash data ages out, then returns to touch-only', async () => {
    const { store, writes, touches } = createSpiedStore()
    const app = createCountingApp(store)
    const cookie = await establishSession(app, writes)

    await app.request('/flash', { headers: { Cookie: cookie } })
    expect(writes).toHaveBeenCalledTimes(1)

    // Aging moves new -> old: write.
    await app.request('/page', { headers: { Cookie: cookie } })
    expect(writes).toHaveBeenCalledTimes(2)

    // Aging clears the consumed old bag: final write.
    await app.request('/page', { headers: { Cookie: cookie } })
    expect(writes).toHaveBeenCalledTimes(3)

    // Flash fully drained: back to touch-only.
    await app.request('/page', { headers: { Cookie: cookie } })
    expect(writes).toHaveBeenCalledTimes(3)
    expect(touches).toHaveBeenCalledTimes(1)
  })

  it('writes the new id and destroys the old one on regeneration', async () => {
    const { store, writes, destroys } = createSpiedStore()
    const app = createCountingApp(store)
    const cookie = await establishSession(app, writes)

    await app.request('/rotate', { headers: { Cookie: cookie } })

    expect(writes).toHaveBeenCalledTimes(1)
    expect(destroys).toHaveBeenCalledTimes(1)
  })
})

describe('touch skipped while more than half the TTL remains (readEntry)', () => {
  const TTL = 3600
  // Seeded ahead of real time, so a timer the runtime set from the real clock cannot fire against it.
  const START = Date.UTC(2099, 0, 1)

  afterEach(() => {
    setSystemTime()
  })

  // A store that reports its expiry, as DatabaseSessionStore does.
  function createExpiryStore() {
    const rows = new Map<string, { data: SessionData; expiresAt: number }>()
    const store: SessionStore = {
      async read(id) {
        return (await store.readEntry?.(id))?.data
      },
      async readEntry(id) {
        const row = rows.get(id)
        if (!row || row.expiresAt <= Date.now()) return undefined
        return { data: { ...row.data }, expiresAt: new Date(row.expiresAt) }
      },
      async write(id, data, ttlSeconds) {
        rows.set(id, { data: { ...data }, expiresAt: Date.now() + ttlSeconds * 1000 })
      },
      async destroy(id) {
        rows.delete(id)
      },
      async touch(id, ttlSeconds) {
        const row = rows.get(id)
        if (row && row.expiresAt > Date.now()) row.expiresAt = Date.now() + ttlSeconds * 1000
      },
    }
    return { store, rows, touches: spyOn(store, 'touch'), writes: spyOn(store, 'write') }
  }

  function expiryApp(store: SessionStore, options: Parameters<typeof createSessionMiddleware>[0] = {}): Hono {
    const app = new Hono()
    app.use('*', createSessionMiddleware({ store, ttlSeconds: TTL, ...options }))
    app.get('/login', (c) => {
      getSessionFromContext(c)?.set('userId', 7)
      return c.text('ok')
    })
    app.get('/page', (c) => c.text('ok'))
    app.get('/update', (c) => {
      getSessionFromContext(c)?.set('theme', 'dark')
      return c.text('ok')
    })
    return app
  }

  async function login(app: Hono): Promise<string> {
    setSystemTime(new Date(START))
    const res = await app.request('/login')
    const cookie = res.headers.get('set-cookie')?.split(';')[0]
    if (!cookie) throw new Error('expected session cookie')
    return cookie
  }

  function maxAgeOf(res: Response): number | undefined {
    const match = /Max-Age=(\d+)/.exec(res.headers.get('set-cookie') ?? '')
    return match ? Number(match[1]) : undefined
  }

  it('skips touch with one second more than half left, and ends the cookie with the row', async () => {
    const { store, rows, touches } = createExpiryStore()
    const app = expiryApp(store)
    const cookie = await login(app)

    setSystemTime(new Date(START + (TTL / 2 - 1) * 1000))
    const res = await app.request('/page', { headers: { Cookie: cookie } })

    expect(touches).toHaveBeenCalledTimes(0)
    expect(maxAgeOf(res)).toBe(TTL / 2 + 1)
    expect(rows.get([...rows.keys()][0]!)?.expiresAt).toBe(START + TTL * 1000)
  })

  it('slides the expiry to a full TTL once exactly half remains', async () => {
    const { store, rows, touches } = createExpiryStore()
    const app = expiryApp(store)
    const cookie = await login(app)

    const now = START + (TTL / 2) * 1000
    setSystemTime(new Date(now))
    const res = await app.request('/page', { headers: { Cookie: cookie } })

    expect(touches).toHaveBeenCalledTimes(1)
    expect(maxAgeOf(res)).toBe(TTL)
    expect(rows.get([...rows.keys()][0]!)?.expiresAt).toBe(now + TTL * 1000)
  })

  it('slides the expiry once less than half remains', async () => {
    const { store, touches } = createExpiryStore()
    const app = expiryApp(store)
    const cookie = await login(app)

    setSystemTime(new Date(START + (TTL - 60) * 1000))
    const res = await app.request('/page', { headers: { Cookie: cookie } })

    expect(touches).toHaveBeenCalledTimes(1)
    expect(maxAgeOf(res)).toBe(TTL)
  })

  it('writes a full TTL when the data changes, even early in the lifetime', async () => {
    const { store, rows, touches, writes } = createExpiryStore()
    const app = expiryApp(store)
    const cookie = await login(app)
    writes.mockClear()

    const now = START + 60_000
    setSystemTime(new Date(now))
    const res = await app.request('/update', { headers: { Cookie: cookie } })

    expect(writes).toHaveBeenCalledTimes(1)
    expect(touches).toHaveBeenCalledTimes(0)
    expect(maxAgeOf(res)).toBe(TTL)
    expect(rows.get([...rows.keys()][0]!)?.expiresAt).toBe(now + TTL * 1000)
  })

  it('slides a row written under a longer TTL than the current one', async () => {
    const { store, touches } = createExpiryStore()
    const cookie = await login(expiryApp(store, { ttlSeconds: TTL * 2 }))

    setSystemTime(new Date(START + 60_000))
    const res = await expiryApp(store).request('/page', { headers: { Cookie: cookie } })

    expect(touches).toHaveBeenCalledTimes(1)
    expect(maxAgeOf(res)).toBe(TTL)
  })

  it('keeps an explicit cookieMaxAgeSeconds when touch is skipped', async () => {
    const { store, touches } = createExpiryStore()
    const app = expiryApp(store, { cookieMaxAgeSeconds: 900 })
    const cookie = await login(app)

    setSystemTime(new Date(START + 60_000))
    const res = await app.request('/page', { headers: { Cookie: cookie } })

    expect(touches).toHaveBeenCalledTimes(0)
    expect(maxAgeOf(res)).toBe(900)
  })

  it('touches a store without readEntry on every request', async () => {
    const inner = new MemorySessionStore()
    const store: SessionStore = {
      read: (id) => inner.read(id),
      write: (id, data, ttlSeconds) => inner.write(id, data, ttlSeconds),
      destroy: (id) => inner.destroy(id),
      touch: (id, ttlSeconds) => inner.touch(id, ttlSeconds),
    }
    const touches = spyOn(store, 'touch')
    const app = expiryApp(store)
    const cookie = await login(app)

    setSystemTime(new Date(START + 60_000))
    await app.request('/page', { headers: { Cookie: cookie } })
    await app.request('/page', { headers: { Cookie: cookie } })

    expect(touches).toHaveBeenCalledTimes(2)
  })
})

describe('X-Testing-Session hydration', () => {
  const originalTesting = process.env.GUREN_TESTING

  afterEach(() => {
    if (originalTesting === undefined) {
      delete process.env.GUREN_TESTING
    } else {
      process.env.GUREN_TESTING = originalTesting
    }
  })

  function createTestApp(options?: Parameters<typeof createSessionMiddleware>[0]) {
    const app = new Hono()
    app.use(createSessionMiddleware(options))
    app.get('/session', (c) => c.json(getSessionFromContext(c)?.all() ?? {}))
    return app
  }

  it('persists a new session hydrated with testing data', async () => {
    process.env.GUREN_TESTING = '1'
    const store = new MemorySessionStore()
    const app = createTestApp({ store })
    const writes = spyOn(store, 'write')

    const res = await app.request('/session', {
      headers: { 'X-Testing-Session': JSON.stringify({ userId: 7 }) },
    })

    // Hydrated content counts as content: the empty-new-session rule must
    // not drop testing sessions.
    expect(await res.json()).toEqual({ userId: 7 })
    expect(writes).toHaveBeenCalledTimes(1)
    expect(res.headers.get('set-cookie')).toContain('guren.session=')
  })

  it('hydrates session from header when GUREN_TESTING is set', async () => {
    process.env.GUREN_TESTING = '1'
    const app = createTestApp()

    const res = await app.request('/session', {
      headers: { 'X-Testing-Session': JSON.stringify({ step: 2, cart: ['a'] }) },
    })

    expect(await res.json()).toEqual({ step: 2, cart: ['a'] })
  })

  it('ignores header when GUREN_TESTING is not set', async () => {
    delete process.env.GUREN_TESTING
    const app = createTestApp()

    const res = await app.request('/session', {
      headers: { 'X-Testing-Session': JSON.stringify({ forged: true }) },
    })

    expect(await res.json()).toEqual({})
  })

  it('ignores malformed or non-object header payloads', async () => {
    process.env.GUREN_TESTING = '1'
    const app = createTestApp()

    for (const payload of ['not-json', '"string"', '[1,2]', 'null']) {
      const res = await app.request('/session', {
        headers: { 'X-Testing-Session': payload },
      })
      expect(await res.json()).toEqual({})
    }
  })

  it('merges testing data over stored session data', async () => {
    process.env.GUREN_TESTING = '1'
    const store = new MemorySessionStore()
    const app = createTestApp({ store })

    app.get('/set', (c) => {
      const session = getSessionFromContext(c)
      session?.set('kept', 'stored')
      session?.set('overridden', 'stored')
      return c.text('ok')
    })

    const res1 = await app.request('/set')
    const cookie = res1.headers.get('set-cookie')?.split(';')[0] ?? ''

    const res2 = await app.request('/session', {
      headers: {
        Cookie: cookie,
        'X-Testing-Session': JSON.stringify({ overridden: 'testing', added: true }),
      },
    })

    expect(await res2.json()).toEqual({ kept: 'stored', overridden: 'testing', added: true })
  })
})

describe('getSessionFromContext', () => {
  it('returns undefined when no session middleware is used', async () => {
    const app = new Hono()

    app.get('/test', (c) => {
      const session = getSessionFromContext(c)
      return c.json({ hasSession: session !== undefined })
    })

    const res = await app.request('/test')
    const body = await res.json()
    expect(body).toEqual({ hasSession: false })
  })
})

describe('willPersist agrees with what the next request finds', () => {
  // willPersist() restates the finalizer's survival decision for callers anchoring
  // a value to the session id (CSRF token binding). Nothing in the type system keeps
  // the two in step, so every lifecycle branch is pinned here: a drift binds a token
  // to an id no later request matches, surfacing as a CSRF 403 far from the edit.
  const paths: Array<{ name: string; act: (session: Session) => void }> = [
    { name: 'untouched brand-new session', act: () => {} },
    { name: 'new session that stores data', act: (s) => s.set('userId', 1) },
    { name: 'new session with only flash', act: (s) => s.flash('notice', 'hi') },
    { name: 'new session regenerated then written', act: (s) => { s.regenerate(); s.set('userId', 1) } },
    { name: 'invalidated session', act: (s) => { s.set('userId', 1); s.invalidate() } },
  ]

  for (const { name, act } of paths) {
    it(name, async () => {
      const store = new MemorySessionStore()
      const app = new Hono()
      app.use(createSessionMiddleware({ store }))

      let claimed: boolean | undefined
      let claimedId: string | undefined
      app.get('/act', (c) => {
        const session = getSessionFromContext(c)!
        act(session)
        claimed = session.willPersist!()
        claimedId = session.id
        return c.text('ok')
      })

      await app.request('/act')

      // The claim made mid-request must match what the store actually holds
      // once the response is finalized.
      const stored = await store.read(claimedId!)
      expect(claimed).toBe(stored !== undefined)
    })
  }

  it('an established session survives an untouched request (rolling expiry)', async () => {
    const store = new MemorySessionStore()
    const app = new Hono()
    app.use(createSessionMiddleware({ store }))

    let claimed: boolean | undefined
    let claimedId: string | undefined
    app.get('/login', (c) => {
      getSessionFromContext(c)!.set('userId', 1)
      return c.text('ok')
    })
    app.get('/idle', (c) => {
      const session = getSessionFromContext(c)!
      claimed = session.willPersist!()
      claimedId = session.id
      return c.text('ok')
    })

    const login = await app.request('/login')
    const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
    await app.request('/idle', { headers: { Cookie: cookie } })

    expect(claimed).toBe(true)
    expect(await store.read(claimedId!)).toBeDefined()
  })
})

/** One route at `/` behind the session middleware; `onRequest` sees the request's session. */
function sessionApp(options: Parameters<typeof createSessionMiddleware>[0], onRequest?: (session: Session) => void): Hono {
  const app = new Hono()
  app.use('*', createSessionMiddleware(options))
  app.get('/', (c) => {
    onRequest?.(getSessionFromContext(c)!)
    return c.text('ok')
  })
  return app
}

describe('store resolution (RFC 0020)', () => {
  it('asks a store factory on every request, never at construction', async () => {
    let calls = 0
    const store = new MemorySessionStore()
    const app = sessionApp({ store: () => { calls += 1; return store } }, (session) => session.set('n', 1))

    expect(calls).toBe(0)
    await app.request('/')
    await app.request('/')
    expect(calls).toBe(2)
  })

  it('follows the factory when it starts returning a different store', async () => {
    const first = new MemorySessionStore()
    const second = new MemorySessionStore()
    let current = first
    let sessionId = ''
    const app = sessionApp({ store: () => current }, (session) => {
      sessionId = session.id
      session.set('n', 1)
    })

    const response = await app.request('/')
    current = second
    await app.request('/', { headers: { cookie: response.headers.get('set-cookie')!.split(';')[0] } })

    expect(await first.read(sessionId)).toEqual({ n: 1 })
    expect(await second.read(sessionId)).toEqual({ n: 1 })
  })
})

describe('memory store warning on a serverless runtime (RFC 0020)', () => {
  const OFF = { GUREN_SERVERLESS_RUNTIME: undefined, AWS_LAMBDA_FUNCTION_NAME: undefined, AWS_SAM_LOCAL: undefined, VERCEL: undefined, VERCEL_ENV: undefined }
  let warn: Mock<typeof console.warn>

  afterEach(() => {
    warn?.mockRestore()
  })

  async function serve(options: Parameters<typeof createSessionMiddleware>[0]): Promise<void> {
    const app = sessionApp(options)
    await app.request('/')
    await app.request('/')
  }

  it('names AWS Amplify when the default memory store runs there (RFC 0045 §5)', async () => {
    warn = spyOn(console, 'warn').mockImplementation(() => {})

    await withEnv({ ...OFF, GUREN_SERVERLESS_RUNTIME: 'amplify', AWS_LAMBDA_FUNCTION_NAME: 'app' }, () => serve({}))

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain('MemorySessionStore on AWS Amplify')
  })

  it('warns once per middleware when the default memory store runs on Lambda', async () => {
    warn = spyOn(console, 'warn').mockImplementation(() => {})

    await withEnv({ ...OFF, AWS_LAMBDA_FUNCTION_NAME: 'app' }, () => serve({}))

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain('MemorySessionStore on AWS Lambda')
    expect(warn.mock.calls[0][0]).toContain('DatabaseSessionStore')
  })

  it('stays quiet under vercel dev, for a persistent store, and off serverless', async () => {
    warn = spyOn(console, 'warn').mockImplementation(() => {})
    const persistent: SessionStore = { read: async () => undefined, write: async () => {}, destroy: async () => {} }

    await withEnv({ ...OFF, VERCEL: '1', VERCEL_ENV: 'development' }, () => serve({}))
    await withEnv({ ...OFF, AWS_LAMBDA_FUNCTION_NAME: 'app' }, () => serve({ store: persistent }))
    await withEnv(OFF, () => serve({}))

    expect(warn).not.toHaveBeenCalled()
  })
})
