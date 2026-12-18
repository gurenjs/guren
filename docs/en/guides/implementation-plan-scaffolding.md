# Generating Code and Tests from a Plan

`plan:next` sends `scaffold` and `tests` steps to `plan:scaffold`, which writes code and test skeletons from an approved plan. This page describes what it writes, what it leaves for you, and when it refuses. The workflow around it is in [Implementation Plans](./implementation-plans.md), and element states such as `planned` and `wired` are defined in [Reading progress](./implementation-plans.md#reading-progress-planstatus).

## The scaffold step: `plan:scaffold`

A task that adds its own model starts with a `scaffold` step, and `plan:next` names the command that writes it:

```text
Next: task/entity/model.comment/scaffold
  task: entity Comment (task/entity/model.comment)
  verify: codegen → typecheck

Write this step with `bunx guren plan:scaffold docs/plans/comments/plan.json --step task/entity/model.comment/scaffold`, not by hand.
  It writes each added model (table and class), its validators and resources, each policy with a provider registering it, each added controller with its actions as stubs, the routes to them in a file of their own that the http step mounts, and the side-effect classes: model.comment, column.comment.id, column.comment.body, column.comment.postId, column.comment.createdAt, validator.comment, controller.comments, action.comments.store, action.comments.destroy, route.comments.store, route.comments.destroy, resource.comment, policy.comment
```

```bash
bunx guren plan:scaffold docs/plans/comments/plan.json --step task/entity/model.comment/scaffold
```

It appends each added model's table to `db/schema.ts` in the schema's dialect. The table carries every option the plan states for a column (type, nullability, `unique`, `index`, `default`, `columnName`, `withTimezone`, precision and scale, the primary key, the foreign key and its `onDelete`) and the model's multi-column indexes:

```typescript
export const comments = pgTable('comments', {
  id: serial('id').primaryKey(),
  body: text('body').notNull(),
  postId: integer('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('comments_post_id_index').on(table.postId),
])
```

It writes `app/Models/Comment.ts` with the plan's `fillable` and relationships, each keyed by the foreign key the plan states. An empty `fillable` is written as `fillable: []`, so `create()` refuses every key of its data and each column goes through `set`, as in `Comment.create({}, { set: { … } })`.

The exception is `id`, which `create()` drops from its data and refuses in `set`: a server-chosen `id` (a key the database does not fill, such as a `uuid` with no default) is written with `forceCreate()`, each column named one by one and the request never spread into it.

A relationship whose keys or target do not exist yet is left out and listed, for the step where they exist. When it waits on a later task's work, such as a `hasMany` to a child the next task adds, the list names the step that owns that work (the later task's `data` step, or one of its parts): the relationship is judged there, as a property of the model it waits on, and written in the declaring model's file; `plan:next` lists it under that step. Any other relationship left out makes `plan:status` read the model as `drifted` until it is added.

The step's validators go in one file named after the task's model, `app/Http/Validators/CommentValidator.ts`, one exported schema per validator. Each field is written from its planned type, `required` and rules (`min`, `max`, `email`, `url`, `uuid`), in the form `plan:status` reads back:

```typescript
import { z } from 'zod'

export const CommentPayloadSchema = z.object({
  body: z.string().min(1).max(2000),
})
```

A required `string` or `text` field that plans no `min` and no format also gets `.min(1)`, because an empty form field arrives as `""` and `z.string()` alone accepts it. The bound refuses the empty string only: a value of spaces or line breaks still passes. When the field must hold visible text, state that rule in the plan, which lists it for the `http` step to implement; plan `min 0` to keep the empty string. Query and params validators get the same bound, since a GET form sends an empty field as `""` too.

A validator an action takes its `query` or `params` from gets `z.coerce.number()` and `z.stringbool()` for numbers and booleans, since those values arrive as text. A rule written in prose, or one that does not fit the field's type (a bound on a boolean), is not written, and the report lists it.

Each resource whose model the step adds is written as a `Resource` subclass with the planned payload type, which `guren codegen` reads for `data.gen.ts`. A field is copied from the model's column when the planned type admits every value the column reads back as, a date-time column is serialized with `toISOString()` for a planned `string`, and a JSON column is cast to the planned type. Any other field calls a stub that throws until you map it, and the report lists it:

```typescript
export class CommentResource extends Resource<CommentRecord, CommentResourceData> {
  toArray(): CommentResourceData {
    return {
      id: this.resource.id,
      body: this.resource.body,
      createdAt: this.resource.createdAt.toISOString(),
    }
  }
}
```

