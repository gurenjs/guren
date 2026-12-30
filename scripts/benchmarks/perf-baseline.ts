// Size and module-count baseline that does not depend on runner speed (contributing/canary-triage-rules.md).
//   measure --out <file>    deploy-shaped server bundles, the core import graph, examples/blog's
//                           production client and SSR bytes, and a Guren/Hono request-time ratio
//                           with the two times it divides (those follow the runner; never gated)
//   compare --previous <file> --current <file> [--summary <file>] [--allow-increase]
// Needs `bun run build` first, and no database, network or booted example app. The nightly fails
// when a byte or count metric grows past TOLERANCE; an intended increase is accepted by running
// the workflow by hand with `accept_size_increase`, which passes and records the new baseline.
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib'

const ROOT = resolve(import.meta.dir, '../..')
const FIXTURE_SOURCES = join(import.meta.dir, 'perf-baseline')
const GUREN_PACKAGES = { '@guren/core': 'core', '@guren/server': 'server', '@guren/orm': 'orm' } as const
// Not loaded by the measured entries: core's CLI proxy, and peers a deploy build stubs or never reaches.
const SKIPPED_DEPENDENCIES = new Set(['@guren/cli', 'vite', '@guren/inertia-client'])
const SCHEMA = 1

// Byte and count metrics are deterministic for one commit, lockfile and Bun version, so this is
// not a noise margin: it is how much one night's merges may grow a metric before a person looks.
const TOLERANCE = { relative: 0.02, bytes: 2048, count: 3 } as const

type Unit = 'bytes' | 'count' | 'ratio' | 'ns'
interface Metric { value: number; unit: Unit; gate: boolean }
interface Baseline {
  schema: number
  commit: string
  bun: string
  lockfile: string
  metrics: Record<string, Metric>
}

function run(cmd: string[], cwd: string, env: Record<string, string | undefined> = {}): string {
  const result = Bun.spawnSync({ cmd, cwd, env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0) {
    throw new Error(`${cmd.join(' ')} (in ${cwd}) exited ${result.exitCode}\n${result.stdout.toString()}${result.stderr.toString()}`)
  }
  return result.stdout.toString()
}

function lastJsonLine<T>(output: string): T {
  const line = output.trim().split('\n').at(-1)
  if (!line) throw new Error('child printed nothing')
  return JSON.parse(line) as T
}

function gzipBytes(buffer: Buffer): number {
  return gzipSync(buffer, { level: 9 }).length
}

function brotliBytes(buffer: Buffer): number {
  return brotliCompressSync(buffer, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 } }).length
}

/** Copies core, server and orm (package.json + dist) and the closure of their dependencies, flat. */
function makeFixture(dir: string): void {
  const nodeModules = join(dir, 'node_modules')
  const done = new Set<string>()
  const queue: Array<[name: string, from: string]> = []
  for (const [name, directory] of Object.entries(GUREN_PACKAGES)) {
    const source = join(ROOT, 'packages', directory)
    if (!existsSync(join(source, 'dist', 'index.js'))) throw new Error(`${name} has no dist/index.js: run \`bun run build\` first`)
    mkdirSync(join(nodeModules, name), { recursive: true })
    cpSync(join(source, 'package.json'), join(nodeModules, name, 'package.json'))
    cpSync(join(source, 'dist'), join(nodeModules, name, 'dist'), { recursive: true })
    done.add(name)
    const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }
    for (const dependency of Object.keys(manifest.dependencies ?? {})) queue.push([dependency, join(source, 'node_modules')])
  }
  while (queue.length > 0) {
    const [name, from] = queue.shift()!
    if (done.has(name) || SKIPPED_DEPENDENCIES.has(name)) continue
    const link = join(from, name)
    if (!existsSync(link)) throw new Error(`dependency ${name} is not installed under ${from}: run \`bun install\``)
    done.add(name)
    const real = realpathSync(link)
    cpSync(real, join(nodeModules, name), { recursive: true, dereference: true })
    const manifest = JSON.parse(readFileSync(join(real, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }
    const storeDir = real.slice(0, real.lastIndexOf(`${sep}node_modules${sep}`) + `${sep}node_modules`.length)
    for (const dependency of Object.keys(manifest.dependencies ?? {})) queue.push([dependency, storeDir])
  }
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'guren-perf-baseline', type: 'module', private: true }))
  for (const file of readdirSync(FIXTURE_SOURCES)) cpSync(join(FIXTURE_SOURCES, file), join(dir, file))
}

