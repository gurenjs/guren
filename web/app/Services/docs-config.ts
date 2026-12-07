// Docs metadata shared by the runtime stores, DocsService, and the prerender
// script. Keep dependency-free (no fs, no markdown/shiki): it is on the request
// path on every deploy target.

export interface DocSummary {
  slug: string
  title: string
  description?: string
}

export interface DocSection {
  title: string
  docs: DocSummary[]
}

export interface DocCategoryGroup {
  category: DocCategory
  title: string
  docs: DocSummary[]
  sections: DocSection[]
}

export interface DocPage extends DocSummary {
  category: DocCategory
  html: string
}

export const DEFAULT_DOC_LOCALE: DocLocale = 'en'

const DOC_LOCALE_CONFIG = {
  en: { label: 'English', dir: 'en' },
  ja: { label: '日本語', dir: 'ja' },
} as const

interface DocSectionConfig {
  title: Record<DocLocale, string>
  slugs: readonly string[]
}

const GUIDE_SECTIONS: readonly DocSectionConfig[] = [
  {
    title: { en: 'Getting Started', ja: 'はじめに' },
    slugs: ['overview', 'why-guren', 'bun', 'getting-started', 'first-steps', 'configuration', 'architecture'],
  },
  {
    title: { en: 'The Basics', ja: '基本' },
    slugs: [
      'routing',
      'route-contracts',
      'controllers',
      'middleware',
      'csrf',
      'validation',
      'error-handling',
      'database',
      'models',
      'relationships',
      'frontend',
      'inertia',
      'views',
      'navigation',
    ],
  },
  {
    title: { en: 'Security', ja: 'セキュリティ' },
    slugs: ['authentication', 'sessions', 'oauth', 'authorization', 'api-tokens', 'password-reset', 'email-verification', 'encryption'],
  },
  {
    title: { en: 'Digging Deeper', ja: '応用機能' },
    slugs: [
      'events',
      'queue',
      'cache',
      'mail',
      'notifications',
      'broadcasting',
      'live-props',
      'storage',
      'attachments',
      'scheduling',
      'console',
      'rate-limiting',
      'logging',
      'health-checks',
      'i18n',
      'api-resources',
      'openapi',
      'markdown',
    ],
  },
  {
    title: { en: 'Testing & Deployment', ja: 'テストとデプロイ' },
    slugs: ['testing', 'browser-tests', 'deployment', 'serverless', 'cloudflare', 'amplify', 'operations'],
  },
  {
    title: { en: 'AI-Native Development', ja: 'AIネイティブ開発' },
    slugs: [
      'spec-anchored',
      'prototype-first',
      'event-storming-boards',
      'implementation-plans',
      'implementation-plan-format',
      'implementation-plan-scaffolding',
      'implementation-plan-verification',
      'agent-interface',
      'agent-tool-governance',
      'mcp-apps',
      'mcp-skills',
      'ai-agents',
      'ai-agents-testing',
      'durable-agents',
      'agent-harness',
      'application-diagnostics',
    ],
  },
  {
    title: { en: 'Reference', ja: 'リファレンス' },
    slugs: [
      'build-auth-app',
      'ship-api',
      'deploy-production',
      'troubleshoot',
      'cli',
      'cli-checks',
      'change-review',
      'plugins',
      'support-matrix',
      'upgrading',
      'release-policy',
      'glossary',
    ],
  },
]

// The Guren Tutorial (RFC 0019). Chapter files are `NN-<slug>.md`, grouped into
// the arcs the course moves through rather than listed as sixteen siblings.
const TUTORIAL_SECTIONS: readonly DocSectionConfig[] = [
  {
    title: { en: 'Start here', ja: 'はじめに' },
    slugs: ['00-overview'],
  },
  {
    title: { en: 'Foundations', ja: '基礎' },
    slugs: ['01-zero-to-deployed', '02-one-request-by-hand', '03-the-posts-table', '04-validation-and-resources'],
  },
  {
    title: { en: 'Users', ja: 'ユーザー' },
    slugs: ['05-users-and-passwords', '06-protecting-routes', '07-authorization'],
  },
  {
    title: { en: 'Your harness', ja: 'ハーネスを育てる' },
    slugs: ['08-teach-the-agent'],
  },
  {
    title: { en: 'Data', ja: 'データ' },
    slugs: ['09-relationships', '10-files', '11-events-and-mail'],
  },
  {
    title: { en: 'Agents', ja: 'エージェント' },
    slugs: ['12-agent-tools', '13-documented'],
  },
  {
    title: { en: 'Production', ja: '本番' },
    slugs: ['14-production'],
  },
  {
    title: { en: 'The other way round', ja: 'プロトタイプから作る' },
    slugs: ['15-prototype-first'],
  },
]

