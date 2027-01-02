import { describe, test, expect } from 'bun:test'
import { AuthManager } from '../../src/auth/AuthManager'
import type { Guard, GuardContext, UserProvider } from '../../src/auth/types'
import { createApiToken, MemoryApiTokenStore } from '../../src/auth/api-token'
import { TokenGuard } from '../../src/auth/TokenGuard'
import { DefaultHasher } from '../../src/auth/password/DefaultHasher'
import type { PasswordHasher } from '../../src/auth/password/PasswordHasher'
import { fakeContext } from '../support/fake-context'
import { fakeGuard, fakeUserProvider } from '../support/fake-auth'

function createMockGuardFactory(): (ctx: GuardContext) => Guard {
  return () => fakeGuard()
}

function createMockProviderFactory(): (manager: unknown) => UserProvider {
  return () => fakeUserProvider()
}

describe('AuthManager', () => {
  describe('constructor', () => {
    test('should default to "web" guard', () => {
      const manager = new AuthManager()
      expect(manager.getDefaultGuard()).toBe('web')
    })

    test('should accept custom default guard', () => {
      const manager = new AuthManager({ defaultGuard: 'api' })
      expect(manager.getDefaultGuard()).toBe('api')
    })
  })

  describe('registerGuard / createGuard', () => {
    test('should register and create a guard', () => {
      const manager = new AuthManager()
      const factory = createMockGuardFactory()
      manager.registerGuard('web', factory)

      const guard = manager.createGuard('web', {} as GuardContext)
      expect(guard).toBeDefined()
    })

    test('should throw for unregistered guard', () => {
      const manager = new AuthManager()
      expect(() => manager.createGuard('unknown', {} as GuardContext))
        .toThrow('guard "unknown" has not been registered')
    })
  })

  describe('registerProvider / getProvider', () => {
    test('should register and retrieve a provider', () => {
      const manager = new AuthManager()
      manager.registerProvider('users', createMockProviderFactory())

      const provider = manager.getProvider('users')
      expect(provider).toBeDefined()
    })

    test('should throw for unregistered provider', () => {
      const manager = new AuthManager()
      expect(() => manager.getProvider('unknown'))
        .toThrow('provider "unknown" has not been registered')
    })

    test('should return the same provider instance (singleton)', () => {
      const manager = new AuthManager()
      manager.registerProvider('users', createMockProviderFactory())

      const a = manager.getProvider('users')
      const b = manager.getProvider('users')
      expect(a).toBe(b)
    })
  })

  describe('guardNames', () => {
    test('should return registered guard names', () => {
      const manager = new AuthManager()
      manager.registerGuard('web', createMockGuardFactory())
      manager.registerGuard('api', createMockGuardFactory())

      expect(manager.guardNames()).toEqual(['web', 'api'])
    })

    test('should return empty array when no guards registered', () => {
      const manager = new AuthManager()
      expect(manager.guardNames()).toEqual([])
    })
  })

  describe('setDefaultGuard', () => {
    test('should set the default guard', () => {
      const manager = new AuthManager()
      manager.registerGuard('web', createMockGuardFactory())
      manager.registerGuard('api', createMockGuardFactory())
      manager.setDefaultGuard('api')
      expect(manager.getDefaultGuard()).toBe('api')
    })

    test('should throw for unregistered guard', () => {
      const manager = new AuthManager()
      expect(() => manager.setDefaultGuard('unknown'))
        .toThrow('cannot set default guard to unregistered guard "unknown"')
    })
  })
})

describe('ModelUserProvider.sanitize', () => {
  test('strips the password column, remember token, and model hidden fields', async () => {
    const { ModelUserProvider } = await import('../../src/auth/providers/ModelUserProvider')

    class FakeUserModel {
      static hidden = ['apiSecret']
    }

    const provider = new ModelUserProvider(FakeUserModel as never, {
      passwordColumn: 'passwordHash',
      rememberTokenColumn: 'rememberToken',
    })

    const clean = provider.sanitize({
      id: 1,
      email: 'a@x.com',
      passwordHash: 'scrypt:...',
      rememberToken: 'tok',
      apiSecret: 's3cret',
      name: 'A',
    } as never) as unknown as Record<string, unknown>

    expect(clean).toEqual({ id: 1, email: 'a@x.com', name: 'A' })
  })
})

