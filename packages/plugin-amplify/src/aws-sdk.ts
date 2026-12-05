import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** What the bundle leaves external: Guren loads the SDK through a computed specifier no bundler follows. */
export const AWS_SDK_EXTERNAL = '@aws-sdk/*'

interface PackageManifest {
  version?: string
  dependencies?: Record<string, string>
}

function readManifest(path: string): PackageManifest | undefined {
  if (!existsSync(path)) {
    return undefined
  }
  return JSON.parse(readFileSync(path, 'utf8')) as PackageManifest
}

// Node's lookup: the app's own node_modules, then each ancestor's (a workspace hoists there).
function installedVersion(root: string, name: string): string | undefined {
  for (let dir = root; ; dir = dirname(dir)) {
    const version = readManifest(join(dir, 'node_modules', name, 'package.json'))?.version
    if (version || dirname(dir) === dir) {
      return version
    }
  }
}

/**
 * The `@aws-sdk/*` packages the app's `dependencies` declare, pinned to the
 * version installed in the app, which the compute directory installs again
 * (RFC 0045 §3 step 6). No Gen 3 source says the runtime provides an SDK.
 */
export function awsSdkDependencies(root: string, label: string): Record<string, string> {
  const declared = Object.keys(readManifest(join(root, 'package.json'))?.dependencies ?? {})
    .filter((name) => name.startsWith('@aws-sdk/'))
    .sort()

  const pinned: Record<string, string> = {}
  for (const name of declared) {
    const version = installedVersion(root, name)
    if (!version) {
      throw new Error(`${label}: ${name} is declared in package.json but not installed. Run \`bun install\` first.`)
    }
    pinned[name] = version
  }
  return pinned
}

/** Install `dependencies` into `dir` for production, with no lockfile left behind. */
export function installAwsSdk(dir: string, dependencies: Readonly<Record<string, string>>, label: string): void {
  if (Object.keys(dependencies).length === 0) {
    return
  }

  const result = Bun.spawnSync({
    cmd: ['bun', 'install', '--production', '--no-save'],
    cwd: dir,
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (result.exitCode !== 0) {
    throw new Error(`${label}: installing ${Object.keys(dependencies).join(', ')} into the compute directory failed.`)
  }
}
