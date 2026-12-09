import type { CacheStore } from './types'

// Keyed by the store that holds the lists, so every tagged cache over one store queues behind the same writes.
const byStore = new WeakMap<CacheStore, Map<string, Promise<void>>>()

/**
 * Runs `write` after every earlier write queued for the same list key on the
 * same store, so two read-modify-writes of one list never interleave. Only
 * within this process: writers in two processes can still drop each other's key.
 */
export function queueListWrite(store: CacheStore, listKey: string, write: () => Promise<void>): Promise<void> {
  let queues = byStore.get(store)
  if (!queues) {
    queues = new Map()
    byStore.set(store, queues)
  }

  const previous = queues.get(listKey) ?? Promise.resolve()
  // A failed write rejects its own caller and lets the next one run.
  const current = previous.then(write, write)
  queues.set(listKey, current)

  const settle = () => {
    if (queues.get(listKey) === current) queues.delete(listKey)
  }
  current.then(settle, settle)
  return current
}

/** Queued list writes still pending for a store, for tests. */
export function pendingListWrites(store: CacheStore): number {
  return byStore.get(store)?.size ?? 0
}
