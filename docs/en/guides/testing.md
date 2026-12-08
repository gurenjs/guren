# Testing

Test your app over HTTP with `TestApp`: send a request through the real middleware and routes, then assert on the response. This page also covers signing a user in, keeping tests off your development database, and swapping mail, events and queues for fakes.

A scaffolded app runs its tests with Bun's test runner and ships one example, `tests/HomeController.test.ts`. Run the suite with `bun run test` (see [Running Tests](#running-tests)).

## TestApp

`TestApp` boots your application in-process, with the full middleware and routing stack, and gives each request a fluent set of assertions. The scaffold's own test wraps the app `src/app.ts` exports:

```ts
import { beforeAll, describe, test } from 'bun:test'
import { TestApp } from '@guren/testing'
import app from '../src/app.js'

describe('Posts', () => {
  let http: TestApp

  beforeAll(async () => {
    http = await TestApp.fromApp(app)
  })

  test('lists all posts', async () => {
    await http.get('/posts').assertOk()
  })

  test('returns 404 for a missing post', async () => {
    await http.get('/posts/999').assertNotFound()
  })
})
```

The examples on this page call the `TestApp` `http` and the application `app`. All standard HTTP methods are available:

```ts
await http.get('/posts')
await http.head('/posts/1')              // answered by the GET route, without a body
await http.post('/posts', body)
await http.put('/posts/1', body)
await http.patch('/posts/1', body)
await http.delete('/posts/1')
await http.query('/posts/search', body) // HTTP QUERY (RFC 10008)
```

### Choosing How to Build the App

| Builder | What it runs | Use it when |
|---------|--------------|-------------|
| `TestApp.fromApp(app)` | The app `src/app.ts` exports, with its providers, `auth`, `i18n` and config | Most tests: they see the configuration production uses |
| `TestApp.create({ ... })` | An app assembled from the options you pass | Testing one slice in isolation, or trying an env override |
| `TestApp.fromFetch(fetch)` | Any fetch function | The handler is not a Guren application |

### Wrapping the real application

