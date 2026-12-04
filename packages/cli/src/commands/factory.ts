import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'

import { markCommandFailed } from '../command-status'
import { defineCommand } from '../define-command'
import { toPosixRelative } from '../discovery'
import { factoryStatus, formatFactoryStatus, repositoryRoot } from '../factory-status'

export const factoryStatusCommand = defineCommand({
  meta: {
    name: 'factory:status',
    description: 'Report, per stage of the line (RFC 0040 §2), whether the application has what the line needs there: ready, partial, missing or unknown, with what was read and the command that fixes it. Writes no file; the review stage introspects the app; --remote reads the default branch\'s rules through gh.',
  },
  args: {
    remote: { type: 'boolean', description: 'Read the repository\'s rules on GitHub through gh for the merge stage.' },
    json: { type: 'boolean', description: 'Print the report as JSON.' },
    app: { type: 'string', description: 'The application root, when not the current directory.' },
  },
  async run({ args }) {
    const report = await factoryStatus(resolve(args.app ?? process.cwd()), { remote: args.remote === true })
    console.log(args.json ? JSON.stringify(report, null, 2) : formatFactoryStatus(report))
  },
})

export const sweepCommand = defineCommand({
  meta: {
    name: 'sweep',
    description: 'Read the commands that report without writing (audit\'s dependency advisories, agent:sync --dry-run, check --docs, check --spec, change:policy --check, factory:status) and group what they report by finding class (RFC 0040 §10). Writes nothing; --file keeps one GitHub issue per class through gh, opening, rewriting or closing it; --numbers adds the previous month\'s change:stats --remote, which --file keeps in one pinned issue (§11).',
  },
  args: {
    file: { type: 'boolean', description: 'Open, rewrite or close one issue per finding class on GitHub through gh, labelled guren:sweep; with --numbers, also keep the numbers issue.' },
    numbers: { type: 'boolean', description: 'Read the previous calendar month (UTC) with change:stats --remote; with --file, write it into one pinned issue labelled guren:sweep-numbers.' },
    json: { type: 'boolean', description: 'Print the report (and, with --file, what was done to each issue) as JSON.' },
    app: { type: 'string', description: 'The application root, when not the current directory.' },
  },
  async run({ args }) {
    const cwd = resolve(args.app ?? process.cwd())
    const { formatSweep, runSweep } = await import('../sweep')
    const report = await runSweep(cwd)
    const numbersModule = args.numbers ? await import('../sweep-numbers') : undefined
    let numbers: Awaited<ReturnType<NonNullable<typeof numbersModule>['readMonthNumbers']>> | undefined
    const failures: string[] = []
    if (numbersModule) {
      try {
        numbers = await numbersModule.readMonthNumbers(cwd)
      } catch (error) {
        failures.push(`The numbers could not be read: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (!args.file) {
      const text = [formatSweep(report), ...(numbers && numbersModule ? [numbersModule.formatSweepNumbers(numbers)] : [])].join('\n\n')
      console.log(args.json ? JSON.stringify({ ...report, ...(numbers ? { numbers } : {}) }, null, 2) : text)
      for (const failure of failures) console.error(failure)
      if (failures.length > 0) markCommandFailed()
      return
    }
    const { fileSweepIssues, formatSweepIssues } = await import('../sweep-issues')
    const { defaultGh } = await import('../github-cli')
    // git names the top level by its real path, which differs from cwd under a linked directory such as /tmp on macOS.
    const app = toPosixRelative(await realpath(await repositoryRoot(cwd)), await realpath(cwd))
    let issues: Awaited<ReturnType<typeof fileSweepIssues>> | undefined
    try {
      issues = await fileSweepIssues(cwd, report, { gh: defaultGh, app })
      if (issues.some((issue) => issue.action === 'failed')) failures.push('An issue could not be written.')
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error))
    }
    let numbersIssue: Awaited<ReturnType<NonNullable<typeof numbersModule>['fileSweepNumbers']>> | undefined
    if (numbers && numbersModule) {
      try {
        numbersIssue = await numbersModule.fileSweepNumbers(cwd, numbers, { gh: defaultGh, app })
        if (numbersIssue.action === 'failed') failures.push('The numbers issue could not be written.')
        if (numbersIssue.closeFailed) failures.push('A duplicate numbers issue could not be closed.')
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error))
      }
    }
    const text = [
      formatSweep(report),
      ...(issues ? [formatSweepIssues(issues)] : []),
      ...(numbers && numbersModule ? [numbersModule.formatSweepNumbers(numbers, numbersIssue)] : []),
    ].join('\n\n')
    console.log(args.json ? JSON.stringify({ ...report, ...(issues ? { issues } : {}), ...(numbers ? { numbers } : {}), ...(numbersIssue ? { numbersIssue } : {}) }, null, 2) : text)
    for (const failure of failures) console.error(failure)
    if (failures.length > 0) markCommandFailed()
  },
})
