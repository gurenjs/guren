import { describe, expect, it, spyOn } from 'bun:test'
import { gurenVitePlugin } from '../../src/vite/plugin'

describe('gurenVitePlugin', () => {
  it('applies default client build settings', () => {
    const plugin = gurenVitePlugin()
    const config: Record<string, any> = {}

    plugin.config?.(config, { command: 'build' })

    expect(config.resolve.alias).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ find: '@', replacement: process.cwd() }),
        expect.objectContaining({ find: '@resources' }),
      ]),
    )
    expect(config.server.host).toBeUndefined()
    expect(config.server.port).toBe(5173)
    expect(config.preview.host).toBe(true)
    expect(config.preview.port).toBe(4173)
    expect(config.build.outDir).toBe('public/assets')
    expect(config.build.manifest).toBe(true)
    expect(config.build.ssrManifest).toBe(true)
    expect(config.build.copyPublicDir).toBe(false)
    expect(config.publicDir).toBe(false)
    expect(typeof config.build.rollupOptions.output.manualChunks).toBe('function')
    expect(config.base).toBe('/public/assets/')
  })

  it('leaves an explicit server.host alone', () => {
    const plugin = gurenVitePlugin()
    const config: Record<string, any> = { server: { host: true } }

    plugin.config?.(config, { command: 'serve' })

    expect(config.server.host).toBe(true)
  })

  it('applies SSR build defaults', () => {
    const plugin = gurenVitePlugin()
    const config: Record<string, any> = {}

    plugin.config?.(config, { ssrBuild: true })

    expect(config.build.outDir).toBe('.guren/ssr')
    expect(config.build.manifest).toBe(true)
    expect(config.build.ssr).toContain('resources/js/ssr.tsx')
    expect(config.ssr.noExternal).toBe(true)
  })

  it('respects user-provided ssr.noExternal', () => {
    const plugin = gurenVitePlugin()
    const config: Record<string, any> = { ssr: { noExternal: ['react'] } }

    plugin.config?.(config, { ssrBuild: true })

    expect(config.ssr.noExternal).toEqual(['react'])
  })

  it('does not touch ssr config for client builds', () => {
    const plugin = gurenVitePlugin()
    const config: Record<string, any> = {}

    plugin.config?.(config, { command: 'build' })

    expect(config.ssr).toBeUndefined()
  })
})

