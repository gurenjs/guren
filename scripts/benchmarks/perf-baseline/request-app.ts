// The small app and the three requests that request-sample.ts and request-floor-sample.ts time.
// The base commit of request-speed.ts runs this file too, so it may use only API that both sides have.
import { Controller, createApp } from '@guren/core'

export const itemInput = {
  safeParse(data: unknown) {
    const { name } = data as { name?: unknown }
    return typeof name === 'string'
      ? { success: true as const, data: { name } }
      : { success: false as const, error: { issues: [{ path: ['name'], message: 'name must be a string' }] } }
  },
}

export class ItemController extends Controller {
  show() {
    return this.json({ id: this.request.param('id'), name: 'item', tags: ['a', 'b'] })
  }

  async store() {
    return this.json(await this.validateBody(itemInput))
  }
}

export async function bootGurenApp() {
  const app = createApp({
    routes: (router) => {
      router.get('/', (c) => c.text('ok'))
      router.get('/items/:id', [ItemController, 'show'])
      router.post('/items', [ItemController, 'store'])
    },
  })
  await app.boot()
  return app
}

export const cases = {
  text: () => new Request('http://localhost/'),
  controller: () => new Request('http://localhost/items/42'),
  validatedPost: () => new Request('http://localhost/items', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"name":"item"}',
  }),
}
