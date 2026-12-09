import { extname, resolve } from 'node:path'
import type { Application } from './Application'
import { trimTrailingSlashes } from '../support/trim-slashes'
import { isPathWithin, isRealPathWithin } from '../support/contained-path'
import { applyDocumentDisposition } from './static-documents'

declare const Bun: any

// For routes serving names that carry no content hash, unlike Vite's output under
// `/public/assets/`: root files, the vendored Inertia client's entries, transpiled
// sources. A replaced file must reach browsers after a deploy.
export const DEFAULT_CACHE_CONTROL = 'public, max-age=3600'
/**
 * The root-asset extensions served when `rootPublicAssets.extensions` is
 * omitted. Exported because the option *replaces* this list rather than
 * extending it — an app that wants one more extension spreads this rather
 * than restating it, so additions here reach it.
 */
export const DEFAULT_ROOT_PUBLIC_ASSET_EXTENSIONS = [
  '.svg', '.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp', '.avif', '.webmanifest', '.txt',
  '.woff2', '.woff', '.ttf', '.otf',
] as const
/**
 * Must give each extension the media type Hono's `getMimeType` does
 * (`public-assets.test.ts`): `serveStatic` types the same file under `/public/*`.
 */
export const DEFAULT_CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  // Reachable only for an app that opts in via `extensions`, which should not
  // also have to restate the type: as octet-stream a browser refuses them.
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
}

export type RootPublicAssetsConfig = boolean | RootPublicAssetsOptions

export interface RootPublicAssetsOptions {
  /** Enable or disable root-level public asset serving. Defaults to true. */
  enabled?: boolean
  /** List of file extensions to expose from the public directory. */
  extensions?: string[]
  /**
   * Cache-Control header applied to served files. Defaults to `public, max-age=3600`:
   * these names carry no content hash, so they must not be cached as `immutable`.
   */
  cacheControlHeader?: string
  /** Optional prefix filter (e.g. `/assets`). Defaults to all paths. */
  routePrefix?: string
  /** Override content types per extension. */
  contentTypeMap?: Record<string, string>
  /**
   * Serve document types (`.svg`, `.html`, XML) inline rather than as downloads.
   * Defaults to false because uploads land in this directory too, and an SVG
   * navigated to directly is script in the app's own origin. Turn it on only
   * for a directory holding nothing user-supplied.
   */
  inlineDocuments?: boolean
}

type NormalizedConfig = {
  extensions: Set<string>
  cacheControlHeader: string
  routePrefix?: string
  contentTypeMap?: Record<string, string>
  inlineDocuments: boolean
}

export function registerRootPublicAssets(app: Application, publicDir: string, config?: RootPublicAssetsConfig): void {
  const normalized = normalizeConfig(config)

  if (!normalized) {
    return
  }

  if (typeof Bun === 'undefined') {
    console.warn('Root public asset serving is only available when running on Bun; skipping registration.')
    return
  }

  const { extensions, cacheControlHeader, routePrefix, contentTypeMap, inlineDocuments } = normalized
  const normalizedPrefix = routePrefix ? trimTrailingSlashes(routePrefix) || '/' : undefined

  app.hono.use(async (ctx, next) => {
    const path = ctx.req.path

    if (!path || path === '/' || path.startsWith('/public/')) {
      return next()
    }

    if (normalizedPrefix && !path.startsWith(normalizedPrefix)) {
      return next()
    }

    const extension = extname(path).toLowerCase()

    if (!extensions.has(extension)) {
      return next()
    }

    const relativePath = path.replace(/^\/+/, '')

    if (!relativePath) {
      return next()
    }

    const candidatePath = resolve(publicDir, relativePath)

    if (!isPathWithin(publicDir, candidatePath) && candidatePath !== publicDir) {
      return next()
    }

    const file = Bun.file(candidatePath)

    if (!(await file.exists())) {
      return next()
    }

    // Canonicalized only now: `realpath` needs a path that exists.
    if (!(await isRealPathWithin(publicDir, candidatePath))) {
      return next()
    }

    const contentType = contentTypeMap?.[extension] ?? DEFAULT_CONTENT_TYPES[extension] ?? 'application/octet-stream'
    const headers = new Headers({
      'Cache-Control': cacheControlHeader,
      'Content-Type': contentType,
    })

    if (!inlineDocuments) {
      applyDocumentDisposition(headers, contentType)
    }

    return new Response(file, { headers })
  })
}

function normalizeConfig(config?: RootPublicAssetsConfig): NormalizedConfig | undefined {
  if (config === false) {
    return undefined
  }

  if (config === undefined || config === true) {
    return {
      extensions: new Set(DEFAULT_ROOT_PUBLIC_ASSET_EXTENSIONS),
      cacheControlHeader: DEFAULT_CACHE_CONTROL,
      inlineDocuments: false,
    }
  }

  const enabled = config.enabled ?? true

  if (!enabled) {
    return undefined
  }

  const extensions = new Set(
    (config.extensions && config.extensions.length > 0 ? config.extensions : DEFAULT_ROOT_PUBLIC_ASSET_EXTENSIONS).map((ext) =>
      normalizeExtension(ext),
    ),
  )

  return {
    extensions,
    cacheControlHeader: config.cacheControlHeader ?? DEFAULT_CACHE_CONTROL,
    routePrefix: config.routePrefix,
    contentTypeMap: config.contentTypeMap,
    inlineDocuments: config.inlineDocuments ?? false,
  }
}

function normalizeExtension(value: string): string {
  if (!value) {
    return value
  }

  return value.startsWith('.') ? value.toLowerCase() : `.${value.toLowerCase()}`
}
