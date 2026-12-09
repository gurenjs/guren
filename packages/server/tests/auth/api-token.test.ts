import { describe, expect, it, beforeEach, vi } from 'vitest'
import { Hono } from 'hono'
import {
  createApiToken,
  parseApiToken,
  readBearerToken,
  verifyApiToken,
  tokenCan,
  tokenCanAll,
  tokenCanAny,
  revokeApiToken,
  revokeAllApiTokens,
  getUserApiTokens,
  createBearerTokenMiddleware,
  getApiToken,
  MemoryApiTokenStore,
} from '../../src/auth/api-token'
import { markAgentDispatch } from '../../src/internal/agent-principal'

describe('MemoryApiTokenStore', () => {
  let store: MemoryApiTokenStore

  beforeEach(() => {
    store = new MemoryApiTokenStore()
  })

  it('stores and retrieves tokens by hashed token', async () => {
    const token = {
      id: 'test-id',
      name: 'Test Token',
      hashedToken: 'hashed123',
      userId: 1,
      abilities: ['*'],
      lastUsedAt: null,
      expiresAt: null,
      createdAt: new Date(),
    }

    await store.store(token)
    const found = await store.findByHashedToken('hashed123')

    expect(found).toEqual(token)
  })

  it('returns null for non-existent tokens', async () => {
    const found = await store.findByHashedToken('non-existent')
    expect(found).toBeNull()
  })

  it('finds tokens by user ID', async () => {
    await store.store({
      id: 'token1',
      name: 'Token 1',
      hashedToken: 'hash1',
      userId: 1,
      abilities: ['*'],
      lastUsedAt: null,
      expiresAt: null,
      createdAt: new Date(),
    })
    await store.store({
      id: 'token2',
      name: 'Token 2',
      hashedToken: 'hash2',
      userId: 1,
      abilities: ['*'],
      lastUsedAt: null,
      expiresAt: null,
      createdAt: new Date(),
    })
    await store.store({
      id: 'token3',
      name: 'Token 3',
      hashedToken: 'hash3',
      userId: 2,
      abilities: ['*'],
      lastUsedAt: null,
      expiresAt: null,
      createdAt: new Date(),
    })

    const tokens = await store.findByUserId(1)

    expect(tokens.length).toBe(2)
    expect(tokens.map((t) => t.id)).toContain('token1')
    expect(tokens.map((t) => t.id)).toContain('token2')
  })

  it('deletes tokens by ID', async () => {
    await store.store({
      id: 'token1',
      name: 'Token 1',
      hashedToken: 'hash1',
      userId: 1,
      abilities: ['*'],
      lastUsedAt: null,
      expiresAt: null,
      createdAt: new Date(),
    })

    await store.delete('token1')

    expect(await store.findByHashedToken('hash1')).toBeNull()
  })

  it('deletes all tokens for a user', async () => {
    await store.store({
      id: 'token1',
      name: 'Token 1',
      hashedToken: 'hash1',
      userId: 1,
      abilities: ['*'],
      lastUsedAt: null,
      expiresAt: null,
      createdAt: new Date(),
    })
    await store.store({
      id: 'token2',
      name: 'Token 2',
      hashedToken: 'hash2',
      userId: 1,
      abilities: ['*'],
      lastUsedAt: null,
      expiresAt: null,
      createdAt: new Date(),
    })

    await store.deleteForUser(1)

    expect(await store.findByUserId(1)).toEqual([])
  })

  it('updates last used timestamp', async () => {
    await store.store({
      id: 'token1',
      name: 'Token 1',
      hashedToken: 'hash1',
      userId: 1,
      abilities: ['*'],
      lastUsedAt: null,
      expiresAt: null,
      createdAt: new Date(),
    })

    const timestamp = new Date()
    await store.updateLastUsed('token1', timestamp)

    const token = await store.findByHashedToken('hash1')
    expect(token?.lastUsedAt).toEqual(timestamp)
  })

  it('clears all tokens', async () => {
    await store.store({
      id: 'token1',
      name: 'Token 1',
      hashedToken: 'hash1',
      userId: 1,
      abilities: ['*'],
      lastUsedAt: null,
      expiresAt: null,
      createdAt: new Date(),
    })

    store.clear()

    expect(store.size).toBe(0)
  })
})

