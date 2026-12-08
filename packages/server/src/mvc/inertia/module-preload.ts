import { posix } from 'node:path'
import {
  injectedClientManifest,
  injectedClientManifestText,
  loadViteManifest,
  PUBLIC_ASSETS_URL_PREFIX,
  type ViteManifest,
  type ViteManifestEntryObject,
} from '../../http/vite-manifest'

/**
 * `<link rel="modulepreload">` URLs: the entry's static `imports` closure, then the
 * page chunk and its closure; `dynamicImports` are never followed. The page is
 * `./pages/<component>.tsx` beside the entry (the client's default resolver and the
 * generated `pageManifest` agree on it), taken only when the entry lazily imports it.
 */
export function modulePreloadUrls(manifest: ViteManifest, entryUrl: string, component: string): string[] {
  if (!entryUrl.startsWith(PUBLIC_ASSETS_URL_PREFIX)) {
    return []
  }
  const entryFile = entryUrl.slice(PUBLIC_ASSETS_URL_PREFIX.length)
  const entryKey = Object.keys(manifest).find((key) => manifestEntry(manifest, key)?.file === entryFile)
  if (entryKey === undefined) {
    return []
  }

  const keys = new Set<string>([entryKey])
  collectImports(manifest, entryKey, keys)

  const pageKey = posix.join(posix.dirname(entryKey), 'pages', `${component}.tsx`)
  if (manifestEntry(manifest, entryKey)?.dynamicImports?.includes(pageKey) && manifestEntry(manifest, pageKey)) {
    keys.add(pageKey)
    collectImports(manifest, pageKey, keys)
  }
  keys.delete(entryKey)

  const urls = new Set<string>()
  for (const key of keys) {
    const file = manifestEntry(manifest, key)?.file
    if (file && file !== entryFile && file.endsWith('.js')) {
      urls.add(`${PUBLIC_ASSETS_URL_PREFIX}${file}`)
    }
  }
  return [...urls]
}

function manifestEntry(manifest: ViteManifest, key: string): ViteManifestEntryObject | undefined {
  const value = Object.hasOwn(manifest, key) ? manifest[key] : undefined
  return value && !Array.isArray(value) && typeof value.file === 'string' ? value : undefined
}

function collectImports(manifest: ViteManifest, key: string, seen: Set<string>): void {
  for (const imported of manifestEntry(manifest, key)?.imports ?? []) {
    if (!seen.has(imported)) {
      seen.add(imported)
      collectImports(manifest, imported, seen)
    }
  }
}

let cached: { source: string; manifest: ViteManifest | undefined } | undefined

/**
 * The client manifest the preload hints are read from: the one a deploy build
 * injected (`GUREN_VITE_MANIFEST`), else the file `autoConfigureInertiaAssets()`
 * found (`GUREN_INERTIA_CLIENT_MANIFEST`). Memoized per source; a manifest that
 * cannot be read gives no hints rather than failing the render.
 */
export function preloadManifest(): ViteManifest | undefined {
  const injected = injectedClientManifestText()
  const path = process.env.GUREN_INERTIA_CLIENT_MANIFEST?.trim()
  const source = injected ? `injected:${injected}` : path ? `file:${path}` : ''
  if (!source) {
    return undefined
  }
  if (cached?.source !== source) {
    let manifest: ViteManifest | undefined
    try {
      manifest = injected ? injectedClientManifest() : loadViteManifest([path!], 'client', { warnOnMissing: false })
    } catch {
      manifest = undefined
    }
    cached = { source, manifest }
  }
  return cached.manifest
}
