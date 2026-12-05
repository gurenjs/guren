import { existsSync, readdirSync, statSync } from 'node:fs'
import { extname, join, relative, sep } from 'node:path'
import type { HostingManifest, RouteConfiguration } from '@aws-amplifygen3/deployment-manifest'
import {
  CLIENT_ASSETS_URL_PREFIX,
  DOCUMENT_ASSET_EXTENSIONS,
  DOCUMENT_ASSET_HEADERS,
} from '@guren/core/internal/deploy-build'

/** The compute name the build gives the app's server. */
export const COMPUTE_NAME = 'web'

/** The artifact's static root, relative to the output directory. */
export const STATIC_ASSETS_DIR = 'static'

/**
 * Sent with Vite's content-hashed chunks. The CDN sends `no-cache` for every
 * static file otherwise (RFC 0045 Appendix A). Set on the static target, which
 * applies it only to a file it serves, so a missing chunk's 404 never carries it.
 */
export const HASHED_ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable'

const GET_HEAD: NonNullable<RouteConfiguration['methods']> = ['GET', 'HEAD']
const DOCUMENT_EXTENSIONS: ReadonlySet<string> = new Set(DOCUMENT_ASSET_EXTENSIONS)
const HASHED_ASSETS_DIR = CLIENT_ASSETS_URL_PREFIX.slice(1, -1).split('/')

/**
 * Escape `value` for a route `source`, which the platform compiles with
 * fancy-regex. The set the spike's routes passed `assertValidRegex()` and the CDN
 * with; `/` and `-` stay literal there.
 */
export function escapeRouteSource(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The URL path a browser requests for a file at `segments` under the static
 * root. Percent-encoded as the URL parser encodes a path, since the platform
 * matches `source` against the raw request path; `%`, `?`, `#` and `\` are
 * encoded first so the parser reads them as part of the name.
 */
export function browserPath(segments: readonly string[]): string {
  const escaped = segments.map((segment) =>
    segment.replace(/%/g, '%25').replace(/\?/g, '%3F').replace(/#/g, '%23').replace(/\\/g, '%5C'),
  )
  return new URL(`/${escaped.join('/')}`, 'https://route.invalid').pathname
}

function exactSource(segments: readonly string[]): string {
  return `^${escapeRouteSource(browserPath(segments))}$`
}

function prefixSource(segments: readonly string[]): string {
  return `^${escapeRouteSource(browserPath(segments))}/.*$`
}

function isDocument(name: string): boolean {
  return DOCUMENT_EXTENSIONS.has(extname(name).slice(1).toLowerCase())
}

function sameSegments(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((segment, index) => segment === b[index])
}

function listFiles(dir: string): string[][] {
  const files: string[][] = []
  const walk = (current: string) => {
    for (const name of readdirSync(current).sort()) {
      const path = join(current, name)
      if (statSync(path).isDirectory()) {
        walk(path)
      } else {
        files.push(relative(dir, path).split(sep))
      }
    }
  }
  walk(dir)
  return files
}

/**
 * The routes for a staged static tree, first match wins (RFC 0045 §3): the
 * hashed chunks, every document file with the document headers, every other
 * entry at the root (and beside the hashed chunks under `public/`), then the app.
 * Each staged file is claimed by one route of its own at most.
 */
export function buildRoutes(staticDir: string, computeName: string = COMPUTE_NAME): RouteConfiguration[] {
  const compute = { kind: 'compute' as const, computeName }
  const files = existsSync(staticDir) ? listFiles(staticDir) : []
  const underHashedAssets = (file: readonly string[]) =>
    sameSegments(file.slice(0, HASHED_ASSETS_DIR.length), HASHED_ASSETS_DIR)

  const routes: RouteConfiguration[] = []
  if (files.some(underHashedAssets)) {
    routes.push({
      source: prefixSource(HASHED_ASSETS_DIR),
      methods: GET_HEAD,
      target: { kind: 'static', cacheControl: HASHED_ASSET_CACHE_CONTROL },
    })
  }

  for (const file of files) {
    if (!underHashedAssets(file) && isDocument(file[file.length - 1]!)) {
      routes.push({
        source: exactSource(file),
        methods: GET_HEAD,
        target: { kind: 'static' },
        headers: { ...DOCUMENT_ASSET_HEADERS },
      })
    }
  }

  const entryRoutes = (parent: readonly string[], skip: ReadonlySet<string>) => {
    const dir = join(staticDir, ...parent)
    for (const name of readdirSync(dir).sort()) {
      if (skip.has(name)) {
        continue
      }
      const segments = [...parent, name]
      if (statSync(join(dir, name)).isDirectory()) {
        routes.push({ source: prefixSource(segments), methods: GET_HEAD, target: { kind: 'static' }, fallback: compute })
      } else if (!isDocument(name)) {
        routes.push({ source: exactSource(segments), methods: GET_HEAD, target: { kind: 'static' } })
      }
    }
  }

  if (existsSync(staticDir)) {
    const [hashedParent, hashedLeaf] = HASHED_ASSETS_DIR as [string, string]
    const parentPath = join(staticDir, hashedParent)
    const parentIsDir = existsSync(parentPath) && statSync(parentPath).isDirectory()
    entryRoutes([], parentIsDir ? new Set([hashedParent]) : new Set())
    if (parentIsDir) {
      entryRoutes([hashedParent], new Set([hashedLeaf]))
    }
  }

  routes.push({ source: '^/.*$', target: compute })
  return routes
}

/** The deployment manifest for `routes` and the contributed compute. */
export function composeManifest(
  routes: RouteConfiguration[],
  compute: HostingManifest['compute'],
  hasStaticFiles: boolean,
): HostingManifest {
  return {
    version: 1,
    routes,
    compute,
    // An empty string is how the platform reads "no static root" (API-only apps).
    staticAssets: hasStaticFiles ? STATIC_ASSETS_DIR : '',
  }
}
