import { lstat, readFile, rm, writeFile } from 'node:fs/promises'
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

function normalize(fileName: string): string {
  return fileName.replace(/\\/gu, '/')
}

/** The emitted file names worth a `.br`/`.gz` sibling by name: compressible, and not Vite's own bookkeeping. */
export function precompressCandidates(fileNames: readonly string[]): string[] {
  return fileNames
    .map(normalize)
    .filter((fileName) => !fileName.startsWith('.vite/') && COMPRESSIBLE_EXTENSIONS.has(path.posix.extname(fileName).toLowerCase()))
}

async function readWritten(file: string): Promise<Buffer | undefined> {
  try {
    return await readFile(file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/**
 * Encodes the emitted files as they are on disk, keeping each encoding that
 * comes out smaller, then removes every other `.br`/`.gz` beside an emitted file:
 * a leftover from an earlier build must not be served for new bytes. Siblings of
 * files this build did not emit are left alone. Paths are relative to `outDir`.
 */
export async function syncPrecompressedSiblings(
  outDir: string,
  emitted: readonly string[],
  options: { compress: boolean },
): Promise<{ written: string[]; removed: string[] }> {
  const fileNames = emitted.map(normalize)
  const emittedSet = new Set(fileNames)
  const written = new Set<string>()
  const removed: string[] = []

  if (options.compress) {
    await Promise.all(
      precompressCandidates(fileNames).map(async (fileName) => {
        const bytes = await readWritten(path.join(outDir, fileName))
        if (!bytes || bytes.byteLength < PRECOMPRESS_MIN_BYTES) return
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
            written.add(`${fileName}${suffix}`)
          }
        }
      }),
    )
  }

  for (const fileName of fileNames) {
    for (const suffix of PRECOMPRESSED_SUFFIXES) {
      const sibling = `${fileName}${suffix}`
      if (written.has(sibling) || emittedSet.has(sibling)) continue
      const file = path.join(outDir, sibling)
      const present = await lstat(file).then(
        () => true,
        (error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return false
          throw error
        },
      )
      if (present) {
        await rm(file, { force: true })
        removed.push(sibling)
      }
    }
  }

  return { written: [...written].sort(), removed: removed.sort() }
}
