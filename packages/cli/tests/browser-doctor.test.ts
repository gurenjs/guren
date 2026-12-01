import { describe, expect, test } from 'bun:test'

import { deployedOrigin, examine, readBoundedText, type DoctorIo } from '../src/browser-doctor'
import type { BrowserFeature, BrowserMap } from '../src/browser-map'
import type { RuntimeErrorQuery, RuntimeErrorResult } from '../src/runtime-errors'

const ORIGIN = 'http://127.0.0.1:4317'

function feature(name: string, path: string, page: string, extra: Partial<BrowserFeature> = {}): BrowserFeature {
  const route = { method: 'GET', path, name: `${name}.index`, middleware: [], pages: [page] }
  return { name, file: `docs/browser/${name}.md`, pages: [page], routes: [route], landmark: route, entities: [], acceptance: [], views: [], ...extra }
}

function map(features: BrowserFeature[], complete = true): BrowserMap {
  return {
    complete, gaps: complete ? [] : [{ section: 'handles', reasons: ['partial'] }], features,
    unreached: [], unassigned: [], unresolvedRenders: [], unplaced: [], unplacedViews: [], plans: [], unreadablePlans: [],
  }
}

function page(component: string): Response {
  return new Response(`<html><script>document.querySelector('script[data-page="app"][type="application/json"]')</script><script data-page="app" type="application/json">${JSON.stringify({ component, props: {} })}</script></html>`, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
}

type Event = Extract<RuntimeErrorResult, { status: 'available' }>['events'][number]

function event(sequence: number, pattern: string, sessionId = 's1'): Event {
  return { sessionId, sequence, occurredAt: '2026-10-16T00:00:00.000Z', method: 'GET', route: { method: 'GET', pattern }, correlation: 'matched', status: 500, category: 'server-error', frames: [] }
}

/** A collector whose events the requests themselves add, read with the server's cursor rules. */
function io(responses: Record<string, () => Response>, options: { onRequest?: Record<string, Event>; sessionAfter?: string; droppedAfter?: number; unavailable?: boolean; requests?: { url: string; init: RequestInit }[] } = {}): DoctorIo {
  const events: Event[] = [event(1, '/old')]
  let requested = false
  return {
    async fetch(url, init) {
      requested = true
      options.requests?.push({ url, init })
      const path = new URL(url).pathname
      const added = options.onRequest?.[path]
      if (added) events.push(added)
      const respond = responses[path]
      if (!respond) throw new Error('Unable to connect.')
      return respond()
    },
    async readErrors(_origin, query: RuntimeErrorQuery) {
      if (options.unavailable) return { schemaVersion: 1, status: 'unavailable', reason: 'offline' }
      const sessionId = requested && options.sessionAfter ? options.sessionAfter : 's1'
      const visible = events.filter((entry) => entry.sessionId === sessionId)
      const different = query.sessionId !== undefined && query.sessionId !== sessionId
      const after = different ? 0 : query.after ?? 0
      const page = visible.filter((entry) => entry.sequence > after).slice(0, query.limit ?? 20)
      const head = visible.at(-1)?.sequence ?? 0
      return {
        schemaVersion: 1, status: 'available', sessionId, startedAt: '2026-10-16T00:00:00.000Z', events: page,
        nextCursor: { sessionId, after: page.at(-1)?.sequence ?? head },
        dropped: requested ? options.droppedAfter ?? 0 : 0, cursorExpired: different,
      }
    },
  }
}

describe('examine', () => {
  test('passes when every landmark renders its page and no error lands', async () => {
    const report = await examine(map([feature('posts', '/posts', 'posts/Index')]), ORIGIN, io({ '/posts': () => page('posts/Index') }))
    expect(report.result).toBe('pass')
    expect(report.window.status).toBe('conclusive')
    expect(report.features[0]!.status).toBe('pass')
  })

  test('fails a feature whose route recorded a server error, even when the landmark answered 200', async () => {
    const report = await examine(
      map([feature('posts', '/posts', 'posts/Index')]), ORIGIN,
      io({ '/posts': () => page('posts/Index') }, { onRequest: { '/posts': event(2, '/posts') } }),
    )
    expect(report.result).toBe('fail')
    expect(report.features[0]!.events.map((entry) => entry.sequence)).toEqual([2])
  })

  test('fails the run on an error no mapped route accounts for, and ignores errors from before the run', async () => {
    const report = await examine(
      map([feature('posts', '/posts', 'posts/Index')]), ORIGIN,
      io({ '/posts': () => page('posts/Index') }, { onRequest: { '/posts': event(2, '/elsewhere') } }),
    )
    expect(report.result).toBe('fail')
    expect(report.uncorrelated.map((entry) => entry.sequence)).toEqual([2])
    expect(report.features[0]!.status).toBe('pass')
  })

  test('fails a landmark that renders another page or answers with an error status', async () => {
    const report = await examine(
      map([feature('posts', '/posts', 'posts/Index'), feature('admin', '/admin', 'admin/Index')]), ORIGIN,
      io({ '/posts': () => page('Error'), '/admin': () => new Response('boom', { status: 500 }) }),
    )
    expect(report.features.map((check) => [check.feature, check.status, check.reason])).toEqual([
      ['posts', 'fail', 'Rendered Error, where the graph says posts/Index.'],
      ['admin', 'fail', 'HTTP 500.'],
    ])
  })

  test('reports a sign-in redirect on a route requiring a user, and never passes over it', async () => {
    const dashboard = feature('dashboard', '/dashboard', 'dashboard/Index')
    const guarded = { ...dashboard.landmark!, authentication: 'required' as const }
    const report = await examine(
      map([feature('posts', '/posts', 'posts/Index'), { ...dashboard, routes: [guarded], landmark: guarded }]), ORIGIN,
      io({ '/posts': () => page('posts/Index'), '/dashboard': () => new Response(null, { status: 302, headers: { location: '/login' } }) }),
    )
    expect(report.features[1]).toMatchObject({ status: 'auth-required', location: '/login' })
    expect(report.result).toBe('inconclusive')
  })

  test('fails a redirect on a route that requires no signed-in user', async () => {
    const report = await examine(
      map([feature('posts', '/posts', 'posts/Index'), feature('about', '/about', 'About')]), ORIGIN,
      io({ '/posts': () => page('posts/Index'), '/about': () => new Response(null, { status: 302, headers: { location: '/' } }) }),
    )
    expect(report.features[1]).toMatchObject({ status: 'fail', reason: 'Redirected to /, though its middleware requires no signed-in user.' })
    expect(report.result).toBe('fail')
  })

  test('fails a landmark whose body cannot be read, keeping the report', async () => {
    const broken = () => new Response(new ReadableStream({ start(controller) { controller.error(new Error('reset')) } }), { status: 200, headers: { 'Content-Type': 'text/html' } })
    const report = await examine(map([feature('posts', '/posts', 'posts/Index')]), ORIGIN, io({ '/posts': broken }))
    expect(report.features[0]).toMatchObject({ status: 'fail' })
    expect(report.features[0]!.reason).toContain('The body could not be read')
  })

  test('tells a payload that is not JSON from a page that carries none', async () => {
    const html = (body: string) => () => new Response(body, { status: 200, headers: { 'Content-Type': 'text/html' } })
    const report = await examine(
      map([feature('posts', '/posts', 'posts/Index'), feature('about', '/about', 'About')]),
      ORIGIN,
      io({ '/posts': html('<script data-page="app" type="application/json">{"component":</script>'), '/about': html('<p>plain</p>') }),
    )
    expect(report.features[0]!.reason).toContain('The Inertia page payload is not JSON')
    expect(report.features[1]).toMatchObject({ status: 'fail', reason: 'The response carries no Inertia page payload.' })
  })

  test('never reads an unavailable collector, a restarted app or dropped errors as zero errors', async () => {
    const routes = { '/posts': () => page('posts/Index') }
    const features = map([feature('posts', '/posts', 'posts/Index')])
    expect((await examine(features, ORIGIN, io(routes, { unavailable: true }))).window.status).toBe('unavailable')
    const restarted = await examine(features, ORIGIN, io(routes, { sessionAfter: 's2' }))
    expect(restarted.window.status).toBe('inconclusive')
    expect(restarted.result).toBe('inconclusive')
    expect((await examine(features, ORIGIN, io(routes, { droppedAfter: 1 }))).window.status).toBe('inconclusive')
  })

  test('is inconclusive on an incomplete map however the landmarks did', async () => {
    const report = await examine(map([feature('posts', '/posts', 'posts/Index')], false), ORIGIN, io({ '/posts': () => page('posts/Index') }))
    expect(report.result).toBe('inconclusive')
    expect(report.reasons[0]).toContain('The map is incomplete (handles)')
  })

  test('skips a feature whose every route takes a parameter', async () => {
    const posts = feature('posts', '/posts/:id', 'posts/Show')
    const report = await examine(map([{ ...posts, landmark: undefined }]), ORIGIN, io({}))
    expect(report.features[0]!.status).toBe('skipped')
  })
})

describe('examine with landmarksOnly (RFC 0040 §9)', () => {
  const DEPLOYED = 'https://app.example.com'
  const features = map([feature('posts', '/posts', 'posts/Index')])

  test('passes on the landmarks alone, reads no runtime errors, and says so', async () => {
    let reads = 0
    const network = io({ '/posts': () => page('posts/Index') }, { unavailable: true })
    const report = await examine(features, DEPLOYED, { ...network, readErrors: async (...args) => { reads += 1; return network.readErrors(...args) } }, { landmarksOnly: true })
    expect(reads).toBe(0)
    expect(report.result).toBe('pass')
    expect(report.landmarksOnly).toBe(true)
    expect(report.window).toMatchObject({ status: 'unavailable', events: [] })
    expect(report.window.reason).toContain('--landmarks-only')
    expect(report.reasons).toEqual([])
  })

  test('requests the landmark on the deployed origin, without following a redirect', async () => {
    const requests: { url: string; init: RequestInit }[] = []
    await examine(features, DEPLOYED, io({ '/posts': () => page('posts/Index') }, { requests }), { landmarksOnly: true })
    expect(requests.map((entry) => entry.url)).toEqual(['https://app.example.com/posts'])
    expect(requests[0]!.init).toMatchObject({ redirect: 'manual', headers: { Accept: 'text/html' } })
    expect(requests[0]!.init.body).toBeUndefined()
  })

  test('still fails a landmark and stays inconclusive on an incomplete map', async () => {
    expect((await examine(features, DEPLOYED, io({ '/posts': () => page('Error') }), { landmarksOnly: true })).result).toBe('fail')
    expect((await examine(map([feature('posts', '/posts', 'posts/Index')], false), DEPLOYED, io({ '/posts': () => page('posts/Index') }), { landmarksOnly: true })).result).toBe('inconclusive')
  })

  test('stays inconclusive beside a passing landmark when another needs a signed-in user', async () => {
    const dashboard = feature('dashboard', '/dashboard', 'dashboard/Index')
    const guarded = { ...dashboard.landmark!, authentication: 'required' as const }
    const report = await examine(map([feature('posts', '/posts', 'posts/Index'), { ...dashboard, routes: [guarded], landmark: guarded }]), DEPLOYED,
      io({ '/posts': () => page('posts/Index'), '/dashboard': () => new Response(null, { status: 302, headers: { location: '/login' } }) }), { landmarksOnly: true })
    expect(report.features.map((check) => check.status)).toEqual(['pass', 'auth-required'])
    expect(report.result).toBe('inconclusive')
    expect(report.reasons).toEqual(['1 landmark(s) need a signed-in user, so their pages were not compared.'])
  })

  test('fails a path that resolves outside the origin without requesting it', async () => {
    const requests: { url: string; init: RequestInit }[] = []
    const report = await examine(map([feature('posts', '/\\evil.example', 'posts/Index')]), DEPLOYED, io({}, { requests }), { landmarksOnly: true })
    expect(requests).toEqual([])
    expect(report.result).toBe('fail')
    expect(report.features[0]!.reason).toContain('outside https://app.example.com')
  })

  test('fails a page payload served as anything but text/html', async () => {
    const plain = () => { const html = page('posts/Index'); return new Response(html.body, { status: 200, headers: { 'content-type': 'text/plain' } }) }
    const report = await examine(features, DEPLOYED, io({ '/posts': plain }), { landmarksOnly: true })
    expect(report.result).toBe('fail')
    expect(report.features[0]!.reason).toContain('text/plain')
  })

  test('leaves a run without the flag as it was', async () => {
    const report = await examine(features, ORIGIN, io({ '/posts': () => page('posts/Index') }, { unavailable: true }))
    expect(report.landmarksOnly).toBeUndefined()
    expect(report.result).toBe('inconclusive')
  })
})

describe('readBoundedText', () => {
  test('reads a body within the limit and gives up past it', async () => {
    expect(await readBoundedText(new Response('héllo'), 16)).toBe('héllo')
    expect(await readBoundedText(new Response('x'.repeat(17)), 16)).toBeUndefined()
  })
})

describe('deployedOrigin', () => {
  test('takes an http or https origin and refuses credentials, a path, a query or a fragment', () => {
    expect(deployedOrigin('https://app.example.com').origin).toBe('https://app.example.com')
    expect(deployedOrigin('http://127.0.0.1:4317').origin).toBe('http://127.0.0.1:4317')
    for (const bad of ['ftp://app.example.com', 'https://user:pw@app.example.com', 'https://app.example.com/posts', 'https://app.example.com/?a=1', 'https://app.example.com/#x']) {
      expect(() => deployedOrigin(bad)).toThrow('Expected an http or https origin')
    }
  })
})
