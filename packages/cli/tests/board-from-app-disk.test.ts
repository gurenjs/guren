import { beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import { judgeBoardArrows } from '../src/board/arrows'
import { seedBoardFromApp, type SeededBoard } from '../src/board/from-app'
import { loadPlanAppState } from '../src/plan/app-state'
import { createTempRoot, linkWorkspaceCore, writeWorkspaceFiles } from './helpers'

/**
 * `board:new --from-app` (RFC 0044 §3) on files on disk, read back through `board:status`'s own
 * reading: every arrow the seed draws must be one the arrow judgement finds in the code.
 */
const APP_FILES: Record<string, string> = {
  'bunfig.toml': '[install]\nauto = "disable"\n',
  'src/app.ts': "import { createApp } from '@guren/core'\nimport { registerWebRoutes } from '../routes/web.js'\n\nexport default createApp({ routes: registerWebRoutes })\n",
  'routes/web.ts': "import type { Router } from '@guren/core'\n\nexport function registerWebRoutes(router: Router): void {\n  void router\n}\n",
  'app/Events/OrderPlaced.ts': "import { Event } from '@guren/core'\n\nexport class OrderPlaced extends Event {}\n",
  'app/Notifications/OrderReceipt.ts': "import { Notification } from '@guren/core'\n\nexport class OrderReceipt extends Notification {\n  via(): string[] {\n    return ['mail']\n  }\n}\n",
  'app/Jobs/ShipOrder.ts': "import { Job } from '@guren/core'\n\nexport class ShipOrder extends Job<void> {\n  async handle(): Promise<void> {}\n}\n",
  'app/Listeners/SendReceipt.ts': `import { Listener, type NotificationManager } from '@guren/core'
import { OrderPlaced } from '../Events/OrderPlaced.js'
import { OrderReceipt } from '../Notifications/OrderReceipt.js'

export class SendReceipt extends Listener<OrderPlaced> {
  static override event = OrderPlaced

  constructor(private readonly notifications: NotificationManager) {
    super()
  }

  async handle(): Promise<void> {
    await this.notifications.sendNow({ routeNotificationFor: () => null }, new OrderReceipt())
  }
}
`,
  'app/Http/Controllers/OrderController.ts': `import { Controller } from '@guren/core'
import { OrderPlaced } from '../../Events/OrderPlaced.js'
import { ShipOrder } from '../../Jobs/ShipOrder.js'

export class OrderController extends Controller {
  async store() {
    await this.make('events').emit(new OrderPlaced())
    await ShipOrder.dispatch(undefined)
    return this.json({ ok: true })
  }
}
`,
}

let dir: string
let seeded: SeededBoard

beforeAll(async () => {
  dir = join(await createTempRoot('guren-board-from-app-'), 'app')
  await writeWorkspaceFiles(dir, APP_FILES)
  await linkWorkspaceCore(dir)
  seeded = await seedBoardFromApp(dir, { title: 'Orders', locale: 'en' })
})

describe('seedBoardFromApp', () => {
  test('should seed a note per element and an arrow per pair from the source', () => {
    expect(seeded.board.notes.map((note) => `${note.kind} ${note.id}`).sort()).toEqual([
      'command order_controller_store',
      'command ship_order',
      'event order_placed',
      'external order_receipt',
      'reaction send_receipt',
    ])
    expect(seeded.board.arrows.map(({ from, to, kind }) => `${from}${kind === 'async' ? ' ~> ' : ' -> '}${to}`).sort()).toEqual([
      'order_controller_store -> order_placed',
      'order_controller_store ~> ship_order',
      'order_placed -> send_receipt',
      'send_receipt -> order_receipt',
    ])
    expect(seeded.unread).toEqual([])
  })

  test('should draw only arrows board:status reads as present', async () => {
    const app = await loadPlanAppState(dir, { detail: true })
    expect(judgeBoardArrows(seeded.board.arrows, seeded.board.notes, app).map((arrow) => `${arrow.from}>${arrow.to} ${arrow.state}`).sort()).toEqual([
      'order_controller_store>order_placed present',
      'order_controller_store>ship_order present',
      'order_placed>send_receipt present',
      'send_receipt>order_receipt present',
    ])
  })

  test('should refuse an event the code lacks as a CLI error', async () => {
    await expect(seedBoardFromApp(dir, { title: 'Orders', locale: 'en', event: 'Nothing' })).rejects.toThrow('No event named Nothing was found in the code.')
  })
})