describe('MemoryApiTokenStore.deleteExpired', () => {
  const SEED = 4_000_000_000_000

  const token = (id: string, expiresAt: Date | null) => ({
    id,
    name: id,
    hashedToken: `hash-${id}`,
    userId: 1,
    abilities: ['*'],
    lastUsedAt: null,
    expiresAt,
    createdAt: new Date(SEED),
  })

  it('removes expired tokens and their hash entries, keeping live and non-expiring ones', async () => {
    const store = new MemoryApiTokenStore()
    await store.store(token('expired', new Date(SEED - 1)))
    await store.store(token('live', new Date(SEED + 60_000)))
    await store.store(token('forever', null))

    const result = await store.deleteExpired(new Date(SEED))

    expect(result).toBeUndefined()
    expect(store.size).toBe(2)
    expect(await store.findByHashedToken('hash-expired')).toBeNull()
    expect(await store.findByHashedToken('hash-live')).not.toBeNull()
    expect(await store.findByHashedToken('hash-forever')).not.toBeNull()
    expect((await store.findByUserId(1)).map((t) => t.id).sort()).toEqual(['forever', 'live'])
  })

  it('lists expired tokens until it is called, then defaults to the current time', async () => {
    const store = new MemoryApiTokenStore()
    await store.store(token('expired', new Date(Date.now() - 60_000)))
    await store.store(token('live', new Date(Date.now() + 3_600_000)))

    expect((await store.findByUserId(1)).map((t) => t.id).sort()).toEqual(['expired', 'live'])
    await store.deleteExpired()
    expect((await store.findByUserId(1)).map((t) => t.id)).toEqual(['live'])
  })
})

describe('createApiToken', () => {
  let store: MemoryApiTokenStore

  beforeEach(() => {
    store = new MemoryApiTokenStore()
  })

  it('creates a token with correct structure', async () => {
    const result = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
    })

    expect(result.plainTextToken).toMatch(/^[a-f0-9]+\|[a-f0-9]+$/)
    expect(result.token.name).toBe('Test Token')
    expect(result.token.userId).toBe(1)
    expect(result.token.abilities).toEqual(['*'])
    expect(result.token.expiresAt).toBeNull()
  })

  it('stores the token in the store', async () => {
    await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
    })

    expect(store.size).toBe(1)
  })

  it('uses custom abilities', async () => {
    const result = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
      abilities: ['read', 'write'],
    })

    expect(result.token.abilities).toEqual(['read', 'write'])
  })

  it('sets expiration when expiresIn is provided', async () => {
    const before = Date.now()
    const result = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
      expiresIn: 3600000, // 1 hour
    })

    expect(result.token.expiresAt).not.toBeNull()
    expect(result.token.expiresAt!.getTime()).toBeGreaterThanOrEqual(before + 3600000 - 100)
  })

  it('sets expiration when expiresIn is zero', async () => {
    const before = Date.now()
    const result = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
      expiresIn: 0,
    })
    const after = Date.now()

    expect(result.token.expiresAt).not.toBeNull()
    expect(result.token.expiresAt!.getTime()).toBeGreaterThanOrEqual(before)
    expect(result.token.expiresAt!.getTime()).toBeLessThanOrEqual(after)
  })
})

describe('parseApiToken', () => {
  it('parses valid token', () => {
    const result = parseApiToken('abc123|def456')

    expect(result).toEqual({ id: 'abc123', token: 'def456' })
  })

  it('returns null for invalid format', () => {
    expect(parseApiToken('invalid')).toBeNull()
    expect(parseApiToken('|')).toBeNull()
    expect(parseApiToken('abc|')).toBeNull()
    expect(parseApiToken('|def')).toBeNull()
  })
})

