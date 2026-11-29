import {
  BroadcastManager,
  EventManager,
  MailManager,
  NotificationManager,
  QueueManager,
  broadcastChannelsOf,
  broadcastNameOf,
} from '@guren/server'
import type {
  BroadcastableEvent,
  BroadcastEventOptions,
  Event,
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
 * that delivers is replaced by a recording.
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

/** Every connection name resolves to the fake driver, so `onConnection()` is recorded too. */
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

/** Every transport name resolves to the fake transport. `queue()` still goes through the queue. */
export class RecordingMailManager extends MailManager {
  constructor(private readonly fakeTransport: MailTransport) {
    super()
  }

  override transport(): MailTransport {
    return this.fakeTransport
  }
}

/** Honours `shouldSend()`, as delivery would, and records instead of calling a channel. */
export class RecordingNotificationManager extends NotificationManager {
  constructor(private readonly fake: FakeNotifications) {
    super()
  }

  override async send(notifiable: Notifiable, notification: Notification): Promise<void> {
    const queueConfig = (notification.constructor as NotificationClass).getQueueConfig?.()
    await this.capture(notifiable, notification, queueConfig?.shouldQueue ?? false)
  }

  override async sendNow(notifiable: Notifiable, notification: Notification): Promise<void> {
    await this.capture(notifiable, notification, false)
  }

  private async capture(notifiable: Notifiable, notification: Notification, queued: boolean): Promise<void> {
    if (!(await notification.shouldSend(notifiable))) return
    this.fake.record({ notifiable, notification, channels: notification.via(notifiable), queued })
  }
}

/** Names and channels are read as the real manager reads them, so a `live()` prop's event name is what is asserted. */
export class RecordingBroadcastManager extends BroadcastManager {
  constructor(private readonly fake: FakeBroadcasts) {
    super()
  }

  override async broadcast(channelName: string, event: string, data: unknown): Promise<void> {
    this.fake.record({ name: event, channels: [channelName], data })
  }

  override async broadcastEvent(event: BroadcastableEvent, _options: BroadcastEventOptions = {}): Promise<void> {
    this.fake.record({ name: broadcastNameOf(event), channels: broadcastChannelsOf(event), data: event.broadcastWith?.() ?? {}, event })
  }
}