Each policy is written with one method per planned ability, and every method returns `false` until you write its rule, which the method's comment quotes. `app/Providers/CommentPolicyProvider.ts` registers it with the authorization gate in `boot()`, and the command adds that provider to `createApp({ providers })` in `src/app.ts`. `plan:status` reads a policy by its abilities and does not read its registration, so a policy is complete at `present`.

Each controller the step adds holds exactly the planned actions and nothing else. An action validates its `params` and `query` with the planned validators, authorizes with the planned policy ability, validates its `body`, then answers 501. A caller the policy denies gets 403 whatever it sent:

```typescript
export default class CommentController extends Controller {
  // Planned response: a redirect to /posts/:postId
  // Rule: The comment's author is the signed-in user.
  // postId is not fillable: write it with Comment.create(data, { set: { postId } }) (RFC 0031)
  async store(): Promise<Response> {
    await this.validateBody(CommentPayloadSchema)
    throw HttpException.notImplemented('CommentController.store is planned and not written yet')
  }

  // Planned response: a redirect to /posts/:postId
  async destroy(): Promise<Response> {
    const comment = this.model(Comment)
    await this.authorize('delete', [Comment, comment])
    throw HttpException.notImplemented('CommentController.destroy is planned and not written yet')
  }
}
```

The ability is asked of a record in the `[Model, record]` form, because an ORM record carries no class the gate could find the policy by. For any ability but `viewAny` and `create`, which a policy asks without a record, where every route to the action binds one record of the policy's model, the stub reads it with `this.model()` and passes the tuple. Otherwise it passes the bare class, and for a record ability (`view`, `update`, `delete` and the like) the comment above the action names the tuple to pass once the action loads the record.

An action a `POST` route takes a body to lists, in the same comment, the foreign keys an added model's `fillable` leaves out: `create()` refuses them in its data, so they go through `set` (RFC 0031). When the plan gives the added model an empty `fillable`, every action a `POST` route reaches, with a body or without, names each column the model writes instead, a primary key the database fills aside, since `create()` then refuses every key of its data. When those columns include `id`, the comment names `forceCreate()` in place of `set`.

It validates with `validateBody()` rather than `validated('comments.store')`, since `validated()` is typed from the generated route names, and the route is not registered until the `http` step mounts it. No response is written: `plan:status` credits a response it can name (a resource, a page, a redirect), so a stub that named one would read as done. The report lists every action's response as left to write.

The routes to those actions go in a file of their own, `routes/comments.ts`, with each route's method, path, name, contract schemas, bindings, `auth` middleware and `.agent()` metadata as planned:

```typescript
export function registerCommentRoutes(router: Router): void {
  const authRouter = router.aliasMiddleware('auth', requireAuthenticated({ redirectTo: '/login' }))
  authRouter.post('/posts/:postId/comments', { name: 'comments.store', body: CommentPayloadSchema, bind: { postId: Post } }, [CommentController, 'store']).middleware('auth')
  authRouter.delete('/comments/:id', { name: 'comments.destroy', bind: { id: Comment } }, [CommentController, 'destroy']).middleware('auth')
}
```

Nothing calls the file yet, so its routes are not registered and read as `planned`: a mounted route would answer 401 or 422 before the `tests` step, and a behaviour that already passes fails that step. `auth` is the only middleware it applies; any other name the plan gives is listed for the `http` step, which knows the handler the application aliases it to. `guren check` reports the unmounted file as advisory while the plan is approved and not closed and its `http` step is not verified, so `guren gate` does not block the steps in between. Once that step verifies or the plan closes, an unmounted file is a warning again.

Each job, event, listener, mail and notification the step adds is written as the matching `make:*` command writes it, under the plan's class name. A listener whose `triggeredBy` names an event in the project root that exists after the step is written as `make:listener --event` writes it, importing the event and declaring it as its `static event`; the report lists its registration, which a `static event` never makes, and lists an event it could not import: one with no file at `app/Events/<Name>` exporting it by name, one in a module, or one whose name the listener's file already binds. A side effect in a module that the step holds is left out with the reason, rather than refusing the step. An action whose side effects name it in `triggeredBy` says so in its comment, since `plan:status` reads the call in the action's own body. `plan:status` reads a side effect as `present`; it is `wired` once something dispatches, registers or sends it, which is the `http` step's work. Where `docs/entities/Comment.md` already exists, the controller and the routes file carry `@docs docs/entities/Comment.md`; a tag to a document that does not exist yet would fail `guren check`.

It runs neither codegen nor a migration: `plan:verify` runs codegen and the typecheck, and the `data` step generates the migration.

Every refusal comes before the first write. It refuses:

