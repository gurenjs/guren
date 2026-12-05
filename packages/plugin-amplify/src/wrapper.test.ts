import { describe, expect, test } from 'bun:test'
import { renderServerEntry } from './wrapper'

describe('renderServerEntry', () => {
  test('should set the runtime marker and env defaults before importing the app', () => {
    const source = renderServerEntry({
      appEntrySpecifier: '../../../src/amplify.ts',
      env: { GUREN_INERTIA_ENTRY: '/public/assets/app.js' },
    })

    const marker = source.indexOf("process.env.GUREN_SERVERLESS_RUNTIME = 'amplify'")
    const env = source.indexOf('process.env.GUREN_INERTIA_ENTRY ??= "/public/assets/app.js"')
    const importAt = source.indexOf('await import("../../../src/amplify.ts")')
    expect(marker).toBeGreaterThan(-1)
    expect(env).toBeGreaterThan(marker)
    expect(importAt).toBeGreaterThan(env)
    expect(source).not.toMatch(/^import .*amplify/m)
  })

  test('should resolve SSR paths from the bundle URL rather than the working directory', () => {
    const source = renderServerEntry({
      appEntrySpecifier: './amplify.ts',
      env: {},
      ssr: { entry: '../.guren/ssr/ssr.js', manifest: '../.guren/ssr/.vite/ssr-manifest.json' },
    })

    expect(source).toContain('process.env.GUREN_INERTIA_SSR_ENTRY ??= new URL("../.guren/ssr/ssr.js", import.meta.url).href')
    expect(source).toContain(
      'process.env.GUREN_INERTIA_SSR_MANIFEST ??= fileURLToPath(new URL("../.guren/ssr/.vite/ssr-manifest.json", import.meta.url))',
    )
  })

  test('should escape env values as JSON string literals', () => {
    const source = renderServerEntry({ appEntrySpecifier: './a.ts', env: { GUREN_VITE_MANIFEST: '{"a":"\\n"}' } })
    expect(source).toContain(`process.env.GUREN_VITE_MANIFEST ??= ${JSON.stringify('{"a":"\\n"}')}`)
  })
})
