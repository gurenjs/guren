import { describe, expect, it } from 'bun:test'
import { DEV_CENTER_WATCH_IGNORED, gurenVitePlugin } from '../../src/vite/plugin'

describe('the dev server watcher and the Dev Center', () => {
  it('leaves the Dev Center directory out, beside what the app already ignores', () => {
    const fresh: Record<string, any> = {}
    gurenVitePlugin().config?.(fresh, { command: 'serve' })
    expect(fresh.server.watch.ignored).toEqual([DEV_CENTER_WATCH_IGNORED])

    const single: Record<string, any> = { server: { watch: { ignored: '**/tmp/**' } } }
    gurenVitePlugin().config?.(single, { command: 'serve' })
    expect(single.server.watch.ignored).toEqual(['**/tmp/**', '**/.guren/dev-center/**'])

    const list: Record<string, any> = { server: { watch: { ignored: [/\.log$/u], usePolling: true } } }
    gurenVitePlugin().config?.(list, { command: 'serve' })
    expect(list.server.watch).toEqual({ ignored: [/\.log$/u, '**/.guren/dev-center/**'], usePolling: true })
  })

  it('keeps a watcher the app turned off turned off', () => {
    const off: Record<string, any> = { server: { watch: null } }
    gurenVitePlugin().config?.(off, { command: 'serve' })
    expect(off.server.watch).toBeNull()
  })
})
