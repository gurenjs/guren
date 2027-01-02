// Runs inside a fixture (see fixture.ts), once per process: a second process compiles and lays out
// the same code anew, which moves the times more than any round inside one process does.
// Prints one JSON line with the median nanoseconds per request of each case.
import { bootGurenApp, cases } from './request-app.ts'

const REQUESTS_PER_ROUND = 2_000
const WARMUP_ROUNDS = 5
const ROUNDS = 15

const app = await bootGurenApp()

async function round(request: () => Request): Promise<number> {
  const start = Bun.nanoseconds()
  for (let i = 0; i < REQUESTS_PER_ROUND; i++) {
    const response = await app.fetch(request())
    if (response.status !== 200) throw new Error(`expected 200, got ${response.status}: ${await response.text()}`)
    await response.arrayBuffer()
  }
  return (Bun.nanoseconds() - start) / REQUESTS_PER_ROUND
}

const samples = Object.keys(cases).map((name) => ({ name: name as keyof typeof cases, times: [] as number[] }))
for (let i = 0; i < WARMUP_ROUNDS + ROUNDS; i++) {
  for (const { name, times } of samples) {
    const time = await round(cases[name])
    if (i >= WARMUP_ROUNDS) times.push(time)
  }
}
console.log(JSON.stringify(Object.fromEntries(samples.map(({ name, times }) => {
  times.sort((a, b) => a - b)
  return [name, Math.round(times[Math.floor(times.length / 2)]!)]
}))))
