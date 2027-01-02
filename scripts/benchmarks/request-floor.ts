// How close Guren's request time is to Hono doing the same work, and what the gap is made of
// (contributing/canary-triage-rules.md, "How much is left to gain"). Reports only; request-speed.ts is the gate.
//   request-floor.ts [--processes <n>]
// Needs `bun run build` in this checkout.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { makeFixture } from './perf-baseline/fixture.ts'

const ROOT = resolve(import.meta.dir, '../..')
const FLOOR = 'same work on Hono'

type Sample = Record<string, Record<string, number>>

function sample(fixture: string): Sample {
  const result = Bun.spawnSync({
    cmd: [process.execPath, '--no-install', 'request-floor-sample.ts'],
    cwd: fixture,
    env: { ...process.env, NODE_ENV: 'production', APP_KEY: `base64:${Buffer.alloc(32, 7).toString('base64')}`, GUREN_DEV_BANNER: '0' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (result.exitCode !== 0) throw new Error(`request-floor-sample.ts exited ${result.exitCode}\n${result.stderr.toString()}`)
  return JSON.parse(result.stdout.toString().trim().split('\n').at(-1)!) as Sample
}

function median(values: readonly number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!
}

const signed = (ns: number) => `${ns > 0 ? '+' : ''}${ns}`

/** Differences are taken inside each process, whose steps saw the same machine, and then their median. */
function report(samples: readonly Sample[]): string {
  const lines: string[] = []
  for (const [name, first] of Object.entries(samples[0]!)) {
    lines.push(`### \`${name}\``, '', '| | Time (ns) | Over the row above | Over the floor | Range |', '|---|---:|---:|---:|---:|')
    const steps = Object.keys(first)
    steps.forEach((step, index) => {
      const times = samples.map((entry) => entry[name]![step]!)
      const over = (other: string) => signed(median(samples.map((entry) => entry[name]![step]! - entry[name]![other]!)))
      const above = index === 0 ? '' : over(steps[index - 1]!)
      const floor = index <= steps.indexOf(FLOOR) ? '' : over(FLOOR)
      lines.push(`| ${step} | ${median(times)} | ${above} | ${floor} | ${Math.min(...times)}-${Math.max(...times)} |`)
    })
    lines.push('')
  }
  return lines.join('\n')
}

const { values } = parseArgs({ options: { processes: { type: 'string', default: '20' } } })
const processes = Number(values.processes)
if (!Number.isInteger(processes) || processes < 1) {
  console.error('usage: request-floor.ts [--processes <n>]')
  process.exitCode = 2
} else {
  const scratch = mkdtempSync(join(tmpdir(), 'guren-request-floor-'))
  try {
    makeFixture(scratch, ROOT)
    const samples = Array.from({ length: processes }, () => sample(scratch))
    console.log(`## Request floor\n\nMedians of ${processes} processes. Bun ${Bun.version}. The floor is "${FLOOR}".\n\n${report(samples)}`)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