`fromApp()` boots the app and binds its fetch handler. Several test files may call it on the same instance: `boot()` runs once, and later calls reuse that boot. It also boots with the env schema and config definitions `src/app.ts` passes to `createApp()` ([Configuration](./configuration.md#tests) has the details).

You may see the longer form below, which does the same by hand:

```ts
await app.boot()
http = TestApp.fromFetch((request) => app.fetch(request))
```

Keep the arrow function if you write it this way. `fetch` reads instance state, so passing the unbound `app.fetch` to `fromFetch` throws on the first request.

### Turning the prototype fixture off

A route still on the [prototype fixture](./prototype-first.md) answers from fixture data, so a test that only checks the page would pass before any controller exists. A plan's tests take their `TestApp` with the fixture off:

```ts
http = await TestApp.fromApp(app, { prototypeFixtures: false })
```

Every request of that `TestApp` is marked, and a route on the `prototype` handler runs its middleware and its contract (a guest is redirected, an invalid body gets 422) and then answers 501. So a test that needs the action fails until a controller replaces the handler. The app loads the fixture on its first unmarked request instead of at boot. Other `TestApp`s of the same app keep the fixture, whichever is taken first, and the mark is honoured only in test mode, as the testing user's header is. An app on an older `@guren/core` cannot turn its fixture off, so `fromApp()` refuses the option there rather than let the fixture answer. `fromApp(app, 'http://example.test')` still takes a base URL; the object form names it `baseUrl`.

### Assembling an app from parts

`TestApp.create()` takes the same options as `createApp`. A subset can drift from what the server actually runs, so pass what the code under test needs: `auth` to mount the session and CSRF middleware, and `i18n` when controllers call `this.t()` / `this.tc()`:

```ts
const http = await TestApp.create({
  routes: registerWebRoutes,
  i18n: { supported: ['en'] },
})
```

To try one environment variable without changing `process.env`, pass your `config/env.ts` schema as `env` and the override as `envSource`:

```ts
import { TestApp } from '@guren/testing'
import env from '../config/env.js'

const http = await TestApp.create({
  env,
  envSource: { CACHE_STORE: 'memory', APP_URL: '' },
  providers: [ReportProvider],
})
```

- `envSource` is read ahead of `process.env`, and `''` makes a variable unset.
- The override reaches what providers and controllers read through `this.make('env')`. `create()` takes no `config` array.
- An invalid value makes `create()` reject with an `EnvValidationError`.

### Fluent Assertions

Chain assertions directly on the response:

```ts
// Status
await http.get('/posts').assertOk()                         // 200
await http.get('/posts').assertStatus(200)
await http.post('/posts', data).assertStatus(201)
await http.delete('/posts/1').assertNoContent()              // 204
await http.get('/secret').assertUnauthorized()                // 401
await http.get('/secret').assertForbidden()                   // 403
await http.get('/missing').assertNotFound()                   // 404

// JSON
await http.get('/posts').assertJson({ data: [] })
await http.get('/posts').assertJsonCount(5, 'data')
await http.get('/posts/1').assertJsonPath('post.title', 'Hello')
await http.get('/posts').assertJsonStructure(['data', 'meta'])

// Headers and redirects
await http.get('/posts').assertHeader('content-type', 'application/json')
await http.get('/old-page').assertRedirect('/new-page')
```

## Authentication in Tests

Use `actingAs()` to send requests as a user without going through the login flow:

```ts
import { User } from '@/app/Models/User'

const user = await User.create({
  email: 'test@example.com',
  name: 'Test User',
})

// Authenticated requests
await http.actingAs(user).get('/dashboard').assertOk()
await http.actingAs(user).post('/posts', data).assertStatus(201)

// Without auth, protected routes reject
await http.get('/dashboard').assertUnauthorized()
```

### Password hashing in tests

Password tests are fast with no setup. `TestApp` sets `GUREN_TESTING=1`, and while that variable is set the default hasher uses cheap parameters: scrypt at N=1024 (Argon2id at 1 MiB and one iteration under `hasher: 'argon2'`). A production-strength hash costs over 100 ms, which would be most of what a test like this spends:

```ts
const user = await User.create({ email: 'ada@example.com', name: 'Ada', password: 'correct horse battery' })
await http.post('/login', { email: 'ada@example.com', password: 'correct horse battery' }).assertRedirect('/')
```

The login test still verifies a real hash, because verification reads the parameters stored in the hash itself. A cheap hash never survives into production either: outside tests, `Hash.needsRehash()` reports it as stale, and the rehash-on-login pattern from the [Encryption guide](./encryption.md) upgrades it. Nothing sets the variable in a deployed app.

## Testing JSON APIs

For API endpoints, `.json()` sends JSON headers so the app answers with JSON, including its validation errors:

```ts
test('API returns paginated posts', async () => {
  await http.json().get('/api/posts')
    .assertOk()
    .assertJsonStructure(['data', 'meta'])
    .assertJsonCount(10, 'data')
    .assertJsonPath('meta.currentPage', 1)
})

test('API validates input', async () => {
  await http.json().post('/api/posts', { title: '' })
    .assertStatus(422)
    .assertJsonPath('errors.title.0', 'Too small: expected string to have >=1 characters')
})
```

The error body has the shape described in [Validation](./validation.md#form-validation-errors).

## Custom Request Headers

Use `withHeaders()` / `withHeader()` to send headers on every request: a locale, an API version, a bearer token. Like `actingAs()` and `json()`, they return a new `TestApp`, so variants compose:

```ts
test('renders the English locale', async () => {
  const en = http.withHeaders({ 'Accept-Language': 'en' })
  await en.get('/').assertOk()
})

test('accepts an API token', async () => {
  await http
    .withHeader('Authorization', `Bearer ${token}`)
    .json()
    .get('/api/me/tasks')
    .assertOk()
})
```

## Database in Tests

### Test Database Isolation

`bun test` sets `NODE_ENV=test`, and a scaffolded `config/database.ts` uses it to point tests at a separate SQLite file:

```ts
// config/database.ts
const database = createSqliteDatabase({
  migrationsFolder: new URL('../db/migrations', import.meta.url),
  seedersFolder: new URL('../db/seeders', import.meta.url),
  filename: (context) => {
    const values = context?.env ?? env.parse(undefined, { mode: 'report' }).values
    return process.env.NODE_ENV === 'test'
      ? values.TEST_DATABASE_URL ?? './data/guren.test.db'
      : values.DATABASE_URL ?? './data/guren.db'
  },
})
```

| Environment | Database file | Override with |
|-------------|---------------|---------------|
| `bun test` | `./data/guren.test.db` | `TEST_DATABASE_URL` (for example, one file per parallel CI shard) |
| Everything else | `./data/guren.db` | `DATABASE_URL` |

Nothing a test creates shows up in the dev server's data. Both keys are declared in the scaffolded `config/env.ts`, and `context` carries their validated values when the app boots (see [Configuration](./configuration.md#the-database-connection)).

> [!WARNING]
> Only the SQLite scaffold switches databases. An app created with `--db postgres` or `--db mysql` reads `DATABASE_URL` in tests too, so `resetDatabase()` in a test would empty your development database. Create a separate test database and run the tests against it, for example `DATABASE_URL=postgres://guren:guren@127.0.0.1:54322/guren_test bun test`.

> [!WARNING]
> Apps scaffolded with `create-guren-app` 1.1.0 or earlier write to `DATABASE_URL` (or `./data/guren.db`) whatever `NODE_ENV` is, so `bun test` writes into the database your dev server reads. To fix one, replace the `filename` option and declare `DATABASE_URL` and `TEST_DATABASE_URL` in `config/env.ts` (an app without that file adds it first; see [Configuration](./configuration.md#apps-with-service-providers)):
>
> ```diff
> +import env from './env.js'
> +
>  const database = createSqliteDatabase({
>    migrationsFolder: new URL('../db/migrations', import.meta.url),
>    seedersFolder: new URL('../db/seeders', import.meta.url),
> -  filename: () => process.env.DATABASE_URL || './data/guren.db',
> +  filename: (context) => {
> +    const values = context?.env ?? env.parse(undefined, { mode: 'report' }).values
> +    return process.env.NODE_ENV === 'test'
> +      ? values.TEST_DATABASE_URL ?? './data/guren.test.db'
> +      : values.DATABASE_URL ?? './data/guren.db'
> +  },
>  })
> ```

### Cleaning Up Between Tests

To start each test from an empty database (on SQLite, or with `DATABASE_URL` pointing at a test database), call the `resetDatabase()` helper your `config/database.ts` already exports in `beforeEach`. It drops every table and re-applies migrations, the same end state `guren db:reset` leaves, so the tables are ready to query straight after:

```ts
import { describe, test, expect, beforeEach } from 'bun:test'
import { resetDatabase } from '@/config/database'

describe('User Model', () => {
  beforeEach(async () => {
    await resetDatabase() // drops every table, then re-applies migrations
  })

  test('creates a user', async () => {
    const user = await User.create({
      email: 'test@example.com',
      name: 'Test User',
    })

    expect(user.id).toBeDefined()
    expect(user.email).toBe('test@example.com')
  })
})
```

### Per-test cleanup helpers

`@guren/testing` also ships two finer-grained helpers. Most suites do not need them; `resetDatabase()` is simpler.

| Helper | What it registers |
|--------|-------------------|
| `useTruncateTables(tables)` | A `beforeEach` hook that deletes every row of each listed table |
| `useDatabaseTransactions()` | `beforeEach` / `afterEach` hooks that begin a transaction and roll it back after the test |

Both run against a connection you register first with `setTestDatabase()`, in this shape:

```ts
interface DatabaseConnection {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>
  execute(sql: string, params?: unknown[]): Promise<void>
  beginTransaction(): Promise<void>
  commit(): Promise<void>
  rollback(): Promise<void>
}
```

Before you write that connection:

- Guren does not hand you one. `getDatabase()` from `config/database.ts` returns the underlying Drizzle instance, so you write a small adapter and pass it to `setTestDatabase()` before the tests run.
- `useDatabaseTransactions()` **must wrap the connection your models write through**. A second connection to the same file neither sees nor rolls back the first one's writes.
- On PostgreSQL, `getDatabase()` is a pool of up to 10 connections, so a `BEGIN` sent through it holds one connection while the next query may take another. For an adapter that sends `BEGIN` and `ROLLBACK` itself, set `clientOptions: { max: 1 }` when `NODE_ENV` is `test`.
- `useTruncateTables()` works through any connection to the same database, because each `DELETE FROM` commits immediately.
- Tables are cleared in list order. On a connection that enforces foreign keys (every Postgres and MySQL connection, and the SQLite one `getDatabase()` returns), list each child table before its parent unless the foreign key cascades.

## Faking Services

Tests should not send real mail, run real listeners, push real jobs or publish real broadcasts. A `TestApp` built with `fromApp()` replaces each service for one test:

| Method | Replaces | What is recorded |
|--------|----------|------------------|
| `fakeEvents()` | `events` | `emit()` and `emitParallel()`; no listener runs |
| `fakeQueue()` | `queue` | every push, `Job.dispatch()`, `dispatchAfter()` and `QueueManager.dispatch()` included; a delayed job counts when it is pushed. `Job.dispatch()` resolves the default application (the last one created), so when that is another app the fake is bound there too |
| `fakeMail()` | `mail` | every mail sent through the `mail` binding, with the app's default `from`; a mail sent with `queue()` is a queued job, which `fakeQueue()` records, and a notification's mail goes through the manager its channel holds |
| `fakeNotifications()` | `notifications` | `send()`, `sendNow()` and the `*ToMany()` forms, with the channels `via()` named, and no channel is called; one sent now is recorded only when `shouldSend()` allows it, a queued one is recorded as queued, since its worker asks at delivery |
| `fakeBroadcasts()` | `broadcast` | `broadcastEvent()` under the name and channels a client subscribes to (an event whose `broadcastOn()` names no channel reaches no client and is not recorded), and every publish through `broadcast()`, `toChannel()`, `toPrivate()` and `toPresence()` |

Each returns the fake with its assertions. Bind it with `using` inside the test that needs it, so the app's own service comes back when the test ends:

```ts
import { beforeAll, test } from 'bun:test'
import { TestApp } from '@guren/testing'
import app from '../src/app.js'
import { OrderPlaced } from '../app/Events/OrderPlaced.js'
import { ProcessOrderJob, type ProcessOrderPayload } from '../app/Jobs/ProcessOrderJob.js'

let http: TestApp

beforeAll(async () => {
  http = await TestApp.fromApp(app)
})

test('placing an order announces it', async () => {
  using events = http.fakeEvents()

  const client = await http.withCsrf()
  await client.post('/orders', { sku: 'book' }).assertRedirect('/orders')

  events.assertDispatched(OrderPlaced, (event) => event.sku === 'book')
})

test('placing an order mails a receipt', async () => {
  using mail = http.fakeMail()

  const client = await http.withCsrf()
  await client.post('/orders', { sku: 'book', email: 'ada@example.com' }).assertRedirect('/orders')

  mail.assertSentTo('ada@example.com')
  mail.assertSentWithSubject('Your order')
})

test('placing an order queues the processing job', async () => {
  using queue = http.fakeQueue()

  const client = await http.withCsrf()
  await client.post('/orders', { sku: 'book' }).assertRedirect('/orders')

  queue.assertPushed<ProcessOrderPayload>(ProcessOrderJob, (payload) => payload.sku === 'book')
})
```

The example assumes an app created with `createApp({ auth })`, which checks CSRF tokens. `http.withCsrf()` fetches `/` once and returns a `TestApp` that sends the session cookie and CSRF token on every later request, so a `POST` passes the check the way a browser's would. In an app without `auth` nothing checks CSRF, `withCsrf()` throws because no token is issued, and you call `http.post()` directly.

A fake replaces the binding, so code that resolved the service before the test bound it keeps the real one. A controller that calls `this.make('events')` in its action sees the fake; a provider that took the manager in `boot()` does not. `TestApp.fromFetch()` and `fromWorkers()` have no container, and these methods throw there. A second fake of the same service throws until the first is disposed, so tests that share an app and fake one service run one at a time.

### Binding a fake by hand

The `fake*()` methods bind a manager that records. To bind one yourself on the app's container, for example in a test that has no `TestApp`, each container key holds a manager, and each fake sits one level below it, so it goes in wrapped:

| Key | The manager it holds | How to bind the fake |
|-----|----------------------|----------------------|
| `events` | `EventManager` | `fakeEvent()` records through its own manager: bind `events.getManager()` |
| `mail` | `MailManager` | `fakeMail()` is a transport: register it on a real `MailManager` and bind the manager |
| `queue` | `QueueManager` | `fakeQueue()` is a driver: return it from a `createQueueManager()` factory and bind the manager |

With the event fake bound, listeners do not run, and neither do the jobs or mail they would have started.

Binding the fake itself rather than a manager fails on first use, and the request answers 500:

| Bound directly | Error |
|---|---|
| `fakeEvent()` as `events` | `this.make("events").emit is not a function` |
| `fakeMail()` as `mail` | `manager.getDefaultFrom is not a function` |
| `fakeQueue()` as `queue` | `manager.getDefaultDriverName is not a function` |

Two rules about when to bind:

- **Bind with `using` inside the test.** `fake()` returns a disposable, and `using` puts the app's own binding back when the test ends. Every test file that calls `fromApp()` shares one app instance, so a fake bound in `beforeAll` and never restored stays bound for the files that run after it.
- **Bind after `fromApp()` has booted the app.** Providers resolve the real services during boot. A fake bound before that is handed to them in place of a full `EventManager`, and their setup fails.

`assertPushed` takes the payload type explicitly. A job class alone does not tell TypeScript its payload, so the predicate would receive `unknown`.

`setQueueDriver(fakeQueue().getDriver())` also intercepts `Job.dispatch()`, but it is deprecated since 2.23.0 and removed in 3.0.0.

### Available Fake Assertions

`FakeMail` records the built message, not the `Mail` class that built it, so its assertions read addresses, subject and body.

**FakeMail:**

| Method | Description |
|--------|-------------|
| `assertSent(callback?)` | A mail was sent; with a callback, one of them matches it |
| `assertSentTimes(count)` | Exactly `count` mails were sent in total |
| `assertNothingSent()` | No mail was sent |
| `assertSentTo(email)` | A mail was sent to the address |
| `assertSentFrom(email)` | A mail was sent from the address |
| `assertSentWithSubject(subject)` | A mail has exactly this subject |
| `assertSentWithBodyContaining(text)` | A mail's text or HTML body contains `text` |
| `assertSentWithCc(email)`, `assertSentWithBcc(email)` | A mail copies the address |
| `assertSentWithAttachment(filename)` | A mail carries an attachment with this filename |
| `sent()`, `sentTo(email)` | The recorded mails, all of them or those to one address |

**FakeEvent:**

| Method | Description |
|--------|-------------|
| `assertDispatched(event, callback?)` | The event was dispatched; with a callback, one instance matches it |
| `assertDispatchedTimes(event, count)` | The event was dispatched exactly `count` times |
| `assertDispatchedWith(event, data)` | One instance has every property in `data`, compared with `===` |
| `assertDispatchedInOrder(events)` | The events were dispatched in this order, with others allowed between them |
| `assertNotDispatched(event)` | The event was not dispatched |
| `assertNothingDispatched()` | No event was dispatched |
| `dispatched(event)` | The recorded instances of the event |

**FakeQueue:**

| Method | Description |
|--------|-------------|
| `assertPushed(job, callback?)` | The job was pushed; with a callback, one payload matches it |
| `assertPushedTimes(job, count)` | The job was pushed exactly `count` times |
| `assertPushedOn(queue, job)` | The job was pushed onto the named queue |
| `assertPushedWithDelay(job, delay)` | The job was pushed with this delay, in milliseconds |
| `assertNotPushed(job)` | The job was not pushed |
| `assertNothingPushed()` | No job was pushed |
| `pushed(job)` | The recorded pushes of the job |

**FakeNotifications:**

| Method | Description |
|--------|-------------|
| `assertSent(notification, callback?)` | The notification was sent; with a callback, one recorded entry matches it |
| `assertSentTimes(notification, count)` | The notification was sent exactly `count` times |
| `assertSentTo(notifiable, notification)` | The notification was sent to this notifiable, compared with `===` |
| `assertNotSent(notification)` | The notification was not sent |
| `assertNothingSent()` | No notification was sent |
| `sent(notification)` | The recorded entries: the instance, the notifiable, its `channels` and whether it was `queued` |

**FakeBroadcasts:**

Each method takes an event class or the broadcast name a client listens for.

| Method | Description |
|--------|-------------|
| `assertBroadcast(event, callback?)` | It was broadcast; with a callback, one recorded entry matches it |
| `assertBroadcastTimes(event, count)` | It was broadcast exactly `count` times; one `broadcastEvent()` counts once, whatever its channels |
| `assertBroadcastOn(channel, event)` | It was broadcast on the channel |
| `assertNotBroadcast(event)` | It was not broadcast |
| `assertNothingBroadcast()` | Nothing was broadcast |
| `broadcastsOf(event)` | The recorded entries: `name`, `channels`, `data` and the `event` instance |

All five also have `clear()`, for a fake kept across tests.

## Console Commands

`http.console()` runs one of your console commands in the test process and returns its exit code and what it printed. Pass the kernel `src/console.ts` exports, the command's name, then its arguments as you would type them:

```ts
import { kernel } from '../src/console'

test('posts:scheduled lists the posts waiting to publish', async () => {
  const result = await http.console(kernel, 'posts:scheduled', '--days=7')

  result.assertExitCode(0)
  expect(result.stdout).toContain('2 posts scheduled')
})
```

`result.stdout` and `result.stderr` hold one entry per line, without colours. `stdout` has everything the command wrote through its output (`this.line()`, `this.info()`, `this.table()`). `stderr` has what it reported with `this.error()`, including the message of an error the command threw. A failed `assertExitCode()` prints the last lines of `stderr`.

A few limits:

- Pass the kernel built over the application under test. A command run through another kernel resolves its services from a container the test's fakes are not bound on.
- A name the kernel has not registered is rejected, and so are `help`, `--help`, `-h` and `list`, which the kernel answers itself. A test that expects exit code `1` therefore cannot pass against a command that does not exist.
- A line printed with `console.log` is not captured. Write through the command's output.
- A command that prompts (`ask()`, `confirm()`, `choice()`, `secret()`) waits on the terminal, which a test does not have.
- Calls on one kernel run one after another, even when a test starts them together.

## Asserting an Order

`assertOrdered()` checks that rows come back in the order you state, and a failure names the two rows that break it. A console result and a response both have it.

For a command, say how a printed line splits into fields, then the keys the rows are sorted by:

```ts
const result = await http.console(kernel, 'posts:scheduled')

result.assertOrdered({
  rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } },
  by: [
    { key: 'publishedAt', direction: 'asc' },
    { key: 'id', direction: 'asc', as: 'number' },
  ],
})
```

For a response, say where the array is:

```ts
await http.json().get('/posts/1')
  .assertInertia('posts/Show')
  .assertOrdered({ rows: { prop: 'comments' }, by: [{ key: 'id', direction: 'asc' }] })

await http.json().get('/api/posts')
  .assertOrdered({ rows: { json: 'data' }, by: [{ key: 'publishedAt', direction: 'desc' }] })
```

| `rows` | Read from | A row is |
|--------|-----------|----------|
| `{ lines: { separator, fields } }` | The lines of `stdout`, blank lines dropped, each split on `tab`, `comma` or runs of `space` | The fields by name |
| `{ prop: 'comments' }` | A dot path into the props of the Inertia page | An object |
| `{ json: 'data' }` | A dot path into the JSON body; `''` is the body itself | An object |

Numbers compare as numbers and strings character by character, so timestamps written by `toISOString()` sort in time order. A field of a printed line is a string, and `10` sorts before `9` as a string: add `as: 'number'` to compare it as a number. The same option parses a string in a response row, such as a decimal column serialized as `"9.50"`. Nothing else is converted, and a value a number cannot hold exactly (an integer past 2^53, a decimal string of more than 15 significant digits) is refused instead of rounded. A missing key, a `null`, a key that is a number on one row and a string on another, and a line with the wrong number of fields all fail the assertion as unreadable, naming the row.

### Rows that could not have failed

The assertion also fails when the rows could not have shown a wrong order. Every key in `by` has to decide at least one pair of neighbouring rows: the two rows are equal on every earlier key and differ on this one. With a single row, or with no two posts sharing a `publishedAt` in the command example above, code that ignores the key would pass, so the assertion fails and reports the key as unexercised. That example needs three posts: two publish times, and two posts on one of them.

Two things stay outside what it can check:

- Rows inserted in the expected order pass against a query with no ordering at all. Insert them in another order.
- It says nothing about which rows are present. Assert that with [`assertRows()`](#asserting-rows).

### Reading a failure

```text
Order violated: publishedAt asc, at rows 1 and 2
  1: 12\tFriday\t2026-12-11T09:00:00.000Z
  2: 14\tThursday, later\t2026-12-10T09:00:00.000Z
guren:order {"outcome":"violated","key":"publishedAt","direction":"asc","at":1,"rows":["12\tFriday\t2026-12-11T09:00:00.000Z","14\tThursday, later\t2026-12-10T09:00:00.000Z"]}
```

The first line names the key and the pair, and the next two show the rows, with tabs and other control characters escaped. For a response, a row shows only the values of the `by` keys. The last line repeats the same facts as JSON for tools to read; its `outcome` is `violated`, `unexercised` or `unreadable`.

## Asserting Rows

`assertRows()` checks which rows a response or a command's output holds: `has` names a row that must be there, and `missing` one that must not. It reads rows from the same three places as `assertOrdered()`.

```ts
await http.json().get(`/posts/${post.id}`)
  .assertInertia('posts/Show')
  .assertRows({ rows: { prop: 'comments' }, has: { body: 'Still here' } })
  .assertRows({ rows: { prop: 'comments' }, missing: { body: 'Spam' } })

result.assertRows({
  rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } },
  missing: { title: 'Published last week' },
})
```

A pattern maps dot paths into a row to the values the row holds there (`{ 'author.name': 'Ada' }`). A row matches when every path holds a value equal to the stated one, compared as JSON: numbers by value, strings exactly, arrays entry by entry, objects key by key in any order. Nothing is converted, so `'1'` does not match `1`, and a field of a printed line is a string. One call takes one pattern for each of `has` and `missing`; a second row is a second call.

A prop or path that holds an object, such as `{ prop: 'post' }`, is read as one row, so the same call checks a field of a single record.

### Rows that could not have failed

- A `missing` on an empty list fails as unexercised: code that lists nothing would pass it. Seed a row that stays listed beside the one that is left out.
- A path such as `posts.data` whose neighbouring `meta` (or `pagination.meta`) says there is a further page fails as unexercised too, since the row may be on the next page. Seed fewer rows than a page.
- Every path of a pattern is read on every row, through the row's own properties. A row that does not hold a path fails as unreadable, so a misspelt key in a `missing` cannot pass unnoticed. A `null` is a value and compares as one.
- A deferred prop is not in the first response, and asking for it fails as unreadable. Request it with a partial reload and assert on that response.

`assertRows()` cannot tell whether the row a `missing` names was ever created. Assert it in the database too, in the same test.

### Reading a failure

```text
Rows violated: the Inertia prop "comments" holds a row the test expects it to leave out, at row 2
  missing: {"body":"Spam"}
  2: {"body":"Spam"}
guren:rows {"outcome":"violated","expected":"missing","pattern":{"body":"Spam"},"at":2,"count":2,"rows":["{\"body\":\"Spam\"}"]}
```

In a violated failure a row shows only the values of the pattern's paths, and when no row matches a `has` the failure shows the first five rows. An unreadable failure shows the row or line it could not read. The last line repeats the facts as JSON; `expected` is `has` or `missing`, and `outcome` is `violated`, `unexercised` or `unreadable`, as for an order.

## Running Tests

```bash
# The whole suite
bun run test

# One file
bun test tests/HomeController.test.ts

# Generate a test file
bunx guren make:test posts/PostController
```

`make:test` writes a `bun:test` file, or a Vitest one when the app has a `vitest.config.*` or depends on `vitest`. Pass `--runner bun` or `--runner vitest` to choose.

## Browser Tests

`TestApp` never opens a browser, so it cannot tell you that a form label is missing or that a route renders the wrong page. For that, `bunx guren add browser-tests` sets up Playwright tests that start your app and open it in a real browser. `bunx guren browser:map` generates their specs: one per page, and one per approved plan's views. Run them with `bun run test:browser`. `guren gate` does not run them.

To run a plan's behaviours in the browser too (fill the form, submit it, check where the page lands), add `--behaviours --agent claude-code`, or `codex`, or `none` for no agent. Run those tests with `bun run test:behaviours`. CI runs `bun run test:behaviours:ci`, which replays the recorded steps and needs no login.

[Browser Tests](./browser-tests.md) walks through both kinds of test, from setup to CI. The CLI reference lists the files each command writes and what to commit: see [`add browser-tests`](./cli.md#add-browser-tests) and [Behaviour specs](./cli.md#behaviour-specs).

## Testing a Controller Without the App (Vitest)

`TestApp` covers most controller tests. If you add Vitest to test a controller in isolation, with its models mocked, `@guren/testing` has helpers for that:

- `createControllerContext(url, init?)` builds the request context a controller reads.
- `createControllerModuleMock()` is passed to `vi.mock('@guren/core', …)`. Its `Controller` extends the framework's own; `inertia()` renders without a booted app, and `make()` resolves from the context's values.
- `createGurenControllerModule()` returns a lighter, standalone `Controller` stub that does not extend the framework's, for code that needs only `setContext`, `make`, `text`, `inertia` and `view`.
- `readInertiaResponse(response)` normalizes an Inertia response to `{ format, payload, body }` for assertions.

Two problems are specific to this setup:

- `vi.mock is not a function` means Bun ran the file. Run Vitest files with `bunx vitest`, not `bun test`.
- `ReferenceError: document is not defined` means a test that needs the DOM ran outside jsdom. Set the file's environment to `jsdom`.

### File uploads under jsdom

Under Vitest's `jsdom` environment, a `File` posted inside a `FormData` body never reaches the action: `this.file()` sees nothing. This happens when you pass `createControllerContext(url, { method: 'POST', body: formData })` to an action that reads an upload.

The cause is that jsdom replaces the global `File` and `Blob` with its own classes, which Node's built-in `fetch` (undici) cannot encode into a multipart body. Depending on the Vitest and Node versions, the test times out, fails inside undici, or passes while `this.file()` returns `null`. Controller tests render no DOM, so switch the file to the Node environment with a comment on its first line:

```ts
// @vitest-environment node
import { describe, expect, it } from 'vitest'
```
