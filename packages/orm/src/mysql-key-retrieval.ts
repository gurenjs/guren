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
  driverVersion: string | undefined,
): { allowPublicKeyRetrieval?: true } {
  if (!acceptsKeyRetrievalOption(driverVersion)) return {}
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

// mysql2 before 3.26 fetches the key unasked and prints "Ignoring invalid configuration option" for this one.
// An unreadable version is taken as current: a wrong guess there costs a warning, the other way a refused connect.
function acceptsKeyRetrievalOption(version: string | undefined): boolean {
  const match = version === undefined ? null : /^(\d+)\.(\d+)/u.exec(version)
  if (!match) return true
  const major = Number(match[1])
  return major > 3 || (major === 3 && Number(match[2]) >= 26)
}
