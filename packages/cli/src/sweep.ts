/**
 * `guren sweep` (RFC 0040 §10): the commands that report without writing, read in one run and grouped by finding
 * class, one class per command. It writes nothing; `--file` hands the report to `sweep-issues.ts`, which keeps one
 * issue per class. A command that throws or reads short is `unread` with why, never a clean class.
 */
import { printable } from './change-stats-remote'

export type SweepClass = 'dependencies' | 'harness' | 'docs' | 'spec' | 'review' | 'line'

export const SWEEP_CLASSES: readonly SweepClass[] = ['dependencies', 'harness', 'docs', 'spec', 'review', 'line']

/** The command a person runs to see a class's findings, as the issue names it. */
export const SWEEP_COMMANDS: Record<SweepClass, string> = {
  dependencies: 'bunx guren audit',
  harness: 'bunx guren agent:sync --dry-run',
  docs: 'bunx guren check --docs',
  spec: 'bunx guren check --spec',
  review: 'bunx guren change:policy --check',
  line: 'bunx guren factory:status',
}

export interface SweepItem {
  /** Stable across runs, so the next sweep can tell a new finding from one it filed before. */
  key: string
  text: string
}

export interface SweepClassReading {
  class: SweepClass
  items: SweepItem[]
  /** Why the command could not report whole; set beside items it did report. */
  unread?: string
}

export const SWEEP_REPORT_VERSION = 1

export interface SweepReport {
  reportVersion: typeof SWEEP_REPORT_VERSION
  classes: SweepClassReading[]
}

export type SweepReader = (cwd: string) => Promise<Omit<SweepClassReading, 'class'>>

export interface SweepOptions {
  /** One reader per class, for tests; each defaults to the command it names. */
  readers?: Partial<Record<SweepClass, SweepReader>>
}

const line = (text: string): string => printable(text.trim().split('\n')[0] ?? '')

const dependencies: SweepReader = async (cwd) => {
  const { runAudit } = await import('./audit')
  // Only the `deps:*` findings are this class: the application's own rules belong to the gate on every change.
  const report = await runAudit({ cwd, deps: true, exposure: true, fix: true, introspect: false })
  const items = report.findings
    .filter((finding) => finding.key.startsWith('deps:') && finding.status !== 'ignored' && finding.status !== 'pass')
    .map((finding) => ({ key: finding.key, text: line(`${finding.title}: ${finding.message}${finding.suggestion ? ` ${finding.suggestion}` : ''}`) }))
  const scan = report.dependencyScan?.status
  const runtime = report.runtimeCheck?.coverage
  const unread = scan !== 'complete'
    ? `the dependency scan is ${scan ?? 'missing'}`
    : runtime && runtime.status !== 'complete' ? `the Bun runtime check is ${runtime.status}: ${line(runtime.reasons.map((reason) => reason.message).join('; '))}` : undefined
  return { items, ...(unread ? { unread } : {}) }
}

const harness: SweepReader = async (cwd) => {
  const { installAgentHarness, installedHarnessComponents } = await import('./agent-harness')
  // Sync falls back to installing Claude Code's harness where none is detected; an app with none is the line's to report.
  if ((await installedHarnessComponents(cwd)).length === 0) return { items: [] }
  const result = await installAgentHarness({ cwd, mode: 'sync', dryRun: true })
  const replaced = new Set(result.replaced)
  return {
    items: [
      ...result.writtenManaged.map((file) => ({ key: `harness:${file}`, text: replaced.has(file) ? `${file} differs from the template of the installed @guren/cli` : `${file} is missing; the installed @guren/cli ships it` })),
      ...result.stale.map((file) => ({ key: `harness-stale:${file}`, text: `${file} is in a managed directory the harness no longer writes` })),
      ...(result.mcpEndpointNotEnabled ? [{ key: 'harness:mcp-endpoint', text: 'the MCP client config points at an endpoint no script enables (GUREN_MCP=1)' }] : []),
      ...result.legacyHookCommands.map((hook) => ({ key: `harness-hook:${hook.path}:${hook.from}`, text: line(`${hook.path} runs \`${hook.from}\`, which is now \`${hook.to}\``) })),
    ],
  }
}

