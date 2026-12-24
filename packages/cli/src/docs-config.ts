import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { findFirstLoadable } from './discovery'

/** The default export of `config/docs.ts`. */
export interface DocsConfig {
  /** Frontmatter `status` values another documentation tool owns, accepted beside the OKF ones. */
  statuses?: string[]
}

export interface LoadedDocsConfig {
  statuses: string[]
  /** Set when the file exists but failed to load or has an unexpected shape; `statuses` is then empty. */
  loadError?: string
}

export const DOCS_CONFIG_FILES = ['config/docs.ts', 'config/docs.js', 'config/docs.mjs']

/** Loads `config/docs.{ts,js,mjs}`. The file is optional: without one there is no `loadError`. */
export async function loadDocsConfig(cwd: string): Promise<LoadedDocsConfig> {
  const file = await findFirstLoadable(cwd, DOCS_CONFIG_FILES)
  if (file === null) return { statuses: [] }

  let config: unknown
  try {
    config = ((await import(pathToFileURL(resolve(cwd, file)).href)) as { default?: unknown }).default
  } catch (error) {
    return { statuses: [], loadError: `Failed to load ${file}: ${error instanceof Error ? error.message : String(error)}` }
  }

  const problem = shapeProblem(config)
  if (problem) return { statuses: [], loadError: `${file} ${problem}` }
  return { statuses: (config as DocsConfig).statuses ?? [] }
}

function shapeProblem(config: unknown): string | undefined {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    return 'must export a default object with a `statuses` array.'
  }
  // A misspelt key would read as no statuses, and nothing would say why the warnings stayed.
  const unknownKey = Object.keys(config).find((key) => key !== 'statuses')
  if (unknownKey !== undefined) return `has no option \`${unknownKey}\`; the one it takes is \`statuses\`.`
  const { statuses } = config as { statuses?: unknown }
  if (statuses === undefined) return undefined
  if (!Array.isArray(statuses) || statuses.some((status) => typeof status !== 'string' || status.trim() === '')) {
    return 'must list `statuses` as non-empty strings.'
  }
  return undefined
}
