import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { RouteConfiguration } from '@aws-amplifygen3/deployment-manifest'
import { validateHostingManifest } from '@aws-amplifygen3/deployment-manifest'
import { assertValidRegex } from '@aws-amplifygen3/deployment-manifest/regex'
import {
  browserPath,
  buildRoutes,
  composeManifest,
  HASHED_ASSET_CACHE_CONTROL,
} from './manifest'

// AWS's emulator is not in the package's exports map; the version is pinned
// exactly, so its route evaluator is imported by file path on purpose.
const evaluatorPath = join(
  dirname(Bun.resolveSync('@aws-amplifygen3/deployment-manifest', import.meta.dir)),
  'emulator/route-evaluator.js',
)
const { findMatchingRoute } = (await import(pathToFileURL(evaluatorPath).href)) as {
  findMatchingRoute(routes: RouteConfiguration[], urlPath: string, method?: string): RouteConfiguration | undefined
}

const COMPUTE = { kind: 'compute', computeName: 'web' } as const

let staticDir: string

function touch(relativePath: string): void {
  const path = join(staticDir, relativePath)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, '')
}

function routeFor(routes: RouteConfiguration[], path: string, method = 'GET'): RouteConfiguration | undefined {
  return findMatchingRoute(routes, path, method)
}

beforeEach(() => {
  staticDir = mkdtempSync(join(tmpdir(), 'guren-amplify-static-'))
})

afterEach(() => {
  rmSync(staticDir, { recursive: true, force: true })
})