describe('AuthManager.useTokens', () => {
  function createManagerWithSessionAndTokens(store: MemoryApiTokenStore) {
    const manager = new AuthManager()
    const sessionGuard: Guard = {
      ...createMockGuardFactory()({} as GuardContext),
      check: async () => true,
      guest: async () => false,
      user: (async () => ({ id: 'session-user' })) as Guard['user'],
      id: async () => 'session-user',
    }
    manager.registerGuard('web', () => sessionGuard)
    manager.setDefaultGuard('web')
    manager.useTokens(store)
    return { manager, sessionGuard }
  }

  test('resolveGuardName should pick the token guard only for Bearer requests', () => {
    const { manager } = createManagerWithSessionAndTokens(new MemoryApiTokenStore())

    expect(manager.resolveGuardName(fakeContext() as never)).toBe('web')
    expect(manager.resolveGuardName(fakeContext({ headers: { Authorization: 'Bearer abc' } }) as never)).toBe('token')
    expect(manager.resolveGuardName(fakeContext({ headers: { Authorization: 'Basic abc' } }) as never)).toBe('web')
    expect(manager.resolveGuardName(fakeContext({ headers: { Authorization: 'Bearer abc' } }) as never, 'web')).toBe('web')
  })

  test('auth context should authenticate a Bearer request through the token guard', async () => {
    const store = new MemoryApiTokenStore()
    const { manager } = createManagerWithSessionAndTokens(store)
    const { plainTextToken } = await createApiToken(store, { name: 't', userId: 7 })

    const auth = manager.createAuthContext(fakeContext({ headers: { Authorization: `Bearer ${plainTextToken}` } }) as never)

    expect(await auth.check()).toBe(true)
    expect(await auth.user<{ id: number }>()).toEqual({ id: 7 })
    expect(auth.guard()).toBeInstanceOf(TokenGuard)
  })

  test('auth context should keep using the session guard without a Bearer header', async () => {
    const { manager, sessionGuard } = createManagerWithSessionAndTokens(new MemoryApiTokenStore())

    const auth = manager.createAuthContext(fakeContext() as never)

    expect(auth.guard()).toBe(sessionGuard)
    expect(await auth.user<{ id: string }>()).toEqual({ id: 'session-user' })
  })

  test('explicit guard("web") should not share the cache entry with the token-selected default', async () => {
    const store = new MemoryApiTokenStore()
    const { manager, sessionGuard } = createManagerWithSessionAndTokens(store)
    const { plainTextToken } = await createApiToken(store, { name: 't', userId: 7 })

    const auth = manager.createAuthContext(fakeContext({ headers: { Authorization: `Bearer ${plainTextToken}` } }) as never)

    expect(auth.guard()).toBeInstanceOf(TokenGuard)
    expect(auth.guard('web')).toBe(sessionGuard)
    expect(auth.guard()).toBeInstanceOf(TokenGuard)
  })

  test('should resolve the full user through a registered provider', async () => {
    const store = new MemoryApiTokenStore()
    const manager = new AuthManager()
    manager.registerGuard('web', createMockGuardFactory())
    manager.setDefaultGuard('web')
    manager.registerProvider('users', () => fakeUserProvider({
      async retrieveById(id: unknown) { return { id, name: 'Alice' } as never },
      getId(user: unknown) { return (user as { id: unknown }).id },
    }))
    manager.useTokens(store, { provider: 'users' })

    const { plainTextToken } = await createApiToken(store, { name: 't', userId: 42 })
    const auth = manager.createAuthContext(fakeContext({ headers: { Authorization: `Bearer ${plainTextToken}` } }) as never)

    expect(await auth.user<{ id: number; name: string }>()).toEqual({ id: 42, name: 'Alice' })
  })
})

