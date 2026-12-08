import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { repoRoot } from './workspace-packages.ts'

/**
 * ci.yml drops the trial Bun lane on pull requests with an `exclude` and marks it
 * `trial: true` elsewhere with an `include`, each naming the version as JSON the
 * pin regexes cannot see. Promoting a version without editing both would drop
 * the gating lane from PRs or add a stray unsharded job.
 */
type Matrix = { 'bun-version'?: unknown; exclude?: unknown; include?: unknown }

const ci = Bun.YAML.parse(readFileSync(join(repoRoot, '.github/workflows/ci.yml'), 'utf8')) as {
  jobs: Record<string, { strategy?: { matrix?: Matrix } }>
}
const matrix = ci.jobs['build-and-test']?.strategy?.matrix ?? {}

/** The JSON literals `fromJSON(cond && '<a>' || '<b>')` chooses between: [on a PR, otherwise]. */
function branches(expression: unknown): [unknown, unknown] {
  const match =
    typeof expression === 'string'
      ? /^\$\{\{\s*fromJSON\(github\.event_name == 'pull_request' && '([^']*)' \|\| '([^']*)'\)\s*\}\}$/.exec(expression)
      : null
  if (!match) throw new Error(`Unrecognised matrix expression: ${String(expression)}`)
  return [JSON.parse(match[1]!), JSON.parse(match[2]!)]
}

function versions(entries: unknown): string[] {
  return (entries as Array<{ 'bun-version'?: string }>).map((entry) => entry['bun-version']!)
}

describe('ci.yml trial lane', () => {
  const listed = matrix['bun-version'] as string[]
  const [excludedOnPr, excludedOtherwise] = branches(matrix.exclude)
  const [includedOnPr, includedOtherwise] = branches(matrix.include)
  const trial = (includedOtherwise as Array<{ 'bun-version': string; trial?: boolean }>).filter(
    (entry) => entry.trial === true,
  )

  it('marks every non-first matrix version as a trial lane outside pull requests', () => {
    expect(versions(trial).sort()).toEqual(listed.slice(1).sort())
    expect(versions(includedOtherwise).sort()).toEqual(versions(trial).sort())
  })

  it('excludes exactly the trial versions on a pull request, never the first', () => {
    expect(versions(excludedOnPr).sort()).toEqual(versions(trial).sort())
    expect(versions(excludedOnPr)).not.toContain(listed[0])
  })

  it('adds nothing back on a pull request and excludes nothing otherwise', () => {
    expect(includedOnPr).toEqual([])
    expect(excludedOtherwise).toEqual([])
  })
})
