/**
 * A finding in the language the page speaks: the translation the validator wrote beside it,
 * else the English the CLI prints, field by field, so no finding is ever drawn blank.
 */

import type { CheckStatus } from '../../check-result'
import type { PlanCheckResult } from '../validate'
import { el } from './dom'
import { currentLocale, spoken } from './locale'

// Spelled out, so the dictionary test sees every badge key the page names.
const STATUS_KEYS: Record<CheckStatus, string> = { pass: 'badge.pass', warn: 'badge.warn', fail: 'badge.fail' }

export interface CheckLine {
  text: string
  /** The language `text` is in, which is English wherever a translation is missing. */
  lang: string
}

export interface CheckText {
  title: CheckLine
  message: CheckLine
  suggestion?: CheckLine
}

export function checkText(result: PlanCheckResult): CheckText {
  const locale = currentLocale()
  const translated = locale === 'en' ? undefined : result.translations?.[locale]
  const line = (own: string | undefined, english: string): CheckLine => (own ? { text: own, lang: locale } : { text: english, lang: 'en' })
  const suggestion = translated?.suggestion ? { text: translated.suggestion, lang: locale } : result.suggestion ? { text: result.suggestion, lang: 'en' } : undefined
  return {
    title: line(translated?.title, result.title),
    message: line(translated?.message, result.message),
    ...(suggestion ? { suggestion } : {}),
  }
}

export function statusBadge(status: CheckStatus): HTMLSpanElement {
  return spoken('span', 'badge badge-' + status, STATUS_KEYS[status])
}

export function checkNote(line: CheckLine): HTMLParagraphElement {
  const node = el('p', 'note', line.text)
  node.setAttribute('lang', line.lang)
  return node
}