describe('AuthManager.useTokens guard name collision', () => {
  test('should refuse to shadow an already registered guard', () => {
    const manager = new AuthManager()
    manager.registerGuard('web', createMockGuardFactory())
    manager.setDefaultGuard('web')

    expect(() => manager.useTokens(new MemoryApiTokenStore(), { guardName: 'web' }))
      .toThrow('guard "web" is already registered')
  })

  test('should allow re-calling useTokens with the same guard name', () => {
    const manager = new AuthManager()
    manager.useTokens(new MemoryApiTokenStore())
    expect(() => manager.useTokens(new MemoryApiTokenStore())).not.toThrow()
  })
})

describe('AuthManager.getApiTokenStore', () => {
  test('should report no store before useTokens is called', () => {
    expect(new AuthManager().getApiTokenStore()).toBeUndefined()
  })

  test('should return the store useTokens was configured with', () => {
    const manager = new AuthManager()
    const store = new MemoryApiTokenStore()

    manager.useTokens(store)

    expect(manager.getApiTokenStore()).toBe(store)
  })

  test('should replace the store on a legal re-call', () => {
    const manager = new AuthManager()
    manager.useTokens(new MemoryApiTokenStore())
    const replacement = new MemoryApiTokenStore()

    manager.useTokens(replacement)

    expect(manager.getApiTokenStore()).toBe(replacement)
  })

  test('should keep no store from a call the guard-collision check refused', () => {
    const manager = new AuthManager()
    manager.registerGuard('web', createMockGuardFactory())

    expect(() => manager.useTokens(new MemoryApiTokenStore(), { guardName: 'web' })).toThrow()

    // A refused call registered no guard, so an issuer must not find a store
    // it could write tokens into that nothing would ever read.
    expect(manager.getApiTokenStore()).toBeUndefined()
  })
})

describe('AuthManager.hasher', () => {
  test('resolves to a scrypt DefaultHasher when nothing is configured', () => {
    const manager = new AuthManager()
    const hasher = manager.hasher()
    expect(hasher).toBeInstanceOf(DefaultHasher)
    expect((hasher as DefaultHasher).algorithm).toBe('scrypt')
    expect(manager.hasher()).toBe(hasher)
  })

  test("'argon2' selects the Bun.password writer", () => {
    const hasher = new AuthManager({ hasher: 'argon2' }).hasher()
    expect(hasher).toBeInstanceOf(DefaultHasher)
    expect((hasher as DefaultHasher).algorithm).toBe('argon2')
  })

  test('a PasswordHasher object is used as given, and useModel() hands it to the provider', async () => {
    const verified: string[] = []
    const custom: PasswordHasher = {
      async hash(plain) {
        return `$argon2id$custom:${plain}`
      },
      async verify(hashed, plain) {
        verified.push(hashed)
        return hashed === `$argon2id$custom:${plain}`
      },
    }
    const manager = new AuthManager({ hasher: custom })
    expect(manager.hasher()).toBe(custom)

    const model = {
      where: async () => [{ id: 1, email: 'a@example.com', passwordHash: '$argon2id$custom:pw' }],
    }
    manager.useModel(model as never)
    const provider = manager.getProvider<{ id: number; email: string; passwordHash: string }>('users')
    const user = await provider.retrieveByCredentials({ email: 'a@example.com' })
    expect(await provider.validateCredentials(user!, { password: 'pw' })).toBe(true)
    expect(verified).toEqual(['$argon2id$custom:pw'])
  })

  describe('createAuthContext', () => {
    test('should keep overlapping requests apart, guard cache and default guard included', async () => {
      const manager = new AuthManager()
      for (const name of ['web', 'api']) {
        manager.registerGuard(name, ({ ctx }) => fakeGuard({
          async user<T>() {
            await Bun.sleep(1)
            return `${name}:${ctx.req.header('x-user')}` as T
          },
        }))
      }
      const contexts = ['ann', 'bob', 'cid'].map((user, index) =>
        manager.createAuthContext(fakeContext({ headers: { 'x-user': user } }), index === 1 ? { guard: 'api' } : {}))

      for (let round = 0; round < 2; round++) {
        expect(await Promise.all(contexts.map((context) => context.user<string>()))).toEqual(['web:ann', 'api:bob', 'web:cid'])
      }
      expect(await contexts[1]!.guard('web').user<string>()).toBe('web:bob')
    })
  })
})
