// The loopback rule of `@guren/server`'s `loopback-guard.ts`, which the server does not export; a test holds the two alike.
const LOOPBACK_IPV4 = /^127\.\d+\.\d+\.\d+$/u
const LOOPBACK_HOSTNAMES = new Set(['localhost', '[::1]'])

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(hostname) || LOOPBACK_IPV4.test(hostname)
}

export function isLoopbackAddress(address: string): boolean {
  const normalized = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address
  return normalized === '::1' || LOOPBACK_IPV4.test(normalized)
}
