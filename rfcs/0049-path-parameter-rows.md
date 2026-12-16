# RFC: The Row a Path Parameter Names

**Author:** Guren contributors
**Date:** 2026-12-16
**Status:** Draft

## Problem

A behaviour can seed a post (RFC 0048) and request `/posts/:id`, and the plan
has no way to say that the request is for that post. The scaffold writes the
insert and then leaves the path to a person:

```ts
const post = await Post.forceCreate({ title: 'A post', authorId: writer.id })
const id = given<number | string>('the :id parameter')
await (await client()).get(`/posts/${id}`).assertStatus(200)
```

RFC 0048's M4 measured what that costs
([gurenjs/agents-on-guren#6](https://github.com/gurenjs/agents-on-guren/pull/6)).
Of the 29 scaffolded tests of two plans, 22 needed their `:id` written by
hand. It is the most common thing left to write.

### What `bind` can say

[#1642](https://github.com/gurenjs/guren/pull/1642) fills the parameter when
the plan makes the row certain without a new field: the route's `bind` names
the model, the behaviour seeds exactly one row of it, that row is not the
actor's, and the insert returns the key. It fills none of the 22, because
every route of the two measured plans has `bind: []`.

Both plans were scaffolded again with the code of #1642 on 2026-12-16, after
editing only their `bind` entries in memory:

| `bind` stated on | `:id` left by hand | Tests with nothing left by hand |
| --- | --- | --- |
| No route (the plans as approved) | 22 of 22 | 4 of 29 |
| The routes the plans add | 11 of 22 | 15 of 29 |
| Every route with an `:id` | 0 of 22 | 24 of 29 |

The last row cannot be written truthfully. Eleven of the 22 request a route
that already exists (`GET /posts/:id`, `PUT /posts/:id`,
`DELETE /posts/:id`, `GET /posts/:id/edit`), and that application's routes
file binds nothing: its controllers call `Post.findOrFail(id)`. A plan that
stated a binding there would describe a route the application does not have,
and `plan:status` would report the difference.

`bind` is also a decision about the implementation. Whether the router or the
action loads the record should not depend on what the test needs to know.

### What is already certain

In each of the 22, the request is for a row the behaviour seeds, and the
author of the plan knows which one. No behaviour asks for a record that does
not exist, and none has two parameters.

## Proposed Solution

A behaviour gains an optional `params`: for a path parameter of its route, the
seeded row whose column fills it. The scaffold writes the row's column into
the path, and the plan's checks hold the entry to the route and the seed.

### 1. The plan names the row

```json
{
  "id": "AC-comments-7",
  "description": "The author of the post can delete someone else's comment on it.",
  "kind": "success",
  "actor": "user",
  "route": "route.comments.destroy",
  "given": [],
  "seed": [
    { "as": "user", "model": "model.user", "values": [{ "name": "name", "json": "\"User\"" }] },
    { "as": "post", "model": "model.post", "refs": [{ "name": "authorId", "row": "user" }] },
    { "as": "other", "model": "model.user", "values": [{ "name": "name", "json": "\"Other\"" }] },
    {
      "as": "comment",
      "model": "model.comment",
      "values": [{ "name": "body", "json": "\"Theirs\"" }],
      "refs": [{ "name": "postId", "row": "post" }, { "name": "userId", "row": "other" }]
    }
  ],
  "params": [{ "name": "id", "row": "comment" }],
  "expect": { "status": 303 }
}
```

The example leaves out the attributes the three models also require.

```ts
/** A path parameter of the behaviour's route, filled from a seeded row (RFC 0049 §1). */
export const PlanPathParamSchema = z.strictObject({
  name: NonEmptySchema,
  row: SeedNameSchema,
  column: NonEmptySchema.optional(),
})

// AcceptanceSchema
params: z.array(PlanPathParamSchema).min(1).optional(),
```

- `name` is the parameter as the route's `path` spells it, without the colon
  or a constraint.
- `row` is the `as` of a row in the same behaviour's `seed`. The actor's own
  row may be named: the exclusion in #1642 exists because a derived answer
  cannot tell whose record the request is for, and a stated one can.
- `column` is an attribute of that row's model, in the spelling `refs` uses.
  Left out, it is the `key` of the route's `bind` for that parameter, else
  `id`.
- The entry has the shape of a seed's `refs`, so a plan author learns one form
  for "this value comes from that row".

`params` says what one request uses. It claims nothing about the route, so it
is valid on an existing route that binds nothing. `plan:status` does not read
it.

The field is absent, never empty, so a behaviour without it hashes as it does
today. A plan that holds one needs version 8, through a `VERSIONED_CONTENT`
entry. Row names belong to the behaviour and are not element ids, so
`plan/references.ts`, task placement and reach do not change.

### 2. The checks

`plan:param-row` fails, so `plan:approve` refuses, when:

- the behaviour names a `command`, which has no path;
- `name` is not a parameter of the route's path, or is listed twice;
- `row` is not seeded by the behaviour;
- the route's `bind` names another model for that parameter than the row's, or
  states a `key` other than the stated `column`;
- `column` is no attribute of the row's model, judged as a seed's `refs` are:
  a warning where the table reads as opaque, and nothing where it could not be
  read, which the row's own check already reports.

`plan:param-unstated` warns, and refuses nothing, when a behaviour seeds rows,
its route has a path parameter, and neither `params` nor the rule of #1642
fills it. The message lists the seeded rows by name. A `not-found` behaviour
is judged like any other: both of the measured plans' (a scheduled post hidden
from a guest and from another user) request a row they seed. One that seeds
rows and asks for an absent record on purpose carries the warning (Open
Question 2).

### 3. The scaffold writes it

```ts
const comment = await Comment.forceCreate({ body: 'Theirs', postId: post.id, userId: other.id })
await (await client(user)).delete(`/comments/${comment.id}`).assertStatus(303)
```

- A stated entry is used ahead of the rule of #1642, which stays for a
  parameter the plan does not state.
- The value reaches the request and `expect.redirect` alike where both name
  the parameter (`/posts/:id/comments` redirecting to `/posts/:id`).
- `given()` stays where the insert does not give a value the path can hold:
  MySQL, whose insert returns no row, a column that may be null or that only
  the create payload takes, and a string that is no plain path segment. The
  `given()` call then names the row and the column instead of the parameter
  alone.
- The request keeps a form `test-requests.ts` resolves to the behaviour's
  route, so `plan:verify` reads it as it does today.

The rendered plan shows the value beside the request ("requests
`DELETE /comments/:id` with `id` = `comment.id`"), and the producer prompt
gains one rule: where a behaviour seeds the record its path names, state it in
`params`.

### 4. More tests can pass before the work

A test whose `:id` is a `given()` call fails at that call. `tests:fail` counts
that as the failing run it asks for, although the request was never made. Once
the path is written, the test makes its request, and on a route that already
exists it can pass.

On the two measured plans, `plan:may-pass-now` goes from 3 behaviours to 11.
All eight new ones are on existing routes; stating `bind` on the added routes
alone adds none. Read against their `expect`, without running them, they are of
three kinds:

- `AC-scheduled-publish-6`, `-9` and `-13` expect only a 200 and a page the
  route renders today. What they are about (`publishedAt` in the props) is in
  the description and nowhere in `expect`. Once the data step has added the
  column their seeds set, they should pass before the HTTP step, whoever
  writes the `:id`.
- `AC-scheduled-publish-10` and `-11` and `AC-comments-5` and
  `AC-reports-4` expect a column, an error or a listed row the route does not
  give yet, so their tests fail as they should. The warning covers them too,
  since it asks whether anything is left to set up and does not judge the
  expectation.
- `AC-comments-10` (deleting a post removes its comments) can be satisfied by
  the migration's cascading foreign key, before the task's HTTP step.

The proposal keeps the warning as it is. For the first kind it is right, and
it comes before approval, where the remedies it already prints apply: state an
expectation the route meets only once the work is done (`expect.rows`), or
mark the behaviour `alreadyHolds`. For the second kind it is noise, and Open
Question 1 asks whether to narrow it.

### Package boundaries

Everything is in `@guren/cli`: the schema, the version, the checks, the
scaffold, the rendered page and the prompt. `@guren/testing` gains nothing.

### Phasing

- **M1:** the schema, version 8, the checks of §2, the rendered page and the
  prompt.
- **M2:** the scaffold of §3, with the guides in both languages.
- **M3:** the measurement below, on a release that carries both.

#1642 comes first: §3 extends the path writing it adds.

### How this is measured

On the comments and scheduled-posts plans of the evaluation repository,
revised to state `params`:

1. The `:id`s left by hand go from 22 to 0, and the tests with nothing left by
   hand from 4 to 24 of 29. The five that remain
   (`AC-scheduled-publish-1`, `-2`, `-4`, `-5` and `-12`) need an actor or an
   expectation, not a path.
2. Each of the 24 passes on the reference implementation from an empty
   database.
3. `plan:may-pass-now` is counted before and after, with the prediction of 3
   and 11. For each of the 11, the test is run against the application before
   the work, and the result is recorded as a right or a wrong warning.
4. The tags plan, which states no `params`, keeps its hash, its approval and
   its derived steps.

### Non-goals

- **`plan:verify` comparing the test's path with the row.** RFC 0048 does not
  read the inserts of a test, and a path that names a variable says nothing
  without them.
- **A redirect's own parameter.** A `POST /posts` that redirects to
  `/posts/:id` names a record the request creates. No seeded row is that
  record.
- **Query and body values.** `input` holds literals. Pointing one at a seeded
  row (a `postId` in a form) is the same need in another field, and none of
  the 29 behaviours has it.
- **Browser behaviour specs.** They take the start page's parameters from
  `given.ts`, and no seed is inserted for them.

## Alternatives Considered

**Asking plan authors to state `bind`.** It needs no format change and fills
11 of the 22. It cannot fill the other 11, whose routes exist and bind
nothing, and it makes an implementation choice for the sake of a test. A plan
that states `bind` because the route binds keeps getting the rule of #1642.

**Deriving the model from the path.** `/comments/:id` suggests `Comment`, and
on these two plans the guess is right 22 times. It is a guess about names:
`/inbox/:id` or `/drafts/:id` gives nothing or another model. A wrong id fails
quietly in the cases that matter most here, since a 403 or 404 the behaviour
expects can come back for the wrong record.

**Reading the existing controller.** An action that calls
`Post.findOrFail(id)` names the model. The call takes many forms, the rule
would read only existing routes, and a plan's meaning would then depend on
application source that the plan does not show its reader.

**A placeholder in the route's path or a template string**
(`"request": "/comments/{comment.id}"`). It restates the path that the route
element already holds, and the two can disagree.

**Marking the row** (`"target": true` on a seed). It is shorter for one
parameter and cannot say which parameter a row fills when there are two.

## Migration Path

Additive. A plan without `params` keeps its version, its hash and its
approval. A plan that adds one moves to version 8 through `plan:revise`, and
its new hash needs an approval, as any revision does. A release that reads
only versions 1 to 7 refuses a version 8 plan.

A plan that already seeds rows gains `plan:param-unstated` warnings when it is
rendered again. They refuse nothing.

## Open Questions

1. **Narrowing `plan:may-pass-now`.** Four of the eight new warnings are on
   tests that fail before the work, by reading their `expect`. Should a
   behaviour that expects a column the plan adds, or an error key of a field
   the plan adds, be left out of the warning? Recommendation: leave the
   warning as it is in this proposal and decide from item 3 of the
   measurement. Leaving one out wrongly hides a test that never failed.
2. **A record that does not exist.** A `not-found` behaviour may want
   `/posts/999999`. Should an entry take `"json": "999999"` in place of `row`?
   None of the 22 needs it. Recommendation: not now, and add it on the first
   plan that does.
3. **Keeping the derived rule.** With `params`, the rule of #1642 is a second
   way to the same line. Recommendation: keep it. It fills only what a
   truthful `bind` makes certain, and removing it would turn plans that state
   `bind` back to `given()`.
4. **The field's name.** `params` matches a route's `params` schema and
   `this.validateParams()`. In a plan, an action's `params` already names its
   validator, so one word would hold two forms. `pathParams` avoids that.
   Recommendation: `params`, since the two sit on different elements.