describe('buildRoutes', () => {
  test('should serve hashed chunks statically with an immutable Cache-Control on the target', () => {
    touch('public/assets/app-Abc123.js')
    const routes = buildRoutes(staticDir)

    const route = routeFor(routes, '/public/assets/app-Abc123.js')
    expect(route?.target).toEqual({ kind: 'static', cacheControl: HASHED_ASSET_CACHE_CONTROL })
    expect(route?.headers).toBeUndefined()
    expect(routeFor(routes, '/public/assets/missing.js')).toBe(route)
  })

  test('should give every staged document file the document headers, matched case-insensitively by extension', () => {
    touch('logo.SVG')
    touch('docs/feed.xml')
    const routes = buildRoutes(staticDir)

    for (const path of ['/logo.SVG', '/docs/feed.xml']) {
      expect(routeFor(routes, path)?.headers).toEqual({
        'Content-Disposition': 'attachment',
        'X-Content-Type-Options': 'nosniff',
      })
    }
  })

  test('should give a document among the hashed chunks both the document headers and the immutable Cache-Control', () => {
    touch('public/assets/app-Abc123.js')
    touch('public/assets/logo-Def456.svg')
    const routes = buildRoutes(staticDir)

    const svg = routeFor(routes, '/public/assets/logo-Def456.svg')
    expect(svg?.target).toEqual({ kind: 'static', cacheControl: HASHED_ASSET_CACHE_CONTROL })
    expect(svg?.headers).toEqual({
      'Content-Disposition': 'attachment',
      'X-Content-Type-Options': 'nosniff',
    })
    expect(routeFor(routes, '/public/assets/app-Abc123.js')?.headers).toBeUndefined()
    expect(routeFor(routes, '/public/assets/missing.svg')?.headers).toBeUndefined()
  })

  test("should give a nested index.html the document headers under its directory's URL too", () => {
    touch('docs/index.html')
    const routes = buildRoutes(staticDir)

    // The static origin answers `/docs/` with docs/index.html.
    for (const path of ['/docs/index.html', '/docs/']) {
      expect(routeFor(routes, path)?.headers).toEqual({
        'Content-Disposition': 'attachment',
        'X-Content-Type-Options': 'nosniff',
      })
    }
  })

  test("should not mark Vite's manifest immutable, since its name stays the same across builds", () => {
    touch('public/assets/app-Abc123.js')
    touch('public/assets/.vite/manifest.json')
    const routes = buildRoutes(staticDir)

    expect(routeFor(routes, '/public/assets/.vite/manifest.json')?.target).toEqual({ kind: 'static' })
    expect(routeFor(routes, '/public/assets/app-Abc123.js')?.target).toEqual({
      kind: 'static',
      cacheControl: HASHED_ASSET_CACHE_CONTROL,
    })
  })

  test('should claim each staged file with one route of its own at most', () => {
    touch('favicon.svg')
    touch('robots.txt')
    const routes = buildRoutes(staticDir)

    const sources = routes.map((route) => route.source)
    expect(sources.filter((source) => source.includes('favicon'))).toHaveLength(1)
    expect(new Set(sources).size).toBe(sources.length)
  })

  test('should leave an app route under a static directory to the app, by fallback and by method', () => {
    touch('images/logo.png')
    const routes = buildRoutes(staticDir)

    const directory = routeFor(routes, '/images/dynamic')
    expect(directory?.target).toEqual({ kind: 'static' })
    expect(directory?.fallback).toEqual(COMPUTE)
    expect(routeFor(routes, '/images/upload', 'POST')?.target).toEqual(COMPUTE)
  })

  test('should send a dynamic document with no staged file to the app', () => {
    touch('robots.txt')
    const routes = buildRoutes(staticDir)

    expect(routeFor(routes, '/feed.xml')?.target).toEqual(COMPUTE)
    expect(routeFor(routes, '/')?.target).toEqual(COMPUTE)
  })

  test('should route the other entries of public/ beside the hashed chunks', () => {
    touch('public/assets/app.js')
    touch('public/brand/mark.png')
    const routes = buildRoutes(staticDir)

    expect(routeFor(routes, '/public/brand/mark.png')?.target).toEqual({ kind: 'static' })
    expect(routeFor(routes, '/public/other')?.target).toEqual(COMPUTE)
  })

  test('should match a file name as the browser requests it, percent-encoded', () => {
    touch('space name.png')
    touch('a+b@2x.png')
    const routes = buildRoutes(staticDir)

    expect(browserPath(['space name.png'])).toBe('/space%20name.png')
    expect(routeFor(routes, '/space%20name.png')?.target).toEqual({ kind: 'static' })
    expect(routeFor(routes, '/a+b@2x.png')?.target).toEqual({ kind: 'static' })
  })

  test('should keep %, ?, # and \\ in a name as part of the path', () => {
    expect(browserPath(['100%.png'])).toBe('/100%25.png')
    expect(browserPath(['why?.png'])).toBe('/why%3F.png')
    expect(browserPath(['a#b.png'])).toBe('/a%23b.png')
    expect(browserPath(['a\\b.png'])).toBe('/a%5Cb.png')
  })

  test('should send everything to the app when nothing is staged', () => {
    const routes = buildRoutes(join(staticDir, 'missing'))
    expect(routes).toEqual([{ source: '^/.*$', target: COMPUTE }])
  })

  test('should emit sources the platform regex engine accepts', () => {
    touch('public/assets/app.js')
    touch('weird (1) [2] {3} $4 ^5.png')
    touch('logo.svg')
    for (const route of buildRoutes(staticDir)) {
      expect(() => assertValidRegex(route.source)).not.toThrow()
    }
  })
})

describe('composeManifest', () => {
  test('should validate with a static root and with none', () => {
    touch('robots.txt')
    const compute = { web: { runtime: 'NodeJs-24.x' as const, directory: 'compute/web', entrypoint: 'config/server.js' } }

    const withStatic = composeManifest(buildRoutes(staticDir), compute, true)
    expect(validateHostingManifest(withStatic).staticAssets).toBe('static')

    const apiOnly = composeManifest(buildRoutes(join(staticDir, 'missing')), compute, false)
    expect(validateHostingManifest(apiOnly).staticAssets).toBe('')
  })
})