/** A measurement against a graph no installed app has is worse than none, so any leak aborts. */
function assertFromFixture(paths: readonly string[], fixture: string, what: string): void {
  const fixtureReal = realpathSync(fixture)
  for (const path of paths) {
    const absolute = path.startsWith('/') ? path : resolve(fixtureReal, path)
    if (absolute.startsWith(`${ROOT}${sep}`) || absolute.includes(`${sep}packages${sep}`)) {
      throw new Error(`${what}: ${path} resolves into the repository, not the fixture's installed packages`)
    }
    const guren = /node_modules\/@guren\/([^/]+)\/(.*)$/.exec(absolute)
    if (guren && !guren[2]!.startsWith('dist/')) throw new Error(`${what}: ${path} is @guren/${guren[1]} source, not dist`)
  }
}

function measureBundle(fixture: string, entry: string): Record<string, Metric> {
  const outdir = join(fixture, 'out', entry.replace(/\.ts$/, ''))
  const report = lastJsonLine<{ file: string; inputs: string[] }>(
    run(['bun', '--no-install', 'bundle-app.ts', entry, outdir], fixture),
  )
  assertFromFixture(report.inputs, fixture, `bundle of ${entry}`)
  const gurenInputs = report.inputs.filter((input) => input.includes('node_modules/@guren/'))
  if (gurenInputs.length === 0) throw new Error(`bundle of ${entry}: no @guren/* input in the metafile`)
  // Bun inlines each CommonJS module's `__dirname` as the absolute path it was built at (ioredis has
  // several), so the fixture's random directory is replaced by one fixed name before anything is counted.
  let text = readFileSync(report.file, 'utf8')
  for (const directory of [realpathSync(fixture), fixture]) text = text.replaceAll(directory, '/app')
  if (text.includes(ROOT) || text.includes(basename(dirname(fixture)))) {
    throw new Error(`bundle of ${entry} embeds a build-machine path, so its size is not reproducible`)
  }
  const buffer = Buffer.from(text)
  return {
    raw: { value: buffer.length, unit: 'bytes', gate: true },
    gzip: { value: gzipBytes(buffer), unit: 'bytes', gate: true },
    modules: { value: report.inputs.length, unit: 'count', gate: true },
  }
}

function measureCoreGraph(fixture: string): Record<string, Metric> {
  const report = lastJsonLine<{ resolved: Record<string, string>; files: string[]; modules: number; bytes: number; dynamicImports: number }>(
    run(['bun', '--no-install', 'core-graph.ts'], fixture),
  )
  for (const [name, path] of Object.entries(report.resolved)) {
    const expected = join(realpathSync(fixture), 'node_modules', name, 'dist')
    if (!realpathSync(path).startsWith(`${expected}${sep}`)) throw new Error(`${name} resolves to ${path}, not ${expected}`)
  }
  assertFromFixture(report.files, fixture, 'core import graph')
  return {
    modules: { value: report.modules, unit: 'count', gate: true },
    bytes: { value: report.bytes, unit: 'bytes', gate: true },
    dynamicImports: { value: report.dynamicImports, unit: 'count', gate: true },
  }
}

function measureRequestRatio(fixture: string): Record<string, Metric> {
  const report = lastJsonLine<{ gurenNs: number; honoNs: number; ratio: number }>(run(['bun', '--no-install', 'request-ratio.ts'], fixture, {
    NODE_ENV: 'production',
    APP_KEY: `base64:${Buffer.alloc(32, 7).toString('base64')}`,
    GUREN_DEV_BANNER: '0',
  }))
  // The ratio alone cannot say which side moved: Hono 5 raised it mostly by making bare Hono faster.
  return {
    gurenOverHono: { value: Math.round(report.ratio * 100) / 100, unit: 'ratio', gate: false },
    gurenNs: { value: Math.round(report.gurenNs), unit: 'ns', gate: false },
    honoNs: { value: Math.round(report.honoNs), unit: 'ns', gate: false },
  }
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
}

