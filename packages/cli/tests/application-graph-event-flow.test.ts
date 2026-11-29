import { describe, expect, test } from 'bun:test'

import { withoutEventFlow, type GurenApplicationGraph } from '../src/application-graph'
import { loadApplicationGraph } from '../src/application-graph-load'
import { createTempWorkspace, linkWorkspaceCore, writeWorkspaceFiles } from './helpers'

/** The event flow in the Application Graph (RFC 0044 §2), read from source alone. */
const FILES: Record<string, string> = {
  'bunfig.toml': '[install]\nauto = "disable"\n',
  'app/Events/PostCreated.ts': "import { Event } from '@guren/core'\n\nexport class PostCreated extends Event {}\n",
  'app/Events/PostsChanged.ts': "import { Event } from '@guren/core'\n\nexport class PostsChanged extends Event {\n  broadcastOn(): string[] {\n    return ['posts']\n  }\n}\n",
  'app/Jobs/ProcessPost.ts': `import { Job } from '@guren/core'
import { sendWelcomeMail } from '../Mail/WelcomeMail.js'

export class ProcessPost extends Job<void> {
  async handle(): Promise<void> {
    await sendWelcomeMail('ada@example.com')
  }
}
`,
  'app/Mail/WelcomeMail.ts': 'export async function sendWelcomeMail(to: string): Promise<void> {\n  void to\n}\n',
  'app/Notifications/PostPublished.ts': "import { Notification } from '@guren/core'\n\nexport class PostPublished extends Notification {\n  via(): string[] {\n    return ['mail']\n  }\n}\n",
  'app/Listeners/NotifyFollowers.ts': `import { Listener, type NotificationManager } from '@guren/core'
import { PostCreated } from '../Events/PostCreated.js'
import { PostPublished } from '../Notifications/PostPublished.js'

export class NotifyFollowers extends Listener {
  static override event = PostCreated

  constructor(private readonly notifications: NotificationManager) {
    super()
  }

  async handle(): Promise<void> {
    await this.notifications.sendNow({ routeNotificationFor: () => null }, new PostPublished())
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
}
`,
}

function related(graph: GurenApplicationGraph, relation: string): string[] {
  const label = (id: string) => graph.nodes.find((node) => node.id === id)?.label
  return graph.edges.filter((edge) => edge.relation === relation).map((edge) => `${label(edge.from)} -> ${label(edge.to)}`).sort()
}

async function graphOf(files: Record<string, string>): Promise<GurenApplicationGraph> {
  const workspace = await createTempWorkspace('guren-graph-event-flow-')
  try {
    await linkWorkspaceCore(workspace.dir)
    await writeWorkspaceFiles(workspace.dir, files)
    return await loadApplicationGraph({ cwd: workspace.dir, introspect: false })
  } finally { await workspace.cleanup() }
}

describe('the event flow in the application graph', () => {
  test('should draw each relation from the class member that causes it, naming the action and the form', async () => {
    const graph = await graphOf(FILES)
    expect(graph.schemaVersion).toBe(2)
    expect(related(graph, 'emits')).toEqual(['PostController -> PostCreated', 'PostController -> PostsChanged'])
    expect(related(graph, 'dispatches')).toEqual(['PostController -> ProcessPost'])
    expect(related(graph, 'sends')).toEqual(['NotifyFollowers -> PostPublished', 'ProcessPost -> WelcomeMail'])
    expect(related(graph, 'listensTo')).toEqual(['NotifyFollowers -> PostCreated'])
    const broadcast = graph.edges.find((edge) => edge.relation === 'emits' && edge.to.includes('PostsChanged'))
    expect(broadcast?.evidence.map((evidence) => evidence.source).sort()).toEqual(['controller:store', 'form:broadcast'])
    for (const section of ['event', 'listener', 'job', 'mail', 'notification', 'emits', 'listensTo', 'dispatches', 'sends']) {
      expect(graph.coverage[section]?.status).toBe('complete')
    }
  })

  test('should leave only the event flow partial for an emit it cannot follow, which a consumer of the rest does not judge', async () => {
    const base = await graphOf(FILES)
    const graph = await graphOf({
      ...FILES,
      'app/Http/Controllers/RelayController.ts': `import { Controller } from '@guren/core'
import type { PostCreated } from '../../Events/PostCreated.js'

export class RelayController extends Controller {
  relay = async (event: PostCreated) => {
    await this.make('events').emit(event)
    return this.json({ ok: true })
  }
}
`,
    })
    expect(graph.coverage.emits?.status).toBe('partial')
    expect(graph.unresolved).toEqual(expect.arrayContaining([expect.objectContaining({ relation: 'emits', reason: expect.stringContaining('emit call') })]))
    expect(Object.entries(graph.coverage).filter(([section, entry]) => !withoutEventFlow(section) && entry.status !== 'complete').map(([section]) => section)).toEqual(['emits'])
    const rest = (of: GurenApplicationGraph) => Object.entries(of.coverage).filter(([section]) => withoutEventFlow(section)).map(([section, entry]) => [section, entry.status])
    expect(rest(graph)).toEqual(rest(base))
  })

  test('should draw an edge from a default-exported controller, named from its file as the controller scan names it', async () => {
    const graph = await graphOf({
      ...FILES,
      'app/Http/Controllers/AnnounceController.ts': `import { Controller } from '@guren/core'
import { PostCreated } from '../../Events/PostCreated.js'

export default class extends Controller {
  async store() {
    await this.make('events').emit(new PostCreated())
    return this.json({ ok: true })
  }
}
`,
    })
    expect(related(graph, 'emits')).toContain('AnnounceController -> PostCreated')
  })

  test('should read an unread emit in an app with no event-flow class of its own', async () => {
    const graph = await graphOf({
      'bunfig.toml': FILES['bunfig.toml']!,
      'app/Http/Controllers/RelayController.ts': `import { Controller, type Event } from '@guren/core'

export class RelayController extends Controller {
  relay = async (event: Event) => {
    await this.make('events').emit(event)
    return this.json({ ok: true })
  }
}
`,
    })
    expect(graph.coverage.emits?.status).toBe('partial')
  })

  test('should mark a section partial for a class file that does not parse', async () => {
    const graph = await graphOf({ ...FILES, 'app/Events/Broken.ts': 'export class {' })
    expect(graph.coverage.event?.reasons.map((reason) => reason.code)).toContain('unparsed')
  })

  test('should keep one node for a source beside its emitted twin, and say the section is partial', async () => {
    const graph = await graphOf({ ...FILES, 'app/Jobs/ProcessPost.js': 'export class ProcessPost {}\n' })
    expect(graph.nodes.filter((node) => node.kind === 'job').map((node) => node.file)).toEqual(['app/Jobs/ProcessPost.ts'])
    expect(related(graph, 'dispatches')).toEqual(['PostController -> ProcessPost'])
    expect(graph.coverage.job?.reasons.map((reason) => reason.code)).toEqual(['source-twin'])
  })
})
