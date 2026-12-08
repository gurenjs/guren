import type { WalkView } from '../dev-center-walk'
import type { PlanFeedback } from '../plan/feedback'

/** The views of the plan the open page renders, by the page id Inertia names it with, which `view.page` is. */
export function viewsForComponent(views: readonly WalkView[], component: string | undefined): WalkView[] {
  return component === undefined ? [] : views.filter((view) => view.page === component)
}

/**
 * The saved review with `comment` added to `elementId`, after any comment it has, keeping its verdict and every
 * other element and answer: the feedback route takes the whole document, so a comment the review page saved survives.
 */
export function withWalkComment(saved: PlanFeedback | null, planHash: string | null, elementId: string, comment: string): PlanFeedback {
  const base: PlanFeedback = saved ?? { answers: [], elements: [] }
  const text = comment.trim()
  const present = base.elements.some((element) => element.elementId === elementId)
  const elements = present
    ? base.elements.map((element) => element.elementId === elementId
      ? { ...element, comment: element.comment.trim() === '' ? text : `${element.comment.trimEnd()}\n\n${text}` }
      : element)
    : [...base.elements, { elementId, verdict: null, comment: text }]
  // The plan as it reads now names the hash: a saved review of this digest carries the same one, or none.
  const hash = planHash ?? base.planHash ?? undefined
  return { ...(hash ? { planHash: hash } : {}), answers: base.answers, elements }
}

/** The component of the Inertia page a history entry holds, or `undefined` where it holds none or an encrypted one. */
export function componentOfHistoryState(state: unknown): string | undefined {
  if (typeof state !== 'object' || state === null) return undefined
  const page = (state as { page?: unknown }).page
  if (typeof page !== 'object' || page === null) return undefined
  const component = (page as { component?: unknown }).component
  return typeof component === 'string' ? component : undefined
}
