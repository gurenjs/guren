import { beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import type { EventFlow, EventFlowSite } from '../src/event-flow'
import type { PlanAppDetail } from '../src/plan/app-detail'
import { loadPlanAppState } from '../src/plan/app-state'
import { createTempRoot, linkWorkspaceCore, writeWorkspaceFiles } from './helpers'

/**
 * The event-flow reader (RFC 0044 §1) through `loadPlanAppState({ detail: true })`, the path
 * every consumer reads it by, on an application shaped like `examples/blog`'s.
 */
const APP_FILES: Record<string, string> = {
  'bunfig.toml': '[install]\nauto = "disable"\n',
  'src/app.ts': "import { createApp } from '@guren/core'\nimport { registerWebRoutes } from '../routes/web.js'\n\nexport default createApp({ routes: registerWebRoutes })\n",
  'routes/web.ts': "import type { Router } from '@guren/core'\n\nexport function registerWebRoutes(router: Router): void {\n  void router\n}\n",
  'app/Events/PostCreated.ts': "import { Event } from '@guren/core'\n\nexport class PostCreated extends Event {}\n",
  'app/Events/PostsChanged.ts': "import { Event } from '@guren/core'\n\nexport class PostsChanged extends Event {\n  broadcastOn(): string[] {\n    return ['posts']\n  }\n}\n",
  'app/Events/UserLoggedIn.ts': "import { Event } from '@guren/core'\n\nexport class UserLoggedIn extends Event {}\n",
  'app/Jobs/ProcessPost.ts': `import { Job, type EventManager } from '@guren/core'
import { PostCreated } from '../Events/PostCreated.js'
import { sendWelcomeMail } from '../Mail/WelcomeMail.js'

export class ProcessPost extends Job<void> {
  constructor(private readonly events: EventManager) {
    super()
  }

  async handle(): Promise<void> {
    await this.events.emit(new PostCreated())
    await sendWelcomeMail('ada@example.com')
  }
}
`,
  'app/Mail/WelcomeMail.ts': 'export async function sendWelcomeMail(to: string): Promise<void> {\n  void to\n}\n',
  'app/Notifications/PostPublished.ts': "import { Notification } from '@guren/core'\n\nexport class PostPublished extends Notification {\n  via(): string[] {\n    return ['mail']\n  }\n}\n",
  'app/Listeners/NotifyFollowers.ts': `import { Listener, type NotificationManager } from '@guren/core'
import { PostCreated } from '../Events/PostCreated.js'
import { PostPublished } from '../Notifications/PostPublished.js'

export class NotifyFollowers extends Listener<PostCreated> {
  static override event = PostCreated

  constructor(private readonly notifications: NotificationManager) {
    super()
  }

  async handle(): Promise<void> {
    await this.notifications.sendNow({ routeNotificationFor: () => null }, new PostPublished())
  }
}
`,
  'app/Listeners/LogLogin.ts': "import { Listener } from '@guren/core'\n\nexport class LogLogin extends Listener {\n  async handle(): Promise<void> {}\n}\n",
  'app/Providers/EventServiceProvider.ts': `import { ServiceProvider, type EventManager } from '@guren/core'
import { UserLoggedIn } from '../Events/UserLoggedIn.js'
import { LogLogin } from '../Listeners/LogLogin.js'

export class EventServiceProvider extends ServiceProvider {
  boot(): void {
    const events = this.container.make<EventManager>('events')
    events.on(UserLoggedIn, async (event) => {
      await new LogLogin().handle(event)
    })
  }
}
`,
  'app/Services/Relay.ts': `import type { EventManager } from '@guren/core'
import { PostCreated } from '../Events/PostCreated.js'

export async function relay(events: EventManager, socket: { emit(name: string, data: unknown): void }, fresh: boolean, old: PostCreated): Promise<void> {
  await events.emit(fresh ? new PostCreated() : old)
  socket.emit('post.created', { id: 1 })
}
`,
  'app/Providers/RelayProvider.ts': `import type { EventManager } from '@guren/core'
import { LogLogin } from '../Listeners/LogLogin.js'

export function relayLogins(events: EventManager, eventClass: never): void {
  events.on(eventClass, async (event) => {
    await new LogLogin().handle(event)
  })
}
`,
  'app/Http/Controllers/AnnounceController.ts': `import { Controller } from '@guren/core'
import { PostCreated } from '../../Events/PostCreated.js'

export default class extends Controller {
  async store() {
    await this.make('events').emit(new PostCreated())
    return this.json({ ok: true })
  }
}
`,
  'app/Http/Controllers/PostController.ts': `import { Controller, type BroadcastManager } from '@guren/core'
import { PostCreated } from '../../Events/PostCreated.js'
import { PostsChanged } from '../../Events/PostsChanged.js'
import { ProcessPost } from '../../Jobs/ProcessPost.js'

export class PostController extends Controller {
  async store() {
    await this.make('events').emit(new PostCreated())
    await ProcessPost.dispatch(undefined)
    await this.make<BroadcastManager>('broadcast').broadcastEvent(new PostsChanged())
    return this.json({ ok: true })
  }

  relay = async (event: PostCreated) => {
    await this.make('events').emit(event)
    return this.json({ ok: true })
  }
}
`,
}

const ROOT_PREFIX = 'guren-event-flow-'
let flow: EventFlow
let detail: PlanAppDetail

beforeAll(async () => {
  const dir = join(await createTempRoot(ROOT_PREFIX), 'app')
  await writeWorkspaceFiles(dir, APP_FILES)
  await linkWorkspaceCore(dir)
  detail = (await loadPlanAppState(dir, { detail: true })).detail!
  const read = detail.eventFlow
  if (!read || 'unreadable' in read) throw new Error(`event flow unread: ${JSON.stringify(read)}`)
  flow = read
})

const sitesOf = (className: string): EventFlowSite[] => flow.sites.filter((site) => site.target.className === className)
const brief = (site: EventFlowSite) => ({ form: site.form, owner: site.owner })

describe('the event-flow reader', () => {
  test('should name the controller action that emits an event, and the job that emits it too', () => {
    expect(sitesOf('PostCreated').map(brief)).toEqual(expect.arrayContaining([
      { form: 'emit', owner: { kind: 'controller', file: 'app/Http/Controllers/PostController.ts', className: 'PostController', member: 'store' } },
      { form: 'emit', owner: { kind: 'job', file: 'app/Jobs/ProcessPost.ts', className: 'ProcessPost', member: 'handle' } },
    ]))
  })

  test('should read a job dispatched from an action and a function mail sent from a job', () => {
    expect(sitesOf('ProcessPost').map(brief)).toEqual([
      { form: 'dispatch', owner: { kind: 'controller', file: 'app/Http/Controllers/PostController.ts', className: 'PostController', member: 'store' } },
    ])
    expect(flow.sites.filter((site) => site.target.kind === 'mail').map(brief)).toEqual([
      { form: 'send', owner: { kind: 'job', file: 'app/Jobs/ProcessPost.ts', className: 'ProcessPost', member: 'handle' } },
    ])
  })

  test('should keep a broadcast apart from an emit and out of the uses wired reads', () => {
    expect(sitesOf('PostsChanged').map(brief)).toEqual([
      { form: 'broadcast', owner: { kind: 'controller', file: 'app/Http/Controllers/PostController.ts', className: 'PostController', member: 'store' } },
    ])
    const event = (Array.isArray(detail.sideEffects.event) ? detail.sideEffects.event : []).find((entry) => entry.className === 'PostsChanged')
    expect(event?.usedIn).toEqual([])
  })

  test('should pair a listener with the event its static event names', () => {
    expect(flow.listens).toEqual(expect.arrayContaining([
      expect.objectContaining({ listener: expect.objectContaining({ className: 'NotifyFollowers' }), event: expect.objectContaining({ className: 'PostCreated' }), via: 'declared' }),
    ]))
  })

  test('should pair a listener an inline on() handler runs with the event it registers for', () => {
    expect(flow.listens).toEqual(expect.arrayContaining([
      expect.objectContaining({ listener: expect.objectContaining({ className: 'LogLogin' }), event: expect.objectContaining({ className: 'UserLoggedIn' }), via: 'registered', file: 'app/Providers/EventServiceProvider.ts' }),
    ]))
    const registration = sitesOf('LogLogin').find((site) => site.form === 'listen' && site.file === 'app/Providers/EventServiceProvider.ts')
    expect(registration?.owner).toEqual({ kind: 'other', file: 'app/Providers/EventServiceProvider.ts', className: 'EventServiceProvider', member: 'boot' })
  })

  test('should name a listener as the owner of what its handle() sends', () => {
    expect(sitesOf('PostPublished').map(brief)).toEqual([
      { form: 'send', owner: { kind: 'listener', file: 'app/Listeners/NotifyFollowers.ts', className: 'NotifyFollowers', member: 'handle' } },
    ])
  })

  test('should list an emit whose subject it cannot follow, a conditional included, and no call of another shape', () => {
    expect(flow.unread).toHaveLength(3)
    expect(flow.unread).toEqual(expect.arrayContaining([
      expect.objectContaining({ form: 'emit', owner: { kind: 'other', file: 'app/Services/Relay.ts' } }),
      expect.objectContaining({ form: 'emit', owner: { kind: 'controller', file: 'app/Http/Controllers/PostController.ts', className: 'PostController', member: 'relay' } }),
    ]))
  })

  test('should list an on() handler that runs an app listener for an event it cannot name', () => {
    expect(flow.unread).toEqual(expect.arrayContaining([
      expect.objectContaining({ form: 'listen', owner: { kind: 'other', file: 'app/Providers/RelayProvider.ts' } }),
    ]))
  })

  test('should name a default-exported controller from its file, as the controller scan does', () => {
    expect(sitesOf('PostCreated').map(brief)).toEqual(expect.arrayContaining([
      { form: 'emit', owner: { kind: 'controller', file: 'app/Http/Controllers/AnnounceController.ts', className: 'AnnounceController', member: 'store' } },
    ]))
  })
})
