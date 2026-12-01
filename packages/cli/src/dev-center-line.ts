/**
 * The Dev Center's line page (RFC 0040 §12, "The line page"): `factory:status` per stage with what it read and the
 * command that moves it on, read with `--remote` so the merge stage is judged where `gh` can read the rules. The
 * inbox's line items come from the same read, so the two pages start one introspection between them. The numbers of
 * §11 are not on the page yet; `guren change:stats` prints the ones git and `docs/` give, and the page says so.
 */
import { createSharedRead, INBOX_VERSION, inboxResponse } from './dev-center-inbox'
import { factoryStatus, type FactoryStatusReport } from './factory-status'

export interface LineReport {
  schemaVersion: typeof INBOX_VERSION
  /** The application root the stages were read in, where a fix's command is run. */
  root: string
  status: FactoryStatusReport
  /** The numbers of §11, which no command counts yet. */
  stats: { counted: false; reason: string }
}

export type LineRead = LineReport | { schemaVersion: typeof INBOX_VERSION; status: 'reading' }

export const LINE_STATS_UNCOUNTED = 'The share of changes per lane, the escaped defects and the other numbers of RFC 0040 §11 are not shown here yet. guren change:stats prints the ones git and docs/ give: reverts, plans closed, waivers and lessons.'
/** One read answers every tab this long: the review stage introspects the app and the merge stage asks `gh`. */
export const LINE_PAGE_REUSE_MS = 30_000
/** Under the mounted server's 10 s idle timeout: a slower read answers `reading`, and the page asks again. */
export const LINE_PAGE_WAIT_MS = 7_000

/** One `factory:status --remote` read for the checkout, shared by the line page and the inbox's line items. */
export function createFactoryRead(cwd: string, read: (cwd: string) => Promise<FactoryStatusReport> = (root) => factoryStatus(root, { remote: true }), now: () => number = Date.now): (fresh: boolean) => Promise<FactoryStatusReport> {
  return createSharedRead(() => read(cwd), LINE_PAGE_REUSE_MS, now)
}

export function createLineHandler(cwd: string, read: (fresh: boolean) => Promise<FactoryStatusReport>, waitMs = LINE_PAGE_WAIT_MS): (request: Request) => Promise<Response> {
  return (request) => inboxResponse(async (): Promise<LineRead> => {
    const reading = read(new URL(request.url).searchParams.get('fresh') === '1').then((status): LineReport => ({ schemaVersion: INBOX_VERSION, root: cwd, status, stats: { counted: false, reason: LINE_STATS_UNCOUNTED } }))
    let timer: ReturnType<typeof setTimeout> | undefined
    const waited = new Promise<LineRead>((done) => { timer = setTimeout(() => done({ schemaVersion: INBOX_VERSION, status: 'reading' }), waitMs) })
    try {
      return await Promise.race([reading, waited])
    } finally {
      clearTimeout(timer)
    }
  })
}
