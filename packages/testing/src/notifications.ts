import type { Notifiable, Notification } from '@guren/server'

/** A notification class as an assertion names it: any constructor of the instance. */
export type NotificationType<T extends Notification = Notification> = abstract new (...args: never[]) => T

export interface RecordedNotification<T extends Notification = Notification> {
  notification: T
  notifiable: Notifiable
  /** What `via()` named for this notifiable when it was sent. */
  channels: string[]
  /** `send()` on a notification whose class queues it; `sendNow()` is never queued. */
  queued: boolean
  timestamp: Date
}

/** Records notifications instead of delivering them, for assertions. */
export class FakeNotifications {
  private notifications: RecordedNotification[] = []

  record(entry: Omit<RecordedNotification, 'timestamp'>): void {
    this.notifications.push({ ...entry, timestamp: new Date() })
  }

  sent<T extends Notification>(notificationClass: NotificationType<T>): RecordedNotification<T>[] {
    return this.notifications.filter((entry) => entry.notification.constructor === notificationClass) as RecordedNotification<T>[]
  }

  all(): RecordedNotification[] {
    return [...this.notifications]
  }

  assertSent<T extends Notification>(notificationClass: NotificationType<T>, callback?: (entry: RecordedNotification<T>) => boolean): void {
    const sent = this.sent(notificationClass)
    if (sent.length === 0) throw new Error(`Expected notification [${notificationClass.name}] to be sent`)
    if (callback && !sent.some(callback)) {
      throw new Error(`Expected notification [${notificationClass.name}] to match callback, but none did`)
    }
  }

  assertSentTimes<T extends Notification>(notificationClass: NotificationType<T>, times: number): void {
    const count = this.sent(notificationClass).length
    if (count !== times) {
      throw new Error(`Expected notification [${notificationClass.name}] to be sent ${times} times, got ${count}`)
    }
  }

  assertSentTo<T extends Notification>(notifiable: Notifiable, notificationClass: NotificationType<T>): void {
    if (!this.sent(notificationClass).some((entry) => entry.notifiable === notifiable)) {
      throw new Error(`Expected notification [${notificationClass.name}] to be sent to the given notifiable`)
    }
  }

  assertNotSent<T extends Notification>(notificationClass: NotificationType<T>): void {
    const count = this.sent(notificationClass).length
    if (count > 0) {
      throw new Error(`Expected notification [${notificationClass.name}] not to be sent, but it was sent ${count} times`)
    }
  }

  assertNothingSent(): void {
    if (this.notifications.length > 0) {
      const names = [...new Set(this.notifications.map((entry) => entry.notification.constructor.name))]
      throw new Error(`Expected no notifications to be sent, but sent: ${names.join(', ')}`)
    }
  }

  clear(): void {
    this.notifications = []
  }
}

export function fakeNotifications(): FakeNotifications {
  return new FakeNotifications()
}
