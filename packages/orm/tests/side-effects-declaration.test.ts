import { describe, test, expect } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * Pins `"sideEffects"`: `src/instance-guard.ts` (duplicate-copy detection) is bare-imported, so declared.
 * tsdown inlines the guard into `dist/index.js` beside every export: a bundle using any export keeps
 * the call, one using none drops the file and has no copy to count. Declaring `dist/index.js` kept
 * the whole ORM in bundles that use none of it. A guard in a chunk of its own must be declared.
 */

const ORM_ROOT = join(import.meta.dir, '..')
const GUARD_MARKER = 'guren.orm.loaded'

/** Reads a file, or returns null if it is absent — never a false "absent". */
function readIfPresent(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

function distFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return distFiles(path)
    return entry.name.endsWith('.js') ? [path] : []
  })
}

const manifest = JSON.parse(readFileSync(join(ORM_ROOT, 'package.json'), 'utf8'))

describe('@guren/orm sideEffects declaration', () => {
  test('uses the array form, not a blanket false', () => {
    // `false` would license dropping instance-guard outright. Bun keeps it anyway,
    // which is why this is asserted rather than measured: rollup and webpack drop a
    // bare-imported module from a side-effect-free package, and no gate bundles with either.
    expect(Array.isArray(manifest.sideEffects)).toBe(true)
  })

  test('the source guard is still imported for its side effect', () => {
    const guard = readIfPresent(join(ORM_ROOT, 'src/instance-guard.ts'))
    expect(guard).not.toBeNull()
    expect(guard).toContain(GUARD_MARKER)

    // If the barrel ever stops bare-importing it, the guard never runs at all
    // and the declaration below is protecting nothing.
    const barrel = readFileSync(join(ORM_ROOT, 'src/index.ts'), 'utf8')
    expect(barrel).toMatch(/^\s*import\s+['"]\.\/instance-guard['"]/m)
  })

  test('every declared entry names a file that carries the guard', () => {
    const wrong: string[] = []

    // Whether dist was built at all, decided once from the barrel. Skipping each
    // missing dist file individually is fail-open: a path the build never emits
    // would read as "not built yet" and pass forever.
    const distBuilt = readIfPresent(join(ORM_ROOT, 'dist/index.js')) !== null

    for (const entry of manifest.sideEffects as string[]) {
      // A glob would need matching rather than reading, and would silently skip this check.
      expect(entry).not.toContain('*')

      const isDist = entry.startsWith('./dist/')
      if (isDist && !distBuilt) continue

      const contents = readIfPresent(join(ORM_ROOT, entry))
      if (contents === null) {
        wrong.push(`${entry}: no such file${isDist ? ' (dist is built, so this entry matches nothing)' : ''}`)
        continue
      }
      if (!contents.includes(GUARD_MARKER)) wrong.push(`${entry}: built, but does not carry the guard`)
    }

    expect(wrong, `packages/orm/package.json "sideEffects" names entries that do not carry instance-guard:\n  ${wrong.join('\n  ')}`).toEqual([])
  })

  test('the built guard shares a file with the exports, so it needs no declaration', () => {
    const distDir = join(ORM_ROOT, 'dist')
    const barrel = readIfPresent(join(distDir, 'index.js'))
    // A fresh checkout has no dist/ until `bun run build`.
    if (barrel === null) return

    const carriers = distFiles(distDir)
      .filter((file) => readFileSync(file, 'utf8').includes(GUARD_MARKER))
      .map((file) => `./${relative(ORM_ROOT, file)}`)
    const declared = new Set(manifest.sideEffects as string[])

    for (const carrier of carriers) {
      if (carrier === './dist/index.js') continue
      expect(declared.has(carrier), `${carrier} carries the guard in a chunk of its own; declare it in "sideEffects"`).toBe(true)
    }
    expect(barrel).toContain(GUARD_MARKER)
    expect(barrel).toMatch(/^export \{[^}]*\bModel\b/m)
    expect(declared.has('./dist/index.js'), 'declaring dist/index.js keeps the whole ORM in bundles that use none of it').toBe(false)
  })
})
