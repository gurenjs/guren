import { describeServerDatabase } from './database-description'

/**
 * The client options a MySQL pool gets beyond the caller's own (mysql2 3.26 and later).
 * `caching_sha2_password`, MySQL 8.4's default, asks for the server's RSA key on a cache
 * miss, and mysql2 now refuses to fetch it over plain TCP unless `allowPublicKeyRetrieval`
 * is set: a host on the network path could swap the key and read the password. Over a
 * loopback address there is no such path, so the opt-in is given there and nowhere else.
 */
export function publicKeyRetrievalDefault(
  connectionString: string,
  clientOptions: object | undefined,
  driverAcceptsOption: boolean,
): { allowPublicKeyRetrieval?: true } {
  if (!driverAcceptsOption) return {}
  if (clientOptions && 'allowPublicKeyRetrieval' in clientOptions) return {}
  let url: URL
  try {
    url = new URL(connectionString)
  } catch {
    return {}
  }
  // mysql2 lets a truthy explicit option beat the URI's, so `?allowPublicKeyRetrieval=false` would lose to ours.
  if (url.searchParams.has('allowPublicKeyRetrieval')) return {}
  return describeServerDatabase('mysql', connectionString, clientOptions).location === 'local'
    ? { allowPublicKeyRetrieval: true }
    : {}
}

/**
 * Whether the loaded `mysql2` knows the option: before 3.26 it fetches the key unasked and
 * prints "Ignoring invalid configuration option" for it. Read from the module, never from
 * `mysql2/package.json`, which the deploy builds' `mysql2` stubs do not cover. A module this
 * cannot read is taken as current: a wrong guess costs a warning, the other way a refused connect.
 */
export function driverAcceptsKeyRetrievalOption(mysql2: unknown): boolean {
  const ConnectionConfig = (mysql2 as { ConnectionConfig?: unknown } | undefined)?.ConnectionConfig
  if (typeof ConnectionConfig !== 'function') return true
  try {
    return 'allowPublicKeyRetrieval' in (new (ConnectionConfig as new (options: object) => object)({}))
  } catch {
    return true
  }
}
