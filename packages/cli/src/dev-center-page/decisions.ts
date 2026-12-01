import { DECISIONS_JSON_PATH, decisionConfirmUrl, isDecisionsOrigin, issueTriageConfirmUrl, pullReviewConfirmUrl, type DecisionsAvailability, type PlanDecision } from '../dev-center-links'
import { el } from '../docs-viewer-page/dom'

/** Where a confirmation can be opened, or why not; a server that predates the listener answers 404. */
export async function readDecisions(): Promise<DecisionsAvailability> {
  try {
    const response = await fetch(DECISIONS_JSON_PATH, { cache: 'no-store', redirect: 'error' })
    const body = await response.json().catch(() => undefined) as { origin?: unknown; off?: unknown } | undefined
    if (response.ok && isDecisionsOrigin(body?.origin)) return { origin: body.origin }
    return { off: typeof body?.off === 'string' ? body.off : 'This Dev Center takes no decisions: the one GUREN_DECISIONS=1 guren dev-center serves does. Run the command in your terminal.' }
  } catch {
    return { off: 'Whether this Dev Center takes decisions could not be read; run the command in your terminal.' }
  }
}

/** A link to a confirmation on the decisions listener, a page of its own origin: these pages never hold its token. */
function confirmAnchor(href: string, label: string): HTMLAnchorElement {
  const anchor = el('a', 'g-btn g-btn-primary', label)
  anchor.href = href
  anchor.target = '_blank'
  anchor.rel = 'noopener noreferrer'
  return anchor
}

export function planConfirmLink(decide: DecisionsAvailability, slug: string, decision: PlanDecision, elementId?: string): HTMLElement[] {
  if ('off' in decide) return [el('p', 'meta', decide.off)]
  return [el('p', 'meta', 'Or confirm it in the decisions listener, which runs the command once you click there:'), confirmAnchor(decisionConfirmUrl(decide.origin, decision, slug, elementId), `Confirm plan:${decision} here`)]
}

/** `head` is the commit this page's evidence describes, which the confirmation refuses once the pull request moved past it. */
export function pullReviewLink(decide: DecisionsAvailability, pull: number, head?: string): HTMLElement[] {
  if ('off' in decide) return [el('p', 'meta', decide.off)]
  const note = head ? 'Approve or request changes on the head this evidence describes: the confirmation posts your review through gh, bound to that commit.' : 'Approve or request changes here: the confirmation shows the head your review is bound to and posts it through gh once you click.'
  return [el('p', 'meta', note), confirmAnchor(pullReviewConfirmUrl(decide.origin, pull, head), `Review #${pull} here`)]
}

/** Nothing when the listener is closed: the card already links the issue on GitHub. */
export function issueTriageLink(decide: DecisionsAvailability, issue: number): HTMLElement[] {
  return 'off' in decide ? [] : [confirmAnchor(issueTriageConfirmUrl(decide.origin, issue), `Triage #${issue} here`)]
}