describe('readBearerToken', () => {
  it('reads the token after the scheme, case-insensitively', () => {
    expect(readBearerToken('Bearer abc123')).toBe('abc123')
    expect(readBearerToken('bearer   abc123')).toBe('abc123')
    expect(readBearerToken('BEARER\tabc|123')).toBe('abc|123')
  })

  it('returns null for anything that is not a bearer header', () => {
    expect(readBearerToken(undefined)).toBeNull()
    expect(readBearerToken(null)).toBeNull()
    expect(readBearerToken('')).toBeNull()
    expect(readBearerToken('Basic abc123')).toBeNull()
    expect(readBearerToken('Bearer')).toBeNull()
    expect(readBearerToken('Bearer ')).toBeNull()
    expect(readBearerToken('Bearer    ')).toBeNull()
  })

  // The header is parsed before any authentication, so its cost must stay
  // linear in the length an unauthenticated caller controls: with `\s+(.+)`
  // the trailing newline makes `$` unreachable and every split of the
  // whitespace run is retried.
  it('stays linear on a header built to backtrack', () => {
    const header = `Bearer${' '.repeat(50_000)}\n`

    const start = performance.now()
    const result = readBearerToken(header)
    const elapsed = performance.now() - start
    expect(result).toBeNull()

    // The budget is deliberately loose: the quadratic form took ~1.5s on this
    // input and the linear one takes ~0.1ms, so anything in between is noise.
    expect(elapsed).toBeLessThan(250)
  })
})

describe('verifyApiToken', () => {
  let store: MemoryApiTokenStore

  beforeEach(() => {
    store = new MemoryApiTokenStore()
  })

  it('verifies a valid token', async () => {
    const { plainTextToken } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
      abilities: ['read'],
    })

    const result = await verifyApiToken(plainTextToken, store)

    expect(result).not.toBeNull()
    expect(result!.userId).toBe(1)
    expect(result!.abilities).toEqual(['read'])
  })

  it('returns null for invalid token', async () => {
    const result = await verifyApiToken('invalid|token', store)
    expect(result).toBeNull()
  })

  it('returns null for expired token', async () => {
    const { plainTextToken } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
      expiresIn: -1000,
    })

    const result = await verifyApiToken(plainTextToken, store)
    expect(result).toBeNull()
  })

  it('returns null when the stored expiry is unparseable', async () => {
    // A store hands verifyApiToken an in-memory record, so no deserialization
    // guard can catch this. Comparing the Date directly would read an Invalid
    // Date as "not past" and authenticate the token forever.
    const { plainTextToken, token } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
    })

    const stored = await store.findByHashedToken(token.hashedToken)
    stored!.expiresAt = new Date('not-a-date')
    expect(Number.isNaN(stored!.expiresAt.getTime())).toBe(true)

    const result = await verifyApiToken(plainTextToken, store)
    expect(result).toBeNull()
  })

  it('returns null when a non-finite expiresIn produced an invalid expiry', async () => {
    // createApiToken computes `new Date(now + expiresIn)`, so a non-finite
    // value mints an Invalid Date without any store being involved.
    const { plainTextToken, token } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
      expiresIn: Number.POSITIVE_INFINITY,
    })

    expect(Number.isNaN(token.expiresAt!.getTime())).toBe(true)

    const result = await verifyApiToken(plainTextToken, store)
    expect(result).toBeNull()
  })

  it('still verifies a token created without an expiry', async () => {
    // Guards the other direction: null means "never expires" and must not be
    // swept up by the unparseable-expiry rule.
    const { plainTextToken, token } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
    })

    expect(token.expiresAt).toBeNull()
    expect(await verifyApiToken(plainTextToken, store)).not.toBeNull()
  })

  it('updates lastUsedAt by default', async () => {
    const { plainTextToken, token } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
    })

    expect(token.lastUsedAt).toBeNull()

    await verifyApiToken(plainTextToken, store)

    const updated = await store.findByHashedToken(token.hashedToken)
    expect(updated?.lastUsedAt).not.toBeNull()
  })

  it('does not update lastUsedAt when disabled', async () => {
    const { plainTextToken, token } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
    })

    await verifyApiToken(plainTextToken, store, { updateLastUsed: false })

    const updated = await store.findByHashedToken(token.hashedToken)
    expect(updated?.lastUsedAt).toBeNull()
  })
})

