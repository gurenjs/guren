import { Head, Link, router } from '@inertiajs/react'
import { useEffect, useMemo, useState } from 'react'
import { isInteractiveDiagramName } from '../../../../config/interactive-diagrams.js'
import { SITE_DESCRIPTION, pageTitle } from '../../../../config/site.js'
import { DocSearch } from '../../components/DocSearch.js'
import { Footer } from '../../components/Footer.js'
import { Header } from '../../components/Header.js'
import { Seo } from '../../components/Seo.js'
import { ChevronRightIcon } from '../../components/icons.js'
import { clientVisitHref } from '../../lib/doc-link.js'
import { breadcrumbJsonLd, techArticleJsonLd } from '../../lib/structured-data.js'
import { useColorMode } from './theme.js'

// Staged out of node_modules by scripts/lib/stage-mermaid.ts, and shared with
// the prerendered docs-viewer snapshot, whose shell fixes this path.
const MERMAID_SCRIPT_SRC = '/_guren/docs/assets/mermaid.js'

// Mirrors --font-family-display in resources/css/app.css.
const DIAGRAM_FONT_FAMILY =
  "'Inter', 'Inter var', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"

type DocSummary = {
  slug: string
  title: string
  description?: string
}

type DocSection = {
  title: string
  docs: DocSummary[]
}

type DocCategoryGroup = {
  category: string
  title: string
  docs: DocSummary[]
  sections: DocSection[]
}

type DocPage = DocSummary & {
  category: string
  html: string
}

type LocaleLink = {
  code: string
  label: string
  href: string
  active?: boolean
}

interface Props {
  categories: DocCategoryGroup[]
  doc: DocPage | null
  active?: { category: string; slug: string }
  locale: 'en' | 'ja'
  locales?: LocaleLink[]
  basePath: string
}

type ActiveDoc = NonNullable<Props['active']>

interface NavLink {
  title: string
  href: string
  kind: 'prev' | 'next'
}

interface MermaidApi {
  initialize(config: Record<string, unknown>): void
  run(options: { nodes: ArrayLike<HTMLElement> }): Promise<void>
}

declare global {
  interface Window {
    mermaid?: MermaidApi
  }
}

let mermaidLoader: Promise<MermaidApi> | null = null

/**
 * Loaded as a plain script, not `import('mermaid')`: the library cannot fit the
 * 600 kB per-asset budget (cytoscape alone is ~870 kB) and the Vite plugin's vendor
 * chunk would collapse it into one 3.2 MB file. Staged by scripts/copy-docs-images.ts
 * and fetched only by pages that have a diagram.
 */
function loadMermaid(): Promise<MermaidApi> {
  if (window.mermaid) return Promise.resolve(window.mermaid)
  mermaidLoader ??= new Promise<MermaidApi>((resolvePromise, rejectPromise) => {
    const script = document.createElement('script')
    script.src = MERMAID_SCRIPT_SRC
    // Neither failure may be cached as the answer: the next diagram page
    // should get a fresh attempt rather than reusing a rejected promise.
    const fail = (message: string) => {
      mermaidLoader = null
      rejectPromise(new Error(message))
    }
    script.onload = () => {
      if (window.mermaid) {
        resolvePromise(window.mermaid)
      } else {
        fail('mermaid loaded without defining window.mermaid')
      }
    }
    script.onerror = () => fail(`Failed to load ${MERMAID_SCRIPT_SRC}`)
    document.head.append(script)
  })
  return mermaidLoader
}

/**
 * Mermaid's `base` theme in the page's own colours. Read from the tokens of
 * whichever mode html.dark selects; mermaid derives the colours not named here
 * and takes hex values only, so a token written any other way would not work.
 */
function diagramTheme(isDark: boolean): Record<string, unknown> {
  const styles = getComputedStyle(document.documentElement)
  const token = (name: string) => styles.getPropertyValue(`--g-${name}`).trim()

  return {
    darkMode: isDark,
    background: token('page'),
    primaryColor: token('panel'),
    primaryBorderColor: token('line-strong'),
    primaryTextColor: token('heading'),
    secondaryColor: token('raised'),
    tertiaryColor: token('raised'),
    lineColor: token('muted'),
    textColor: token('text'),
    clusterBkg: token('raised'),
    clusterBorder: token('line'),
    edgeLabelBackground: token('page'),
    noteBkgColor: token('warn-tint'),
    noteBorderColor: token('warn-chip'),
    noteTextColor: token('text'),
  }
}

