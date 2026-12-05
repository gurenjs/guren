import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'

import { redactSecrets } from '../change/evidence'
import { CliError } from '../cli-error'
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

export const releaseCheckCommand = defineCommand({
  meta: {
    name: 'release:check',
    description: 'What a deploy workflow runs before it deploys (RFC 0040 §5, §9): routes on the prototype fixture, read from the introspected app. `none` and `dark` (every one left dark by prototype: { inProduction: \'skip\' }) pass; `refused` (a production boot refuses them) and `unread` (not read, where a routes file passes the handler) exit 1. Writes nothing; --json prints what release:record --check reads.',
  },
  args: {
    json: { type: 'boolean', description: 'Print the result as JSON.' },
    app: { type: 'string', description: 'The application root, when not the current directory.' },
  },
  async run({ args }) {
    const cwd = resolve(args.app ?? process.cwd())
    const { describePrototypeRoute, runReleaseCheck } = await import('../release-check')
    const check = await runReleaseCheck(cwd)
    const { prototype } = check
    if (args.json) console.log(JSON.stringify(check, null, 2))
    else {
      const routes = prototype.routes.map(describePrototypeRoute).join(', ')
      const text = {
        none: 'Prototype routes: none.',
        dark: `Prototype routes: ${prototype.routes.length} left dark in production (${routes}); a production boot answers them 404.`,
        refused: `Prototype routes: ${prototype.routes.length} still on the fixture (${routes}); a production boot refuses them, so the release holds.`,
        unread: `Prototype routes: not read. ${prototype.reason ?? ''}`.trim(),
      }[prototype.status]
      console.log(prototype.status !== 'unread' && prototype.reason ? `${text} ${prototype.reason}` : text)
    }
    if (prototype.status === 'refused' || prototype.status === 'unread') markCommandFailed()
  },
})

export const releaseRecordCommand = defineCommand({
  meta: {
    name: 'release:record',
    description: 'Write the release record a deploy workflow keeps (RFC 0040 §9): the commit checked out, the pull requests and change records since the previous release (--since, or --previous-from a deploy workflow\'s records), the environment, the migrations added since then with their destructive-migration judgement, the prototype routes release:check found (--check), the deploy outcome and the post-deploy landmark check. Writes release.json and release.md into .guren/releases/ (or -o); reads no database; exits 1 when the prototype routes held the release or did not read, or the landmark check failed, was inconclusive or did not read.',
  },
  args: {
    environment: { type: 'string', description: 'The environment deployed to: letters, digits, ".", "_" or "-", at most 64.', required: true },
    since: { type: 'string', description: 'The previous release\'s full commit SHA; empty for a first release.' },
    'previous-from': { type: 'string', description: 'The deploy workflow\'s file (deploy.yml): the previous release is its newest run for this environment whose record says the deploy succeeded, read through gh.' },
    'deploy-outcome': { type: 'string', description: 'How the deploy step ended: success, failure, cancelled, skipped or unknown (the default).' },
    check: { type: 'string', description: 'The JSON release:check --json wrote before the deploy; absent when no check ran.' },
    doctor: { type: 'string', description: 'The JSON browser:doctor --landmarks-only --json wrote after the deploy; absent when no check ran.' },
    output: { type: 'string', alias: 'o', description: 'Where to write the record, from the invocation directory; defaults to the app\'s .guren/releases/.' },
    remote: { type: 'boolean', default: true, description: 'Look the pull requests and their change records up through gh (--no-remote skips it).' },
    json: { type: 'boolean', description: 'Print the record as JSON instead of Markdown.' },
    app: { type: 'string', description: 'The application root, when not the current directory.' },
  },
  async run({ args }) {
    const cwd = resolve(args.app ?? process.cwd())
    const { DEPLOY_OUTCOMES, RELEASE_DIR, recordRelease, releaseFailed, renderReleaseMarkdown, writeReleaseRecord } = await import('../release-record')
    const outcome = args['deploy-outcome'] ?? 'unknown'
    if (!(DEPLOY_OUTCOMES as readonly string[]).includes(outcome)) throw new CliError(`--deploy-outcome must be one of ${DEPLOY_OUTCOMES.join(', ')}: ${JSON.stringify(outcome)}`)
    let record: Awaited<ReturnType<typeof recordRelease>>
    try {
      record = await recordRelease(cwd, {
        environment: args.environment,
        ...(args.since !== undefined ? { since: args.since } : {}),
        ...(args['previous-from'] !== undefined ? { previousFrom: args['previous-from'] } : {}),
        deploy: outcome as (typeof DEPLOY_OUTCOMES)[number],
        ...(args.check !== undefined ? { checkFile: resolve(args.check) } : {}),
        ...(args.doctor !== undefined ? { doctorFile: resolve(args.doctor) } : {}),
        remote: args.remote !== false,
      })
    } catch (error) {
      throw new CliError(error instanceof Error ? error.message : String(error))
    }
    const dir = await writeReleaseRecord(cwd, args.output !== undefined ? resolve(args.output) : RELEASE_DIR, record)
    // Redacted as the files are: a reason can quote an import error carrying a connection string.
    console.log(redactSecrets(args.json ? JSON.stringify(record, null, 2) : renderReleaseMarkdown(record)))
    console.error(`Release record written to ${dir}.`)
    const failed = releaseFailed(record)
    if (failed) {
      console.error(failed)
      markCommandFailed()
    }
  },
})
