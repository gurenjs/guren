import { describe, expect, it } from 'bun:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { stripAnsi } from 'consola/utils'
import { CLI_BIN_PATH, SERVER_DIST_ENTRY, assertWorkspaceBuilt, createTempWorkspace } from './helpers'

// CI=1 selects consola's basic reporter, which prefixes `consola.log` lines with
// `[log] `; a value piped onward (`key:generate | aws amplifygen3 var set`) keeps it.
async function runBin(args: string[], cwd: string): Promise<{ exitCode: number; stdout: string }> {
  const proc = Bun.spawn(['bun', CLI_BIN_PATH, ...args], {
    cwd,
    env: { ...process.env, CI: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
  return { exitCode, stdout: stripAnsi(stdout) }
}

describe('values meant to be piped', () => {
  it('key:generate prints the bare key under CI', async () => {
    assertWorkspaceBuilt([SERVER_DIST_ENTRY])
    const workspace = await createTempWorkspace('guren-cli-key-')
    try {
      const { exitCode, stdout } = await runBin(['key:generate'], workspace.dir)

      expect(exitCode).toBe(0)
      // A dependency may log while the module graph loads, so one line must be exactly the key.
      const lines = stdout.split('\n').map((line) => line.trim())
      expect(lines.some((line) => /^base64:[A-Za-z0-9+/]{43}=$/.test(line))).toBe(true)
    } finally {
      await workspace.cleanup()
    }
  })

  it('lang:list --json prints parseable JSON under CI', async () => {
    assertWorkspaceBuilt([SERVER_DIST_ENTRY])
    const workspace = await createTempWorkspace('guren-cli-lang-')
    try {
      await mkdir(join(workspace.dir, 'lang', 'en'), { recursive: true })
      await mkdir(join(workspace.dir, 'lang', 'ja'), { recursive: true })

      const { exitCode, stdout } = await runBin(['lang:list', '--json'], workspace.dir)

      expect(exitCode).toBe(0)
      // `[log] [` would start the slice at the prefix and fail to parse.
      expect(JSON.parse(stdout.slice(stdout.indexOf('[')))).toEqual(['en', 'ja'])
    } finally {
      await workspace.cleanup()
    }
  })
})