describe('tokenCan', () => {
  it('returns true for wildcard ability', () => {
    expect(tokenCan({ abilities: ['*'] }, 'anything')).toBe(true)
  })

  it('returns true for matching ability', () => {
    expect(tokenCan({ abilities: ['read', 'write'] }, 'read')).toBe(true)
  })

  it('returns false for non-matching ability', () => {
    expect(tokenCan({ abilities: ['read'] }, 'write')).toBe(false)
  })
})

describe('tokenCanAll', () => {
  it('returns true for wildcard', () => {
    expect(tokenCanAll({ abilities: ['*'] }, ['read', 'write'])).toBe(true)
  })

  it('returns true when all abilities match', () => {
    expect(tokenCanAll({ abilities: ['read', 'write', 'delete'] }, ['read', 'write'])).toBe(true)
  })

  it('returns false when some abilities missing', () => {
    expect(tokenCanAll({ abilities: ['read'] }, ['read', 'write'])).toBe(false)
  })
})

describe('tokenCanAny', () => {
  it('returns true for wildcard', () => {
    expect(tokenCanAny({ abilities: ['*'] }, ['read', 'write'])).toBe(true)
  })

  it('returns true when any ability matches', () => {
    expect(tokenCanAny({ abilities: ['read'] }, ['read', 'write'])).toBe(true)
  })

  it('returns false when no abilities match', () => {
    expect(tokenCanAny({ abilities: ['delete'] }, ['read', 'write'])).toBe(false)
  })
})

describe('revokeApiToken', () => {
  let store: MemoryApiTokenStore

  beforeEach(() => {
    store = new MemoryApiTokenStore()
  })

  it('deletes the token', async () => {
    const { token } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
    })

    await revokeApiToken(token.id, store)

    expect(store.size).toBe(0)
  })
})

describe('revokeAllApiTokens', () => {
  let store: MemoryApiTokenStore

  beforeEach(() => {
    store = new MemoryApiTokenStore()
  })

  it('deletes all tokens for a user', async () => {
    await createApiToken(store, { name: 'Token 1', userId: 1 })
    await createApiToken(store, { name: 'Token 2', userId: 1 })
    await createApiToken(store, { name: 'Token 3', userId: 2 })

    await revokeAllApiTokens(1, store)

    expect(await getUserApiTokens(1, store)).toEqual([])
    expect((await getUserApiTokens(2, store)).length).toBe(1)
  })
})

describe('getUserApiTokens', () => {
  let store: MemoryApiTokenStore

  beforeEach(() => {
    store = new MemoryApiTokenStore()
  })

  it('returns all tokens for a user', async () => {
    await createApiToken(store, { name: 'Token 1', userId: 1 })
    await createApiToken(store, { name: 'Token 2', userId: 1 })

    const tokens = await getUserApiTokens(1, store)

    expect(tokens.length).toBe(2)
  })
})

