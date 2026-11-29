import { describe, expect, it } from 'bun:test'
import type { GurenApplicationGraph } from '../src/application-graph'
import { joinExposure, placementOf } from '../src/dependency-exposure'
import { dependencyTree, readBunLock } from '../src/dependency-tree'
import type { FileImports, ImportScan } from '../src/import-scan'

const LOCK = `{
  "lockfileVersion": 2,
  "workspaces": {
    "": {
      "name": "app",
      "dependencies": { "@guren/core": "^1.26.0", "marked": "^16.0.0", "react-dom": "^19.0.0", "zod": "^4.0.0" },
      "devDependencies": { "vitest": "^5.0.0" },
    },
  },
  "packages": {
    "@guren/core": ["@guren/core@1.26.0", "", { "dependencies": { "hono": "^4.13.0", "zod": "^4.0.0" } }, "sha512-a=="],
    "zod": ["zod@4.6.7", "", {}, "sha512-g=="],
    "hono": ["hono@4.13.13", "", {}, "sha512-b=="],
    "marked": ["marked@16.4.2", "", { "dependencies": { "entities": "^4.0.0" } }, "sha512-c=="],
    "entities": ["entities@4.5.0", "", {}, "sha512-d=="],
    "react-dom": ["react-dom@19.2.8", "", {}, "sha512-e=="],
    "vitest": ["vitest@5.0.5", "", {}, "sha512-f=="],
  },
}`

function tree() {
  const reading = readBunLock(LOCK)
  if (reading.kind !== 'read') throw new Error(reading.reason)
  return dependencyTree(reading.lock)
}

function scan(files: Record<string, Partial<FileImports>>, reasons: ImportScan['reasons'] = []): ImportScan {
  return {
    files: new Map(Object.entries(files).map(([file, entry]) => [file, { packages: entry.packages ?? [], files: entry.files ?? [] }])),
    reasons,
  }
}

const node = (kind: string, file: string | undefined, id = `${kind}:${file}`) => ({ id, kind, label: id, module: null, ...(file ? { file } : {}), evidence: [] })
const route = (id: string, method: string, path: string, action: string, authentication?: 'required') => ({
  id,
  kind: 'route',
  label: id,
  module: null,
  evidence: [],
  route: { method, path, name: id, action, order: 0, ...(authentication ? { authentication } : {}) },
})

function graph(complete = true): GurenApplicationGraph {
  return {
    schemaVersion: 2,
    snapshot: { id: 'graph-1', capturedAt: '2026-11-04T00:00:00.000Z', consistency: 'stable' },
    coverage: complete ? { handles: { status: 'complete', reasons: [] } } : { handles: { status: 'partial', reasons: [{ code: 'x', message: 'inline middleware' }] } },
    nodes: [
      route('posts.show', 'GET', '/posts/:id', 'show'),
      route('posts.store', 'POST', '/posts', 'store', 'required'),
      node('controller', 'app/Http/Controllers/PostController.ts'),
      node('page', 'resources/js/pages/posts/Show.tsx'),
    ],
    edges: [
      { from: 'posts.show', to: 'controller:app/Http/Controllers/PostController.ts', relation: 'handles', evidence: [] },
      { from: 'posts.store', to: 'controller:app/Http/Controllers/PostController.ts', relation: 'handles', evidence: [] },
      { from: 'controller:app/Http/Controllers/PostController.ts', to: 'page:resources/js/pages/posts/Show.tsx', relation: 'renders', evidence: [{ kind: 'static', source: 'controller:show' }] },
    ],
    unresolved: [],
  } as GurenApplicationGraph
}

const entry = (exposure: ReturnType<typeof joinExposure>, id: string) => {
  const found = exposure.packages.find((candidate) => candidate.id === id)
  if (!found) throw new Error(`${id} missing`)
  return found
}

