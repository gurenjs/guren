import type { BroadcastableEvent } from '@guren/server'

/** An event class as an assertion names it: any constructor of the instance. */
export type BroadcastEventType<T extends BroadcastableEvent = BroadcastableEvent> = abstract new (...args: never[]) => T

export interface RecordedBroadcast {
  /** The name a client listens for: `broadcastNameOf()` for an event, the given name for `broadcast()`. */
  name: string
  channels: string[]
  data: unknown
  /** The instance `broadcastEvent()` was given; absent for a raw `broadcast()`. */
  event?: BroadcastableEvent
  timestamp: Date
}

/** Records broadcasts instead of publishing them, for assertions. One `broadcastEvent()` is one entry, whatever its channels. */
export class FakeBroadcasts {
  private broadcasts: RecordedBroadcast[] = []

  record(entry: Omit<RecordedBroadcast, 'timestamp'>): void {
    this.broadcasts.push({ ...entry, timestamp: new Date() })
  }

  /** The broadcasts of an event class, or of a name when given a string. */
  broadcastsOf(target: BroadcastEventType | string): RecordedBroadcast[] {
    return this.broadcasts.filter((entry) => (typeof target === 'string' ? entry.name === target : entry.event?.constructor === target))
  }

  all(): RecordedBroadcast[] {
    return [...this.broadcasts]
  }

  assertBroadcast(target: BroadcastEventType | string, callback?: (entry: RecordedBroadcast) => boolean): void {
    const found = this.broadcastsOf(target)
    if (found.length === 0) throw new Error(`Expected [${label(target)}] to be broadcast`)
    if (callback && !found.some(callback)) throw new Error(`Expected [${label(target)}] to match callback, but none did`)
  }

  assertBroadcastTimes(target: BroadcastEventType | string, times: number): void {
    const count = this.broadcastsOf(target).length
    if (count !== times) throw new Error(`Expected [${label(target)}] to be broadcast ${times} times, got ${count}`)
  }

  assertBroadcastOn(channel: string, target: BroadcastEventType | string): void {
    if (!this.broadcastsOf(target).some((entry) => entry.channels.includes(channel))) {
      throw new Error(`Expected [${label(target)}] to be broadcast on [${channel}]`)
    }
  }

  assertNotBroadcast(target: BroadcastEventType | string): void {
    const count = this.broadcastsOf(target).length
    if (count > 0) throw new Error(`Expected [${label(target)}] not to be broadcast, but it was broadcast ${count} times`)
  }

  assertNothingBroadcast(): void {
    if (this.broadcasts.length > 0) {
      throw new Error(`Expected nothing to be broadcast, but broadcast: ${[...new Set(this.broadcasts.map((entry) => entry.name))].join(', ')}`)
    }
  }

  clear(): void {
    this.broadcasts = []
  }
}

function label(target: BroadcastEventType | string): string {
  return typeof target === 'string' ? target : target.name
}

export function fakeBroadcasts(): FakeBroadcasts {
  return new FakeBroadcasts()
}
