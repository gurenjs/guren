// Runs inside the fixture (see bundle-app.ts). A minimal Guren app's `app.fetch()` against a
// bare Hono app with the same route, interleaved in one process so both see the same machine
// state. The ratio is informational: shared runners still move it, so nothing gates on it
// (request-speed.ts is the gate).
// Usage: bun --no-install request-ratio.ts; prints one JSON line.
import { createApp } from '@guren/core'
import { Hono } from 'hono'

const REQUESTS_PER_ROUND = 2_000
const ROUNDS = 15

const guren = createApp({ routes: (router) => { router.get('/', (c) => c.text('ok')) } })
await guren.boot()
const hono = new Hono()
hono.get('/', (c) => c.text('ok'))

const cases = {
  guren: () => guren.fetch(new Request('http://localhost/')),
  hono: () => hono.fetch(new Request('http://localhost/')),
}

async function round(run: () => Response | Promise<Response>): Promise<number> {
  const start = Bun.nanoseconds()
  for (let i = 0; i < REQUESTS_PER_ROUND; i++) {
    const response = await run()
    if (response.status !== 200) throw new Error(`expected 200, got ${response.status}`)
    await response.arrayBuffer()
  }
  return (Bun.nanoseconds() - start) / REQUESTS_PER_ROUND
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
}

await round(cases.guren)
await round(cases.hono)
const samples = { guren: [] as number[], hono: [] as number[] }
for (let i = 0; i < ROUNDS; i++) {
  samples.guren.push(await round(cases.guren))
  samples.hono.push(await round(cases.hono))
}

const gurenNs = median(samples.guren)
const honoNs = median(samples.hono)
console.log(JSON.stringify({ gurenNs, honoNs, ratio: gurenNs / honoNs }))