describe('createBearerTokenMiddleware', () => {
  let store: MemoryApiTokenStore
  let app: Hono

  beforeEach(() => {
    store = new MemoryApiTokenStore()
    app = new Hono()
  })

  it('authenticates valid token', async () => {
    const { plainTextToken } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
    })

    app.use('*', createBearerTokenMiddleware({ store }))
    app.get('/', (c) => c.text('OK'))

    const res = await app.request('/', {
      headers: { Authorization: `Bearer ${plainTextToken}` },
    })

    expect(res.status).toBe(200)
  })

  it('rejects a token granting only agent tools on a direct request', async () => {
    const { plainTextToken } = await createApiToken(store, {
      name: 'MCP client',
      userId: 1,
      abilities: ['tools:*'],
    })

    app.use('*', createBearerTokenMiddleware({ store }))
    app.get('/', (c) => c.text('OK'))

    const direct = await app.request('/', {
      headers: { Authorization: `Bearer ${plainTextToken}` },
    })
    expect(direct.status).toBe(401)

    const dispatched = await app.fetch(markAgentDispatch(new Request('http://localhost/', {
      headers: { Authorization: `Bearer ${plainTextToken}` },
    })))
    expect(dispatched.status).toBe(200)
  })

  it('rejects missing authorization header', async () => {
    app.use('*', createBearerTokenMiddleware({ store }))
    app.get('/', (c) => c.text('OK'))

    const res = await app.request('/')

    expect(res.status).toBe(401)
  })

  it('rejects invalid authorization format', async () => {
    app.use('*', createBearerTokenMiddleware({ store }))
    app.get('/', (c) => c.text('OK'))

    const res = await app.request('/', {
      headers: { Authorization: 'Basic abc123' },
    })

    expect(res.status).toBe(401)
  })

  it('rejects invalid token', async () => {
    app.use('*', createBearerTokenMiddleware({ store }))
    app.get('/', (c) => c.text('OK'))

    const res = await app.request('/', {
      headers: { Authorization: 'Bearer invalid|token' },
    })

    expect(res.status).toBe(401)
  })

  it('rejects expired token', async () => {
    const { plainTextToken } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
      expiresIn: -1000,
    })

    app.use('*', createBearerTokenMiddleware({ store }))
    app.get('/', (c) => c.text('OK'))

    const res = await app.request('/', {
      headers: { Authorization: `Bearer ${plainTextToken}` },
    })

    expect(res.status).toBe(401)
  })

  it('checks required abilities', async () => {
    const { plainTextToken } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
      abilities: ['read'],
    })

    app.use('*', createBearerTokenMiddleware({ store, abilities: ['write'] }))
    app.get('/', (c) => c.text('OK'))

    const res = await app.request('/', {
      headers: { Authorization: `Bearer ${plainTextToken}` },
    })

    expect(res.status).toBe(403)
  })

  it('allows wildcard ability', async () => {
    const { plainTextToken } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
      abilities: ['*'],
    })

    app.use('*', createBearerTokenMiddleware({ store, abilities: ['any', 'thing'] }))
    app.get('/', (c) => c.text('OK'))

    const res = await app.request('/', {
      headers: { Authorization: `Bearer ${plainTextToken}` },
    })

    expect(res.status).toBe(200)
  })

  it('sets token in context', async () => {
    const { plainTextToken } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
    })

    app.use('*', createBearerTokenMiddleware({ store }))
    app.get('/', (c) => {
      const tokenInfo = getApiToken(c)
      return c.json({ userId: tokenInfo?.userId })
    })

    const res = await app.request('/', {
      headers: { Authorization: `Bearer ${plainTextToken}` },
    })
    const body = await res.json()

    expect(body.userId).toBe(1)
  })

  it('loads user when loadUser provided', async () => {
    const { plainTextToken } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
    })

    const loadUser = vi.fn().mockResolvedValue({ id: 1, name: 'John' })

    app.use('*', createBearerTokenMiddleware({ store, loadUser }))
    app.get('/', (c) => {
      const user = (c as unknown as { get: (key: string) => unknown }).get('guren:user') as { name: string }
      return c.json({ name: user.name })
    })

    const res = await app.request('/', {
      headers: { Authorization: `Bearer ${plainTextToken}` },
    })
    const body = await res.json()

    expect(loadUser).toHaveBeenCalledWith(1)
    expect(body.name).toBe('John')
  })

  it('uses custom unauthorized handler', async () => {
    app.use(
      '*',
      createBearerTokenMiddleware({
        store,
        onUnauthorized: (ctx) => ctx.json({ custom: true }, 401),
      })
    )
    app.get('/', (c) => c.text('OK'))

    const res = await app.request('/')
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.custom).toBe(true)
  })

  it('uses custom forbidden handler', async () => {
    const { plainTextToken } = await createApiToken(store, {
      name: 'Test Token',
      userId: 1,
      abilities: ['read'],
    })

    app.use(
      '*',
      createBearerTokenMiddleware({
        store,
        abilities: ['write'],
        onForbidden: (ctx, required) =>
          ctx.json({ forbidden: true, required }, 403),
      })
    )
    app.get('/', (c) => c.text('OK'))

    const res = await app.request('/', {
      headers: { Authorization: `Bearer ${plainTextToken}` },
    })
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.forbidden).toBe(true)
    expect(body.required).toEqual(['write'])
  })
})
