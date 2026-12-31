import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'

const GUREN_PACKAGES = { '@guren/core': 'core', '@guren/server': 'server', '@guren/orm': 'orm' } as const
// Not loaded by the measured entries: core's CLI proxy, and peers a deploy build stubs or never reaches.
const SKIPPED_DEPENDENCIES = new Set(['@guren/cli', 'vite', '@guren/inertia-client'])

/** Copies core, server and orm of the checkout at `root` (package.json + dist) and the closure of their dependencies, flat. */
export function makeFixture(dir: string, root: string): void {
  const nodeModules = join(dir, 'node_modules')
  const done = new Set<string>()
  const queue: Array<[name: string, from: string]> = []
  for (const [name, directory] of Object.entries(GUREN_PACKAGES)) {
    const source = join(root, 'packages', directory)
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
  for (const file of readdirSync(import.meta.dir)) cpSync(join(import.meta.dir, file), join(dir, file))
}
