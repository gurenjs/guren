/**
 * The Dev Center's line page (RFC 0040 §12, "The line page"): `factory:status` per stage with what it read and the
 * command that moves it on, read with `--remote` so the merge stage is judged where `gh` can read the rules. The
 * numbers of §11 come from `change:stats`, which this version does not have, and the page says so.
 */
import { createSharedRead, INBOX_VERSION, inboxResponse } from './dev-center-inbox'
import { factoryStatus, type FactoryStatusReport } from './factory-status'

export interface LineReport {
  schemaVersion: typeof INBOX_VERSION
  status: FactoryStatusReport
  /** The numbers of §11, which no command counts yet. */
  stats: { counted: false; reason: string }
}

export type LineRead = LineReport | { schemaVersion: typeof INBOX_VERSION; status: 'reading' }

export const LINE_STATS_UNCOUNTED = 'The share of changes per lane, the escaped defects and the other numbers of RFC 0040 §11 come from change:stats, which this version does not have.'
/** One read answers every tab this long: the review stage introspects the app and the merge stage asks `gh`. */
export const LINE_PAGE_REUSE_MS = 30_000
/** Under the mounted server's 10 s idle timeout: a slower read answers `reading`, and the page asks again. */
export const LINE_PAGE_WAIT_MS = 7_000

export function createLineHandler(cwd: string, read: (cwd: string) => Promise<FactoryStatusReport> = (root) => factoryStatus(root, { remote: true }), now: () => number = Date.now, waitMs = LINE_PAGE_WAIT_MS): (request: Request) => Promise<Response> {
  const shared = createSharedRead(async (): Promise<LineReport> => ({ schemaVersion: INBOX_VERSION, status: await read(cwd), stats: { counted: false, reason: LINE_STATS_UNCOUNTED } }), LINE_PAGE_REUSE_MS, now)
  return (request) => inboxResponse(async (): Promise<LineRead> => {
    const reading = shared(new URL(request.url).searchParams.get('fresh') === '1')
    let timer: ReturnType<typeof setTimeout> | undefined
    const waited = new Promise<LineRead>((done) => { timer = setTimeout(() => done({ schemaVersion: INBOX_VERSION, status: 'reading' }), waitMs) })
    try {
      return await Promise.race([reading, waited])
    } finally {
      clearTimeout(timer)
    }
  })
}
