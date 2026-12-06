import { readFile } from 'node:fs/promises'
import { walk, type BabelNode } from './ast-walk'
import { applicationSources } from './discovery'
import type { ParseCache } from './parse-cache'

const SOCKET_ROUTE_MEMBER = 'webSocketMiddleware'

export interface SocketRouteScan {
  /** The first server source calling `webSocketMiddleware(…)`, absolute. */
  file?: string
  /** Sources naming it that could not be read as code, absolute: a call there goes unseen. */
  unread: string[]
}

/**
 * Where a server source (tests left out) calls `webSocketMiddleware(…)`, as a member or bare.
 * The live-props check (RFC 0037 §7) and the Amplify deploy verdict (RFC 0045 §5) both read it.
 */
export async function findSocketRoute(cwd: string, cache: ParseCache): Promise<SocketRouteScan> {
  const files = await applicationSources(cwd)
  const sources = await Promise.all(files.map((filePath) => readFile(filePath, 'utf8').catch(() => '')))
  const unread: string[] = []
  for (const [i, source] of sources.entries()) {
    // Parsing only what can match: most server files never name it.
    if (!source.includes(SOCKET_ROUTE_MEMBER)) continue
    const parsed = await cache.get(files[i]!)
    if (!parsed) {
      unread.push(files[i]!)
      continue
    }
    let found = false
    walk(parsed.ast.program, (node: BabelNode) => {
      if (found) return false
      const callee = node.type === 'CallExpression' ? (node.callee as BabelNode) : undefined
      const name = callee?.type === 'MemberExpression' ? (callee.property as BabelNode) : callee
      if (name?.type === 'Identifier' && name.name === SOCKET_ROUTE_MEMBER) found = true
    })
    if (found) return { file: files[i]!, unread }
  }
  return { unread }
}
