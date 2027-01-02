// Runs inside a fixture (see fixture.ts), once per process. Times each request against Hono apps that
// do more of Guren's work step by step, then against Guren, interleaved so all see one machine state.
// Prints one JSON line: median nanoseconds per request, by case and step.
import { Hono, type Context, type MiddlewareHandler } from 'hono'

import { ItemController, bootGurenApp, cases, itemInput } from './request-app.ts'

const REQUESTS_PER_ROUND = 2_000
const WARMUP_ROUNDS = 5
const ROUNDS = 12

type CaseName = keyof typeof cases
interface App { fetch(request: Request): Response | Promise<Response> }

const guren = await bootGurenApp()
// Read off Guren's own response, so the floor follows a changed default.
const securityHeaders = [...(await guren.fetch(cases.text())).headers].filter(([name]) => name !== 'content-type')
if (securityHeaders.length === 0) throw new Error('Guren sent no security headers, so the floor would skip that work')

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' }

const show = (c: Context) =>
  new Response(JSON.stringify({ id: c.req.param('id'), name: 'item', tags: ['a', 'b'] }), { headers: JSON_HEADERS })

const store = async (c: Context) => {
  const parsed = itemInput.safeParse(await c.req.json())
  return parsed.success
    ? new Response(JSON.stringify(parsed.data), { headers: JSON_HEADERS })
    : c.json({ errors: parsed.error.issues }, 422)
}

/** As applyResponseHeaders() in packages/server/src/http/middleware/response-headers.ts. */
function writeHeaders(headers: Headers): void {
  const occupied = headers.count !== 0 && !(headers.count === 1 && headers.has('Content-Type'))
  for (const [name, value] of securityHeaders) {
    if (!occupied || !headers.has(name)) headers.set(name, value)
  }
}

const container = { makeOptional: () => undefined }
const dispatched = new WeakMap<Request, unknown>()
/** As misroutedToolCallRefusal() and guardDispatchedRoute(), for a request that is no tool call. */
const isToolCall = (c: Context) =>
  dispatched.get(c.req.raw) !== undefined || c.req.raw.headers.get('X-Guren-Agent-Route') !== null

const returned = new WeakMap<Response, Headers>()
const NO_HEADERS = new Headers()
/** As withStagedHeaders() and ownResponse(), for a request that staged nothing. */
function withStaged(c: Context, response: Response): Response {
  const { headers } = response
  if ((headers.count === 0 || !headers.has('Content-Type')) && returned.get(response) === undefined) {
    returned.set(response, NO_HEADERS)
  }
  if (c.newResponse(null, 200).headers.count !== 0) throw new Error('nothing stages a header here')
  return response
}

function controllerAction(method: 'show' | 'store') {
  return async (c: Context) => {
    const controller = new ItemController()
    controller.setContext(c)
    controller.setContainer(container as never)
    return controller[method]()
  }
}

interface Steps { context?: boolean; guard?: boolean; staged?: boolean; controller?: boolean }

function honoApp(steps: Steps): App {
  const app = new Hono<any>()
  app.use('*', async (c, next) => {
    if (steps.context) c.set('guren.container', container)
    if (steps.guard && isToolCall(c)) return c.text('refused', 400)
    if (steps.context) c.set('auth', { c })
    try {
      await next()
    } finally {
      writeHeaders(c.res.headers)
    }
  })
  const route = (handler: (c: Context) => Response | Promise<Response>): MiddlewareHandler => (c) => {
    if (steps.guard && isToolCall(c)) return Promise.resolve(c.text('refused', 400))
    const result = handler(c)
    if (!steps.staged) return result as Promise<Response>
    return (result instanceof Promise ? result.then((value) => withStaged(c, value)) : withStaged(c, result)) as Promise<Response>
  }
  app.get('/', route((c) => c.text('ok')))
  app.get('/items/:id', route(steps.controller ? controllerAction('show') : show))
  app.post('/items', route(steps.controller ? controllerAction('store') : store))
  return app
}

const bare = new Hono()
bare.get('/', (c) => c.text('ok'))
bare.get('/items/:id', show)
bare.post('/items', store)

const apps: Record<string, App> = {
  'bare Hono': bare,
  'same work on Hono': honoApp({}),
  '+ context values': honoApp({ context: true }),
  '+ tool call guard': honoApp({ context: true, guard: true }),
  '+ staged headers': honoApp({ context: true, guard: true, staged: true }),
  '+ Controller': honoApp({ context: true, guard: true, staged: true, controller: true }),
  'Guren': guren,
}

async function describe(response: Response): Promise<string> {
  return JSON.stringify([response.status, [...response.headers].sort(([a], [b]) => a.localeCompare(b)), await response.text()])
}

// A floor that answers differently does other work, and its times would mean nothing.
for (const name of Object.keys(cases) as CaseName[]) {
  const expected = await describe(await guren.fetch(cases[name]()))
  for (const [step, app] of Object.entries(apps)) {
    if (app === bare) continue
    const actual = await describe(await app.fetch(cases[name]()))
    if (actual !== expected) throw new Error(`${name}: "${step}" answers ${actual}, Guren ${expected}`)
  }
}

async function round(app: App, request: () => Request): Promise<number> {
  const start = Bun.nanoseconds()
  for (let i = 0; i < REQUESTS_PER_ROUND; i++) {
    const response = await app.fetch(request())
    if (response.status !== 200) throw new Error(`expected 200, got ${response.status}`)
    await response.arrayBuffer()
  }
  return (Bun.nanoseconds() - start) / REQUESTS_PER_ROUND
}

const times: Record<string, Record<string, number[]>> = {}
for (let i = 0; i < WARMUP_ROUNDS + ROUNDS; i++) {
  for (const name of Object.keys(cases) as CaseName[]) {
    for (const [step, app] of Object.entries(apps)) {
      const time = await round(app, cases[name])
      if (i >= WARMUP_ROUNDS) ((times[name] ??= {})[step] ??= []).push(time)
    }
  }
}

const median = (values: number[]) => Math.round([...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!)
console.log(JSON.stringify(Object.fromEntries(Object.entries(times).map(([name, steps]) =>
  [name, Object.fromEntries(Object.entries(steps).map(([step, values]) => [step, median(values)]))]))))
