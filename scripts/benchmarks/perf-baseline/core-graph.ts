// Runs inside the fixture (see bundle-app.ts). The static import graph of `@guren/core`'s
// entry: the modules an unbundled `bun` start evaluates before any route runs. Dynamic
// import() edges are counted, not followed. Usage: bun --no-install core-graph.ts
import { builtinModules } from 'node:module'
import { readFileSync, realpathSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const resolved = Object.fromEntries(
  ['@guren/core', '@guren/server', '@guren/orm'].map((name) => [name, fileURLToPath(import.meta.resolve(name))]),
)

const builtins = new Set(builtinModules)
const transpiler = new Bun.Transpiler({ loader: 'js' })
const seen = new Map<string, number>()
const dynamicEdges = new Set<string>()
const queue = [realpathSync(resolved['@guren/core']!)]

while (queue.length > 0) {
  const file = queue.pop()!
  if (seen.has(file)) continue
  const buffer = readFileSync(file)
  seen.set(file, buffer.byteLength)
  if (!/\.[cm]?js$/.test(file)) continue
  for (const { path: specifier, kind } of transpiler.scanImports(buffer.toString('utf8'))) {
    if (specifier.startsWith('node:') || specifier.startsWith('bun:') || builtins.has(specifier)) continue
    let target: string
    try {
      target = realpathSync(Bun.resolveSync(specifier, dirname(file)))
    } catch {
      // An optional peer the fixture does not carry; a static import of one would fail the start.
      continue
    }
    if (kind === 'dynamic-import') dynamicEdges.add(`${file} -> ${target}`)
    else queue.push(target)
  }
}

console.log(JSON.stringify({
  resolved,
  files: [...seen.keys()],
  modules: seen.size,
  bytes: [...seen.values()].reduce((sum, size) => sum + size, 0),
  dynamicImports: dynamicEdges.size,
}))
