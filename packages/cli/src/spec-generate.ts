import { resolve } from 'node:path'
import { consola } from 'consola'
import { writeFileSafe } from './utils'
import { generateErSpec } from './spec-er'
import { generateDomainSpec } from './spec-domain'
import { generateScreensSpec } from './spec-screens'
import { generateModulesSpec } from './spec-modules'
import { generateEventsSpec } from './spec-events'
import { SPEC_DIR, type SpecArtifact } from './spec-artifact'
import { ParseCache } from './parse-cache'

export { SPEC_DIR, SPEC_BANNER, compareStrings, type SpecArtifact } from './spec-artifact'

export interface SpecGenerateOptions {
  cwd?: string
  routesFile?: string
  /** The caller's run cache, so the views reuse the parses its other readers made. */
  cache?: ParseCache
}

/**
 * One input to a spec view: the pattern `check --spec --changed` matches changed files
 * against, and the label the docs viewer draws as the derivation edge. Paired in one
 * entry so the gate and the graph cannot drift apart.
 */
export interface SpecViewSource {
  pattern: RegExp
  label: string
}

export interface SpecViewDescriptor {
  fileName: string
  sources: SpecViewSource[]
  generate: (cwd: string, routesFile?: string, cache?: ParseCache) => Promise<SpecArtifact>
  /**
   * `false` for a view added within a major: its absence from a committed `docs/spec/` is an
   * advisory warning, since the gate does not regenerate views and every app that commits
   * them would turn red on upgrade. A present, stale copy fails like any other view.
   */
  required?: boolean
}

const SCHEMA_SOURCES: SpecViewSource[] = [
  { pattern: /^db\/schema\.ts$/, label: 'db/schema.ts' },
  { pattern: /^modules\/[^/]+\/db\/schema\.ts$/, label: 'db/schema.ts' },
]
const MODEL_SOURCES: SpecViewSource[] = [
  { pattern: /(^|\/)app\/Models\//, label: 'app/Models/' },
]

export const SPEC_VIEWS: SpecViewDescriptor[] = [
  {
    fileName: 'er.md',
    sources: [...SCHEMA_SOURCES, ...MODEL_SOURCES],
    generate: (cwd, _routesFile, cache) => generateErSpec(cwd, cache),
  },
  {
    fileName: 'domain.md',
    sources: MODEL_SOURCES,
    generate: (cwd, _routesFile, cache) => generateDomainSpec(cwd, cache),
  },
  {
    fileName: 'screens.md',
    sources: [
      { pattern: /^routes\//, label: 'routes/' },
      // A module feeds the route graph through a runtime import, so any module file can
      // alter it. An allow-list of `routes.ts`/`index.ts` is how a stale screens.md once
      // slipped through `--changed`; over-selection only costs a regeneration.
      { pattern: /^modules\/[^/]+\//, label: 'modules/' },
      { pattern: /(^|\/)app\/Http\/Controllers\//, label: 'app/Http/Controllers/' },
      { pattern: /^resources\/js\/pages\//, label: 'resources/js/pages/' },
    ],
    generate: (cwd, routesFile, cache) => generateScreensSpec(cwd, routesFile, cache),
  },
  {
    // The module map scans static imports project-wide, so any source file is an input.
    fileName: 'modules.md',
    sources: [{ pattern: /\.(ts|tsx|mts|js|jsx|mjs)$/, label: '(all source files)' }],
    generate: (cwd) => generateModulesSpec(cwd),
  },
  {
    // What `applicationSources()` scans, in every app root (RFC 0044 §3); required in the next major.
    fileName: 'events.md',
    sources: [
      { pattern: /(^|\/)app\//, label: 'app/' },
      { pattern: /^routes\//, label: 'routes/' },
      { pattern: /^src\//, label: 'src/' },
      { pattern: /^config\//, label: 'config/' },
      { pattern: /^[^/]+\.(ts|tsx|mts|js|jsx|mjs)$/, label: '(top-level source files)' },
      { pattern: /^modules\/[^/]+\//, label: 'modules/' },
    ],
    generate: (cwd, _routesFile, cache) => generateEventsSpec(cwd, cache),
    required: false,
  },
]

/**
 * The selected spec views, generated in memory. `check --spec` diffs these
 * against the committed files; `spec:generate` writes them.
 */
export async function generateSpecArtifacts(
  options: SpecGenerateOptions = {},
  views: SpecViewDescriptor[] = SPEC_VIEWS,
): Promise<SpecArtifact[]> {
  const cwd = resolve(options.cwd ?? process.cwd())
  // One cache per call at least, so the views that read the same models parse them once.
  const cache = options.cache ?? new ParseCache()
  return Promise.all(views.map((view) => view.generate(cwd, options.routesFile, cache)))
}

export async function writeSpecArtifacts(options: SpecGenerateOptions = {}): Promise<string[]> {
  const cwd = resolve(options.cwd ?? process.cwd())
  const artifacts = await generateSpecArtifacts({ ...options, cwd })

  const written: string[] = []
  for (const artifact of artifacts) {
    const specPath = `${SPEC_DIR}/${artifact.fileName}`
    if (artifact.degraded) {
      // A degraded view would replace real content with a hollow document that then
      // reads as "in sync"; keep whatever is committed.
      consola.warn(`Skipped ${specPath} — ${artifact.degraded}`)
      continue
    }
    await writeFileSafe(resolve(cwd, SPEC_DIR, artifact.fileName), artifact.content, { force: true })
    written.push(specPath)
    consola.success(`Spec view generated at ${specPath}`)
  }
  return written
}