- a draft, or a plan no approval names;
- a step other than a `scaffold` or `tests` step (it names the task's own scaffold step), or one `plan:next` has not marked;
- a model, validator, resource, policy or controller in a module (it writes to the project root only), and an API-only application;
- on MySQL, a key over a `text` or `json` column (a primary key, `unique`, an index, or a foreign key, which MySQL indexes), which drizzle-kit refuses and MySQL rejects without a prefix length (plan the column as `string`, or drop the key), and a `default` of `null`;
- a resource whose name does not end in `Resource`, which `guren codegen` would not discover, a policy ability named after one of `Policy`'s own members (`before`, `allow`, `deny`), and an action named after one of `Controller`'s (`redirect`, `json`);
- a policy provider it cannot register: no `src/app.ts` or `app.ts`, no `createApp()` call it can patch, or one that already registers it;
- any target that already exists: the model file or class, the schema export, the table name in any application root, a file it would create, a validator name another validator file exports, and a resource, policy, controller or side-effect class of the same name.

Running it again on a scaffolded step is refused the same way, since its files exist; verify the step instead. `--json` prints the files it created, the tables it appended, the providers it registered, the routes file it left unmounted and the step that mounts it, the elements it wrote, the ones it left, what it wrote as a stub or not at all, and the relationships it left out.

## Mounting the routes: `plan:scaffold --mount`

The `http` step holding the routes a scaffold wrote starts by mounting them, and `plan:next` names the command:

```text
Mount the routes the scaffold step wrote first, with `bunx guren plan:scaffold docs/plans/comments/plan.json --step task/entity/model.comment/http --mount`, not by hand: it calls routes/comments.ts from the entry registrar.
  Written as stubs by plan:scaffold, to finish: validator.comment, controller.comments, action.comments.store, action.comments.destroy, route.comments.store, route.comments.destroy, resource.comment, policy.comment. Each action validates and authorizes as planned and answers 501; write its body and response.
```

It imports `registerCommentRoutes` into `routes/web.ts` and calls it first in the registrar there. Being first, an `auth` alias the entry sets replaces the one the routes file sets. The mounted routes also register ahead of the entry's own, so a scaffolded path with a parameter, such as `/posts/:id`, can shadow an entry route like `/posts/create`: check the order when the two overlap. `plan:status` then reads the routes and their actions as `wired`, and the validators they use too. What is left is each action's body and response, and what the scaffold listed as a stub or not at all.

It refuses, writing nothing, a draft or a plan no approval names, a step `plan:next` has not marked, a step that holds no scaffolded routes (it names the one that does), a routes file that does not exist or no longer exports its registrar, an application with no `routes/web.ts`, an entry that already imports another binding under the registrar's name, and a file already mounted, whether the entry calls it or another routes file does.

## Providers and env keys: `plan:scaffold --entries`

The plan's [providers and env keys](./implementation-plan-format.md#providers-and-config) belong to an `http` step, Foundation's unless an intent covers them. By then the task's commands have run, and a command such as `guren add queue` writes its own provider and declares its own keys. When that step owns an added provider or key that is still missing, `plan:next` names the command that writes it:

```text
Write the providers and env keys the plan adds that the task's commands did not, with `bunx guren plan:scaffold docs/plans/jobs/plan.json --step task/foundation/http --entries`, not by hand.
  Each provider as an empty shell under app/Providers/, registered in createApp(): provider.reports. Write its register() and boot() after.
  Each key declared in config/env.ts as the plan states it, and listed in .env.example: env.reportsBucket.
```

It writes only what is missing:

- A provider whose file `app/Providers/<className>.ts` does not exist yet is written as the empty class `guren make:provider` writes, and added to `createApp({ providers })` in `src/app.ts`. `plan:status` reads it as `wired` at once, so writing its `register()` and `boot()` is what is left.
- A key `config/env.ts` does not declare yet is added to its `defineEnv({ … })` literal as `guren plugin` declares a manifest key, with `Env` imported from `@guren/core`, and appended to `.env.example`. `.env` is left alone.
- A provider whose file exists, or a key the file declares, was written by a command or by hand and is left as it is; `plan:status` compares it with the plan.
- What it cannot write as `plan:status` and `guren change:lane` read it back is left and reported, to write by hand: a key with no `config/env.ts`, one whose `defineEnv()` literal it cannot read whole or add to alone, and a provider with no app entry to register it in, or one the entry would not read as registered (a second `providers` key, say). A provider name no class can take, or two that differ only by case, are left too.
- A config entry is never written: a config definition is written for its key, and the command that installs it (`add queue`, `add storage` and the like) writes `config/<name>.ts` and registers it.

It refuses, writing nothing, a draft or a plan no approval names, a step `plan:next` has not marked, a step that owns no added provider, key or config entry (it names the ones that do), and a step with nothing left to write, which is also how a second run is refused. `guren change:lane` then reads the keys as `env-added` and the registrations as `provider-added`, each `low` when the plan declares it; the provider file stays `medium`.

## Test skeletons: `plan:scaffold` on a tests step

The `tests` step is written by the same command. `plan:scaffold <plan> --step <task>/tests` writes one file, `tests/plans/<plan>/<collection>.test.ts` (for the comments plan, `tests/plans/comments/comments.test.ts`), with one `TestApp` test per behaviour of the step:

```ts
test('[AC-comments-1] A signed-in user can comment on a post.', async () => {
  given('a post exists')
  const actor = given<object>('the actor: user')
  const postId = given<number | string>('the :postId parameter')
  await (await client(actor)).post(`/posts/${postId}/comments`, { body: 'Nice post' }).assertStatus(303)
  expect(await Comment.where({ body: 'Nice post' }).first()).not.toBeNull()
})
```

- The title starts with the behaviour's id, which is how `plan:verify` selects the file. A bracket in the plan's prose is written as a parenthesis, so the file carries no other id.
- The request is the one its route names: the method, the path with each parameter as a whole-segment interpolation, and the `input` as the body (as the query string for a `GET`).
- The expectations are the plan's: `status`, `redirect` (a parameter it shares with the route reuses the route's value), `inertia` (the request asks for JSON, which returns the page without Inertia's version check), `errors` (read from the JSON body), and a `database` row as a query through the model, for a table whose model the root declares and a value the plan's column type can compare with. Setting up those rows and cleaning them up is yours: a row another test left behind can make the expectation pass or fail whatever the code does.
- The setup the plan states in prose, an actor no seeded row names, and each path parameter no seeded row gives are `given()` calls, which throw. An expectation the skeleton cannot write is an `unwritten()` call, which throws too, and so is an expected 404, which a route that does not exist yet answers as well. The report and the output list each one.
- Each row the behaviour seeds (`seed`) is inserted before the request, in the listed order, as `const post = await Post.forceCreate({ title: 'First' })` on the root's model, a reference written as the earlier row's column (`postId: post.id`). A value is written as the literal its attribute reads back as, read from the plan's column type or from the builder and its `mode` in `db/schema.ts`, so a time read back as a `Date` is `new Date('…')`. A value whose type does not read, that is no literal of it, or that is `null` for a column not known to take one, is an `unwritten()` value, and so is a reference to a column of another type or one that may be null. An attribute the insert needs that the seed leaves out is one too: `NOT NULL` with no default, read from the plan for an added model and from `db/schema.ts` for any other, with an existing model's `optionalOnCreate` and `requireOnCreate` applied. A row whose model has no file at `app/Models/<Name>` yet, whose table or create options do not read, or that a later row or the sign-in reads on MySQL (where the insert returns no row), stays a `given()` call. A path parameter is written from a seeded row, as `` `/posts/${post.id}/comments` ``, where the plan leaves no doubt which one: the route's `bind` names the model for that parameter and no other, the behaviour seeds exactly one row of it, and the insert returns the `key` the binding looks up (`id` when it states none) as a number or a string that fits in a path segment. It stays a `given()` call in every other case, on MySQL always, and where that one row is the one the actor names, since a row seeded to sign in does not say whose record is requested. Only a row something reads is bound to a variable, and one named as a variable or global the file uses gets `Row` added to its name.
- A seeded row that writes a fixed value into every column of a key, a unique column or a unique index is named in the report and at the top of the file. The keys and unique columns are read from the plan for an added model and from `db/schema.ts` for any other. Nothing in the file resets the database, so a row a case inserts stays there: the next case or run that seeds the same value fails at its insert, before its request, and that includes the `tests` run that follows `tests:fail`. Reset the test database before each case, or delete those rows yourself. `resetDatabase()` from `config/database.ts` drops every table and migrates again. Under `bun test` the SQLite starter reads `TEST_DATABASE_URL` (`./data/guren.test.db` when it is blank), while the PostgreSQL and MySQL starters read `DATABASE_URL`, so give those a database of their own before calling it.
- Each expected side effect (`expect.sideEffects`) is asserted on a fake bound before the request: the client is primed first (`const http = await client(actor)`, so the CSRF request is not counted), then `using events = (await ready()).fakeEvents()`, the request on `http`, and `events.assertDispatched(CommentPosted)` after it. A job is asserted on `fakeQueue()` and a notification on `fakeNotifications()`; `times` becomes the `…Times` assertion and `0` the `assertNot…` one. The class is imported from the file at `app/Events/<Name>`, `app/Jobs/<Name>` or `app/Notifications/<Name>` that exports it by name, and one with no such file yet, one in a module, or one whose name the test file already binds stays an `unwritten()` call, and so does one sent behind an event or job while the test fakes that kind, since a fake runs no listener of any event and no job.
- A behaviour that runs a console command gets `const kernel = await consoleKernel()` and then `await (await ready()).console(kernel, 'posts:scheduled')` in place of a request. The kernel is loaded before any fake is bound, so what importing `src/console.ts` sends is not counted as the command's. When it expects an exit code or an order, the result is bound to `const result`, followed by `result.assertExitCode(0)` for `expect.exitCode` and `assertOrdered()` with the plan's order for `expect.order`. Its rows and side effects are written as for a request. `consoleKernel()` imports the value `src/console.ts` exports as `kernel` once the application has booted, so a boot that fails is still what each test reports. A command in a module, one another task generates, or an application whose `src/console.ts` does not parse or exports no `kernel` stays an `unwritten()` call.
- An `expect.order` on a route is chained on the request, `.assertOrdered({ rows: { json: 'data' }, by: [{ key: 'id', direction: 'asc' }] })`, which is how `plan:verify` ties it to that request.
- Each `expect.rows` entry becomes one `.assertRows({ rows: { prop: 'comments' }, missing: { body: 'Spam' } })` on the request or the `console()` result, before any `.assertOrdered()`, so a failure shows which rows are there before their order.
- `ready()` imports `src/app.ts` and boots it once with `TestApp.fromApp()`. The file's `beforeAll` calls it, so the ORM is configured before any `beforeEach` you add to create or clear rows. It waits up to 120 seconds, past Bun's 5-second hook default. A boot that fails is printed there rather than thrown, so `plan:verify` records the step `blocked` whatever your hooks do, and each test that calls `ready()` or `client()` fails by name with it. Open a hook of your own with `await ready()`, so the boot failure, not a database error, is what each test reports.
- `client()` returns the booted application, acting as the actor when given one, and primes CSRF with `withCsrf()` when the application mounts it; an application that mounts CSRF with `cookie: false` is not handled.
- An actor named as a seeded row is that row, signed in whatever the route requires, and a `guest` signs in as nobody, as any actor of an `unauthenticated` behaviour does. Any other actor is a `given()` call. It is the signed-in user where the actor is `user`, and where the route has `auth` or `auth:*` middleware or a policy or the behaviour is `forbidden`. A role by another name on any other route reads `given<object | undefined>('the actor: author (undefined requests as a guest)')`: write the user, or `undefined` for a role that is signed out, such as a visitor. Naming that role `guest` in the plan leaves the call out.

Before the implementation exists every test fails, at a `given()` call, on the route that is not mounted yet, or on a command the kernel does not have until the task's `commands` step runs, and none is skipped, so the step verifies as `tests:fail` asks. When the application does not boot, `plan:verify` records the step `blocked`, since no test reached its route. Some tests can pass before any code is written, and `tests:fail` then fails the step. A behaviour with nothing left to set up (an empty `given`, any seed written whole, and every path parameter read from it; an actor to choose on a route that needs no user does not count), on a route that exists already or that an earlier task mounts, is listed in the report as may pass now; `plan:render` warned about the same behaviours before approval. A behaviour on a new route whose path an existing route already answers is listed nowhere. A behaviour the plan marks `"alreadyHolds": true` is not asked to fail, so write its test to pass. Replace each `given()` and `unwritten()` call with the setup or assertion it names. Do not turn a test into `test.skip` or `test.todo`: a skipped case is not a run, and the step fails on it. Keep each title's id and each request or `console()` call, since the later steps run the same file and need it to pass.

A behaviour a test file already carries is left as it is, since `plan:verify` selects files by id and needs each behaviour in one file. So after a revision adds behaviours to a step scaffolded before, the command writes only the new ones, into the task's file when it is not there and otherwise into the first free `<collection>-2.test.ts`, `-3` and on; the report lists the behaviours it left. `plan:next` names the command for such a step.

It refuses, writing nothing, a draft or a plan no approval names, a step `plan:next` has not marked, a step every behaviour of which a test file already carries (a re-run), a request body or expected value holding another behaviour's id, and an application whose `src/app.ts` or `app.ts` has no default export to boot. An API-only application has a `tests` step like any other, and gets its skeletons, although it has no `scaffold` step. A route parameter with a constraint (`:id{[0-9]+}`) is a limit of the static reading: a runtime value may fail the constraint, so the request is read as uncertain rather than as reaching the route.
