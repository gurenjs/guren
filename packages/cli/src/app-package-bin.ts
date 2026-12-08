import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

/**
 * The executable `pkg` declares as `bin`, from the copy `root` installs, found by Node's lookup (each
 * `node_modules` from `root` up) and never by `bun x`, which falls back to whatever npm serves.
 */
export async function findAppPackageBin(root: string, pkg: string, bin: string): Promise<{ bin: string } | { missing: string }> {
  for (let dir = resolve(root); ; dir = dirname(dir)) {
    const manifest = resolve(dir, 'node_modules', pkg, 'package.json')
    const text = await readFile(manifest, 'utf8').catch(() => undefined)
    if (text !== undefined) {
      let declared: { bin?: string | Record<string, string> } | null
      try {
        declared = JSON.parse(text) as typeof declared
      } catch {
        return { missing: `${manifest} does not parse as JSON` }
      }
      const path = typeof declared?.bin === 'string' ? declared.bin : declared?.bin?.[bin]
      if (path) return { bin: resolve(dirname(manifest), path) }
    }
    if (dirname(dir) === dir) return { missing: `${pkg} is not installed in the application` }
  }
}
