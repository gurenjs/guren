/**
 * The person's own `gh`, as the Dev Center and `factory:status --remote` reach GitHub (RFC 0040 §12): every call
 * names the host the checkout's repository lives on, and a failure is a result carrying stderr, never a throw.
 */
import { runCaptured } from './subprocess'

/** The label `guren sweep --file` keeps its issues under (RFC 0040 §10), which the inbox still reads as intake. */
export const SWEEP_LABEL = 'guren:sweep'
/** The numbers issue's label: one an inbox reads as triaged, since the issue holds no work. */
export const SWEEP_NUMBERS_LABEL = 'guren:sweep-numbers'

export type GhResult = { ok: true; stdout: string } | { ok: false; stderr: string }
export type GhRunner = (args: readonly string[], cwd: string) => Promise<GhResult>

export const defaultGh: GhRunner = async (args, cwd) => {
  const result = await runCaptured(['gh', ...args], cwd, { timeoutMs: 30_000 }).catch((error: Error) => ({ exitCode: 1, timedOut: false, stdout: '', stderr: error.message }))
  return result.exitCode === 0 && !result.timedOut ? { ok: true, stdout: result.stdout } : { ok: false, stderr: result.stderr }
}

export interface GhRepository {
  host: string
  /** `owner/repo`. */
  name: string
  defaultBranch: string
  /** `repos/<owner>/<repo>`, each part encoded, for `gh api`. */
  apiPath: string
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).host
  } catch {
    return undefined
  }
}

/** The repository `gh` resolves for `cwd`, or `undefined` with no `gh`, no login or no GitHub remote. */
export async function ghRepository(gh: GhRunner, cwd: string): Promise<GhRepository | undefined> {
  const result = await gh(['repo', 'view', '--json', 'url,nameWithOwner,defaultBranchRef', '--jq', '.url + " " + .nameWithOwner + " " + .defaultBranchRef.name'], cwd)
  const [url, name, defaultBranch] = result.ok ? result.stdout.trim().split(' ') : []
  const host = url ? hostOf(url) : undefined
  if (!host || !name || !defaultBranch || !name.includes('/')) return undefined
  const [owner, repo] = name.split('/').map(encodeURIComponent)
  return { host, name, defaultBranch, apiPath: `repos/${owner}/${repo}` }
}
