import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { repoRoot } from './workspace-packages.ts'

/**
 * Linux gives an outgoing connection a local port from 32768-60999, and a service container
 * whose host port one of them holds fails the job before its first step ("address already in
 * use"). Compose's 54322 and 33306 are in that range, and stopped 14 of the 300 CI runs up to
 * 2026-12-31 that way; redis on 6379, below it, stopped none.
 */
const FIRST_EPHEMERAL_PORT = 32_768
const WORKFLOW_DIR = join(repoRoot, '.github/workflows')

type Job = { services?: Record<string, { ports?: unknown[] }> }

const mappings = [...new Bun.Glob('*.{yml,yaml}').scanSync({ cwd: WORKFLOW_DIR })].sort().flatMap((file) => {
  const { jobs = {} } = Bun.YAML.parse(readFileSync(join(WORKFLOW_DIR, file), 'utf8')) as { jobs?: Record<string, Job> }
  return Object.entries(jobs).flatMap(([job, { services = {} }]) =>
    Object.entries(services).flatMap(([service, { ports = [] }]) =>
      ports.map((port) => [`${file} ${job} ${service}`, String(port)] as const),
    ),
  )
})

describe('workflow service ports', () => {
  it('finds the service containers', () => {
    expect(mappings.map(([where]) => where)).toContain('ci.yml build-and-test postgres')
  })

  it.each(mappings)('%s maps %s below the ephemeral range', (_where, mapping) => {
    const hostPort = /^(\d+):\d+$/.exec(mapping)?.[1]
    expect(hostPort).toBeDefined()
    expect(Number(hostPort)).toBeLessThan(FIRST_EPHEMERAL_PORT)
  })
})