/**
 * The hash comes from the address bar, not this page: `#%` makes decodeURIComponent
 * throw, which would take the effect and the router subscription down.
 */
function decodeFragment(hash: string): string {
  try {
    return decodeURIComponent(hash)
  } catch {
    return hash
  }
}

interface TocItem {
  id: string
  text: string
  level: number
}

function buildPrevNext(
  categories: DocCategoryGroup[],
  active: ActiveDoc | undefined,
  basePath: string,
): { prev?: NavLink; next?: NavLink } {
  if (!active) return {}

  const flat: Array<{ category: string; slug: string; title: string }> = []
  for (const group of categories) {
    for (const doc of group.docs) {
      flat.push({ category: group.category, slug: doc.slug, title: doc.title })
    }
  }

  const index = flat.findIndex((item) => item.category === active.category && item.slug === active.slug)
  if (index === -1) return {}

  const prevItem = flat[index - 1]
  const nextItem = flat[index + 1]

  return {
    prev: prevItem
      ? { kind: 'prev', title: prevItem.title, href: `${basePath}/${prevItem.category}/${prevItem.slug}` }
      : undefined,
    next: nextItem
      ? { kind: 'next', title: nextItem.title, href: `${basePath}/${nextItem.category}/${nextItem.slug}` }
      : undefined,
  }
}

function sectionKey(category: string, title: string): string {
  return `${category}/${title}`
}

function activeSectionKey(categories: DocCategoryGroup[], active: ActiveDoc | undefined): string | undefined {
  if (!active) return undefined
  const group = categories.find((candidate) => candidate.category === active.category)
  const section = group?.sections.find((candidate) => candidate.docs.some((doc) => doc.slug === active.slug))
  return group && section ? sectionKey(group.category, section.title) : undefined
}

// Inertia remounts the page on every visit, so the sections a reader opened or
// closed by hand live here. Written only from a click, never on the server; the
// section holding the current page opens on its own and is not remembered.
let rememberedSections: ReadonlySet<string> = new Set()
let fullLoadHandled = false

function rememberToggle(key: string, open: boolean): void {
  rememberedSections = withSection(rememberedSections, key, open)
}

function withSection(sections: ReadonlySet<string>, key: string, open: boolean): ReadonlySet<string> {
  if (sections.has(key) === open) return sections
  const next = new Set(sections)
  if (open) next.add(key)
  else next.delete(key)
  return next
}

function useTableOfContents(doc: DocPage | null) {
  const [items, setItems] = useState<TocItem[]>([])
  const [activeId, setActiveId] = useState<string>('')

  useEffect(() => {
    if (!doc) {
      setItems([])
      setActiveId('')
      return
    }

    const container = document.querySelector('.docs-content')
    if (!container) return

    const headings = container.querySelectorAll<HTMLElement>('h2, h3')
    const tocItems: TocItem[] = []

    headings.forEach((heading) => {
      // The server slugger ids every heading; one without an id would only
      // mean a non-markdown heading, which the TOC has no anchor for anyway.
      if (heading.id) {
        tocItems.push({
          id: heading.id,
          text: heading.textContent ?? '',
          level: heading.tagName === 'H2' ? 2 : 3,
        })
      }
    })

    setItems(tocItems)

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveId(entry.target.id)
            break
          }
        }
      },
      { rootMargin: '-80px 0px -70% 0px', threshold: 0 },
    )

    headings.forEach((h) => {
      if (h.id) observer.observe(h)
    })

    return () => observer.disconnect()
  }, [doc])

  return { items, activeId }
}

