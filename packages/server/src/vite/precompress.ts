import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'

const brotli = promisify(brotliCompress)
const gzipAsync = promisify(gzip)

/**
 * Extensions whose Hono mime type passes `COMPRESSIBLE_CONTENT_TYPE_REGEX`, the
 * test `serveStatic({ precompressed })` applies before it looks for a sibling:
 * a sibling written for any other type would never be served.
 */
const COMPRESSIBLE_EXTENSIONS = new Set(['.js', '.mjs', '.css', '.svg', '.json', '.html', '.txt', '.xml', '.map', '.wasm'])

/** Below this, the encoded body plus `Content-Encoding` saves next to nothing. */
export const PRECOMPRESS_MIN_BYTES = 1024

/** The suffixes `serveStatic({ precompressed })` looks for, in the order it prefers them. */
export const PRECOMPRESSED_SUFFIXES = ['.br', '.gz'] as const

export interface PrecompressItem {
  fileName: string
  type: 'chunk' | 'asset'
  code?: string
  source?: string | Uint8Array
}

/** The emitted files worth a `.br`/`.gz` sibling: compressible, large enough, and not Vite's own bookkeeping. */
export function precompressCandidates(items: readonly PrecompressItem[]): { fileName: string; bytes: Uint8Array }[] {
  const encoder = new TextEncoder()
  const candidates: { fileName: string; bytes: Uint8Array }[] = []

  for (const item of items) {
    const fileName = item.fileName.replace(/\\/gu, '/')
    if (fileName.startsWith('.vite/') || !COMPRESSIBLE_EXTENSIONS.has(path.posix.extname(fileName).toLowerCase())) {
      continue
    }
    const content = item.type === 'chunk' ? item.code : item.source
    if (content === undefined) {
      continue
    }
    const bytes = typeof content === 'string' ? encoder.encode(content) : content
    if (bytes.byteLength >= PRECOMPRESS_MIN_BYTES) {
      candidates.push({ fileName, bytes })
    }
  }

  return candidates
}

/**
 * Writes `<file>.br` and `<file>.gz` beside each candidate in `outDir`, skipping
 * an encoding that does not come out smaller. Returns the paths written,
 * relative to `outDir`. Runs once per production build, so it spends the time
 * on the highest levels.
 */
export async function writePrecompressedSiblings(outDir: string, items: readonly PrecompressItem[]): Promise<string[]> {
  const written: string[] = []

  await Promise.all(
    precompressCandidates(items).map(async ({ fileName, bytes }) => {
      const [br, gz] = await Promise.all([
        brotli(bytes, {
          params: {
            [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
            [constants.BROTLI_PARAM_SIZE_HINT]: bytes.byteLength,
          },
        }),
        gzipAsync(bytes, { level: constants.Z_BEST_COMPRESSION }),
      ])
      for (const [suffix, encoded] of [['.br', br], ['.gz', gz]] as const) {
        if (encoded.byteLength < bytes.byteLength) {
          await writeFile(path.join(outDir, `${fileName}${suffix}`), encoded)
          written.push(`${fileName}${suffix}`)
        }
      }
    }),
  )

  return written.sort()
}
