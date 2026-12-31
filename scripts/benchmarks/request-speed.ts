// Fails when a request through Guren got slower than at another commit, by building that commit and
// timing both on this machine in turn (contributing/canary-triage-rules.md).
//   request-speed.ts --base <commit> [--summary <file>] [--allow-slowdown]
// Times from two CI runs are not comparable: for one commit, the nightly's Guren/Hono ratio ran from
// 5.61 to 7.20.
// Needs `bun run build` in this checkout, and the base commit fetched.
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { makeFixture } from './perf-baseline/fixture.ts'
import { PAIRS, PAIRS_OVER_LIMIT, SLOWDOWN_LIMIT, judge, type CaseVerdict, type Pair, type Sample } from './request-speed-verdict.ts'

const ROOT = resolve(import.meta.dir, '../..')

function run(cmd: string[], cwd: string, env: Record<string, string> = {}): string {
  const result = Bun.spawnSync({ cmd, cwd, env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0) {
    throw new Error(`${cmd.join(' ')} (in ${cwd}) exited ${result.exitCode}\n${result.stdout.toString()}${result.stderr.toString()}`)
  }
  return result.stdout.toString()
}

/** Equal digests mean the two sides would run the same bytes, so there is nothing to time. */
function digest(fixture: string): string {
  const modules = join(fixture, 'node_modules')
  const hash = createHash('sha256')
  const files = readdirSync(modules, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
  for (const file of files) {
    const content = readFileSync(file)
    hash.update(`${file.slice(modules.length)}\0${content.length}\0`).update(content)
  }
  return hash.digest('hex')
}

function sample(fixture: string): Sample {
  const output = run([process.execPath, '--no-install', 'request-sample.ts'], fixture, {
    NODE_ENV: 'production',
    APP_KEY: `base64:${Buffer.alloc(32, 7).toString('base64')}`,
    GUREN_DEV_BANNER: '0',
  })
  return JSON.parse(output.trim().split('\n').at(-1)!) as Sample
}

function measurePairs(base: string, head: string): Pair[] {
  return Array.from({ length: PAIRS }, (_, index) => {
    // The order alternates, so a drift within a pair favours neither side.
    if (index % 2 === 0) {
      const first = sample(base)
      return { base: first, head: sample(head) }
    }
    const first = sample(head)
    return { base: sample(base), head: first }
  })
}

function report(verdicts: readonly CaseVerdict[], allowSlowdown: boolean): { lines: string[]; failed: boolean } {
  const percent = (ratio: number) => `${ratio >= 1 ? '+' : ''}${((ratio - 1) * 100).toFixed(1)}%`
  const lines = ['| Case | Before (ns) | After (ns) | Change | Pairs over the limit | |', '|---|---:|---:|---:|---:|---|']
  for (const { name, baseNs, headNs, ratio, pairsOverLimit, slower } of verdicts) {
    const mark = slower ? (allowSlowdown ? 'accepted' : 'slower') : ''
    lines.push(`| \`${name}\` | ${baseNs} | ${headNs} | ${percent(ratio)} | ${pairsOverLimit}/${PAIRS} | ${mark} |`)
  }
  const rule = `more than ${SLOWDOWN_LIMIT * 100}% slower in at least ${PAIRS_OVER_LIMIT} of ${PAIRS} pairs`
  const slower = verdicts.filter((verdict) => verdict.slower).map((verdict) => verdict.name)
  if (slower.length === 0) return { lines: [...lines, '', `No case was ${rule}.`], failed: false }
  if (allowSlowdown) return { lines: [...lines, '', `Accepted by \`--allow-slowdown\`: ${slower.join(', ')}.`], failed: false }
  return {
    lines: [...lines, '', `Was ${rule}: ${slower.join(', ')}.`, 'What to do next: contributing/canary-triage-rules.md, "Request Speed".'],
    failed: true,
  }
}

function compareWith(revision: string, summary: string | undefined, allowSlowdown: boolean): number {
  const commit = run(['git', 'rev-parse', '--verify', '--end-of-options', `${revision}^{commit}`], ROOT).trim()
  const lines = ['## Request speed', '', `Before: \`${commit.slice(0, 9)}\`. After: this checkout. Bun ${Bun.version} for both.`, '']
  const scratch = mkdtempSync(join(tmpdir(), 'guren-request-speed-'))
  const checkout = join(scratch, 'checkout')
  let failed = false
  try {
    run(['git', 'worktree', 'add', '--detach', checkout, commit], ROOT)
    run([process.execPath, 'install', '--frozen-lockfile'], checkout)
    run([process.execPath, 'run', 'build', 'server', 'orm', 'core'], checkout)
    const base = join(scratch, 'base')
    const head = join(scratch, 'head')
    makeFixture(base, checkout)
    makeFixture(head, ROOT)
    if (digest(base) === digest(head)) {
      lines.push('The built packages and their dependencies are the same bytes on both sides, so nothing was timed.')
    } else {
      const pairs = measurePairs(base, head)
      // The spread between pairs is this runner's noise, which the table does not show.
      console.log(`pairs (ns): ${JSON.stringify(pairs)}`)
      const result = report(judge(pairs), allowSlowdown)
      lines.push(...result.lines)
      failed = result.failed
    }
  } finally {
    Bun.spawnSync({ cmd: ['git', 'worktree', 'remove', '--force', checkout], cwd: ROOT })
    rmSync(scratch, { recursive: true, force: true })
  }
  const text = `${lines.join('\n')}\n`
  console.log(text)
  if (summary) writeFileSync(summary, text, { flag: 'a' })
  return failed ? 1 : 0
}

function option(args: string[], name: string): string | undefined {
  const at = args.indexOf(name)
  return at === -1 ? undefined : args[at + 1]
}

const args = process.argv.slice(2)
const base = option(args, '--base')
if (!base) {
  console.error('usage: request-speed.ts --base <commit> [--summary <file>] [--allow-slowdown]')
  process.exitCode = 2
} else {
  process.exitCode = compareWith(base, option(args, '--summary'), args.includes('--allow-slowdown'))
}
