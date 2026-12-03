/**
 * The Dev Center's line page (RFC 0040 §12, "The line page"): `factory:status` per stage with what it read and the
 * command that moves it on, read with `--remote` so the merge stage is judged where `gh` can read the rules. The
 * inbox's line items come from the same read, so the two pages start one introspection between them. The numbers of
 * §11 are `change:stats --remote`, read apart and kept longer, so a slow GitHub read never holds the stages back.
 */
import { changeStats, type ChangeStatsReport } from './change-stats'
import { createSharedRead, INBOX_VERSION, inboxResponse } from './dev-center-inbox'
import { factoryStatus, type FactoryStatusReport } from './factory-status'

export interface LineReport {
  schemaVersion: typeof INBOX_VERSION
  /** The application root the stages were read in, where a fix's command is run. */
  root: string
  status: FactoryStatusReport
  /** The numbers of §11, `change:stats --remote` over its default window. */
  stats: LineStats
}

export type LineStats = { status: 'reading' } | { status: 'counted'; report: ChangeStatsReport } | { status: 'failed'; reason: string }

export type LineRead = LineReport | { schemaVersion: typeof INBOX_VERSION; status: 'reading' }

/** One read answers every tab this long: the review stage introspects the app and the merge stage asks `gh`. */
export const LINE_PAGE_REUSE_MS = 30_000
/** Under the mounted server's 10 s idle timeout: a slower read answers `reading`, and the page asks again. */
export const LINE_PAGE_WAIT_MS = 7_000
/** A count lists the merged pull requests and downloads a record for each, so it answers every tab this long. */
export const LINE_STATS_REUSE_MS = 10 * 60_000
/** How long a failed count, or one that could not read GitHub, is kept before the next ask starts another. */
export const LINE_STATS_RETRY_MS = 30_000

/** One `factory:status --remote` read for the checkout, shared by the line page and the inbox's line items. */
export function createFactoryRead(cwd: string, read: (cwd: string) => Promise<FactoryStatusReport> = (root) => factoryStatus(root, { remote: true }), now: () => number = Date.now): (fresh: boolean) => Promise<FactoryStatusReport> {
  return createSharedRead(() => read(cwd), LINE_PAGE_REUSE_MS, now)
}

/** The §11 count as it stands: started on the first ask, `reading` until it settles; a failure is shown, then tried again. */
export function createStatsRead(cwd: string, read: (cwd: string) => Promise<ChangeStatsReport> = (root) => changeStats(root, { remote: true }), now: () => number = Date.now): (fresh: boolean) => LineStats {
  let current: { state: LineStats; settledAt?: number } | undefined
  return (fresh) => {
    const failed = current?.state.status === 'failed' || (current?.state.status === 'counted' && current.state.report.remote?.status === 'unavailable')
    const keepFor = failed ? LINE_STATS_RETRY_MS : LINE_STATS_REUSE_MS
    if (!current || (current.settledAt !== undefined && (fresh || now() - current.settledAt > keepFor))) {
      const entry: { state: LineStats; settledAt?: number } = { state: { status: 'reading' } }
      current = entry
      let reading: Promise<ChangeStatsReport>
      try {
        reading = read(cwd)
      } catch (error) {
        reading = Promise.reject(error)
      }
      reading.then(
        (report) => { entry.state = { status: 'counted', report }; entry.settledAt = now() },
        (error: unknown) => { entry.state = { status: 'failed', reason: (error instanceof Error ? error.message : String(error)).split('\n')[0] || 'the count failed' }; entry.settledAt = now() },
      )
    }
    return current.state
  }
}

export function createLineHandler(cwd: string, read: (fresh: boolean) => Promise<FactoryStatusReport>, stats: (fresh: boolean) => LineStats, waitMs = LINE_PAGE_WAIT_MS): (request: Request) => Promise<Response> {
  return (request) => inboxResponse(async (): Promise<LineRead> => {
    const fresh = new URL(request.url).searchParams.get('fresh') === '1'
    stats(fresh)
    // Asked again once the stages are read, so a count that settled meanwhile is not answered as `reading`.
    const reading = read(fresh).then((status): LineReport => ({ schemaVersion: INBOX_VERSION, root: cwd, status, stats: stats(false) }))
    let timer: ReturnType<typeof setTimeout> | undefined
    const waited = new Promise<LineRead>((done) => { timer = setTimeout(() => done({ schemaVersion: INBOX_VERSION, status: 'reading' }), waitMs) })
    try {
      return await Promise.race([reading, waited])
    } finally {
      clearTimeout(timer)
    }
  })
}
