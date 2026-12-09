#!/usr/bin/env bun
/**
 * The setup page of the guren-new-app skill. It never runs create-guren-app:
 * the agent does, from the `command` this prints.
 * Every word of `command` comes from an allowlist here, since it reaches a shell.
 * The catalog audit holds ../assets/setup-options.json and each quoted `--flag`
 * in this file to create-guren-app's own lists and declared flags.
 */
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

interface Choice {
  value: string
  label: string
  description?: string
}

interface Blueprint extends Choice {
  pages: boolean
  auth: 'optional' | 'included' | 'unavailable'
}

export interface SetupOptions {
  blueprints: Blueprint[]
  databases: Choice[]
  modes: Choice[]
  agents: Choice[]
}

export interface Selection {
  name: string
  blueprint: string
  db: string
  mode: string | null
  auth: boolean
  agents: string[]
  git: boolean
}

export type Judged = { ok: true; selection: Selection; command: string[] } | { ok: false; error: string }

const ASSETS_DIR = join(import.meta.dir, '..', 'assets')
const NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/
const DEFAULT_TIMEOUT_SECONDS = 30 * 60
const MAX_BODY_BYTES = 16 * 1024

export function loadSetupOptions(): SetupOptions {
  return JSON.parse(readFileSync(join(ASSETS_DIR, 'setup-options.json'), 'utf8')) as SetupOptions
}

/** Whether create-guren-app would refuse `target`: anything there but an empty directory. A link is not followed. */
function isTaken(target: string): boolean {
  const stat = lstatSync(target, { throwIfNoEntry: false })
  if (!stat) return false
  if (!stat.isDirectory()) return true
  try {
    return readdirSync(target).length > 0
  } catch {
    return true
  }
}

function oneOf(list: readonly Choice[], value: unknown): string | undefined {
  return list.find((choice) => choice.value === value)?.value
}

export function judgeSelection(input: unknown, options: SetupOptions, cwd: string): Judged {
  if (typeof input !== 'object' || input === null) return { ok: false, error: 'The request holds no selection.' }
  const raw = input as Record<string, unknown>

  const name = typeof raw.name === 'string' ? raw.name : ''
  if (!NAME_PATTERN.test(name)) {
    return { ok: false, error: 'Name the app in lowercase letters, digits, dots, dashes or underscores, starting with a letter or digit.' }
  }
  if (isTaken(resolve(cwd, name))) {
    return { ok: false, error: `${name} already exists here and is not an empty directory.` }
  }

  const blueprint = options.blueprints.find((candidate) => candidate.value === raw.blueprint)
  if (!blueprint) return { ok: false, error: 'Pick a starter.' }
  const db = oneOf(options.databases, raw.db)
  if (!db) return { ok: false, error: 'Pick a database.' }
  const mode = blueprint.pages ? oneOf(options.modes, raw.mode) : null
  if (mode === undefined) return { ok: false, error: 'Pick a rendering mode.' }

  const asked: unknown[] | undefined = Array.isArray(raw.agents) ? raw.agents : undefined
  if (!asked) return { ok: false, error: 'The agent list is not a list.' }
  const agents = options.agents.map((agent) => agent.value).filter((value) => asked.includes(value))
  if (agents.length !== new Set(asked).size) return { ok: false, error: 'The agent list names an agent this page does not offer.' }

  const selection: Selection = {
    name,
    blueprint: blueprint.value,
    db,
    mode,
    auth: blueprint.auth === 'optional' && raw.auth === true,
    agents,
    git: raw.git === true,
  }
  const command = [
    'bunx',
    'create-guren-app',
    name,
    '--blueprint',
    selection.blueprint,
    '--db',
    selection.db,
    ...(selection.mode ? ['--mode', selection.mode] : []),
    ...(selection.auth ? ['--auth'] : []),
    '--agents',
    agents.length > 0 ? agents.join(',') : 'none',
    // Left out, a terminal run would ask.
    selection.git ? '--git' : '--no-git',
  ]
  return { ok: true, selection, command }
}

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? undefined : process.argv[index + 1]
}

function serve(): void {
  const cwd = process.cwd()
  const options = loadSetupOptions()
  const page = readFileSync(join(ASSETS_DIR, 'setup.html'), 'utf8')
  const asked = flag('name') ?? ''
  const suggestedName = NAME_PATTERN.test(asked) ? asked : 'my-app'
  const timeoutSeconds = Number(flag('timeout')) > 0 ? Number(flag('timeout')) : DEFAULT_TIMEOUT_SECONDS
  let settled = false

  const finish = (line: string, code: number): void => {
    if (settled) return
    settled = true
    // Bun's process.exit() drops a stdout write still queued on a pipe.
    setTimeout(() => process.stdout.write(`${line}\n`, () => process.exit(code)), 150)
  }
  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: Number(flag('port')) > 0 ? Number(flag('port')) : 0,
    maxRequestBodySize: MAX_BODY_BYTES,
    async fetch(request) {
      const url = new URL(request.url)
      const hosts = [`127.0.0.1:${server.port}`, `localhost:${server.port}`]
      // Host stops DNS rebinding; Origin stops another page on this machine from posting a selection.
      if (!hosts.includes(request.headers.get('host') ?? '')) return json({ error: 'Unknown host.' }, 403)

      if (request.method === 'GET' && url.pathname === '/') {
        return new Response(page, {
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
          },
        })
      }
      if (request.method === 'GET' && url.pathname === '/options.json') return json({ cwd, suggestedName, ...options })
      if (request.method !== 'POST') return json({ error: 'Not found.' }, 404)

      const origin = request.headers.get('origin')
      if (!origin || !hosts.includes(origin.replace(/^http:\/\//, ''))) return json({ error: 'Unknown origin.' }, 403)
      if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return json({ error: 'Send JSON.' }, 415)
      if (settled) return json({ error: 'This page already sent its answer.' }, 409)

      if (url.pathname === '/cancel') {
        finish('GUREN_SETUP_CANCELLED', 0)
        return json({ cancelled: true })
      }
      if (url.pathname !== '/preview' && url.pathname !== '/submit') return json({ error: 'Not found.' }, 404)

      let body: unknown
      try {
        body = await request.json()
      } catch {
        return json({ error: 'The request is not JSON.' }, 400)
      }
      // A second answer can arrive while this one's body was being read.
      if (settled) return json({ error: 'This page already sent its answer.' }, 409)
      const judged = judgeSelection(body, options, cwd)
      if (!judged.ok) return json({ error: judged.error }, 422)
      if (url.pathname === '/submit') {
        finish(`GUREN_SETUP_RESULT ${JSON.stringify({ selection: judged.selection, command: judged.command })}`, 0)
      }
      return json({ command: judged.command })
    },
  })

  console.log(`GUREN_SETUP_URL http://127.0.0.1:${server.port}/`)
  setTimeout(() => finish('GUREN_SETUP_TIMEOUT', 1), timeoutSeconds * 1000)
}

if (import.meta.main) serve()
