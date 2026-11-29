import { beforeAll, describe, expect, it } from 'vitest'
import { Controller, Event, EventServiceProvider, Job, Notification, createApp, mail, type Notifiable, type Router } from '@guren/core'
import { TestApp } from './test-app'

/**
 * The `fake*()` methods of `TestApp` against a real application (RFC 0044 §4): each
 * side effect is caused inside a request, through the binding the method replaced.
 */
const handled: string[] = []

class PostCreated extends Event {
  static override eventName = 'PostCreated'

  constructor(public readonly title: string) {
    super()
  }
}

class PostsChanged extends Event {
  static override eventName = 'posts.changed'

  broadcastOn(): string[] {
    return ['posts', 'admin']
  }

  broadcastWith(): Record<string, unknown> {
    return { count: 3 }
  }
}

class PingJob extends Job<{ id: number }> {
  static override jobName = 'SideEffectFakesPingJob'

  async handle(): Promise<void> {
    handled.push('job')
  }
}

class Welcome extends Notification {
  via(): string[] {
    return ['mail', 'database']
  }
}

class Muted extends Notification {
  via(): string[] {
    return ['mail']
  }

  override shouldSend(): boolean {
    return false
  }
}

class QueuedWelcome extends Notification {
  static override shouldQueue = true

  via(): string[] {
    return ['mail']
  }
}

class QueuedMuted extends Notification {
  static override shouldQueue = true

  via(): string[] {
    return ['mail']
  }

  override shouldSend(): boolean {
    return false
  }
}

class Unrouted extends Event {
  static override eventName = 'unrouted'

  broadcastOn(): string[] {
    return []
  }
}

const user: Notifiable = { routeNotificationFor: () => 'user@example.com' }

class EffectsController extends Controller {
  async emit() {
    await this.make('events').emit(new PostCreated('Hello'))
    return this.json({ ok: true })
  }

  async dispatch() {
    await PingJob.dispatch({ id: 1 })
    await PingJob.dispatchAfter(5000, { id: 2 })
    return this.json({ ok: true })
  }

  async mail() {
    await mail(this.make('mail')).to('jane@example.com').subject('Hi').text('Body').send()
    return this.json({ ok: true })
  }

  async notify() {
    const notifications = this.make('notifications')
    await notifications.send(user, new Welcome())
    await notifications.send(user, new Muted())
    await notifications.send(user, new QueuedWelcome())
    await notifications.send(user, new QueuedMuted())
    return this.json({ ok: true })
  }

  async broadcast() {
    await this.make('broadcast').broadcastEvent(new PostsChanged())
    await this.make('broadcast').broadcastEvent(new Unrouted())
    await this.make('broadcast').broadcast('posts', 'posts.raw', { id: 1 })
    await this.make('broadcast').toChannel('orders').broadcast('orders.shipped', { id: 7 })
    return this.json({ ok: true })
  }
}

function routes(router: Router): void {
  router.get('/emit', [EffectsController, 'emit'])
  router.get('/dispatch', [EffectsController, 'dispatch'])
  router.get('/mail', [EffectsController, 'mail'])
  router.get('/notify', [EffectsController, 'notify'])
  router.get('/broadcast', [EffectsController, 'broadcast'])
}

let app: TestApp
let application: ReturnType<typeof createApp>

beforeAll(async () => {
  application = createApp({ routes, providers: [EventServiceProvider] })
  app = await TestApp.fromApp(application)
})

describe('TestApp side-effect fakes', () => {
  it('should record an emitted event, run no listener, and restore the binding when disposed', async () => {
    const real = application.container.make('events')
    real.on(PostCreated, () => {
      handled.push('listener')
    })
    {
      using events = app.fakeEvents()
      await app.get('/emit').assertOk()

      events.assertDispatched(PostCreated, (event) => event.title === 'Hello')
      events.assertDispatchedTimes(PostCreated, 1)
      expect(handled).not.toContain('listener')
    }
    expect(application.container.make('events')).toBe(real)
    await app.get('/emit').assertOk()
    expect(handled).toContain('listener')
  })

  it('should record a dispatched job and a delayed one when they are pushed', async () => {
    using queue = app.fakeQueue()
    await app.get('/dispatch').assertOk()

    queue.assertPushedTimes(PingJob, 2)
    queue.assertPushedWithDelay(PingJob, 5000)
  })

  it('should record a sent mail instead of delivering it', async () => {
    using sent = app.fakeMail()
    await app.get('/mail').assertOk()

    sent.assertSentTo('jane@example.com')
    sent.assertSentWithSubject('Hi')
  })

  it('should record notifications, honouring shouldSend and noting which are queued', async () => {
    using notifications = app.fakeNotifications()
    await app.get('/notify').assertOk()

    notifications.assertSentTo(user, Welcome)
    notifications.assertSent(Welcome, (entry) => entry.channels.join() === 'mail,database' && !entry.queued)
    notifications.assertNotSent(Muted)
    notifications.assertSent(QueuedWelcome, (entry) => entry.queued)
    // Queued without asking, as the real manager does: its worker asks shouldSend() at delivery.
    notifications.assertSent(QueuedMuted, (entry) => entry.queued)
  })

  it('should refuse a second fake of one service until the first is disposed', () => {
    {
      using _first = app.fakeEvents()
      expect(() => app.fakeEvents()).toThrow(/fakeEvents\(\) is already bound/)
    }
    using second = app.fakeEvents()
    second.assertNothingDispatched()
  })

  it('should record a broadcast event under the name and channels a client subscribes to', async () => {
    using broadcasts = app.fakeBroadcasts()
    await app.get('/broadcast').assertOk()

    broadcasts.assertBroadcastTimes(PostsChanged, 1)
    broadcasts.assertBroadcastOn('admin', PostsChanged)
    broadcasts.assertBroadcast('posts.changed', (entry) => (entry.data as { count: number }).count === 3)
    broadcasts.assertBroadcastOn('posts', 'posts.raw')
    broadcasts.assertBroadcastOn('orders', 'orders.shipped')
    broadcasts.assertNotBroadcast(Unrouted)
    expect(broadcasts.all()).toHaveLength(3)
  })

  it('should refuse a TestApp with no application container', () => {
    const bare = TestApp.fromFetch(() => new Response('ok'))
    expect(() => bare.fakeEvents()).toThrow(/fakeEvents\(\) needs TestApp\.fromApp/)
  })
})
