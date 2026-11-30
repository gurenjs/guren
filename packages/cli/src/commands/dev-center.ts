import { resolve } from 'node:path'

import { defineCommand } from '../define-command'
import { decisionsMismatch, ensureDevCenter, serveDevCenter, stopDevCenter } from '../dev-center-serve'
import { formatInboxLine, inboxSummary } from '../inbox-line'

export const devCenterCommand = defineCommand({
  meta: {
    name: 'dev-center',
    description: 'Serve the Dev Center (/_guren) by itself on a loopback port, with no database and no boot, and record its address in .guren/dev-center/server.json. --ensure starts one for the checkout when none answers and prints its address; --stop stops it.',
  },
  args: {
    ensure: { type: 'boolean', description: 'Print the running Dev Center\'s address, starting one in the background when none answers.' },
    stop: { type: 'boolean', description: 'Stop the Dev Center recorded for this checkout.' },
    port: { type: 'string', description: 'The port to listen on (default: one the system picks).' },
    json: { type: 'boolean', description: 'Print the recorded address as JSON.' },
    app: { type: 'string', description: 'The application root, when not the current directory.' },
  },
  async run({ args }) {
    const cwd = resolve(args.app ?? process.cwd())
    if (args.stop) {
      const stopped = await stopDevCenter(cwd)
      console.log(args.json ? JSON.stringify({ stopped: stopped === 'stopped' }) : stopped === 'stopped' ? 'Dev Center stopped.' : 'No Dev Center is running for this checkout.')
      return
    }
    if (args.ensure) {
      try {
        const { state, started } = await ensureDevCenter({ cwd })
        // Asked even of a server this run started: a flagless start may have won the race.
        const decisions = await decisionsMismatch(state)
        console.log(args.json ? JSON.stringify({ url: state.url, pid: state.pid, cwd: state.cwd, started, ...(decisions ? { decisions } : {}) }, null, 2) : `Dev Center: ${state.url}${decisions ? ` (${decisions})` : ''}`)
      } catch (error) {
        // On stdout with the same prefix, so the session-start hook, which keeps only that line, says why.
        console.log(args.json ? JSON.stringify({ error: (error as Error).message }) : `Dev Center: not started (${(error as Error).message})`)
        process.exitCode = 1
      }
      return
    }
    const port = args.port === undefined ? 0 : Number(args.port)
    if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error(`--port must be a port number, not ${args.port}`)
    const result = await serveDevCenter({ cwd, port })
    if ('running' in result) {
      const decisions = await decisionsMismatch(result.running)
      console.log(`Dev Center is already running for this checkout: ${result.running.url}${decisions ? `\nDecisions are off: ${decisions}.` : ''}`)
      if (decisions) process.exitCode = 1
      return
    }
    const { serving } = result
    console.log(args.json ? JSON.stringify({ url: serving.state.url, pid: serving.state.pid, cwd: serving.state.cwd }, null, 2) : `Dev Center: ${serving.state.url}`)
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => void serving.stop())
    await serving.closed
  },
})

export const inboxCommand = defineCommand({
  meta: {
    name: 'inbox',
    description: 'Print how many decisions wait on a person and the Dev Center\'s address, as one line to end a hand-off with (RFC 0040 §12). Starts the Dev Center when none answers. --remote also counts pull requests and issues through gh.',
  },
  args: {
    remote: { type: 'boolean', description: 'Also read the open pull requests and issues through gh.' },
    json: { type: 'boolean', description: 'Print the counts as JSON.' },
    app: { type: 'string', description: 'The application root, when not the current directory.' },
  },
  async run({ args }) {
    const summary = await inboxSummary(resolve(args.app ?? process.cwd()), { remote: args.remote === true })
    console.log(args.json ? JSON.stringify(summary, null, 2) : formatInboxLine(summary))
  },
})