function assetTotals(files: readonly string[]): Record<string, Metric> {
  const buffers = files.map((file) => readFileSync(file))
  const sum = (measure: (buffer: Buffer) => number) => buffers.reduce((total, buffer) => total + measure(buffer), 0)
  return {
    raw: { value: sum((buffer) => buffer.length), unit: 'bytes', gate: true },
    gzip: { value: sum(gzipBytes), unit: 'bytes', gate: true },
    brotli: { value: sum(brotliBytes), unit: 'bytes', gate: true },
    files: { value: files.length, unit: 'count', gate: true },
  }
}

/** A production build of examples/blog into fresh directories, so no earlier build's hashed files count. */
function measureBlogBuild(scratch: string): Record<string, Metric> {
  const blog = join(ROOT, 'examples/blog')
  // Codegen imports the routes file; no connection is opened, and nothing listens at this address.
  const env = { DATABASE_URL: 'postgres://guren:guren@127.0.0.1:54322/guren', NODE_ENV: 'production' }
  run(['bun', '../../packages/cli/src/bin.ts', 'codegen', '--routes', 'routes/web.ts', '--force'], blog, env)
  const viteManifest = JSON.parse(readFileSync(Bun.resolveSync('vite/package.json', blog), 'utf8')) as { bin: Record<string, string> }
  const vite = resolve(Bun.resolveSync('vite/package.json', blog), '..', viteManifest.bin.vite!)
  const clientDir = join(scratch, 'blog-client')
  const ssrDir = join(scratch, 'blog-ssr')
  run(['bun', vite, 'build', '--outDir', clientDir, '--emptyOutDir'], blog, env)
  run(['bun', vite, 'build', '--ssr', '--outDir', ssrDir, '--emptyOutDir'], blog, env)

  const client = filesUnder(clientDir)
  const ssr = filesUnder(ssrDir).filter((file) => /\.(?:m?js)$/.test(file))
  if (ssr.length === 0) throw new Error(`the SSR build wrote no JavaScript to ${ssrDir}`)
  const prefixed = (prefix: string, metrics: Record<string, Metric>) =>
    Object.fromEntries(Object.entries(metrics).map(([key, metric]) => [`${prefix}.${key}`, metric]))
  return {
    ...prefixed('js', assetTotals(client.filter((file) => file.endsWith('.js')))),
    ...prefixed('css', assetTotals(client.filter((file) => file.endsWith('.css')))),
    'ssr.raw': { value: ssr.reduce((total, file) => total + readFileSync(file).length, 0), unit: 'bytes', gate: true },
  }
}

