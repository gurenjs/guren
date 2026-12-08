import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { Hono } from 'hono'
import { createBroadcastManager, type BroadcastManager } from '../../src/broadcasting'
import { MemoryDriver } from '../../src/broadcasting/drivers'
import { markSender } from '../../src/broadcasting/sender-envelope'

function createManager(driver: MemoryDriver): BroadcastManager {
  return createBroadcastManager({ default: 'memory', drivers: { memory: () => driver } })
}

async function openStream(manager: BroadcastManager, channel: string) {
  const app = new Hono()
  app.get('/events', manager.sseMiddleware({ pingInterval: 60000 }) as never)
  const known = new Set(manager.getClients().map((client) => client.id))
  const response = await app.request('/events')
  const reader = response.body!.getReader()
  const client = manager.getClients().find((entry) => !known.has(entry.id))!
  manager.subscribeClient(client.id, channel)
  return reader
}

/** The stream's event frames, `connected` aside, once `count` have arrived. */
async function readFrames(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  count: number,
  timeoutMs = 5000,
): Promise<string[]> {
  const decoder = new TextDecoder()
  let text = ''
  const deadline = Date.now() + timeoutMs
  const frames = () =>
    text.split('\n\n').filter((frame) => frame.startsWith('event: ') && !frame.startsWith('event: connected'))
  while (frames().length < count && Date.now() < deadline) {
    const result = await Promise.race([
      reader.read(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), deadline - Date.now())),
    ])
    if (result === null || result.done) break
    text += decoder.decode(result.value, { stream: true })
  }
  return frames()
}

describe('broadcast frames shared across subscribers', () => {
  const readers: ReadableStreamDefaultReader<Uint8Array>[] = []

  afterEach(async () => {
    for (const reader of readers.splice(0)) await reader.cancel().catch(() => {})
  })

  test('serializes one event once for every stream on the channel', async () => {
    const driver = new MemoryDriver()
    const manager = createManager(driver)
    for (let i = 0; i < 3; i++) readers.push(await openStream(manager, 'orders'))

    const stringify = spyOn(JSON, 'stringify')
    try {
      await driver.publish('orders', 'OrderUpdated', { orderId: 1, lines: [1, 2] })
      expect(stringify).toHaveBeenCalledTimes(1)
    } finally {
      stringify.mockRestore()
    }

    const received = await Promise.all(readers.map((reader) => readFrames(reader, 1)))
    for (const frames of received) {
      expect(frames).toEqual(['event: OrderUpdated\ndata: {"orderId":1,"lines":[1,2]}'])
    }
  })

  test('sends a payload object published again after a change as it is now', async () => {
    const driver = new MemoryDriver()
    const manager = createManager(driver)
    readers.push(await openStream(manager, 'counter'), await openStream(manager, 'counter'))

    const state = { count: 1 }
    await driver.publish('counter', 'Counted', state)
    state.count = 2
    await driver.publish('counter', 'Counted', state)

    const received = await Promise.all(readers.map((reader) => readFrames(reader, 2)))
    for (const frames of received) {
      expect(frames).toEqual(['event: Counted\ndata: {"count":1}', 'event: Counted\ndata: {"count":2}'])
    }
  })

  test('strips the sender mark from the shared frame', async () => {
    const driver = new MemoryDriver()
    const manager = createManager(driver)
    readers.push(await openStream(manager, 'private-orders.1'), await openStream(manager, 'private-orders.1'))

    const marked = markSender({ orderId: 3 }, { socketId: `s_${'b'.repeat(32)}`, userId: 9 })
    await driver.publish('private-orders.1', 'OrderUpdated', marked)

    const received = await Promise.all(readers.map((reader) => readFrames(reader, 1)))
    for (const frames of received) {
      expect(frames).toEqual(['event: OrderUpdated\ndata: {"orderId":3}'])
    }
  })

  test('still calls a send() the application replaced', async () => {
    const driver = new MemoryDriver()
    const manager = createManager(driver)
    readers.push(await openStream(manager, 'orders'))
    const client = manager.getClients()[0]!
    const calls: Array<[string, unknown]> = []
    client.send = (event, data) => {
      calls.push([event, data])
    }

    await driver.publish('orders', 'OrderUpdated', { orderId: 4 })

    expect(calls).toEqual([['OrderUpdated', { orderId: 4 }]])
  })
})
