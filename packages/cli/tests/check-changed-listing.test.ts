import { describe, expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { createTempWorkspace, runCliBinCaptured, writeWorkspaceFiles } from './helpers'

// Logs each `git merge-base HEAD main` the CLI spawns, one per changed-file listing.
const countListings = (logFile: string) => `
import { mock } from 'bun:test'
import { appendFileSync } from 'node:fs'
import * as childProcess from 'node:child_process'
const original = { ...childProcess }
mock.module('node:child_process', () => ({ ...original, spawn: (command, args, options) => {
  if (command === 'git' && Array.isArray(args) && args.join(' ') === 'merge-base HEAD main') appendFileSync(${JSON.stringify(logFile)}, 'listing\\n')
  return original.spawn(command, args, options)
} }))
`

function git(cwd: string, ...args: string[]): void {
  const result = Bun.spawnSync(['git', ...args], {
    cwd,
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
  })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
}

describe('check --changed', () => {
  test('lists the changed files once and judges the destructive-migration rule against that listing', async () => {
    const workspace = await createTempWorkspace('guren-check-changed-listing-')
    try {
      const logFile = join(workspace.dir, 'listings.log')
      await writeWorkspaceFiles(workspace.dir, {
        'package.json': '{ "name": "listing-fixture", "private": true }\n',
        'db/migrations/0001_create/migration.sql': 'CREATE TABLE "posts" ("id" serial, "bio" text);\n',
      })
      git(workspace.dir, 'init', '-q', '-b', 'main')
      git(workspace.dir, 'add', '.')
      git(workspace.dir, 'commit', '-q', '-m', 'history')
      git(workspace.dir, 'checkout', '-q', '-b', 'feature')
      await writeWorkspaceFiles(workspace.dir, {
        'count.ts': countListings(logFile),
        'db/migrations/0002_drop_bio/migration.sql': 'ALTER TABLE "posts" DROP COLUMN "bio";\n',
      })

      const result = await runCliBinCaptured(['check', '--changed', '--json'], workspace.dir,
        { preload: join(workspace.dir, 'count.ts') })

      expect(result.stdout).toContain('migrations-destructive:db/migrations/0002_drop_bio/migration.sql:1')
      expect((await readFile(logFile, 'utf8')).split('\n').filter(Boolean)).toHaveLength(1)
    } finally {
      await workspace.cleanup()
    }
  })
})