describe('process.env.NODE_ENV in the SSR build', () => {
  function withNodeEnv(value: string | undefined, run: () => void) {
    const previous = process.env.NODE_ENV
    if (value === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = value
    try {
      run()
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = previous
    }
  }

  it('defines it from NODE_ENV for the SSR build', () => {
    withNodeEnv('production', () => {
      const config: Record<string, any> = {}
      gurenVitePlugin().config?.(config, { command: 'build', mode: 'development', isSsrBuild: true })

      expect(config.define['process.env.NODE_ENV']).toBe('"production"')
    })
  })

  it('falls back to the mode when NODE_ENV is unset', () => {
    withNodeEnv(undefined, () => {
      const config: Record<string, any> = {}
      gurenVitePlugin().config?.(config, { command: 'build', mode: 'staging', isSsrBuild: true })

      expect(config.define['process.env.NODE_ENV']).toBe('"staging"')
    })
  })

  it('keeps a define the app sets', () => {
    withNodeEnv('production', () => {
      const config: Record<string, any> = { define: { 'process.env.NODE_ENV': '"custom"' } }
      gurenVitePlugin().config?.(config, { command: 'build', mode: 'production', isSsrBuild: true })

      expect(config.define['process.env.NODE_ENV']).toBe('"custom"')
    })
  })

  it('leaves the client build and the dev server alone', () => {
    withNodeEnv('production', () => {
      const client: Record<string, any> = {}
      gurenVitePlugin().config?.(client, { command: 'build', mode: 'production' })
      const serve: Record<string, any> = {}
      gurenVitePlugin().config?.(serve, { command: 'serve', mode: 'development' })

      expect(client.define).not.toHaveProperty(['process.env.NODE_ENV'])
      expect(serve.define).not.toHaveProperty(['process.env.NODE_ENV'])
    })
  })
})

const rolldownContext = { meta: { rolldownVersion: '1.2.14' } }

type ChunkGroup = { name: string | ((id: string) => string | null); test?: (id: string) => boolean; priority?: number }

describe('chunk groups under Rolldown', () => {
  function clientGroups(options?: Parameters<typeof gurenVitePlugin>[0]): ChunkGroup[] {
    const config: Record<string, any> = {}
    gurenVitePlugin(options).config?.call(rolldownContext, config, { command: 'build' })
    expect(config.build.rollupOptions.output.manualChunks).toBeUndefined()
    return config.build.rollupOptions.output.codeSplitting.groups
  }

  function nameFunction(group: ChunkGroup | undefined): (id: string) => string | null {
    const name = group?.name
    if (typeof name !== 'function') throw new Error('expected a group whose name is a function')
    return name
  }

  it('claims React in a group that outranks the rest of the vendor grouping', () => {
    const [react, rest] = clientGroups()

    expect(react?.name).toBe('react-vendor')
    expect(react?.priority).toBeGreaterThan(rest?.priority ?? 0)
    expect(react?.test?.('/app/node_modules/react-dom/cjs/react-dom-client.production.js')).toBe(true)
    expect(react?.test?.('/app/node_modules/.bun/scheduler@0.27.0/node_modules/scheduler/index.js')).toBe(true)
    expect(react?.test?.('/app/node_modules/@inertiajs/react/dist/index.js')).toBe(false)
    expect(react?.test?.('/app/node_modules/@guren/inertia-client/dist/app.js')).toBe(false)
  })

  it('names the other vendor chunks and leaves application modules to the bundler', () => {
    const [, rest] = clientGroups()
    const name = nameFunction(rest)

    expect(name('/app/node_modules/@inertiajs/react/dist/index.js')).toBe('inertia-vendor')
    expect(name('/app/node_modules/@guren/inertia-client/dist/app.js')).toBe('framework-vendor')
    expect(name('/app/node_modules/clsx/dist/clsx.mjs')).toBe('vendor')
    expect(name(`${process.cwd()}/resources/js/pages/Home.tsx`)).toBeNull()
  })

  it('leaves React to the manualChunks option when it names another chunk', () => {
    const [react, rest] = clientGroups({ manualChunks: (id) => (id.includes('/node_modules/react-dom/') ? 'dom' : undefined) })

    expect(react?.test?.('/app/node_modules/react-dom/index.js')).toBe(false)
    expect(nameFunction(rest)('/app/node_modules/react-dom/index.js')).toBe('dom')
  })

  it('applies to the prototype build', () => {
    const config: Record<string, any> = { build: { rollupOptions: { input: '/app/index.html' } } }
    gurenVitePlugin({ prototype: { shell: 'index.html' } }).config?.call(rolldownContext, config, {
      command: 'build',
      mode: 'prototype',
    })

    expect(config.build.rollupOptions.output.codeSplitting.groups[0].name).toBe('react-vendor')
  })

  it('sets no chunk groups for the SSR build', () => {
    const config: Record<string, any> = {}
    gurenVitePlugin().config?.call(rolldownContext, config, { command: 'build', isSsrBuild: true })

    expect(config.build.rollupOptions.output.codeSplitting).toBeUndefined()
  })
})

describe('the manualChunks option', () => {
  const splitZod = (id: string) => (id.includes('/node_modules/zod/') ? 'zod' : undefined)

  function clientChunks(options: Parameters<typeof gurenVitePlugin>[0]) {
    const config: Record<string, any> = {}
    gurenVitePlugin(options).config?.(config, { command: 'build' })
    return config.build.rollupOptions.output.manualChunks as (id: string) => string | undefined
  }

  it('names the chunk of a module it claims and keeps the built-in grouping for the rest', () => {
    const manualChunks = clientChunks({ manualChunks: splitZod })

    expect(manualChunks('/app/node_modules/zod/v4/core/schemas.js')).toBe('zod')
    expect(manualChunks('/app/node_modules/react-dom/index.js')).toBe('react-vendor')
    expect(manualChunks('/app/node_modules/@inertiajs/react/dist/index.js')).toBe('inertia-vendor')
    expect(manualChunks('/app/node_modules/@guren/inertia-client/dist/app.js')).toBe('framework-vendor')
    expect(manualChunks('/app/node_modules/clsx/dist/clsx.mjs')).toBe('vendor')
  })

  it('names no chunk for a module the option answers null for', () => {
    const manualChunks = clientChunks({
      manualChunks: (id) => (id.includes('/node_modules/zod/') ? null : undefined),
    })

    expect(manualChunks('/app/node_modules/zod/index.js')).toBeUndefined()
    expect(manualChunks('/app/node_modules/clsx/dist/clsx.mjs')).toBe('vendor')
  })

  it('passes the module path with forward slashes', () => {
    const manualChunks = clientChunks({ manualChunks: splitZod })

    expect(manualChunks('C:\\app\\node_modules\\zod\\index.js')).toBe('zod')
  })

  it('applies to the prototype build', () => {
    const config: Record<string, any> = { build: { rollupOptions: { input: '/app/index.html' } } }
    gurenVitePlugin({ manualChunks: splitZod, prototype: { shell: 'index.html' } }).config?.(config, {
      command: 'build',
      mode: 'prototype',
    })

    expect(config.build.rollupOptions.output.manualChunks('/app/node_modules/zod/index.js')).toBe('zod')
  })

  it('sets no manualChunks for the SSR build', () => {
    const config: Record<string, any> = {}
    gurenVitePlugin({ manualChunks: splitZod }).config?.(config, { ssrBuild: true })

    expect(config.build.rollupOptions.output.manualChunks).toBeUndefined()
  })

  it('keeps an explicit output.manualChunks and warns that the option is unused', () => {
    const own = () => 'everything'
    const config: Record<string, any> = { build: { rollupOptions: { output: { manualChunks: own } } } }
    const warn = spyOn(console, 'warn').mockImplementation(() => {})

    try {
      gurenVitePlugin({ manualChunks: splitZod }).config?.(config, { command: 'build' })

      expect(config.build.rollupOptions.output.manualChunks).toBe(own)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0]?.[0])).toContain('build.rollupOptions.output.manualChunks')
    } finally {
      warn.mockRestore()
    }
  })

  it('keeps an explicit output.codeSplitting and warns that the option is unused', () => {
    const own = { groups: [{ name: 'everything' }] }
    const config: Record<string, any> = { build: { rollupOptions: { output: { codeSplitting: own } } } }
    const warn = spyOn(console, 'warn').mockImplementation(() => {})

    try {
      gurenVitePlugin({ manualChunks: splitZod }).config?.call(rolldownContext, config, { command: 'build' })

      expect(config.build.rollupOptions.output.codeSplitting).toBe(own)
      expect(config.build.rollupOptions.output.manualChunks).toBeUndefined()
      expect(String(warn.mock.calls[0]?.[0])).toContain('build.rollupOptions.output.codeSplitting')
    } finally {
      warn.mockRestore()
    }
  })

  it('does not warn about an explicit output.manualChunks when the option is absent', () => {
    const config: Record<string, any> = { build: { rollupOptions: { output: { manualChunks: () => 'x' } } } }
    const warn = spyOn(console, 'warn').mockImplementation(() => {})

    try {
      gurenVitePlugin().config?.(config, { command: 'build' })

      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })
})