// The agent course: two implementation plans (RFC 0030) taken from request to close.
const AGENT_COURSE_SECTIONS: readonly DocSectionConfig[] = [
  {
    title: { en: 'Start here', ja: 'はじめに' },
    slugs: ['00-overview', '01-setup'],
  },
  {
    title: { en: 'The first plan', ja: '1 本目の計画' },
    slugs: ['02-the-first-plan', '03-review-and-approve', '04-one-step-at-a-time', '05-close-the-plan'],
  },
  {
    title: { en: 'The second plan', ja: '2 本目の計画' },
    slugs: ['06-changing-what-exists', '07-when-the-application-moves'],
  },
  {
    title: { en: 'In a team', ja: 'チームで' },
    slugs: ['08-plans-in-ci'],
  },
]

/**
 * Slugs the course absorbed, and the chapter that now covers each. `DocsService`
 * has no memory of a retired file, so without this a bookmark 404s; the site
 * answers a 301 instead. Keyed by category, since a slug is only unique inside one.
 */
export const DOC_REDIRECTS: Readonly<Record<DocCategory, Readonly<Record<string, string>>>> = {
  guides: {},
  tutorials: {
    overview: '00-overview',
    'create-blog-post-app': '03-the-posts-table',
    authentication: '05-users-and-passwords',
    relationships: '09-relationships',
  },
  'agent-course': {},
}

const OTHER_SECTION_TITLE: Record<DocLocale, string> = { en: 'Other', ja: 'その他' }

const DOC_CATEGORY_CONFIG = {
  guides: {
    title: { en: 'Guides', ja: 'ガイド' },
    dir: 'guides',
    sections: GUIDE_SECTIONS,
    order: GUIDE_SECTIONS.flatMap((section) => section.slugs),
  },
  tutorials: {
    title: { en: 'Tutorials', ja: 'チュートリアル' },
    dir: 'tutorials',
    sections: TUTORIAL_SECTIONS,
    order: TUTORIAL_SECTIONS.flatMap((section) => section.slugs),
  },
  'agent-course': {
    title: { en: 'Agent Course', ja: 'エージェントと作る' },
    dir: 'agent-course',
    sections: AGENT_COURSE_SECTIONS,
    order: AGENT_COURSE_SECTIONS.flatMap((section) => section.slugs),
  },
} as const

export type DocCategory = keyof typeof DOC_CATEGORY_CONFIG
export type DocLocale = keyof typeof DOC_LOCALE_CONFIG

export const DOC_CATEGORY_KEYS = Object.keys(DOC_CATEGORY_CONFIG) as DocCategory[]
export const DOC_LOCALE_KEYS = Object.keys(DOC_LOCALE_CONFIG) as DocLocale[]

const DOC_ORDER_INDEX: Record<DocCategory, Map<string, number>> = DOC_CATEGORY_KEYS.reduce(
  (acc, category) => {
    acc[category] = new Map(
      DOC_CATEGORY_CONFIG[category].order.map((slug, index) => [slug, index]),
    )
    return acc
  },
  {} as Record<DocCategory, Map<string, number>>,
)

export function docCategoryTitle(category: DocCategory, locale: DocLocale): string {
  return DOC_CATEGORY_CONFIG[category].title[locale]
}

export function docCategoryDir(category: DocCategory): string {
  return DOC_CATEGORY_CONFIG[category].dir
}

/** The page a bare `/docs/<category>` lands on: the first in the sidebar order. */
export function docCategoryLanding(category: DocCategory): string {
  return DOC_CATEGORY_CONFIG[category].order[0]
}