describe('placementOf', () => {
  it.each([
    ['app/Http/Controllers/PostController.ts', ['server']],
    ['resources/js/pages/posts/Show.tsx', ['client']],
    ['vite.config.ts', ['build']],
    ['scripts/seed.ts', ['build']],
    ['tests/controllers/PostController.test.ts', ['test']],
    ['app/Models/Post.test.ts', ['test']],
    ['e2e/auth.setup.ts', ['test']],
    ['guren.arch.ts', ['build']],
    ['resources/js/lib/storage.browser.ts', ['client']],
    ['app/contests/Entry.ts', ['server']],
    ['src/console.ts', ['build']],
    ['app/Console/Commands/SendDigestCommand.ts', ['build']],
    ['db/seeders/UsersSeeder.ts', ['build']],
    ['resources/js/dev-entry.ts', ['build']],
  ] as const)('places %p', (file, expected) => {
    expect(placementOf(file, new Set())).toEqual([...expected])
  })

  it('adds ssr to a client file the SSR entry reaches', () => {
    expect(placementOf('resources/js/pages/posts/Show.tsx', new Set(['resources/js/pages/posts/Show.tsx']))).toEqual(['client', 'ssr'])
  })
})

describe('joinExposure', () => {
  it('reaches the routes of a controller whose file imports the package through a service', () => {
    const exposure = joinExposure({
      tree: tree(),
      imports: scan({
        'app/Http/Controllers/PostController.ts': { files: ['app/Services/Render.ts'] },
        'app/Services/Render.ts': { packages: [{ name: 'marked', specifier: 'marked', line: 2 }] },
      }),
      graph: graph(),
    })

    const marked = entry(exposure, 'marked@16.4.2')
    expect(marked.attribution).toBe('routes')
    expect(marked.routes.map((reached) => `${reached.method} ${reached.path}`)).toEqual(['POST /posts', 'GET /posts/:id'])
    expect(marked.routes.find((reached) => reached.method === 'POST')?.authentication).toBe('required')
    expect(marked.importedBy).toEqual([{
      file: 'app/Services/Render.ts',
      line: 2,
      imports: 'marked',
      nodes: [{ node: 'controller:app/Http/Controllers/PostController.ts', kind: 'controller', chain: ['app/Http/Controllers/PostController.ts', 'app/Services/Render.ts'] }],
      entries: [],
    }])
    expect(entry(exposure, 'entities@4.5.0')).toMatchObject({ attribution: 'routes', placement: [{ at: 'server', evidence: 'import' }] })
  })

  it('reaches a package through any package depending on it that the app imports, not only through the direct dependency', () => {
    const reading = readBunLock(`{
      "lockfileVersion": 1,
      "workspaces": { "": { "name": "app", "dependencies": { "top": "^1.0.0" } } },
      "packages": {
        "top": ["top@1.0.0", "", { "dependencies": { "middle": "^1.0.0", "leaf": "^1.0.0" } }, "sha512-a=="],
        "middle": ["middle@1.0.0", "", { "dependencies": { "leaf": "^1.0.0" } }, "sha512-b=="],
        "leaf": ["leaf@1.0.0", "", {}, "sha512-c=="],
      },
    }`)
    if (reading.kind !== 'read') throw new Error(reading.reason)

    const exposure = joinExposure({
      tree: dependencyTree(reading.lock),
      imports: scan({ 'app/Http/Controllers/PostController.ts': { packages: [{ name: 'middle', specifier: 'middle', line: 1 }] } }),
      graph: graph(),
    })

    expect(entry(exposure, 'leaf@1.0.0')).toMatchObject({ attribution: 'routes', importedBy: [{ imports: 'middle' }] })
  })

  it('reads a served file only a test reaches as unknown, never as unreached', () => {
    const base = graph()
    const withTest = { ...base, nodes: [...base.nodes, node('test', 'tests/boot.test.ts')] } as GurenApplicationGraph

    const exposure = joinExposure({
      tree: tree(),
      imports: scan({
        'tests/boot.test.ts': { files: ['src/app.ts'] },
        'src/app.ts': { packages: [{ name: 'marked', specifier: 'marked', line: 3 }] },
      }),
      graph: withTest,
    })

    expect(entry(exposure, 'marked@16.4.2').attribution).toBe('unknown')
    expect(exposure.coverage.graph.reasons.map((reason) => reason.code)).toEqual(['unowned-file'])
  })

  it('does not spread a page the client entry globs to the routes of every other page', () => {
    const base = graph()
    const withLogin = {
      ...base,
      nodes: [...base.nodes, route('login', 'GET', '/login', 'create'), node('controller', 'app/Http/Controllers/AuthController.ts'), node('page', 'resources/js/pages/auth/Login.tsx')],
      edges: [
        ...base.edges,
        { from: 'login', to: 'controller:app/Http/Controllers/AuthController.ts', relation: 'handles', evidence: [] },
        { from: 'controller:app/Http/Controllers/AuthController.ts', to: 'page:resources/js/pages/auth/Login.tsx', relation: 'renders', evidence: [{ kind: 'static', source: 'controller:create' }] },
      ],
    } as GurenApplicationGraph

    const exposure = joinExposure({
      tree: tree(),
      imports: scan({
        'resources/js/app.tsx': { files: ['resources/js/pages/posts/Show.tsx', 'resources/js/pages/auth/Login.tsx'] },
        'resources/js/pages/posts/Show.tsx': { packages: [{ name: 'marked', specifier: 'marked', line: 1 }] },
      }),
      graph: withLogin,
    })

    expect(entry(exposure, 'marked@16.4.2')).toMatchObject({ routes: [{ path: '/posts/:id' }], importedBy: [{ entries: [] }] })
  })

  it('reaches only the routes to the action that renders a page', () => {
    const exposure = joinExposure({
      tree: tree(),
      imports: scan({ 'resources/js/pages/posts/Show.tsx': { packages: [{ name: 'react-dom', specifier: 'react-dom', line: 1 }] } }),
      graph: graph(),
    })

    expect(entry(exposure, 'react-dom@19.2.8').routes.map((reached) => reached.path)).toEqual(['/posts/:id'])
  })

  it('reaches every page-rendering route from the client entry', () => {
    const exposure = joinExposure({
      tree: tree(),
      imports: scan({ 'resources/js/app.tsx': { packages: [{ name: 'react-dom', specifier: 'react-dom/client', line: 1 }] } }),
      graph: graph(),
    })

    const reactDom = entry(exposure, 'react-dom@19.2.8')
    expect(reactDom.routes.map((reached) => reached.path)).toEqual(['/posts/:id'])
    expect(reactDom.importedBy[0]?.entries).toEqual(['resources/js/app.tsx'])
  })

  it('attributes a package only @guren packages bring in to the framework, even though the app imports @guren/core', () => {
    const exposure = joinExposure({
      tree: tree(),
      imports: scan({ 'app/Http/Controllers/PostController.ts': { packages: [{ name: '@guren/core', specifier: '@guren/core', line: 1 }] } }),
      graph: graph(),
    })

    expect(entry(exposure, 'hono@4.13.13')).toMatchObject({ attribution: 'framework', viaFramework: true, importedBy: [], routes: [] })
    expect(entry(exposure, '@guren/core@1.26.0').attribution).toBe('routes')
  })

  it('finds no route for a package only tests import, whatever the graph reads', () => {
    const exposure = joinExposure({
      tree: tree(),
      imports: scan({ 'tests/setup.ts': { packages: [{ name: 'vitest', specifier: 'vitest', line: 1 }] } }),
      graph: graph(false),
    })

    expect(entry(exposure, 'vitest@5.0.5')).toMatchObject({ attribution: 'none-found', placement: [{ at: 'test', evidence: 'import' }] })
  })

  it('reads a served file no graph node reaches as unknown, with a reason, never as unreached', () => {
    const imports = scan({ 'src/app.ts': { packages: [{ name: 'marked', specifier: 'marked', line: 3 }] } })

    const exposure = joinExposure({ tree: tree(), imports, graph: graph() })

    expect(entry(exposure, 'marked@16.4.2').attribution).toBe('unknown')
    expect(exposure.coverage.graph).toEqual({
      status: 'partial',
      reasons: [{ code: 'unowned-file', message: 'src/app.ts is served but no graph node or entry reaches it, so the routes running it are unknown.', file: 'src/app.ts' }],
    })
  })

  it('attributes what the server entry reaches at boot to every route, stopping at a graph node file', () => {
    const base = graph()
    const withHealth = { ...base, nodes: [...base.nodes, route('health', 'GET', '/health', 'inline')] } as GurenApplicationGraph

    const exposure = joinExposure({
      tree: tree(),
      imports: scan({
        'src/main.ts': { files: ['src/app.ts'] },
        'src/app.ts': { files: ['config/markdown.ts', 'app/Http/Controllers/PostController.ts'] },
        'config/markdown.ts': { packages: [{ name: 'marked', specifier: 'marked', line: 1 }] },
        'app/Http/Controllers/PostController.ts': { packages: [{ name: 'react-dom', specifier: 'react-dom/server', line: 1 }] },
      }),
      graph: withHealth,
    })

    const marked = entry(exposure, 'marked@16.4.2')
    expect(marked.attribution).toBe('routes')
    expect(marked.routes.map((reached) => reached.path).sort()).toEqual(['/health', '/posts', '/posts/:id'])
    expect(marked.importedBy[0]?.entries).toEqual(['src/main.ts'])
    expect(entry(exposure, 'react-dom@19.2.8').routes.map((reached) => reached.path).sort()).toEqual(['/posts', '/posts/:id'])
    expect(exposure.coverage.graph).toEqual({ status: 'complete', reasons: [] })
  })

  it('keeps attributing what the server entry reaches through a listener, whose node attributes no route yet', () => {
    const base = graph()
    const withListener = { ...base, nodes: [...base.nodes, node('listener', 'app/Listeners/NotifyFollowers.ts')] } as GurenApplicationGraph

    const exposure = joinExposure({
      tree: tree(),
      imports: scan({
        'src/main.ts': { files: ['app/Providers/EventServiceProvider.ts'] },
        'app/Providers/EventServiceProvider.ts': { files: ['app/Listeners/NotifyFollowers.ts'] },
        'app/Listeners/NotifyFollowers.ts': { packages: [{ name: 'marked', specifier: 'marked', line: 1 }] },
      }),
      graph: withListener,
    })

    const marked = entry(exposure, 'marked@16.4.2')
    expect(marked.attribution).toBe('routes')
    expect(marked.routes.map((reached) => reached.path).sort()).toEqual(['/posts', '/posts/:id'])
  })

  it('judges only the sections it reads, so a partial event-flow section leaves the graph complete', () => {
    const withPartialEvents: GurenApplicationGraph = {
      ...graph(),
      coverage: {
        handles: { status: 'complete', reasons: [] },
        emits: { status: 'partial', reasons: [{ code: 'unread-subject', message: 'Could not fully read emits: unread-subject.' }] },
      },
    }

    expect(joinExposure({ tree: tree(), imports: scan({}), graph: withPartialEvents }).coverage.graph).toEqual({ status: 'complete', reasons: [] })
  })

  it('counts the MCP App setup as a page entry', () => {
    const exposure = joinExposure({
      tree: tree(),
      imports: scan({ 'resources/js/mcp-app.tsx': { packages: [{ name: 'react-dom', specifier: 'react-dom/client', line: 1 }] } }),
      graph: graph(),
    })

    expect(entry(exposure, 'react-dom@19.2.8').importedBy[0]?.entries).toEqual(['resources/js/mcp-app.tsx'])
    expect(exposure.coverage.graph.status).toBe('complete')
  })

  it('reads an inline-middleware gap as covered only when a server entry owns what the routes file reaches', () => {
    const withGap = (codes: string[]): GurenApplicationGraph => ({
      ...graph(),
      coverage: {
        handles: { status: 'complete', reasons: [] },
        usesMiddleware: { status: 'partial', reasons: codes.map((code) => ({ code, message: `usesMiddleware: ${code}` })) },
      },
    })
    const served = scan({ 'src/main.ts': { files: ['routes/web.ts'] }, 'routes/web.ts': {} })

    expect(joinExposure({ tree: tree(), imports: served, graph: withGap(['inline-middleware']) }).coverage.graph).toEqual({ status: 'complete', reasons: [] })
    expect(joinExposure({ tree: tree(), imports: scan({}), graph: withGap(['inline-middleware']) }).coverage.graph.status).toBe('partial')
    expect(joinExposure({ tree: tree(), imports: served, graph: withGap(['inline-middleware', 'unregistered-middleware']) }).coverage.graph.status).toBe('partial')
  })

  it('finds no route for an unimported package when every reader is complete', () => {
    const exposure = joinExposure({ tree: tree(), imports: scan({}), graph: graph() })

    expect(entry(exposure, 'marked@16.4.2').attribution).toBe('none-found')
  })

  it('keeps what the framework reaches for a package the app also declares, imports only in tests, or imports in one place', () => {
    const exposure = joinExposure({
      tree: tree(),
      imports: scan({
        'tests/schema.test.ts': { packages: [{ name: 'zod', specifier: 'zod', line: 1 }] },
        'app/Http/Controllers/PostController.ts': { packages: [{ name: 'hono', specifier: 'hono', line: 1 }] },
      }),
      graph: graph(),
    })

    expect(entry(exposure, 'zod@4.6.7')).toMatchObject({ attribution: 'framework', viaFramework: true })
    expect(entry(exposure, 'hono@4.13.13')).toMatchObject({ attribution: 'routes', viaFramework: true, note: 'Also brought in by @guren packages, which every route runs through.' })
  })

  it('reports a bare name no installed package answers, but not a Node builtin', () => {
    const exposure = joinExposure({
      tree: tree(),
      imports: scan({ 'app/Services/Paths.ts': { packages: [{ name: '~', specifier: '~/lib/paths', line: 2 }, { name: 'path', specifier: 'path', line: 1 }] } }),
      graph: graph(),
    })

    expect(exposure.coverage.imports.reasons.map((reason) => reason.code)).toEqual(['not-installed'])
    expect(exposure.coverage.imports.reasons[0]?.message).toContain('app/Services/Paths.ts:2 imports ~')
  })

  it('reads every package as unknown rather than unreached when the import scan is incomplete', () => {
    const exposure = joinExposure({
      tree: tree(),
      imports: scan({}, [{ code: 'unparsed', message: 'app/broken.ts could not be read or parsed, so its imports are unknown.' }]),
      graph: graph(),
    })

    expect(entry(exposure, 'marked@16.4.2').attribution).toBe('unknown')
    expect(exposure.coverage.imports.status).toBe('partial')
  })

  it('attributes nothing to a route and says so when there is no graph', () => {
    const exposure = joinExposure({
      tree: tree(),
      imports: scan({ 'app/Http/Controllers/PostController.ts': { packages: [{ name: 'marked', specifier: 'marked', line: 1 }] } }),
      graph: null,
    })

    expect(entry(exposure, 'marked@16.4.2')).toMatchObject({ attribution: 'unknown', routes: [] })
    expect(exposure.coverage.graph.status).toBe('unavailable')
    expect(exposure.coverage.runtime.status).toBe('unavailable')
  })
})
