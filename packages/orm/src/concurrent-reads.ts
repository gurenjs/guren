import { CONCURRENT_READS } from './internal-keys'
import type { AdapterQueryOptions, ORMAdapter } from './Model'

type ConcurrencyAware = { [CONCURRENT_READS]?: (queryOptions?: AdapterQueryOptions) => unknown }

/** Whether the adapter lets independent reads be in flight together; one at a time unless it says so. */
export function readsMayOverlap(adapter: ORMAdapter, queryOptions?: AdapterQueryOptions): boolean {
  const probe = (adapter as ConcurrencyAware)[CONCURRENT_READS]
  return typeof probe === 'function' && probe.call(adapter, queryOptions) === true
}