export function docLocaleDir(locale: DocLocale): string {
  return DOC_LOCALE_CONFIG[locale].dir
}

export const DOC_LOCALE_OPTIONS = DOC_LOCALE_KEYS.map((code) => ({
  code,
  label: DOC_LOCALE_CONFIG[code].label,
}))

export function normalizeDocCategory(value: string | undefined): DocCategory | null {
  if (!value) {
    return null
  }

  const trimmed = value.trim().replace(/^\//u, '').toLowerCase()
  if (!trimmed) {
    return null
  }

  const segment = trimmed.split('/')[0]
  if (!segment) {
    return null
  }

  return DOC_CATEGORY_KEYS.includes(segment as DocCategory)
    ? (segment as DocCategory)
    : null
}

export function normalizeDocLocale(value: string | undefined): DocLocale | null {
  if (!value) {
    return null
  }

  const trimmed = value.trim().replace(/\//gu, '').toLowerCase()
  if (!trimmed) {
    return null
  }

  return DOC_LOCALE_KEYS.includes(trimmed as DocLocale) ? (trimmed as DocLocale) : null
}

export function normalizeDocSlug(value: string | undefined): string | null {
  if (!value) {
    return null
  }

  const trimmed = value.trim().replace(/^\//u, '').replace(/\.md$/iu, '')

  if (!trimmed || trimmed.includes('..') || trimmed.includes('/')) {
    return null
  }

  return trimmed
}

export function extractDocTitle(markdown: string, slug: string): string {
  const match = markdown.match(/^#\s+(.+?)\s*$/imu)
  if (match?.[1]) {
    return match[1].trim()
  }

  return humanizeSlug(slug)
}

export function extractDocDescription(markdown: string): string | undefined {
  const lines = markdown.split(/\r?\n/u)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }

    if (trimmed.startsWith('#')) {
      continue
    }

    // Descriptions render as plain text — strip inline markdown noise.
    return trimmed
      .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
      .replace(/[`*_]/gu, '')
  }

  return undefined
}

function humanizeSlug(value: string): string {
  return value
    .split(/[-_/]/u)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(' ')
}

export function compareDocs(category: DocCategory, a: DocSummary, b: DocSummary): number {
  const orderIndex = DOC_ORDER_INDEX[category]
  const orderA = orderIndex.get(a.slug)
  const orderB = orderIndex.get(b.slug)

  if (orderA !== undefined && orderB !== undefined) {
    return orderA - orderB
  }

  if (orderA !== undefined) {
    return -1
  }

  if (orderB !== undefined) {
    return 1
  }

  return a.title.localeCompare(b.title)
}

export function buildDocSections(
  category: DocCategory,
  docs: DocSummary[],
  locale: DocLocale,
): DocSection[] {
  const bySlug = new Map(docs.map((doc) => [doc.slug, doc]))
  const assigned = new Set<string>()

  const sections: DocSection[] = []
  for (const section of DOC_CATEGORY_CONFIG[category].sections) {
    const sectionDocs = section.slugs
      .map((slug) => bySlug.get(slug))
      .filter((doc): doc is DocSummary => doc !== undefined)
    for (const doc of sectionDocs) {
      assigned.add(doc.slug)
    }
    if (sectionDocs.length > 0) {
      sections.push({ title: section.title[locale], docs: sectionDocs })
    }
  }

  // Docs on disk that aren't listed in any section config still show up.
  const leftovers = docs.filter((doc) => !assigned.has(doc.slug))
  if (leftovers.length > 0) {
    sections.push({ title: OTHER_SECTION_TITLE[locale], docs: leftovers })
  }

  return sections
}

/**
 * Prebuilt content is served in production, or when opted into locally. Here
 * rather than beside a store, so a caller that needs only the decision does not
 * pull a generated data module into its import graph.
 */
export function shouldUsePrerendered(prerendered: boolean): boolean {
  return (
    prerendered &&
    (process.env.NODE_ENV === 'production' || process.env.GUREN_DOCS_PRERENDERED === '1')
  )
}
