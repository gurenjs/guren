import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

describe('runtime entries', () => {
  test('should keep the AWS packager and the build out of the root and /server graphs', async () => {
    const outdir = mkdtempSync(join(tmpdir(), 'guren-amplify-entries-'))
    try {
      const result = await Bun.build({
        entrypoints: [resolve(import.meta.dir, 'index.ts'), resolve(import.meta.dir, 'server.ts')],
        outdir,
        target: 'node',
        metafile: true,
        // Core cannot import this package; what matters is this package's own graph.
        external: ['@guren/*'],
      })
      expect(result.success).toBe(true)

      const inputs = Object.keys(result.metafile?.inputs ?? {})
      expect(inputs.length).toBeGreaterThan(0)
      expect(inputs.filter((path) => path.includes('@aws-amplifygen3') || /src\/(?:build|publish|manifest)\.ts$/.test(path))).toEqual([])
    } finally {
      rmSync(outdir, { recursive: true, force: true })
    }
  })
})
