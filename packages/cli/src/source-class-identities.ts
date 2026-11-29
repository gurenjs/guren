import { classNameFromPath, excludeBarrelFiles, isServerTestFile, moduleNameFor, toPosixRelative } from './discovery'

export interface SourceClassIdentity {
  className: string
  module: string | null
  /** POSIX path relative to the application root. */
  file: string
}

/**
 * Filename-based identities for Policy, Resource and other convention-named sections.
 * Discovery errors propagate; parse support and partial-read policy belong to callers.
 * Preserve discovery order and source twins: approval facts must not silently change.
 */
export async function readSourceClassIdentities(
  cwd: string,
  discover: (appRoot: string) => Promise<string[]>,
): Promise<SourceClassIdentity[]> {
  return sourceClassIdentities(cwd, await discover(cwd))
}

const EMITTED = /\.[cm]?jsx?$/u

/**
 * One identity per module path: the source ahead of its emitted `.js` twin, as
 * `import-resolution.ts` resolves an import, so a class is credited once, and no co-located
 * test. The twins left out are returned for a caller that reports them; order is otherwise kept.
 */
export function withoutSourceTwins<T extends { file: string }>(identities: T[]): { kept: T[]; twins: T[] } {
  const base = (file: string): string => file.replace(/\.[^./]+$/u, '')
  const sources = new Set(identities.filter((entry) => !EMITTED.test(entry.file)).map((entry) => base(entry.file)))
  const seen = new Set<string>()
  const kept: T[] = []
  const twins: T[] = []
  for (const entry of identities) {
    // A `.spec.ts` beside a job is a test, which `discoverDir()`'s `.test` rule does not catch.
    if (isServerTestFile(entry.file)) continue
    const key = base(entry.file)
    if (seen.has(key) || (EMITTED.test(entry.file) && sources.has(key))) { twins.push(entry); continue }
    seen.add(key)
    kept.push(entry)
  }
  return { kept, twins }
}

export function sourceClassIdentities(cwd: string, files: string[]): SourceClassIdentity[] {
  return excludeBarrelFiles(files).map((file) => ({
    className: classNameFromPath(file), module: moduleNameFor(cwd, file), file: toPosixRelative(cwd, file),
  }))
}