export default function DocsShow({ categories, doc, active, locale, locales = [], basePath }: Props) {
  const docLabel = doc?.category === 'tutorials' ? 'Tutorial' : doc?.category === 'agent-course' ? 'Agent Course' : 'Guide'
  const docPath = doc ? `${basePath}/${doc.category}/${doc.slug}` : basePath
  const nav = buildPrevNext(categories, active, basePath)
  const toc = useTableOfContents(doc)
  const { isDark } = useColorMode()
  // Load-bearing memo: React 19 re-applies dangerouslySetInnerHTML on the identity
  // of the `{ __html }` object, never the string, so an inline object rebuilt on
  // every unrelated setState would discard the copy buttons, diagrams, and heading
  // nodes the effects below add.
  const docHtml = useMemo(() => ({ __html: doc?.html ?? '' }), [doc?.html])
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const currentSection = activeSectionKey(categories, active)
  const [openSections, setOpenSections] = useState<ReadonlySet<string>>(() =>
    currentSection ? withSection(rememberedSections, currentSection, true) : rememberedSections,
  )

  const syncSection = (key: string, open: boolean) => {
    setOpenSections((previous) => withSection(previous, key, open))
  }

  useEffect(() => {
    setSidebarOpen(false)
    if (currentSection) setOpenSections((previous) => withSection(previous, currentSection, true))
  }, [active?.category, active?.slug, currentSection])

  // A browser scrolls to the fragment on a full load; Inertia does not after a
  // client-side visit. Keyed on the router event, not the doc: two results in one
  // document differ only by fragment.
  useEffect(() => {
    let pending: ReturnType<typeof setTimeout> | undefined
    let frame: ReturnType<typeof requestAnimationFrame> | undefined

    const scrollToFragment = () => {
      const id = decodeFragment(window.location.hash.slice(1))
      if (!id) return

      // Inertia announces the navigation before React has committed the document,
      // so the heading may not exist yet. Retried on the macrotask queue: a
      // background tab never runs an animation frame.
      let attempts = 0
      const attempt = () => {
        const target = document.getElementById(id)
        if (target) {
          target.scrollIntoView({ block: 'start' })
          return
        }
        if (attempts++ < 10) {
          pending = setTimeout(attempt, 16)
        }
      }
      // Inertia's own anchor scroll (core 3.11) looks the hash up undecoded, misses
      // a non-ASCII id such as a Japanese heading's, and scrolls to the top in a
      // timeout queued before this event, which on Firefox with smooth scrolling
      // defers that reset by a frame. The first attempt runs in the frame after it.
      pending = setTimeout(() => {
        frame = requestAnimationFrame(attempt)
      })
    }

    // Back, Forward and reload restore the saved scroll position in a frame; a
    // fragment scroll landing after it would take the reader back to the heading.
    // The page remounts on a visit between docs, so only the first mount is the
    // full load the navigation entry describes; it also stands in for `initial`.
    if (!fullLoadHandled) {
      fullLoadHandled = true
      const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
      if (navigation?.type !== 'back_forward' && navigation?.type !== 'reload') scrollToFragment()
    }
    const stop = router.on('navigate', (event: CustomEvent<{ type: string }>) => {
      if (event.detail.type === 'visit') scrollToFragment()
    })
    return () => {
      clearTimeout(pending)
      if (frame !== undefined) cancelAnimationFrame(frame)
      stop()
    }
  }, [])

  // Rendered markdown links are plain anchors, so without this every link in a
  // doc body is a full page load. Delegated on the container, which survives
  // client-side visits between docs.
  const hasDoc = Boolean(doc)
  useEffect(() => {
    if (!hasDoc) return

    const container = document.querySelector('.docs-content')
    if (!container) return

    const handleClick = (event: Event) => {
      if (!(event instanceof MouseEvent)) return
      if (event.defaultPrevented || event.button !== 0) return
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return

      const anchor = event.target instanceof Element ? event.target.closest('a') : null
      if (!anchor || !container.contains(anchor)) return

      const href = clientVisitHref(
        { href: anchor.getAttribute('href'), target: anchor.target, download: anchor.hasAttribute('download') },
        window.location,
      )
      if (!href) return

      event.preventDefault()
      router.visit(href)
    }

    container.addEventListener('click', handleClick)
    return () => container.removeEventListener('click', handleClick)
  }, [hasDoc])

  // Mermaid: the build-time renderer leaves ```mermaid fences as <pre class="mermaid">
  // (shiki has no grammar for them); the library loads lazily, client-only, and only
  // on pages that have one.
  useEffect(() => {
    if (!doc) return

    const container = document.querySelector('.docs-content')
    if (!container) return

    if (!container.querySelector('pre.mermaid')) return

    let cancelled = false

    void (async () => {
      let mermaid: MermaidApi
      try {
        mermaid = await loadMermaid()
      } catch (error) {
        console.error(error)
        return
      }
      if (cancelled) return

      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        themeVariables: diagramTheme(isDark),
        // Mermaid 12 defaults to the ELK layout and the `neo` look; these keep 11's.
        layout: 'dagre',
        look: 'classic',
        // Must agree with `.docs-content pre.mermaid` in app.css: mermaid
        // sizes each node box by measuring its label in this font.
        fontFamily: DIAGRAM_FONT_FAMILY,
      })

      // Queried here, not above: hydration can replace the rendered-markdown
      // subtree between the effect firing and the script arriving, which
      // would leave us writing into detached nodes.
      const live = [...container.querySelectorAll<HTMLPreElement>('pre.mermaid')]

      for (const pre of live) {
        // run() reads each element's own text and replaces it in place, so
        // the source is stashed on first pass and restored here — a theme
        // toggle re-renders from the fence body rather than from an <svg>.
        const source = pre.dataset.mermaidSource ?? pre.textContent ?? ''
        pre.dataset.mermaidSource = source
        pre.textContent = source
        pre.removeAttribute('data-processed')
      }

      try {
        // Letting mermaid own the DOM write keeps diagram text from ever
        // being reinterpreted as markup by this component.
        await mermaid.run({ nodes: live })
      } catch (error) {
        // run() rejects for one malformed fence only after processing the whole
        // collection, so the diagrams it did render are marked below either way.
        console.error('Failed to render some mermaid diagrams', error)
      }
      if (cancelled) return

      for (const pre of live) {
        if (pre.querySelector('svg')) pre.dataset.mermaidRendered = 'true'
      }
    })()

    return () => {
      cancelled = true
    }
  }, [doc?.html, isDark])

  // Interactive diagrams: the build-time renderer wraps a marked mermaid fence in
  // `.doc-interactive`, and the fence stays the fallback until the component
  // mounts beside it. The components load only on pages that have one.
  useEffect(() => {
    if (!doc) return

    const container = document.querySelector('.docs-content')
    if (!container?.querySelector('.doc-interactive')) return

    let cancelled = false
    const mounted: Array<{ root: import('react-dom/client').Root; host: HTMLElement; wrapper: HTMLElement }> = []

    void (async () => {
      let loaders: typeof import('../../components/diagrams/registry.js')['INTERACTIVE_DIAGRAM_LOADERS']
      let createRoot: typeof import('react-dom/client')['createRoot']
      try {
        ;[{ INTERACTIVE_DIAGRAM_LOADERS: loaders }, { createRoot }] = await Promise.all([
          import('../../components/diagrams/registry.js'),
          import('react-dom/client'),
        ])
      } catch (error) {
        console.error(error)
        return
      }

      // Queried after the await for the same reason as the mermaid pass above.
      for (const wrapper of container.querySelectorAll<HTMLElement>('.doc-interactive')) {
        const name = wrapper.dataset.interactive ?? ''
        if (!isInteractiveDiagramName(name) || wrapper.dataset.interactiveMounted) continue
        let Diagram
        try {
          Diagram = await loaders[name]()
        } catch (error) {
          console.error(`Failed to load the interactive diagram "${name}"`, error)
          continue
        }
        if (cancelled) return

        const host = document.createElement('div')
        host.className = 'doc-interactive-root'
        wrapper.append(host)
        const root = createRoot(host)
        root.render(<Diagram locale={locale} />)
        wrapper.dataset.interactiveMounted = 'true'
        mounted.push({ root, host, wrapper })
      }
    })()

    return () => {
      cancelled = true
      const done = mounted.splice(0)
      for (const { host, wrapper } of done) {
        host.remove()
        delete wrapper.dataset.interactiveMounted
      }
      // Unmounting a root synchronously from inside a commit makes React warn.
      setTimeout(() => {
        for (const { root } of done) root.unmount()
      })
    }
  }, [doc?.html, locale])

  useEffect(() => {
    if (!doc) return

    const container = document.querySelector('.docs-content')
    if (!container) return

    container.querySelectorAll('.docs-copy-btn').forEach((btn) => btn.remove())

    const blocks = container.querySelectorAll<HTMLPreElement>('pre')
    // `pre.mermaid` holds diagram source that becomes an <svg> below, and
    // `pre.doc-tree` a drawn directory listing: nothing a reader would paste.
    const topLevelBlocks = Array.from(blocks).filter(
      (pre) => !pre.closest('pre pre') && !pre.classList.contains('mermaid') && !pre.classList.contains('doc-tree'),
    )
    const cleanups: Array<() => void> = []

    topLevelBlocks.forEach((pre) => {
      pre.querySelectorAll('.docs-copy-btn').forEach((btn) => btn.remove())

      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'docs-copy-btn'
      button.textContent = 'Copy'

      const code = pre.querySelector('code')
      const getText = () => (code ? code.innerText : pre.innerText)

      const handleClick = async () => {
        try {
          await navigator.clipboard.writeText(getText())
          button.textContent = 'Copied!'
          setTimeout(() => { button.textContent = 'Copy' }, 1500)
        } catch (err) {
          console.error('Failed to copy code block', err)
          button.textContent = 'Error'
          setTimeout(() => { button.textContent = 'Copy' }, 1500)
        }
      }

      button.addEventListener('click', handleClick)
      // A listing that names its file has a sticky header; the button rides in
      // it so it stays reachable while a long block scrolls.
      const header = pre.querySelector('.doc-file-head')
      if (header) header.appendChild(button)
      else pre.prepend(button)
      cleanups.push(() => {
        button.removeEventListener('click', handleClick)
        button.remove()
      })
    })

    return () => { cleanups.forEach((fn) => fn()) }
  }, [doc])

  return (
    <>
      {doc ? (
        <Seo
          title={pageTitle(doc.title)}
          description={doc.description ?? SITE_DESCRIPTION[locale]}
          path={docPath}
          locale={locale}
          alternates={locales.map((link) => ({ hrefLang: link.code, href: link.href }))}
          ogType="article"
          markdownPath={`${docPath}.md`}
          jsonLd={[
            techArticleJsonLd({
              title: doc.title,
              description: doc.description,
              path: docPath,
              locale,
            }),
            breadcrumbJsonLd([
              { name: locale === 'ja' ? 'ドキュメント' : 'Documentation', path: basePath },
              { name: doc.title, path: docPath },
            ]),
          ]}
        />
      ) : (
        <Head title={pageTitle('Page not found')} />
      )}
      <Header variant="docs" basePath={basePath} locales={locales} />

      <main className={`docs-layout ${toc.items.length > 0 ? 'docs-layout--toc' : ''}`}>
        <aside aria-label={locale === 'ja' ? 'ドキュメントの目次' : 'Documentation'} className="docs-sidebar">
          <DocSearch locale={locale} className="mb-6" />
          <button
            type="button"
            onClick={() => setSidebarOpen((open) => !open)}
            aria-expanded={sidebarOpen}
            className="flex w-full items-center justify-between gap-2 rounded-docs-ctl border border-docs-border-strong bg-docs-panel px-4 py-3 text-left text-sm font-semibold text-docs-text lg:hidden"
          >
            <span className="truncate">{doc?.title ?? (locale === 'ja' ? 'ドキュメント' : 'Documentation')}</span>
            <ChevronRightIcon
              className={`size-4 shrink-0 text-docs-text-muted transition-transform ${sidebarOpen ? 'rotate-90' : ''}`}
            />
          </button>
          <div className={`${sidebarOpen ? 'mt-4 block' : 'hidden'} lg:block`}>
            {categories.map((group) => (
              <section key={group.category} className="mb-8">
                <h2 className="docs-kicker mb-4 pl-2 text-xs text-docs-heading">
                  {group.title}
                </h2>
                {group.sections.map((section) => {
                  const key = sectionKey(group.category, section.title)
                  return (
                    <details
                      key={key}
                      open={openSections.has(key)}
                      onToggle={(event) => syncSection(key, event.currentTarget.open)}
                      className="docs-nav-section mb-1"
                    >
                      <summary
                        className="docs-nav-summary"
                        onClick={(event) => rememberToggle(key, !event.currentTarget.parentElement?.hasAttribute('open'))}
                      >
                        <span>{section.title}</span>
                        <ChevronRightIcon aria-hidden className="docs-nav-chevron size-3.5 shrink-0" />
                      </summary>
                      <nav aria-label={section.title} className="mb-3 mt-1 flex flex-col gap-0.5 border-l border-docs-border pl-2 ml-2">
                        {section.docs.map((entry) => {
                          const isActive = active?.category === group.category && active?.slug === entry.slug
                          return (
                            <Link
                              key={`${group.category}-${entry.slug}`}
                              href={`${basePath}/${group.category}/${entry.slug}`}
                              aria-current={isActive ? 'page' : undefined}
                              className={`docs-nav-link ${isActive ? 'docs-nav-link--active' : ''}`}
                            >
                              {entry.title}
                            </Link>
                          )
                        })}
                      </nav>
                    </details>
                  )
                })}
              </section>
            ))}
          </div>
        </aside>

        <article className="docs-article">
          {doc ? (
            <>
              <header className="mb-12">
                <div className="mb-4 flex items-center gap-3">
                  <span className="docs-kicker rounded-full bg-docs-accent-tint px-2.5 py-1 text-xs text-docs-accent">
                    {docLabel}
                  </span>
                  <span className="text-sm text-docs-text-muted">/</span>
                  <span className="docs-mono text-sm text-docs-text-secondary">{doc.category}</span>
                </div>
                <h1 className="mb-4 text-[2.75rem] font-extrabold leading-[1.1] tracking-tight text-docs-heading">
                  {doc.title}
                </h1>
                {doc.description && (
                  <p className="max-w-[720px] text-xl leading-relaxed text-docs-text-secondary">
                    {doc.description}
                  </p>
                )}
              </header>
              <div
                className="docs-content"
                dangerouslySetInnerHTML={docHtml}
              />
              {(nav.prev || nav.next) && (
                <nav
                  aria-label="Document pagination"
                  className="mt-16 grid gap-6 border-t border-docs-border pt-8"
                  style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}
                >
                  {nav.prev ? (
                    <Link
                      href={nav.prev.href}
                      className="docs-link-card flex flex-col gap-1.5 p-5 no-underline"
                    >
                      <span className="text-sm font-semibold text-docs-text-secondary">← Previous</span>
                      <span className="text-lg font-semibold text-docs-heading">{nav.prev.title}</span>
                    </Link>
                  ) : <div />}
                  {nav.next && (
                    <Link
                      href={nav.next.href}
                      className="docs-link-card flex flex-col gap-1.5 p-5 text-right no-underline"
                    >
                      <span className="text-sm font-semibold text-docs-text-secondary">Next →</span>
                      <span className="text-lg font-semibold text-docs-heading">{nav.next.title}</span>
                    </Link>
                  )}
                </nav>
              )}
            </>
          ) : (
            <section className="mx-auto max-w-[600px] py-24 text-center">
              <div className="mb-4 text-6xl">404</div>
              <h1 className="mb-4 text-4xl font-extrabold text-docs-heading">Page not found</h1>
              <p className="mb-10 text-lg leading-relaxed text-docs-text-secondary">
                The page you are looking for doesn't exist or has been moved.
              </p>
              <Link href={basePath} className="docs-btn-primary px-6 py-3">
                Back to Documentation
              </Link>
            </section>
          )}
        </article>

        {toc.items.length > 0 && (
          <aside aria-label={locale === 'ja' ? 'このページの見出し' : 'On this page'} className="docs-toc">
            <p className="docs-kicker mb-3 text-xs text-docs-text-secondary">
              On this page
            </p>
            <nav className="flex flex-col gap-1">
              {toc.items.map((item) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  className={`block rounded px-2 py-1 text-[0.8rem] no-underline transition ${
                    item.level === 3 ? 'pl-4' : ''
                  } ${
                    toc.activeId === item.id
                      ? 'font-semibold text-docs-accent'
                      : 'text-docs-text-secondary hover:text-docs-heading'
                  }`}
                >
                  {item.text}
                </a>
              ))}
            </nav>
          </aside>
        )}
      </main>

      <Footer variant="docs" />
    </>
  )
}