function checkSuite(suite: 'docs' | 'spec'): SweepReader {
  return async (cwd) => {
    const { runCheck } = await import('./check')
    const report = await runCheck({ cwd, json: true, [suite]: true })
    const failed = report.checks.filter((check) => check.status !== 'pass')
    // A scan cut short, or a view that could not be regenerated (`check --spec` warns where it would compare), is no finding.
    const short = (check: (typeof failed)[number]): boolean => check.key === 'discovery:read' || (check.key.startsWith('spec-drift:') && check.status === 'warn')
    const unread = failed.filter(short).map((check) => `${check.filePath ? `${check.filePath}: ` : ''}${check.message}`)
    return {
      items: failed
        .filter((check) => !short(check))
        .map((check) => ({ key: check.key, text: line(`${check.filePath ? `${check.filePath}: ` : ''}${check.message}${check.advisory ? ' (advisory)' : ''}`) })),
      ...(unread.length > 0 ? { unread: line(unread.join('; ')) } : {}),
    }
  }
}

const review: SweepReader = async (cwd) => {
  const { syncReviewDoc } = await import('./change/review-doc')
  const result = await syncReviewDoc(cwd, { check: true })
  if (result.state === 'unreadable') return { items: [], unread: line(`the application could not be read: ${result.reasons.join('; ')}`) }
  return {
    items: result.files
      .filter((file) => file.state === 'stale' || file.state === 'missing' || file.state === 'refused')
      .map((file) => ({ key: `review:${file.file}`, text: line(`${file.file} is ${file.state === 'refused' ? 'not rewritable as generated' : file.state}`) })),
  }
}

const UNJUDGED_STAGES = new Set(['release', 'operate', 'merge'])

const lineStages: SweepReader = async (cwd) => {
  const { factoryStatus } = await import('./factory-status')
  const report = await factoryStatus(cwd)
  // Release and operate are not judged by this version, and merge is read only with `--remote`, which the sweep does
  // not ask for; any other `unknown` with no fix is a stage that did not read.
  const unread = report.stages.filter((stage) => stage.status === 'unknown' && stage.fix === undefined && !UNJUDGED_STAGES.has(stage.stage))
  return {
    items: report.stages
      .filter((stage) => stage.status === 'missing' || stage.status === 'partial' || (stage.status === 'unknown' && stage.fix !== undefined))
      .map((stage) => ({ key: `line:${stage.stage}`, text: line(`${stage.stage} is ${stage.status}: ${stage.detail}${stage.fix ? ` (${stage.fix})` : ''}`) })),
    ...(unread.length > 0 ? { unread: line(unread.map((stage) => `${stage.stage}: ${stage.detail}`).join('; ')) } : {}),
  }
}

const READERS: Record<SweepClass, SweepReader> = {
  dependencies,
  harness,
  docs: checkSuite('docs'),
  spec: checkSuite('spec'),
  review,
  line: lineStages,
}

export async function runSweep(cwd: string, options: SweepOptions = {}): Promise<SweepReport> {
  const classes: SweepClassReading[] = []
  // One at a time: the readers load the application, and the audit and the review read run children of their own.
  for (const name of SWEEP_CLASSES) {
    const read = options.readers?.[name] ?? READERS[name]
    try {
      classes.push({ class: name, ...(await read(cwd)) })
    } catch (error) {
      classes.push({ class: name, items: [], unread: line(`${SWEEP_COMMANDS[name]} failed: ${error instanceof Error ? error.message : String(error)}`) })
    }
  }
  return { reportVersion: SWEEP_REPORT_VERSION, classes }
}

export function formatSweep(report: SweepReport): string {
  const width = Math.max(...report.classes.map((reading) => reading.class.length))
  return report.classes
    .flatMap((reading) => [
      `${reading.class.padEnd(width)}  ${reading.items.length === 0 && !reading.unread ? 'clean' : `${reading.items.length} finding${reading.items.length === 1 ? '' : 's'}`}  (${SWEEP_COMMANDS[reading.class]})`,
      ...reading.items.map((item) => `${' '.repeat(width)}  - ${item.text}`),
      ...(reading.unread ? [`${' '.repeat(width)}  not read: ${reading.unread}`] : []),
    ])
    .join('\n')
}