function measure(out: string): void {
  const scratch = mkdtempSync(join(tmpdir(), 'guren-perf-baseline-'))
  try {
    const fixture = join(scratch, 'fixture')
    mkdirSync(fixture)
    makeFixture(fixture)
    const metrics: Record<string, Metric> = {}
    const add = (prefix: string, values: Record<string, Metric>) => {
      for (const [key, metric] of Object.entries(values)) metrics[`${prefix}.${key}`] = metric
    }
    add('serverBundle.minimal', measureBundle(fixture, 'app-minimal.ts'))
    add('serverBundle.redis', measureBundle(fixture, 'app-redis.ts'))
    add('coreImportGraph', measureCoreGraph(fixture))
    add('blogBuild', measureBlogBuild(scratch))
    add('request', measureRequestRatio(fixture))

    const baseline: Baseline = {
      schema: SCHEMA,
      commit: process.env.GITHUB_SHA ?? run(['git', 'rev-parse', 'HEAD'], ROOT).trim(),
      bun: Bun.version,
      lockfile: createHash('sha256').update(readFileSync(join(ROOT, 'bun.lock'))).digest('hex').slice(0, 16),
      metrics,
    }
    mkdirSync(resolve(out, '..'), { recursive: true })
    writeFileSync(out, `${JSON.stringify(baseline, null, 2)}\n`)
    console.log(`wrote ${out}`)
    for (const [key, metric] of Object.entries(metrics)) console.log(`${key.padEnd(40)} ${metric.value}`)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

function regressed(previous: Metric, current: Metric): boolean {
  if (!current.gate || current.unit === 'ratio' || current.unit === 'ns') return false
  const growth = current.value - previous.value
  const floor = current.unit === 'bytes' ? TOLERANCE.bytes : TOLERANCE.count
  return growth > floor && growth > previous.value * TOLERANCE.relative
}

function formatChange(previous: number | undefined, current: number | undefined): string {
  if (previous === undefined || current === undefined) return ''
  const delta = current - previous
  const percent = previous === 0 ? '' : ` (${delta >= 0 ? '+' : ''}${((delta / previous) * 100).toFixed(2)}%)`
  return `${delta >= 0 ? '+' : ''}${Number.isInteger(delta) ? delta : delta.toFixed(2)}${percent}`
}

/** Exit code: 1 when a gated metric grew past TOLERANCE against a comparable baseline, else 0. */
function compare(previousFile: string | undefined, currentFile: string, summary: string | undefined, allowIncrease: boolean): number {
  const current = JSON.parse(readFileSync(currentFile, 'utf8')) as Baseline
  const lines: string[] = ['## Performance baseline', '']
  const finish = (code: number) => {
    const text = `${lines.join('\n')}\n`
    console.log(text)
    if (summary) writeFileSync(summary, text, { flag: 'a' })
    return code
  }
  if (!previousFile || !existsSync(previousFile)) {
    lines.push('No previous baseline to compare against (first run, or the artifact expired). This run becomes the baseline.', '')
    for (const [key, metric] of Object.entries(current.metrics)) lines.push(`- \`${key}\`: ${metric.value}`)
    return finish(0)
  }

  const previous = JSON.parse(readFileSync(previousFile, 'utf8')) as Baseline
  lines.push(`Before: \`${previous.commit.slice(0, 9)}\` (Bun ${previous.bun}). After: \`${current.commit.slice(0, 9)}\` (Bun ${current.bun}).`, '')
  const comparable = previous.schema === current.schema && previous.bun === current.bun
  if (!comparable) {
    lines.push('The baseline was taken with another schema or Bun version, whose bundler output differs; reported, not gated.', '')
  }
  lines.push('| Metric | Before | After | Change | |', '|---|---:|---:|---:|---|')
  const failures: string[] = []
  for (const key of new Set([...Object.keys(previous.metrics), ...Object.keys(current.metrics)])) {
    const before = previous.metrics[key]
    const after = current.metrics[key]
    let mark = after && !after.gate ? 'informational' : ''
    if (before && after && comparable && regressed(before, after)) {
      mark = allowIncrease ? 'accepted' : 'regressed'
      failures.push(key)
    }
    lines.push(`| \`${key}\` | ${before?.value ?? ''} | ${after?.value ?? ''} | ${formatChange(before?.value, after?.value)} | ${mark} |`)
  }
  lines.push('')
  const policy = `more than ${TOLERANCE.relative * 100}% and more than ${TOLERANCE.bytes} bytes (${TOLERANCE.count} for counts)`
  if (failures.length === 0) {
    lines.push(`No byte or count metric grew by ${policy}.`)
    return finish(0)
  }
  if (allowIncrease) {
    lines.push(`Accepted by \`accept_size_increase\`: ${failures.join(', ')}. This run becomes the baseline.`)
    return finish(0)
  }
  lines.push(
    `Grew by ${policy}: ${failures.join(', ')}.`,
    'If the increase is intended, run the workflow by hand with `accept_size_increase` checked (contributing/canary-triage-rules.md).',
  )
  return finish(1)
}

function option(args: string[], name: string): string | undefined {
  const at = args.indexOf(name)
  return at === -1 ? undefined : args[at + 1]
}

const [command, ...args] = process.argv.slice(2)
if (command === 'measure') {
  const out = option(args, '--out')
  if (!out) {
    console.error('usage: perf-baseline.ts measure --out <file>')
    process.exit(2)
  }
  measure(resolve(out))
} else if (command === 'compare') {
  const current = option(args, '--current')
  if (!current) throw new Error('compare needs --current <file>')
  process.exitCode = compare(option(args, '--previous'), current, option(args, '--summary'), args.includes('--allow-increase'))
} else {
  console.error('usage: perf-baseline.ts measure --out <file> | compare --previous <file> --current <file> [--summary <file>] [--allow-increase]')
  process.exitCode = 2
}
