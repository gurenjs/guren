import type { Context } from 'hono'
import type { Session } from '../http/middleware'
import type { AuthContext, AuthCredentials, Guard } from './types'
import { setResolvedPrincipal, type ResolvedPrincipal } from './context'
import { AuthenticationException } from '../errors/exceptions/AuthenticationException'

/**
 * How a context looks things up. One object serves every request, so it takes the request's
 * `ctx` in each call and keeps nothing of it.
 */
export interface RequestAuthSource {
  /** The effective guard name for `requested`, or for none. */
  resolveName(ctx: Context, requested?: string): string
  resolveSession(ctx: Context): Session | undefined
  resolveGuard(ctx: Context, resolvedName: string): Guard<unknown>
  resolvePrincipal?(ctx: Context): ResolvedPrincipal | undefined
}

export class RequestAuthContext implements AuthContext {
  /** Created at the first guard lookup: every request gets this object, and most ask it nothing. */
  private guardCache?: Map<string, Guard<unknown>>

  constructor(
    private readonly source: RequestAuthSource,
    private readonly ctx: Context,
    private readonly defaultGuard?: string,
  ) {}

  guard<T = unknown>(name?: string): Guard<T> {
    // The cache key is the *effective* guard name, not the requested one: with
    // header-based selection an unqualified guard() may resolve to the token
    // guard, and caching that under the default guard's name would hand it to
    // an explicit guard('web') call later in the same request. The resolved key
    // is also what resolveGuard receives, so selection runs once per lookup.
    const key = this.source.resolveName(this.ctx, name ?? this.defaultGuard)
    const guards = (this.guardCache ??= new Map())
    if (!guards.has(key)) {
      guards.set(key, this.source.resolveGuard(this.ctx, key))
    }

    return guards.get(key) as Guard<T>
  }

  session<T extends Session = Session>(): T | undefined {
    return this.source.resolveSession(this.ctx) as T | undefined
  }

  async check(): Promise<boolean> {
    const principal = this.source.resolvePrincipal?.(this.ctx)
    if (principal) return principal.user != null
    return this.guard().check()
  }

  async guest(): Promise<boolean> {
    const principal = this.source.resolvePrincipal?.(this.ctx)
    if (principal) return principal.user == null
    return this.guard().guest()
  }

  async user<T = unknown>(): Promise<T | null> {
    const principal = this.source.resolvePrincipal?.(this.ctx)
    if (principal) return (principal.user ?? null) as T | null
    return this.guard<T>().user()
  }

  async userOrFail<T = unknown>(): Promise<T> {
    const u = await this.user<T>()
    if (!u) throw new AuthenticationException()
    return u
  }

  async id(): Promise<unknown> {
    const principal = this.source.resolvePrincipal?.(this.ctx)
    if (principal) return principal.user == null ? null : principal.id
    return this.guard().id()
  }

  async login<T = unknown>(user: T, remember?: boolean): Promise<void> {
    await this.guard<T>().login(user, remember)
    this.forgetPrincipal()
  }

  async attempt(credentials: AuthCredentials, remember?: boolean): Promise<boolean> {
    const succeeded = await this.guard().attempt(credentials, remember)
    if (succeeded) this.forgetPrincipal()
    return succeeded
  }

  async logout(): Promise<void> {
    const principal = this.source.resolvePrincipal?.(this.ctx)
    if (principal) {
      // Revoking only the presented credential, and leaving a co-present
      // session alone, is `TokenGuard.logout`'s rule.
      await principal.revoke?.()
      this.forgetPrincipal()
      return
    }
    await this.guard().logout()
  }

  /**
   * The request's identity is whatever just logged in, so a principal a
   * middleware resolved stops answering. A later `logout()` therefore ends the
   * new session rather than revoking the credential the request arrived with.
   */
  private forgetPrincipal(): void {
    setResolvedPrincipal(this.ctx, undefined)
  }
}
