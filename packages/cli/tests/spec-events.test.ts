import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { generateEventsSpec } from '../src/spec-events'
import { createTempWorkspace, writeWorkspaceFiles, type TempWorkspace } from './helpers'

/** The event flow spec view (RFC 0044 §3), on its own fixture shaped like `examples/blog`'s. */
const FILES: Record<string, string> = {
  'package.json': '{}',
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
  'app/Listeners/NotifyFollowers.ts': `import { Listener } from '@guren/core'
import { PostCreated } from '../Events/PostCreated.js'

export class NotifyFollowers extends Listener {
  static override event = PostCreated
  async handle(): Promise<void> {}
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

describe('generateEventsSpec', () => {
  let workspace: TempWorkspace

  beforeAll(async () => {
    workspace = await createTempWorkspace('guren-cli-spec-events-')
    await writeWorkspaceFiles(workspace.dir, FILES)
  })

  afterAll(async () => {
    await workspace.cleanup()
  })

  it('should tabulate each event by what emits, broadcasts and listens to it, and each job or mail by its sender', async () => {
    const { content } = await generateEventsSpec(workspace.dir)

    expect(content).toContain('| `PostCreated` | `PostController.store` | — | `NotifyFollowers` |')
    expect(content).toContain('| `PostsChanged` | — | `PostController.store` | — |')
    expect(content).toContain('| `ProcessPost` | Job | `PostController.store` |')
    expect(content).toContain('| `WelcomeMail` | Mail | `ProcessPost` |')
    expect(content).toContain('n_PostController_store -.->|broadcast| n_PostsChanged')
    expect(content).toContain('n_ProcessPost --> n_WelcomeMail')
  })

  it('should give the same bytes on a second run, and none of the lines an edit above a call would move', async () => {
    const first = (await generateEventsSpec(workspace.dir)).content
    await writeFile(join(workspace.dir, 'app/Http/Controllers/PostController.ts'), `// a line added above every call\n${FILES['app/Http/Controllers/PostController.ts']}`, 'utf8')
    expect((await generateEventsSpec(workspace.dir)).content).toBe(first)
  })

  it('should keep two classes of one name apart in the flowchart', async () => {
    await writeWorkspaceFiles(workspace.dir, {
      'app/Mail/PostCreated.ts': "import { Mail } from '@guren/core'\n\nexport class PostCreated extends Mail {}\n",
    })
    const { content } = await generateEventsSpec(workspace.dir)
    expect(content).toContain('  n_PostCreated["PostCreated"]')
    expect(content).toContain('  n_PostCreated_2["PostCreated"]')
    expect(content).toContain('| `PostCreated` | Mail | — |')
  })

  it('should read no stale call from an emitted twin, no co-located spec, and keep a pipe out of the columns', async () => {
    await writeWorkspaceFiles(workspace.dir, {
      'app/Jobs/ProcessPost.js': "import { PostsChanged } from '../Events/PostsChanged.js'\n\nexport class ProcessPost {\n  async handle(events) {\n    await events.emit(new PostsChanged())\n  }\n}\n",
      'app/Jobs/Digest.spec.ts': "import { test } from 'bun:test'\n\ntest('digest', () => {})\n",
      'app/Services/Fanout.ts': "import type { EventManager } from '@guren/core'\nimport { PostCreated } from '../Events/PostCreated.js'\n\nexport class Fanout {\n  constructor(private readonly events: EventManager) {}\n\n  async 'create|update'(): Promise<void> {\n    await this.events.emit(new PostCreated())\n  }\n}\n",
    })
    const { content } = await generateEventsSpec(workspace.dir)
    expect(content).not.toContain('| `PostsChanged` | `ProcessPost`')
    expect(content).not.toContain('Digest.spec')
    expect(content).toContain('`Fanout.create\\|update`')
  })

  it('should list a call it cannot follow under Not read', async () => {
    await writeWorkspaceFiles(workspace.dir, {
      'app/Services/Relay.ts': "import type { EventManager } from '@guren/core'\n\nexport async function relay(events: EventManager, event: never): Promise<void> {\n  await events.emit(event)\n}\n",
    })
    expect((await generateEventsSpec(workspace.dir)).content).toContain('- emit in app/Services/Relay.ts')
  })
})
