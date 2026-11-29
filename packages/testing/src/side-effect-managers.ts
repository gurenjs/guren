import {
  BroadcastManager,
  EventManager,
  MailManager,
  MemoryBroadcastDriver,
  NotificationManager,
  QueueManager,
  broadcastChannelsOf,
  broadcastNameOf,
} from '@guren/server'
import type {
  BroadcastableEvent,
  BroadcastDriver,
  BroadcastEventOptions,
  ContainerLike,
  Event,
  MailConfig,
  MailTransport,
  Notifiable,
  Notification,
  NotificationClass,
  QueueDriver,
} from '@guren/server'
import type { FakeBroadcasts } from './broadcast'
import type { FakeEvent } from './event'
import type { FakeNotifications } from './notifications'

/**
 * The managers `TestApp`'s `fake*()` methods bind in place of the app's (RFC 0044 §4).
 * Each is the real class, so every method code may call still exists; only the one
 * that delivers is replaced by a recording. `fromApp()` imports this module, never the
 * barrel, since a suite mocking `@guren/server` has no classes to extend.
 */

/** Records `emit()`/`emitParallel()` and runs no listener. */
export class RecordingEventManager extends EventManager {
  constructor(private readonly fake: FakeEvent) {
    super()
  }

  override async emit<T extends Event>(event: T): Promise<void> {
    this.fake.record(event)
  }

  override async emitParallel<T extends Event>(event: T): Promise<void> {
    this.fake.record(event)
  }
}

/** Every `driver(name)` resolves to the fake driver, so a job sent to a named driver is recorded too. */
export class RecordingQueueManager extends QueueManager {
  constructor(private readonly fakeDriver: QueueDriver) {
    super()
  }

  override driver(): QueueDriver {
    return this.fakeDriver
  }

  override hasDriver(): boolean {
    return true
  }
}

/**
 * Every transport name resolves to the fake transport. Built with the app's default `from`
 * and its container, so a message carries the address real delivery would and `queue()`
 * still goes through the app's queue.
 */
export class RecordingMailManager extends MailManager {
  constructor(private readonly fakeTransport: MailTransport, config: MailConfig, container: ContainerLike | undefined) {
    super(config, container)
  }

  override transport(): MailTransport {
    return this.fakeTransport
  }
}

/**
 * Records instead of calling a channel. A notification sent now is recorded only when
 * `shouldSend()` allows it, as delivery would; a queued one is recorded as queued, since the
 * real manager queues it without asking and its worker asks at delivery.
 */
export class RecordingNotificationManager extends NotificationManager {
  constructor(private readonly fake: FakeNotifications) {
    super()
  }

  override async send(notifiable: Notifiable, notification: Notification): Promise<void> {
    const queueConfig = (notification.constructor as NotificationClass).getQueueConfig?.()
    if (queueConfig?.shouldQueue) this.record(notifiable, notification, true)
    else await this.sendNow(notifiable, notification)
  }

  override async sendNow(notifiable: Notifiable, notification: Notification): Promise<void> {
    if (await notification.shouldSend(notifiable)) this.record(notifiable, notification, false)
  }

  private record(notifiable: Notifiable, notification: Notification, queued: boolean): void {
    this.fake.record({ notifiable, notification, channels: notification.via(notifiable), queued })
  }
}

/** A driver that records each publish and delivers none, so no subscriber sees it. */
class RecordingBroadcastDriver extends MemoryBroadcastDriver {
  constructor(private readonly fake: FakeBroadcasts) {
    super()
  }

  override async publish(channel: string, event: string, data: unknown): Promise<void> {
    this.fake.record({ name: event, channels: [channel], data })
  }
}

/**
 * Every driver is the recording one, so `broadcast()`, `toChannel()`, `toPrivate()` and
 * `toPresence()` are recorded. `broadcastEvent()` is one entry whatever its channels, its
 * name read as the real manager reads it, so a `live()` prop's event name is what is asserted.
 */
export class RecordingBroadcastManager extends BroadcastManager {
  private readonly recorder: RecordingBroadcastDriver

  constructor(private readonly fake: FakeBroadcasts) {
    super()
    this.recorder = new RecordingBroadcastDriver(fake)
  }

  override driver(): BroadcastDriver {
    return this.recorder
  }

  override async broadcastEvent(event: BroadcastableEvent, _options: BroadcastEventOptions = {}): Promise<void> {
    const channels = broadcastChannelsOf(event)
    // The real manager publishes once per channel, so an event with none reaches no client.
    if (channels.length === 0) return
    this.fake.record({ name: broadcastNameOf(event), channels, data: event.broadcastWith?.() ?? {}, event })
  }
}
