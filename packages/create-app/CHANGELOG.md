# create-guren-app

## 1.23.0

### Minor Changes

- 31bd361: Guren UI has a new look. `guren.css` moves to warm grounds in both schemes, edges controls more strongly, uses 6px and 10px radii and drops the resting shadow on cards; every earlier token keeps its name, and `--g-field`, `--g-focus`, `--g-danger-line` and `--g-shadow-btn` are new. `Alert` prints an icon on a tinted ground and takes `title` and `action`, so its `title` prop no longer sets the HTML tooltip. The ghost button and the current page number are neutral, and a disabled button is gray rather than faded. `guren add ui` copies a new `LinkCard`, a card whose title is its one link and covers it, and `make:feature`'s index page lists records with it. `guren upgrade` applies the look to an unedited `guren.css` and unedited copies only. The error pages, the plan page, the docs viewer and the Dev Center follow the same values.

## 1.22.13

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.22.12

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/testing`, `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.22.11

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.22.10

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.22.9

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.22.8

### Patch Changes

- 7b4d77d: The scaffolded `ci.yml` and the `change.yml` that `guren add review` writes set `APP_KEY` to a key made for the run before the gate. The tests boot the app, which reads `APP_KEY`, and a scaffolded repository commits no `.env`, so every test failed on a fresh repository. An app scaffolded earlier can add the same step:

  ```yaml
  - name: Test key
    run: echo "APP_KEY=base64:$(openssl rand -base64 32)" >> "$GITHUB_ENV"
  ```

## 1.22.7

### Patch Changes

- b207df4: The CI workflow in a new app now cancels a pull request's previous run when a new commit is pushed to it. Pushes to `main` still each run to completion.
- de0077a: The lint config a new app ships (and `guren add lint` writes) ignores `public/assets/**`, where the Vite build writes its minified bundles, in place of `public/build/**`, which nothing writes. `guren gate` and the lint edit hook skip the same directory. An existing app can make the same edit in its `.oxlintrc.json`.

## 1.22.6

### Patch Changes

- d1a6774: Add `@guren/plugin-amplify`: deploy a Guren app to AWS Amplify hosting on Node.js 24. `guren amplify:build` bundles the server, stages the static files and writes the `.amplify/` artifact, and `serveAmplify()` serves the app behind Amplify's launcher (RFC 0045). New apps list the package in `bunfig.toml`'s release-age exclusions, so its first releases install without waiting out the gate.

## 1.22.5

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.22.4

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`, `@guren/testing`, `@guren/core`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.22.3

### Patch Changes

- 9f7acba: The `docker-compose.yml` scaffolded for `--db postgres` and `--db mysql` now publishes the database port on `127.0.0.1` only (`127.0.0.1:54322` and `127.0.0.1:33306`), so the shared `guren`/`guren` credentials are no longer reachable from other machines on the network. The default `DATABASE_URL` in `.env`, `config/database.ts` and `drizzle.config.ts` addresses `127.0.0.1` to match. A client on the same machine that connects over IPv6 loopback (`[::1]`, or a `localhost` that resolves only to `::1`) is refused; point it at `127.0.0.1`. Apps scaffolded before this release keep their existing compose file; add `127.0.0.1:` in front of the host port there to get the same binding.
- 52fdccb: `guren add auth` writes `config/navigation.ts` (Home, and Dashboard for signed-in users) and lists it in `createApp({ config })`, and the layout it writes renders the `navigation` prop instead of hard-coded links. The layout marks the current entry, wraps on a narrow screen, keeps Sign in, the profile link and Log out, reads their labels from `lang/en/layout.json`, and takes `wide` for a page that needs the wide measure. Its brand shows the new `app` shared prop, which the server sends once `config/env.ts` declares `APP_NAME`; an app sharing its own `app` prop keeps it. An existing `config/navigation.ts` or `lang/en/layout.json` is never replaced, though an existing navigation definition is still listed in `createApp({ config })`, and the Home entry is left out unless the routes file registers a parameterless `GET` route named `home`. The starter's `/` route is now named `home`.

## 1.22.2

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.22.1

### Patch Changes

- ecc5afa: A scaffolded app's `.gitignore` now ignores every `.env.*` file (`.env.local`, `.env.production`, `.env.development.local` and the rest Bun loads) as well as `.env`, keeping `.env.example` committed. Before, only `.env` was ignored, so the `.env.production` the deploy guides fill with `APP_KEY` and `DATABASE_URL` went into the first `git add -A`. Apps scaffolded earlier keep their old `.gitignore`: add `.env.*` and then `!.env.example` below the `.env` line. An env file meant to be committed under another name now needs `git add -f` or its own `!` line.
- 022991b: The scaffolded `guren.arch.ts` now fails `guren check` when a file under `resources/js/` imports a file under `app/`, `config/`, `db/`, `routes/` or `src/` as a value. A page importing a Resource class instead of its type used to put the class and its imports in the client bundle with no finding. `import type` still passes. The agent harness's UI rule says the same.

## 1.22.0

### Minor Changes

- c44ad80: `guren add ui` copies a `Pagination` component, and the default starter ships it. It renders a paginator's `links` as previous, page numbers and next with Inertia `<Link>`s: the current page carries `aria-current="page"`, a page with no URL is not a link, a single page renders nothing, and long runs collapse to the first page, the last page and `siblings` (default 1) pages around the current one. `make:feature`'s index page renders `<Pagination links={pagination.links} />` in place of its hand-written loop, which linked a page with no URL to `#` and listed every page. The Dev Center's component catalog shows it.

## 1.21.4

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/testing`, `@guren/cli`, `@guren/orm`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.21.3

### Patch Changes

- e11b42c: `create-guren-app --blueprint blog` generates the app's first migration (`create_users_and_posts`) after installing dependencies, so the initial commit holds it and the next steps go straight to `bun run db:migrate`. The blog ships its `users` and `posts` tables with no migration, so the first `make:migration add_views_to_posts` a user or an agent ran created both tables under that name. Under `--no-install`, or when the install fails, the next steps still list `bun run db:make`. The other blueprints are unchanged: their first migration is the user's to generate, which the tutorial builds on.

## 1.21.2

### Patch Changes

- 987d68f: The blog template asks for the current password before a profile update changes the email address or the password, and rate-limits profile updates, so a stolen session alone cannot take over the account.
- 9a079f0: The profile controller `make:auth` and the blog template generate logs the user in again only after a password change. `login()` binds the session to the password hash stored at that moment, so the unconditional call let a name-only update carry a session past a password reset that landed during the request.

## 1.21.1

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.21.0

### Minor Changes

- cea3812: New apps start with a `guren.arch.ts` (RFC 0039 §8). Files under `resources/js/` may not import `drizzle-orm`, `postgres`, `mysql2`, `@guren/orm` or `@guren/core`, and a controller importing `drizzle-orm` is a warning, which `guren check --ci` and `guren gate` count like any other. The API-only starter carries the controller rule alone.
- c340202: A scaffolded app's `build` script now ends with `bunx vite build --mode mcp-app`, which builds one self-contained HTML document per page an `.agent({ ui })` route names (RFC 0038). An app with no such route builds nothing in that step and writes an empty `.guren/mcp-app/index.gen.ts`. An existing app adds the step to its own `build` script when it starts declaring `ui`. The scaffold's `.gitignore` lists `.guren/mcp-app/`, the step's output.
- 4051ecc: Scaffolded apps ship a `bunfig.toml` that sets Bun's `minimumReleaseAge` to three days, so `bun install` and `bun add` hold back package versions published more recently than that, for transitive dependencies too. Every published `@guren` package, plugins included, is listed in `minimumReleaseAgeExcludes` by name (Bun does not read a scope pattern there), because a Guren upgrade asks for releases newer than the gate allows. To take a security fix younger than three days, add its exact `name@version` to that list. The operations guide describes the gate.

### Patch Changes

- 7561bae: A typed `<Link>` or `<Form>` now visits its route with the route's own method, so a `QUERY` route sends `query` and a `<Link>` to a `POST` route sends `post`; a route under a verb Inertia has no method for makes `<Form>` throw with the route's name. Sending `query` needs `@inertiajs/react` 3.10 or later in the app; `@guren/inertia-client` still accepts `^3.6.1`, so an app on an older Inertia keeps one copy. New apps start on `@inertiajs/react` `^3.11.0`, which also limits the XSRF token header to same-origin URLs and uses a unique IV for every encrypted history entry.
- 6c77345: The default template no longer lists `mermaid` as a devDependency. mermaid depends on katex, so `guren audit` (A06) reported a katex advisory on every fresh app, for a library only the docs viewer uses. Without it the viewer shows each diagram's source with a `bun add -d mermaid` hint; run that command to render diagrams. An app scaffolded earlier keeps `mermaid`, and `bun remove mermaid` clears the warning if you do not need rendered diagrams.
- ed4df27: The default template's `.env.example` lists `GUREN_VITE_PORT`, commented out, for moving the dev server's Vite off port 5173.

## 1.20.3

### Patch Changes

- fe4ecdc: Every scaffolded page now sets its document title with Inertia's `<Head>`. The dashboard `make:auth` writes and the blog blueprint ships, the admin blueprint's dashboard, the Index, Show, New and Edit pages `make:feature` writes, and the page `make:view` writes rendered none, so after an Inertia visit to one of them the document had no title of its own and axe reported `document-title`. The `make:feature` pages are titled after the resource (`Posts`, `Post`, `New Post`, `Edit Post`), a `make:view` page after its component, and the dashboards `Dashboard` and `Admin dashboard`. Pages already in an app are not rewritten.
- fe4ecdc: A link inside a sentence is underlined. The harness rule `ui.md` now lists two text link styles: a link on its own (a nav item, "Back", "Edit") keeps `text-g-accent-text transition hover:underline`, and a link inside a sentence uses `text-g-accent-text underline underline-offset-2 transition hover:no-underline`, the string `make:auth` already writes, because color alone does not tell it apart from the words around it (axe's `link-in-text-block`). Run `bunx guren agent:sync` to pick up the rule. The blog blueprint's sign-in and sign-up pages, whose "Sign up" and "Sign in" links sat inside a sentence in color alone, now use the underlined style.

## 1.20.2

### Patch Changes

- e170940: Three fixes to what a new app starts with. The README now matches the rendering mode and database the app was created with, in the default, blog and api blueprints alike: the SSR template no longer replaces it with one describing PostgreSQL, a PostgreSQL or MySQL app is told to run `bun run db:up` before `bun run db:make` and `bun run db:migrate`, an SQLite app is not told to start a container, and an SSR app gets the SSR and Vercel notes. The `api` template declares `zod`, which the validators `guren make:validator` writes import, instead of resolving it through `@guren/cli`. Whenever dependencies were installed, the scaffolder runs `bun run codegen` after the agent harness, `guren add prototype` and `guren add auth`, so `.guren/` lists every page and route before the initial commit; previously an `--auth` app's commit held stale generated files and a boot before codegen failed on `/login`. When `guren add auth` fails, codegen is skipped and left in the next steps. With `--no-install` nothing is generated, and the shipped `.guren/` files already match the bare template.
- d3452e3: Generated and scaffolded forms render `method="post"` and an `action` naming their route. A form submitted before React hydrated (common in dev while Vite optimizes dependencies) was a native GET, which put every named field in the URL, the password on the sign-in page included, and so in access logs and browser history. That early submit is now a plain POST: the server still refuses it, since it carries no CSRF token (and a PUT or PATCH route has no POST to answer it), but the fields stay out of the URL. This covers the sign-in, registration, password reset, email verification and profile pages `guren add auth` writes, the New and Edit pages `make:feature` writes, and the same pages in the `blog` starter. Once hydrated, the page submits with the route's own method as before.
- fcc2972: Text inputs, textareas and selects now show a focus ring. Under Tailwind v4, `outline-none` sets the outline style to `none` and `focus:outline-2` only sets the width, so a focused field had no outline, and `focus:border-transparent` hid its border as well. The `Input`, `Textarea` and `Select` components (now v2) and the `ui.md` harness rule use `focus:outline-solid focus:outline-2 focus:-outline-offset-1 focus:outline-g-accent` and keep the border, and the blog starter's post forms use the components instead of a copied class string. `guren upgrade` updates unedited copies of the three components and the token block only: pages generated before this release (`make:auth` and `make:feature` output, the blog starter's pages) still carry `focus:border-transparent focus:outline-2`, so replace it there with `focus:outline-solid focus:outline-2`.

  `--g-muted` now meets WCAG AA for text: `#6b7280` in light mode (4.67:1 on `--g-raised`, was 2.46:1) and `#8d89a7` in dark mode (4.52:1 on `--g-raised`, was 2.94:1). Dark `--g-text-2` moves to `#aeabc9` so secondary text stays distinct from muted text (1.51:1 apart, as light mode's 1.56:1). The docs viewer, Dev Center, plan page and the error and debug pages carry the same values.

- 434698d: Seeding on boot is now allowed by name. The scaffolded `config/database.ts` passes `seedOnBoot: process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test'` instead of `process.env.NODE_ENV !== 'production'`, so a server started without `NODE_ENV` (a forgotten variable, a platform that sets none) no longer runs every seeder, demo accounts included. The `dev:server` script sets `NODE_ENV=development`, so `bun run dev` keeps seeding, and `bun test` sets `test` itself. `guren dev` sets `NODE_ENV=development` when it is unset.

  A new `seed-on-boot` doctor check warns when `seedOnBoot` in `config/database.ts` still compares `process.env.NODE_ENV !== 'production'`, alone or inside a logical expression, and says what to edit: replace the comparison with `(process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test')` and start `bin/serve.ts` under `NODE_ENV=development` in the dev script. Nothing rewrites an installed app. The `guren add browser-tests` warning and the `guren doctor --next` database migration hint spell the new expression.

## 1.20.1

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.20.0

### Minor Changes

- 894f722: The blog starter ships `.guren/forms.gen.ts`, the form contracts `guren codegen` writes for its `posts.store` and `posts.update` routes (RFC 0036). It imports `@guren/inertia-client/forms`, so the starter needs the `@guren/inertia-client` release that adds that subpath.
- 95ba9fb: `guren add ui` copies a `Field` component (RFC 0036 §2.3), and the default starter ships it. `Field` renders one form key from `useField()` with the copied `Label`, `Input`, `Textarea`, `Select` and `Checkbox`, all of which `add ui` and the generators now write along with it. `make:feature`'s New and Edit pages bind `useRouteForm()` to the route's contract from `.guren/forms.gen.ts` and render each field as `<Field form={form} name="…" />`, so labels read as words ("Starts at") and each control carries the `required`, length and range limits its validator declares. A nullable column starts at `null`. `make:feature` and `add ui field` refuse, before writing, when the installed `@guren/inertia-client` predates the `forms` subpath. `@guren/inertia-client/forms` exports `FieldForm`, the form type `useField()` accepts.
- 7e3c02b: Add `guren add ui`, which copies token-styled React components into `resources/js/components/ui/`: `Button` (with `buttonClass()` for a link styled as a button), `Label`, `Input`, `Textarea`, `Select`, `Checkbox`, `Card` and `Alert`. The app owns the copies, so a design change edits one file instead of every page. A re-run writes only the missing components; `--diff` prints a copy against the current template and `--force` replaces it.

  `make:feature` and `make:auth` now render their pages with these components and copy any the app lacks, never touching one it has. The wiring is unchanged (`useForm`, the `useId()` field ids, the raw field name as label). New apps from `create-guren-app` ship the components, and the default home page and the blog template's auth and profile pages use them.

  A new `guren-ui-components` doctor check reports a copy that an earlier release wrote and `guren upgrade` replaces it with the current template. A copy that matches no released template (edited, or reformatted) is reported with the `guren add ui <name> --diff` command and left alone.

- 8740dda: `make:auth` binds each validator it writes to its route as the body schema: login, register, forgot password, reset password and profile. The router validates the body after the route's guard and throttle, and the actions read it with `this.validated()`. Checks that need the database or the session stay in the action, so wrong credentials still report under `message`.

  The auth pages `make:auth` writes, and the blog template's sign-in, sign-up and profile pages, use the copied `Field`, `Button` and `Alert` components with `useRouteForm()` and the contracts in `.guren/forms.gen.ts`. `make:auth` refuses to write them into an app whose installed `@guren/inertia-client` lacks `./forms`.

  The `remember` field of `LoginSchema` and the password fields of `ProfileUpdateSchema` now end in a schema rather than a transform, so codegen types the parsed values as `boolean` and `string`. They accept and produce the same values as before. Codegen also writes a union whose members render alike once (`boolean`, not `boolean | boolean`).

- 980e422: `@guren/cli/oxlint` adds `guren/no-raw-color`, which reports a raw color where a Guren UI token belongs: a Tailwind palette utility (`bg-red-500`, `text-zinc-500`, `border-white/10`) or an arbitrary color value (`bg-[#db1b1b]`, `[color:#fff]`) in any string but a non-class JSX attribute such as `title`, and a hex, color-function or named-color value in a JSX `style` prop or an SVG `fill`/`stroke`. The `.oxlintrc.json` that `create-guren-app` and `guren add lint` write enables it as an error on `resources/js/**`, so a page that styles with `bg-white` instead of `bg-g-panel` fails `bun run lint` and `guren gate`. `guren add lint` leaves the rule out for an app with no `resources/css/guren.css`, which has no tokens to switch to. An app that already has a config keeps it; add the override by hand to opt in. The `guren add admin` dashboard now styles with the tokens too, and writes `resources/css/guren.css` when the app has none.

### Patch Changes

- 2a762bc: Codegen types a schema ending in `.transform()` as `unknown` where it renders the parsed value: the `this.validated()` types in `.guren/routes.gen.ts`, response types and agent tool results. It used to render the transform's input, so `z.string().transform(Number)` came out `string`. Follow the transform with a schema to type it: `z.string().transform(Number).pipe(z.number())` is `number`. A controller that read such a field as its input type now needs that `.pipe()` to typecheck.

  `.guren/forms.gen.ts` reads two shapes it used to leave out. A field like `z.string().trim().min(1).toLowerCase().pipe(z.email())` carries `format: 'email'`, and a union every member of which parses to a boolean, one of them a plain `z.boolean()` (`z.union([z.boolean(), z.string().transform(…).pipe(z.boolean())])`), is typed `boolean`. The auth pages `make:auth` writes and the blog template's sign-in, sign-up and profile pages no longer pass `as="email"` or `as="checkbox"`; the field reads both from its contract.

- abfa7a2: `guren upgrade` now keeps the Guren UI tokens in `resources/css/guren.css` current. The sheet's framework-owned part sits between `/* guren:tokens begin … */` and `/* guren:tokens end */` markers, and a new `guren-ui-tokens` doctor check reports when that block differs from the sheet the CLI ships; `guren upgrade` replaces a block some release shipped and keeps every line outside it. A block no release shipped (edited, or written by a newer Guren than the installed CLI) is reported and left alone. A sheet with no markers is replaced only when it is byte-identical to one an earlier release wrote; an edited one is left alone, and doctor prints how to move its edits after the end marker. Broken markers (an open with no close, a close with no open, two blocks) are reported and nothing is written. New apps and `make:auth` / `make:feature` write the marked sheet.

## 1.19.1

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.19.0

### Minor Changes

- fbdf3cd: Add the destructive-migration guard (RFC 0034). A pending migration that drops a table or column, narrows a column type, rebuilds a SQLite table (`__new_<table>`), renames, truncates, or deletes every row is reported with its `migration.sql:<line>` unless its file carries a `-- guren:allow-destructive: <reason>` comment. A statement against a table an earlier pending migration creates is exempt, so a fresh database still applies the whole history, and a type change the drizzle-kit snapshots show widening passes, as does a SQLite rebuild they show copying every column (an added default or foreign key).

  - **`guren db:migrate` now refuses such a migration before applying anything, in every environment.** This is a behaviour change: a deploy script running `db:migrate` over an unacknowledged drop stops with a non-zero exit. Add the comment to the migration, or pass `--allow-destructive` for one run. `--dry-run` judges the pending migrations without applying them (it now reads the database's migration tracker) and exits 1 on a finding; `--json` reports what was judged under `destructive`.
  - The SQLite, PostgreSQL, MySQL and Data API factories take `destructiveMigrations: 'warn' | 'refuse'` for the migrations they apply at boot. The default is `'warn'`, which prints the statements and applies them; new apps scaffolded by `create-guren-app` set `'refuse'`. `GUREN_ALLOW_DESTRUCTIVE_MIGRATIONS=1` lets one refused run through. `DestructiveMigrationError` and the `DestructiveMigrationMode` type are exported from `@guren/core`.
  - `migrationStatus()` rows carry the `path` of each local `migration.sql`.
  - `guren check` (and so `check --ci` and `guren gate`) reports an unacknowledged destructive migration among those not yet on `main`. This is also the guard for Cloudflare D1, whose migrations wrangler applies.
  - A newly installed agent harness asks before `db:fresh`, `db:reset`, `db:migrate --allow-destructive` and `queue:flush` (Claude `permissions.ask`, Codex `prompt` rules). `agent:sync` does not rewrite an existing `.claude/settings.json` or `.codex/rules/guren.rules`, so add those entries by hand. The `db-manage` skill, which sync does refresh, tells the agent to ask the user before acknowledging a destructive migration.

### Patch Changes

- bd28233: The scaffolded app's CI workflow uses `actions/checkout@v7`, which runs on Node.js 24; `@v4` ran on Node.js 20, which GitHub Actions has deprecated and now warns about on every run.
- d267cde: Close gaps in the destructive-migration guard (RFC 0034), each of which let a destructive statement through:

  - The scanner reads SQL in the migration's dialect (from the driver, the factory's `describe()`, or `snapshot.json`; every dialect's reading when none names one): MySQL backslash escapes and `#` comments, PostgreSQL `E'…'` strings. A string can no longer hide the statement after it.
  - Statements in a `CREATE PROCEDURE`/`FUNCTION`/`TRIGGER` body, a function body written as a string and an `EXECUTE '…'` literal are judged; SQL built at run time is reported `unreadable`.
  - New kinds: `drop-partition` (MySQL `DROP PARTITION`) and `drop-cascade` (`DROP TYPE … CASCADE` and the like, PostgreSQL `DROP OWNED`). `TRUNCATE PARTITION` is a `truncate`.
  - A SQLite rebuild is exempt only when the copy's own `CREATE TABLE` keeps every column's type, so a `--custom` migration's repeated snapshot vouches for nothing, and not when another table references it with `ON DELETE CASCADE`/`SET NULL`/`SET DEFAULT` where foreign keys stay on (Cloudflare D1).
  - MySQL's bare `DECIMAL` is `DECIMAL(10,0)`, so `DECIMAL(12,2)` to `DECIMAL` is narrowing.
  - A refusal over an unreadable migration tracker names the read error and keeps it as the `cause`.
  - `guren check` lists changed paths with `git -z`, so a migration folder with a non-ASCII name is judged, and falls back to `origin/HEAD`, then `master`, when there is no `main`; untracked paths are listed root-relative (`--full-name`), so an untracked migration in an app below the repository root is no longer dropped. In an app with migrations, commits with no merge base (a shallow clone) are now a gating `migrations-destructive-no-base` finding, so a CI checkout needs the base branch's history: the scaffolded workflow now checks out with `fetch-depth: 0`, and an existing app running `guren gate` in CI should do the same. On `main` itself the rule says that merged migrations are not judged (`migrations-destructive-on-base`, advisory). It reads `config/database.ts` to tell a bun:sqlite app, whose rebuilds run with foreign keys off, from a D1 one.

- 359d7e1: The profile page `make:auth` writes ties each label to its input with `useId()`, as the sign-in and registration pages already did, and so do the blog starter's profile and post forms. Screen readers now announce each field by name, and Playwright's `getByLabel()` finds it. The read-only email shown under `--oauth` without `--verify` is no longer a `<label>`, since there is no control for it to label.

## 1.18.4

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.18.3

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.18.2

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.18.1

### Patch Changes

- 5ea68cc: Write the post's author through `Post.create(data, { set: { authorId } })` in the blog template, so the validated body keeps `fillable` filtering instead of passing through `forceCreate` (RFC 0031).

## 1.18.0

### Minor Changes

- 716c3c8: Throttle sign-in by default. `guren make:auth` (and `guren add auth`) now writes `app/Http/Middleware/AuthThrottle.ts` and mounts it on `POST /login`, `POST /register` and `POST /forgot-password`, counting requests per client IP and submitted email. Past the limit an Inertia form shows the translated `auth.throttle` / `auth.too_many_requests` message as a validation error, and other clients get a 429. The command writes `lang/en/auth.json` with those keys unless the app already has one. The blog starter ships the same throttles on login and registration.

### Patch Changes

- b59bc45: The `APP_KEY` description in a new app's `config/env.ts` no longer says the key encrypts session payloads. The default session store keeps the data on the server and the cookie carries only a signed session id; the payload is encrypted only under the opt-in `cookie` session driver.
- d2461cb: A new app's `.gitignore` now leaves out the review pages `guren plan:render` writes (`docs/plans/**/*.html` and `*.plan.html`), so rendering a plan no longer leaves untracked files for you to ignore by hand.
- 2d206b6: Scaffolded apps gain a `start` script (`NODE_ENV=production bun bin/serve.ts`), the one way a deployment runs the server in production mode. HSTS, the `Secure` session cookie, hidden error details and the `APP_URL` host allowlist all key on `NODE_ENV=production`, and `bin/serve.ts` now warns at startup when `APP_URL` names a non-loopback host while `NODE_ENV` is not `production`. `APP_ENV` and `APP_DEBUG` are no longer declared in `config/env.ts` or `.env.example`: nothing read them, and `NODE_ENV` alone decides production mode.

## 1.17.5

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.17.4

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`, `@guren/core`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.17.3

### Patch Changes

- f125138: `--blueprint blog` now suggests `bunx guren add resource tags --fields "name:string"` under "Add features:" instead of `add resource posts`. The blog template already ships Post, so `add resource posts` stopped at the existing `PostValidator.ts` and wrote nothing, and the `--force` it suggested would have replaced the template's own Post files with generic ones. The default and worker blueprints still suggest `add resource posts`.

## 1.17.2

### Patch Changes

- 2ac55a4: `--blueprint api` no longer lists `bunx guren add auth` and `bunx guren add resource` under "Add features:", since both refuse an API-only app. It suggests `bunx guren make:controller Post` instead, which writes a JSON controller there. The same line says to register the controller's actions in `routes/api.ts`. `--auth` with the api blueprint is now ignored with an info line that names `createBearerTokenMiddleware` from `@guren/core` and links the API tokens guide, instead of running `guren add auth` and warning when it fails.
- 002d087: `--auth` no longer lists `bunx guren add auth` under "Add features:" once the scaffolder has run it, and no longer repeats a users table step that told you to run `bun run db:make` first: `guren add auth` prints its own database steps and generates the migration itself. When the step fails after dependencies are installed, the warning no longer tells you to install them first.

## 1.17.1

### Patch Changes

- b280d7e: Add an npm `description` and `keywords` to every package. Thirteen of the sixteen packages published with neither, so their npm pages and search results showed no summary. The wording states the runtime story once: develop on Bun, deploy to Bun, AWS Lambda (Node.js), Vercel or Cloudflare Workers.

## 1.17.0

### Minor Changes

- e1ec882: The `.oxlintrc.json` that `guren add lint` writes and the starters ship enables `guren/no-unvalidated-env-read` as an error in `app/`, `config/`, `routes/`, `src/` and `modules/*/` (RFC 0027 §7): a `process.env.X` read there, other than `NODE_ENV` and `GUREN_*`, should come from the `env` a config definition receives. `bin/` and `drizzle.config.ts` stay out of scope. The provider-form scaffold templates and `AppUrl.ts` disable it with their reason, so those files do not turn an app's lint red. An app created before `config/env.ts` does get reports for its own `process.env` reads in `config/database.ts` and `src/app.ts` until they move to the schema or carry a disable.

## 1.16.0

### Minor Changes

- 7719ddb: Scaffolded apps declare their environment in `config/env.ts` and pass it to `createApp({ env, config })` (RFC 0027 Part 2d). `config/database.ts` default-exports `defineDatabaseConfig()` and resolves its connection through the validated environment, so `config/app.ts` and `app/Providers/DatabaseProvider.ts` are gone; host authorization moves to `config/http.ts`, where a production app with no `APP_URL` fails its boot instead of disabling the check. `.env.example` lists what the base app reads, and each blueprint adds its own keys when it runs.

  `APP_URL` and `APP_KEY` are required in production, so a production boot without either now fails instead of warning. Development is unchanged: both stay optional there, and the scaffolder still writes an `APP_KEY` into `.env`.

### Patch Changes

- 1452763: The scaffolded `config/database.ts` imports its database factory and seeder context type from `@guren/core` instead of `@guren/orm`, the same package the scaffolded models and seeders import from. Both packages export the same functions, so existing apps need no change.
- dcb81a7: The blog starter's `PostController` reads the validated body of `posts.store`, `posts.update` and `posts.search` with `this.validated()` instead of validating it a second time.
- 000a5e0: `guren add oauth` and `guren make:auth --oauth` write `config/oauth.ts` as a `defineOAuthConfig` definition listed in `createApp({ config })` when the app declares its environment in `config/env.ts` and nothing already binds OAuth (RFC 0027 §2). The definition replaces `OAuthProvider` and `CoreOAuthServiceProvider`, keeps state in `oauth_states` when the app has a schema, and registers a provider once its `OAUTH_<PROVIDER>_CLIENT_ID`, `_CLIENT_SECRET` and `_REDIRECT_URI` keys, which the commands declare, are all set. The deploy-runtime check reads `defineOAuthConfig` as OAuth. Both forms now append those keys to `.env.example` and `.env`, so the starter `.env.example` files no longer carry them commented out; a blueprint key an existing `.env.example` only comments out is reported instead of being skipped silently.

## 1.15.4

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.15.3

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`, `@guren/orm`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.15.2

### Patch Changes

- cf3c244: Ship `.guren/*.gen.ts` files that match what codegen writes

  A freshly scaffolded default, blog or worker app committed an
  `api-client.gen.ts` older than the generator, and no `translations.gen.ts`
  although the app has `lang/`. The first `bun run dev` rewrote one and created
  the other, so the git tree was dirty before anything had been edited, and the
  next `git add -A` swept both into an unrelated commit. The templates now carry
  the current output, including `translations.gen.ts`.

## 1.15.1

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`, `@guren/orm`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.15.0

### Minor Changes

- fc01a05: Scaffolded apps resolve services from the container

  `src/app.ts` passes `createApp({ inertia: { document } })` instead of calling
  `setInertiaDocument()` at module scope, and the blog blueprint's
  `AuthorizationProvider` registers its policy with `this.container.make('gate')`
  instead of `getGate()`. Both setters and the getter are deprecated as of server
  2.23.0, so a freshly scaffolded app no longer warns at boot for code it did not
  write. Output of `bunx guren upgrade`'s `container-only-service-resolution`
  codemod, which migrates an existing app the same way. (RFC 0023)

## 1.14.1

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/core`, `@guren/cli`, `@guren/inertia-client`, `@guren/orm`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.14.0

### Minor Changes

- 5e8300f: **Prototype-first scaffolding (RFC 0021 Part 3)** — `guren add prototype` installs prototype mode into an app: the fixture module (`resources/js/prototype/index.ts`, with a `paginate()` helper and a demo author in `shared.auth`), the `dev:prototype` / `build:prototype` scripts, the `startInertiaClient({ prototype })` and `createApp({ prototype })` wiring, and the `GUREN_PROTOTYPE` env declaration; idempotent, and `--remove` reverses the wiring and scripts while keeping the fixture. `create-guren-app --prototype` runs it after install. `guren make:feature <Entity> --fields … --prototype` scaffolds pages, the validator, a page-data type (`resources/js/types/<Entity>.ts`) and seven fixture entries with seed data, and prints the route registrations with the `prototype` handler; no model, migration, Resource or controller. Running `make:feature` again without the flag promotes the feature: the Resource is typed against that page-data type, the pages and validator are kept as edited, and the handler replacements are printed. The `prototype-pages-unreachable` check result is advisory, so a gate does not fail on walkthrough coverage.
- 3ed49af: Scaffolded apps depend on `typescript@^7` (the native compiler). `bun run typecheck`, and the typecheck stage of `guren gate`, drop from seconds to well under one on a fresh app — measured 2.7–5.3 s → 0.4 s on a fourteen-chapter tutorial app, with the same diagnostics.

## 1.13.3

### Patch Changes

- 3163cf5: **`guren add cache` reads `CACHE_STORE`** — the scaffolded `CacheProvider` hardcoded `default: 'memory'` and ignored the variable, while the app template shipped a `CACHE_STORE=memory` line nothing read. The provider now selects with `process.env.CACHE_STORE ?? 'memory'`, and the blueprint appends the `CACHE_STORE` entry to `.env.example` and `.env` when it installs the provider. The dead line is gone from the scaffolded `.env.example`, which now gains the variable only once an app has a provider that reads it. Re-running the blueprint repairs a partly-installed app instead of throwing on the provider it already wrote.

  The provider declares `memory` alone and documents the `redis` entry in a comment, as `guren add session` does: importing `createRedisClient` pulls ioredis into every bundle, on a runtime that may never select it. That entry passes `client` as a function, so the client is constructed when the store is first resolved rather than when the config object is built.

- a06b28d: **The Guren UI token sheet declares `color-scheme`** — `resources/css/guren.css` defined a full dark palette behind `@media (prefers-color-scheme: dark)` but never told the user agent about it, so under a dark system preference the scrollbars, native form controls and Chrome's autofill highlight kept rendering light against the dark `--g-page` ground. `:root` now carries `color-scheme: light dark`, which follows the same preference the palette does. Scaffolded apps pick it up from the template; an existing app copies the one declaration into its own `resources/css/guren.css` by hand, since `make:auth` and `make:feature` never overwrite a sheet that is already there.
- d024c27: **New lint rule `guren/no-nullish-env-default`** — `process.env.FOO ?? 'default'` falls back only on `undefined`, so a key that is present but blank (`FOO=` in `.env`, or a hosting dashboard's cleared variable) passes an empty string through and names something that does not exist. That shipped in six generated configs: a session store called `''`, a cache store called `''`, an SMTP port of `0` from `Number('')`. The rule reports a non-empty string or numeric fallback and suggests `||`; `?? ''` is left alone, since both operators behave the same there, and a non-literal fallback cannot be judged from syntax. It is enabled in this repo and in the `.oxlintrc.json` the app templates and `guren add lint` ship, because the defect it was written for lives in scaffold output.

  `@guren/server` carries the same fix at its own sites: a blank `AWS_REGION`, `AWS_LAMBDA_FUNCTION_VERSION` or `GUREN_INERTIA_ENTRY` no longer wins over the documented default, and `parseInt(process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE ?? '128', 10)` no longer yields `NaN`.

  An app that already ran `guren add lint` keeps its existing `.oxlintrc.json` — the blueprint skips a file it has already written, and `agent:sync` does not manage that file — so the rule reaches newly scaffolded apps rather than arriving as a red lint on an upgrade.

  Where an empty value really is a choice — a mail `from` display name — the line carries `oxlint-disable-next-line guren/no-nullish-env-default` with that reason.

- 68826a1: Split the over-long comment blocks in the default, api-only, blog, and SQLite templates so a freshly scaffolded app's first `bun run lint` reports no `guren/comment-length` warnings on framework-generated files.

## 1.13.2

### Patch Changes

- 52a23b1: `guren add session`: database-backed sessions in one command (RFC 0020 Part 2b)

  A scaffolded app that added authentication kept its sessions in process
  memory. That is correct on one long-lived Bun server and drops every login on
  Cloudflare Workers, Lambda, or Vercel, where requests share no memory — and it
  only reproduces after deploying.

  - **`bunx guren add session`** writes the `sessions` table into `db/schema.ts`
    (per dialect, with an `expires_at` index), generates its migration,
    scaffolds `config/session.ts` and `app/Providers/SessionProvider.ts`, wires
    the provider into `createApp()`, registers `sessions:prune` in
    `src/console.ts`, and appends `SESSION_DRIVER` to `.env.example` and `.env`.
    An existing `sessions` table or session config is left alone, and an app with
    no `db/schema.ts` gets guidance rather than a config it cannot compile.
  - **`guren add auth` (and `make:auth`) runs it**, before generating its own
    migration, so one drizzle-kit run covers users and sessions. `make:auth
--no-session` opts out, and an app that already binds a `session` manager is
    left alone. Without `--install`, `make:auth` writes the files and leaves
    `src/app.ts` and `src/console.ts` for you, as it always has.
  - **`SessionsPruneCommand`** (`sessions:prune`, from `@guren/core`) sweeps
    expired rows through the bound manager; it fails rather than exiting 0 when
    no manager is bound.
  - The scaffolded `.env.example` no longer ships a `SESSION_DRIVER` line that
    nothing read; the blueprint adds it when it adds the config that reads it.
  - `Command.resolveOptional()` (`@guren/server`): `resolve()` for a service a
    command tolerates being absent, so one does not have to reach past its own
    injected container to a process global.

## 1.13.1

### Patch Changes

- 21468a8: Declare the blog template's Post allowlist as the typed `defineModel` option

  `app/Models/Post.ts` scaffolded a `static fillable = [...]`, the untyped form.
  The `defineModel(posts, { fillable: [...] })` option is the documented,
  preferred one because TypeScript checks every name against the table's columns,
  and the template's own `User.ts` already used it. The field list is unchanged,
  and the comment recording that `authorId` is set from the signed-in user rather
  than from request input now sits directly above the list it explains.

## 1.13.0

### Minor Changes

- 05dfef2: The scaffolded CI workflow is one `bunx guren gate --deps` step

  `.github/workflows/ci.yml` in the default and API-only templates ran codegen,
  typecheck, lint, `check --ci`, `audit`, and the tests as six steps. It now runs
  `bunx guren gate --deps`, the same stages in the same order, so a change that
  passes `bunx guren gate` locally passes CI, and the API-only template no longer
  needs `--routes routes/api.ts` (the gate finds the entry itself). Needs the
  `@guren/cli` that ships `guren gate`.

## 1.12.0

### Minor Changes

- 5d5773a: New apps ship with oxlint and the Guren rules: an `.oxlintrc.json` loading `@guren/cli/oxlint` (`guren/await-async-assertion` as an error, the `guren/comment-*` rules as warnings), `lint` / `lint:fix` scripts, `oxlint` as a dev dependency on the range `@guren/cli` is tested against, and a Lint step in the scaffolded CI workflow. Apps created earlier get the same setup with `bunx guren add lint`.

## 1.11.1

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`, `@guren/orm`, `@guren/inertia-client`, `@guren/core`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.11.0

### Minor Changes

- b334175: Scaffolded apps now enable zod's compiled parsing: the app entry starts with `import 'zod/compile'`, so every schema built after it (validators, route contracts, output schemas) parses through a generated fast path. The template zod range moves to `^4.5.0` accordingly. The shim honors `z.config({ jitless: true })` for CSP-restricted runtimes and falls back to the regular parser for unsupported schemas; note that on invalid input, refinements and transforms can run twice, so keep them free of side effects.

## 1.10.2

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`, `@guren/core`, `@guren/testing`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.10.1

### Patch Changes

- 3a72642: Restore the `guren make:module` note in the scaffolded `drizzle.config.ts`.
  The comment explaining that `make:module` re-exports each
  `modules/<name>/db/schema.ts` into `db/schema.ts` — and that `schema` also
  accepts an array of paths/globs — lived only in the `templates/default` and
  `templates/api-only` copies of the file, which `applyDatabaseConfig`
  overwrites unconditionally, so no scaffolded app ever received it. It now
  ships in all three `templates/database/<driver>/drizzle.config.ts` variants,
  and the two dead template copies are removed.

## 1.10.0

### Minor Changes

- db976f7: Restyle the default template with the Guren UI design tokens: `resources/css/guren.css` ships the guren.dev light/dark themes (white + crimson, rose-pine ground + rose accent) as CSS variables with a Tailwind `@theme inline` mapping, and the welcome page now renders in both themes following the system preference.

### Patch Changes

- 66d54cf: Restyle the blog blueprint with the Guren UI design tokens: every page moves from the slate + emerald look to the guren.dev light/dark themes the default template ships, matching the output of the restyled `make:auth` / `make:feature` generators it was originally derived from.
- 6fc3156: Restyle the `make:auth` and `make:feature` scaffold output with the Guren UI design tokens: pages render in the guren.dev light/dark themes via `bg-g-*` / `text-g-*` utilities, flash and error messages become diagnostic rows, and the destructive delete action is an outline + confirm instead of red text. Both commands now ensure the app carries `resources/css/guren.css` and its `app.css` import (idempotent — apps scaffolded by create-guren-app ship them already). The blog blueprint's dashboard page moves in lockstep.

## 1.9.0

### Minor Changes

- ca7f360: Stop casting record columns in scaffolded resources

  `make:feature`, `guren add resource` and `make:resource` wrote
  `id: this.resource.id as number` and `title: this.resource.title as string`
  into every generated resource. The record is `typeof table.$inferSelect`, so
  each column is already typed and the casts only hid mistakes: `as string` on a
  column that is later made nullable swallows the `null` while the resource keeps
  compiling, and `as number` hard-codes a primary key an app with a UUID does not
  have. The key's type is now read off the record (`id: PostRecord['id']`).

  `json` columns keep their assertion, in every dialect: `jsonb()`, `json()` and
  `text({ mode: 'json' })` all infer `unknown` unless the schema pins a `$type`.

  Generated resources also declare their payload as the `Resource` class's second
  type argument instead of overriding `toJSON()` to cast. That argument arrives in
  the `@guren/core` released alongside this one, so upgrade `@guren/core` and
  `@guren/cli` together — `bunx guren upgrade` does that, and a lone CLI upgrade
  would scaffold a resource the installed core cannot type.

## 1.8.9

### Patch Changes

- d61c043: Cover `tests/` in the api-only template's TypeScript `include`.

  The api-only starter ships `tests/app.test.ts`, and it was the one file the
  template's own `typecheck` script never read. That was deliberate: the test
  passes `providers: [DatabaseProvider]` to `TestApp.create()`, and
  `@guren/testing` typed that parameter as `new (...args: unknown[]) => ProviderLike`
  — a shape no real `ServiceProvider` subclass satisfies, because constructor
  parameters are contravariant and the inherited constructor takes a concrete
  `Container`. Widening the include before that was fixed would only have made
  the starter smokes red.

  `@guren/testing@1.6.1` fixes it, so the include can now cover what it always
  should have. The default template already listed `tests/`; the two templates
  agree again.

- 8871c4c: Build with tsdown instead of tsup, and emit declarations with the native TypeScript 7 compiler. The public file layout of every package is unchanged (same `dist/*.js` / `dist/*.d.ts` entry names, shebangs, and `exports`); only the internal chunk names differ. tsup is unmaintained and its declaration bundler needs the JavaScript compiler API that TypeScript 7 no longer ships.
- 49f7edb: Keep scaffolded apps and the framework compiling under TypeScript 7.

  - Scaffolded `tsconfig.json` no longer sets `baseUrl`, which TypeScript 7 rejects (TS5102); `paths` already resolves from the tsconfig directory without it.
  - `guren doctor` warns on a root `baseUrl` (TypeScript 7 rejects it), and its autofix removes one while adding the `@/*` alias.
  - A `resources/js/vite-env.d.ts` declares the virtual `@vite/client` module, since TypeScript 6+ checks that side-effect imports resolve.
  - The dev banner's JSON import uses the standard `with { type: 'json' }` attribute instead of the removed `assert` form.

## 1.8.8

### Patch Changes

- 9144098: Widen both starter templates' TypeScript `include` so they cover the files they
  always meant to.

  In the default template `".guren"` matched nothing: TypeScript expands a bare
  directory name to a wildcard, and its wildcard matcher skips dot-prefixed path
  segments. Generated files that something imports still arrived through the
  import graph, which is what hid the dead entry — the ones nothing imports
  (`data.gen.ts`, `channels.gen.ts`, `translations.gen.ts`) were never checked at
  all. `config/`, `bin/`, `tests/`, `drizzle.config.ts`, and `vite.config.ts`
  were outside the list too.

  The api-only template already used the explicit-glob form, so its generated
  files were covered — but its list omitted the `drizzle.config.ts` it ships, so
  that went unchecked there for a different reason. It now covers that too.

## 1.8.7

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`, `@guren/testing`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.8.6

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.8.5

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  and this release moves `@guren/cli`.
  `changeset publish` only uploads packages whose own version moved, so
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.8.4

### Patch Changes

- 50bdfec: Report an empty migrations folder from `db:migrate` instead of "Database migrations completed."

  `migrateDatabase()` returns before it touches a connection when the folder holds no drizzle-kit migrations, so the CLI reported success for a run that applied nothing and created no database. On a fresh app that is the last green line before `db:seed` fails on a missing table, far from the cause.

  The driver handles now resolve a `MigrationRunSummary` (`migrationsFolder`, `migrationsFound`, `looseSqlFiles`) from `migrateDatabase()` and `resetDatabase()`, and `db:migrate` warns `No migrations found in db/migrations — nothing was applied.`, pointing at `bun run db:make`. `db:reset` and `db:fresh` report the same run, where the ✔ was worse: they drop every table first, so the reported success described a database that had just been emptied. All three now carry `migrationsFound` and `looseSqlFiles` in their `--json` output whenever the app's ORM reports them. A folder holding loose `.sql` files gets the warning without the `db:make` hint — those migrations exist, they are just in a shape the drizzle migrator skips, which the ORM already explains. The command still exits 0, and a `config/database.ts` whose migration function reports nothing keeps the previous message.

  `create-guren-app` also names `db:make` in the closing reminder it prints after scaffolding authentication, the one step of that sequence the reminder left out.

## 1.8.3

### Patch Changes

- 5042aa2: Refuse a scheme in DATABASE_URL for scaffolded SQLite apps

  `DATABASE_URL` names the SQLite database for two different implementations. The
  app opens it with `bun:sqlite`, which honours URI filenames; drizzle-kit opens
  it with `node:sqlite`, which does not. So `file:` is not a shared spelling of
  anything:

  | `DATABASE_URL`    | app             | drizzle-kit                    |
  | ----------------- | --------------- | ------------------------------ |
  | `./data/guren.db` | `data/guren.db` | same                           |
  | `file:local.db`   | `local.db`      | a file _named_ `file:local.db` |
  | `file::memory:`   | in-memory       | a file _named_ `file::memory:` |
  | `file:///abs.db`  | `/abs.db`       | fails to open                  |

  The first two rows are the dangerous ones: neither side errors, so migrations
  land in one database while the app reads another — the same silent split a
  connection string used to cause before `@guren/orm` started rejecting those.

  The generated `drizzle.config.ts` now refuses any scheme rather than only one
  carrying an authority, so the accepted set is what both implementations agree
  on: plain paths and `:memory:`. The scheme must be two characters or more,
  since no registered scheme is one letter while `C:/data/app.db` is a Windows
  drive path.

  Postgres and MySQL are untouched — `DATABASE_URL` really is a connection string
  there, and their generated config is byte-identical to before.

  Note this is deliberately stricter than the rule `@guren/orm` applies to
  `createSqliteDatabase({ filename })`, which accepts `file:` URIs. There
  `bun:sqlite` is the only consumer and the URI forms genuinely work; the
  config's value has to satisfy both implementations, so its safe set is the
  intersection.

## 1.8.2

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  so a release that moves any of them has to republish the scaffolder — a
  `changeset publish` only uploads packages whose own version moved, and
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.8.1

### Patch Changes

- Ship template dependency ranges for this release

  The scaffold's `@guren/*` ranges are generated from the workspace versions,
  so a release that moves any of them has to republish the scaffolder — a
  `changeset publish` only uploads packages whose own version moved, and
  without this bump the updated ranges would sit in the repo and never reach
  anyone running `create-guren-app`.

  No behaviour change; the scaffolded app just resolves the versions released
  alongside it.

## 1.8.0

### Minor Changes

- 10366b3: The scaffolder now asks which AI coding agents to set up the agent harness for (Claude Code, Codex, Cursor, GitHub Copilot, OpenCode) and installs the matching files via `guren agent:init --target`. Answer non-interactively with `--agents codex,cursor`, or skip the harness entirely with `--agents none`; non-interactive environments keep the claude-only default.
- b4295fc: Scaffold schemas from the dialect-specific `@guren/orm/drizzle/{pg,mysql,sqlite}` barrels

  Follow-up to #379: generated `db/schema.ts` files now import every column
  builder from the barrel matching the app's dialect, and `guren add auth` /
  `guren add resource` merge new builders into that barrel instead of the mixed
  `@guren/orm/drizzle` (PostgreSQL) or raw `drizzle-orm/*-core` (MySQL/SQLite)
  specifiers. Apps scaffolded before the barrels keep working: builders already
  in scope are left untouched, and only genuinely missing ones are imported via
  the barrel, which requires `@guren/orm` >= 2.3.0.

- 5e1bb0d: The generated API client now compiles against its own documented usage, and the blog starter puts it to work on an HTTP QUERY search endpoint.

  `createApiClient<ApiRoutes>()` rejected every real call site: the `Record<...>` generic constraint turned away the generated `ApiRoutes` interface (interfaces carry no implicit index signature), and param-less routes — emitted as `params: Record<string, never>` — were misread as requiring a `params` argument because `keyof Record<string, never>` is `string`, not `never`. The constraint is now a mapped-object type and the param check matches the emitted shape, with a compile-level test that runs `tsc` over the generated module and its documented usage.

  The blog blueprint gains `QUERY /posts/search` (RFC 10008): a route-bound Zod body schema, a read-only controller action, a starter test driving `TestApp.query()`, and a search box on the posts page calling the endpoint through the generated typed client — the first template consumer of `createApiClient`.

### Patch Changes

- 4bb4472: The generated API client derives params from path literals, types `json()` from bound output schemas, and closes a union-route-name type hole.

  Route params are no longer stored on the generated `ApiRoutes` entries as a `params` field. Both `ApiRequestOptions` and `request()` now derive them from each entry's `path` literal — the same string the server routes on — through one shared emitted fragment (`PathParamKeys`, `HasPathParams`, `PathParamsOf`) that the route manifest module's `RouteParams`/`RouteArgs` are also expressed with, so a future change to the entry shape can never silently flip `request()`'s call arity and the rule has a single spelling across the generated modules. `ApiRouteParams<T>` remains exported with the same meaning, and `@guren/inertia-client`'s hand-mirrored copy of the rule is now pinned to the fragment's exact text by a test.

  `request()` now returns `Promise<TypedResponse<...>>`: on routes that bind an `output` schema, `json()` resolves to that schema's parsed shape instead of `any`; without one it resolves to `unknown`, so asserting the shape at the call site stays explicit.

  The path predicate is deliberately not distributed over a union route name. Previously `'posts.index' | 'posts.show'` accepted `params: {}` and could send a path with `:id` unresolved; now a union name requires every member's params, which forces the safe call in both directions.

  To make those extra params true runtime no-ops, the generated client's param substitution switched from a per-key `path.replace(':key', ...)` loop — which let a param whose name prefixes another (`:id` vs `:identifier`) corrupt the path — to the same token-based `substituteParams` the route manifest module already uses, now emitted from one shared fragment. `@guren/inertia-client`'s typed `<Link>`/`<Form>` components adopt the same substitution.

- 1f815fd: Routes can declare their response shape by naming the Resource that builds it, and the generated API client types `json()` from it.

  `RouteContractOptions` gains a `resource` field: a Resource class, a one-element array (a collection), or a plain object of either (an envelope) — `resource: { data: [PostResource] }` mirrors `this.json({ data: PostResource.collection(posts) })`. Unlike `output`, nothing runs at request time; the hint is purely a type-level declaration, so the response shape lives in one place (the Resource's `toArray()` type) instead of being restated in Zod.

  `definitions()` serializes the hint to class names (`RouteDefinition.resource`), and `guren codegen` resolves those against the Resource classes it already extracts into `.guren/data.gen.ts`, emitting the assembled shape (`{ data: Data.Post[] }`) as the route's `response` type — the same slot an `output` schema fills, and `output` still wins when both are declared. A hint naming a Resource class codegen cannot find warns and leaves that route's response untyped rather than claiming a shape the server does not send. `generateApiClientTypes` returns those warnings (`{ outputPath, warnings }`, the same contract as `generateOpenApiSpec`), and the MCP `guren_codegen` tool forwards them in its payload alongside `generated`/`skipped`.

  The blog starter's `posts.search` route now declares `resource: { data: [PostResource] }`, so its search page reads `json()` typed instead of asserting the shape at the call site.

- b7b2b09: `where(callback)` and `orWhere(callback)` compose parenthesized condition groups, Laravel's `where(fn ($q) => ...)`.

  Until now `orWhere()` always pushed a top-level OR, so "(title LIKE ? OR excerpt LIKE ?) AND published = true" was inexpressible from application code — any AND filter next to an OR keyword chain (a published flag, tenancy, soft deletes) was silently OR'd away. The callback form collects conditions on a nested builder and folds them into a single group AND-ed with the rest of the query (`orWhere(callback)` ORs the whole group instead). Sequential semantics inside the callback match the top level: `.where(a).where(b).orWhere(c)` reads `(a AND b) OR c`, and callbacks nest. Groups render through the existing Drizzle condition tree, verified against the real sqlite driver alongside SoftDeletes and global scopes.

  The blog starter's `posts.search` action now groups its keyword OR chain this way, so filters added after it apply to every match.

## 1.7.2

### Patch Changes

- Update scaffolded `@guren/*` dependency ranges to the versions shipped in this release.
- The scaffolded `bin/serve.ts` now delegates the busy-port walk to `Application.listen()` instead of retrying around it. Behaviour is unchanged — walk in development, fail fast in production or with `GUREN_STRICT_PORT=1`, never walk off `PORT=0` — but the port the server reports binding now comes from the one place that knows it.

## 1.7.1

### Patch Changes

- 8bc311d: Keep the query string in the default Inertia page url

  `Controller.inertia()` resolved the page `url` from `ctx.req.path`, which is
  the pathname only — so `usePage().url` never saw the current query
  parameters. Anything deriving state from the query (pagination, filters,
  sort order) silently lost it on every visit, and navigation components that
  propagate the active query onto their links emitted bare paths. The Inertia
  protocol expects `url` to include the query string (`"/posts?page=1"`).

  The default now lives in the `inertia()` engine itself: when `options.url`
  is absent, the page url is derived from `options.request` as the pathname
  plus the query string, kept relative as the protocol expects. This covers
  every caller that hands the engine a request — `Controller.inertia()` and
  direct `inertia()` calls alike — and an explicit `options.url` still
  overrides it. The `@guren/testing` controller mock mirrors the same
  default. On a version-mismatch 409, `X-Inertia-Location` now falls back to
  the absolute request URL when no `url` override is given, matching what the
  client does with that header.

  The `make:auth` scaffolds and the create-app templates no longer pass
  `url: this.request.path` — they rely on the default, so generated apps get
  the query-preserving value instead of re-introducing the lossy form.

- cb46086: Make the scaffolded `bin/serve.ts` honour `PORT=0` and `GUREN_STRICT_PORT=1`

  `Number.parseInt(process.env.PORT ?? '', 10) || 3333` turned `PORT=0` into 3333,
  so "let the OS pick a free port" — the natural way to run a scaffolded app
  alongside others, or in parallel tests — could not be expressed. The parse now
  tests for a number instead of for truthiness.

  The entrypoint also walks to the next port when the requested one is busy, which
  is a convenience for `bun run dev` and a hazard everywhere else: a smoke script,
  an E2E runner, or a CI job that pins a port gets a server on a _different_ port
  while it keeps testing the original one — so the run passes against whatever was
  already listening there. `GUREN_STRICT_PORT=1` now binds the requested port or
  fails with `EADDRINUSE`. The walk is also skipped for `PORT=0`, which has nothing
  to recover from and would otherwise march into the privileged range.

  The generated file keeps its own retry loop rather than delegating to the
  framework: templates resolve `@guren/*` from npm, so they cannot use the new
  `listen({ portFallback })` option until the release that ships it. Because the
  loop stays, the entrypoint now also sets `GUREN_STRICT_PORT=1` for itself before
  looping — the framework walks inside `listen()` in newer versions, and a caret
  range floats a scaffolded app onto one of those without any template change.
  Nesting the two loops would search far past the intended range and warn about
  the wrong ports; this keeps the retry in exactly one place on every version.

- 905062c: Scaffold starter tests with `TestApp.fromApp(app)`

  The `default` and `blog` starter tests hand-wired what `fromApp()` does:
  `await app.boot()` followed by `TestApp.fromFetch((request) => app.fetch(request))`.
  Correct, but it is the first test a new app ever reads, and it teaches the arrow
  wrapper as something the author has to remember — the arrow being load-bearing,
  since `Application.fetch` reads instance state.

  `@guren/testing@1.4.0` is published and the templates already admit it (`^1.4.0`),
  so the scaffold now shows the short form.

## 1.7.0

### Minor Changes

- 025fa34: Wire i18n into the starter templates

  Apps scaffolded from the default and blog blueprints now ship a
  `lang/en/messages.json` catalog and pass `i18n: { supported: ['en'] }` to
  `createApp`; the default blueprint's home page message renders through
  `this.t()`. Adding a locale directory is all it takes to translate the
  app.

  `TestApp.create()` additionally accepts an `i18n` option mirroring
  `createApp({ i18n })`, for tests that assemble an app from parts and hit
  controllers using `this.t()`.

### Patch Changes

- 2c5886e: Wire scaffolded route files into the registrar the framework actually calls

  `guren add admin`, `guren add oauth`, `guren add resource`, and `guren add auth`
  located the app's route registrar with a regex that only matched `export
function register*Routes(router: Router)`. An app scaffolded from the blog
  blueprint names that parameter `baseRouter`, so the routes file was written but
  never imported or called — and because the wiring ran inside a `try {} catch {}`,
  nothing was reported.

  The registrar is now found by parsing `routes/web.ts` and selecting the export
  the route loader itself resolves, so any parameter name, a multi-line signature,
  an arrow-function or default-export registrar, and a `Router` imported under an
  alias all wire correctly, while an unrelated exported helper that merely takes a
  router does not. The generated call passes the registrar's own parameter, which
  is the only name guaranteed to be in scope. The call and its import land in one
  write, so a routes file that cannot be patched is left untouched instead of
  gaining an import for routes nothing registers — and that outcome is now
  reported rather than swallowed.

- 72bd945: Exclude the health route that the templates actually define

  The default and blog templates excluded `['/healthcheck', '/up']` from host
  authorization while their route registrar defines `/health`, so in production the
  health endpoint answered 403 to the load balancer probing it. Both now exclude
  `['/health']`, matching the API-only template, the generated deploy configs, and
  the guides.

## 1.6.2

### Patch Changes

- Include `.guren/**/*` in the API-only template's tsconfig

  Generated artifacts — including the typed translation keys `guren codegen`
  emits from `lang/` — were invisible to typechecking in API-only apps
  because the template's `include` list omitted `.guren`. The default
  template already included it. Also republishes the templates with the
  current `@guren/*` dependency ranges.

## 1.6.1

### Patch Changes

- 3eb8856: `create-guren-app` gives up on a stalled `git` instead of hanging

  `--git` shells out to `git init`, `git add -A`, and `git commit` through
  `spawnSync`, with no bound on how long any of them may take. That call blocks
  the process outright, so a `git` that stops making progress leaves the user
  staring at `Initializing git repository...` with the app already written to
  disk — nothing to do but Ctrl-C and guess at what state the repository is in.

  The child inherits no terminal, which is what makes this reachable rather than
  theoretical. A commit-signing passphrase prompt, a credential helper, or a
  stalled name lookup while git guesses the committer identity all wait on input
  that can never arrive. It surfaced as CI test timeouts, where one wedged
  `git commit` blocked the runner long enough to take down neighbouring tests too.

  Every invocation now runs under a 30-second budget — one budget shared across
  all three steps, so the whole call is bounded, not each subprocess
  independently — and a child that overruns it is killed. The result is the
  warning the scaffolder already printed when git failed outright:

  ```
  Created a git repository, but the initial commit failed (git identity may be unset).
  Set `git config user.name` and `git config user.email`, then run `git commit -m "chore: initial commit"`.
  ```

  The children also get `GIT_TERMINAL_PROMPT=0`, so git fails fast rather than
  waiting on a terminal it does not have. The probe that decides whether the
  target already sits inside a repository answers "yes" when it has to be killed:
  the scaffolder uses that answer to _decline_ `git init`, and declining on an
  unreadable answer beats nesting a repository inside the user's checkout. A
  missing git still answers "no", so a machine without git stays on the
  "initialize the repository manually" path rather than silently skipping the
  step.

  The bound is deliberately tied to how these particular children run rather than
  applied to every subprocess the scaffolder starts. `bun install` and the app's
  own CLI inherit the terminal — they can answer a prompt, they show progress,
  and a long one is visibly working, so a deadline there would kill a slow but
  healthy install. Only the git calls run silently with no terminal, where
  "stalled" and "working" look identical from the user's seat.

  Nothing changes for a scaffold where git behaves: the budget is far above what
  `git init`/`add`/`commit` take on a fresh app, and the repository is still
  created with the user's own `init.defaultBranch`, identity, and signing
  configuration rather than overrides forced by the scaffolder.

## 1.6.0

### Minor Changes

- 6feada3: Build emailed auth links from `APP_URL` instead of the request host

  The password reset flow scaffolded by `guren add auth` (and by
  `create-guren-app --auth`) built its link from the request:

  ```js
  buildPasswordResetUrl(
    `${new URL(this.request.url).origin}/reset-password`,
    token,
    email
  );
  ```

  A server request's URL is reconstructed from the `Host` header, which any
  client can forge — the framework's own host-authorization middleware says so,
  reading `ctx.req.header('host') ?? new URL(ctx.req.url).host` as one value. So
  an unauthenticated attacker could `POST /forgot-password` with someone else's
  address in the body and `Host: attacker.tld`, and the app would mail _that
  person_ a genuine, single-use reset link pointing at the attacker's server. The
  victim sees a legitimate mail from the real service; one click — or one
  link-prefetching mail scanner — hands over the token, and `ResetPasswordController`
  accepts it with no session binding or second factor.

  Scaffolds now route every emailed link through a generated `app/Auth/AppUrl.ts`,
  which reads `APP_URL` and **fails closed in production** rather than falling back
  to the request. Development keeps working with no configuration. The three email
  verification sites got the same treatment: they mail the requester's own address,
  so they were not exploitable, but they were the same pattern.

  Templates also stop disabling host authorization in production. It was
  `process.env.NODE_ENV === 'production' ? false : { ... }`, which removed the
  middleware in exactly the environment that needed it; the production branch now
  derives its allowlist from `APP_URL`'s hostname, and health-check paths stay
  excluded so load balancers reaching the app by IP are unaffected. When `APP_URL`
  is not readable at module scope the template warns and leaves the check off
  rather than throwing — the Cloudflare worker imports the app before wrangler
  `vars` reach `process.env`, and a throw there would stop the app booting at all.
  `guren audit` now also flags `hostAuthorization: false`, which it previously
  walked past while the templates themselves shipped it.

  In `@guren/server`, a `host:*` allowlist entry now means "this host on any
  **port**". `compileHostMatcher` accepted anything after the colon, so
  `example.com:*` also matched a `Host` of `example.com:attacker.tld`. The same
  middleware stops re-parsing the whole request URL to read its path on every
  request, which it now does in production rather than only in development.

  **Action required for new apps:** `APP_URL` must be set in production. It is
  already present in the scaffolded `.env.example`. Existing apps are unchanged —
  if yours has a `ForgotPasswordController` generated before this release, apply
  the same change by hand, or re-run `guren add auth --force`.

## 1.5.0

### Minor Changes

- b73c455: Re-add the `blog` blueprint as a template that ships

  `--blueprint blog` is back, this time as a curated template under `templates/`
  instead of an overlay of the `examples/blog` workspace, which no published
  tarball contains. It layers posts CRUD, session authentication, an ownership
  policy, and a seeded demo account over the default template, and it applies
  `default-ssr` in SSR mode — the blueprint it replaces skipped that layer and
  scaffolded an SSR app with no `ssr.tsx` entry.

  The schema comes from the template rather than a generator in `blueprints.ts`.
  A template can now ship `db/schema.<driver>.ts` per driver; the scaffolder keeps
  the one matching the selected database, renames it to `db/schema.ts`, and
  deletes the rest. A template that ships some drivers but not the selected one is
  reported as an incomplete build instead of silently falling back to the generic
  single-table schema, which would scaffold models pointing at tables that do not
  exist. This is what the old blueprint's hand-maintained schema copy existed to
  work around, and what let it drift from the columns its own controllers read.

  `--auth` is ignored for blueprints that already ship authentication, with a note
  saying so: it runs `guren add auth --force`, which would overwrite the
  template's own controllers, routes, and `User` model with the generic ones. The
  "add features" next steps no longer suggest adding auth to an app that has it.

  Two things the template does that `guren add auth`'s output does not, both
  found by driving the scaffolded app in a browser: it shares the signed-in user
  with Inertia from `AuthProvider.boot()`, without which every page renders as a
  guest and the authenticated nav never appears, and it logs out through an
  Inertia `Link` rather than a native `<form method="post">`, which carries no
  CSRF token and is rejected with a 403.

  `smoke:starter:blog` scaffolds, typechecks, and builds the blueprint in CI
  alongside the existing `api` and `worker` smokes. Like every other starter
  smoke it covers SQLite only; the PostgreSQL and MySQL schemas this blueprint
  ships were typechecked and run through `drizzle-kit generate` by hand.

  The `User` model follows RFC 0006's structural mass-assignment model
  (`defineModel(users, { base: AuthenticatableModel, ... })`, no `guarded`) —
  `passwordHash` and `rememberToken` are denied by `AuthenticatableModel` itself,
  and `Post.fillable` never lists `authorId`, which is set from the session via
  `forceCreate()` in `PostController.store()`.

- 22f2526: Remove the `blog` blueprint and guard against unpublishable template layers

  `--blueprint blog` never worked from a published `create-guren-app`. Its overlay
  layer resolved to `examples/blog`, which lives outside the package and is not
  covered by the `files` field, so from npm the command failed with a raw ENOENT
  inside `cp` after already copying the base template — leaving a half-scaffolded
  directory behind. `--help` advertised the blueprint the whole time.

  The blueprint was also broken independently of packaging: its hand-maintained
  copy of the blog schema had drifted from the columns its controllers used, and
  it pinned `@inertiajs/core` to a major version behind the `@inertiajs/react` the
  template installs, so a generated app did not typecheck even inside the
  monorepo. Restoring it means shipping a curated template under `templates/` with
  smoke coverage, which is tracked separately; advertising it meanwhile was worse
  than removing it. `--blueprint blog` now reports the blueprints that do exist.

  Template layers are now named rather than pathed, so a layer outside the
  published `templates/` directory is a type error instead of something a test has
  to catch. `scaffoldAppBlueprint()` also verifies each template exists before it
  copies anything, so a corrupted install reports which blueprint and directory are
  missing instead of an ENOENT, rather than failing part-way through the copy.

- f5911d4: Ship a `.gitignore` with scaffolded apps and offer an initial commit.

  npm strips files literally named `.gitignore` from published tarballs, so every
  app scaffolded from the registry came out without one — `git init` immediately
  staged `node_modules/`, build output, and the generated `.env`. Templates now
  carry the file as `_gitignore` and the scaffolder restores the dot after each
  template layer copies — collected from the copy itself, so a `--force` scaffold
  never renames files it did not write. The default list also covers
  `public/assets/`, `.guren/ssr/`, and `.DS_Store`.

  `create-guren-app` (and `guren new`) gained a `--git` / `--no-git` flag that
  initializes a repository and creates an initial commit once the harness and
  optional auth scaffolding are in place. It is prompted in an interactive
  terminal, off in non-interactive ones, and skipped when the target directory is
  already inside a git repository or already contained files — an initial commit
  must never sweep up anything the scaffolder did not write.

- ec0233d: Scaffold Postgres timestamp columns as `timestamptz`

  Every timestamp a Guren scaffold emitted for Postgres was `timestamp without
time zone`: `add resource`'s `date` fields, the `createdAt` it appends, the
  `createdAt`/`updatedAt`/`emailVerifiedAt` on `make:auth`'s users table, and the
  `users` table `create-guren-app --db postgres` writes. All of them hold an
  instant, so all of them are now `timestamp(name, { withTimezone: true })`.

  A column without a time zone stores a bare wall clock, and who reads it decides
  what that clock meant:

  - `defaultNow()` records the wall clock of the **database session's** time zone,
    while the app reads the column back as if it were UTC. Whenever the database
    session is not on UTC, a `createdAt` is silently off by that offset — the
    wrong instant is written, not merely displayed.
  - Values the app writes itself are UTC wall clock, so anything that is not
    Drizzle — `psql`, a raw `postgres` query, a report, another service — reads
    them as local time and sees a different instant.

  Drizzle parses the offset-less column as UTC, so an app that only ever reads
  through its own models stays self-consistent; `timestamptz` is what makes the
  column mean the same instant to everyone else.

  This changes generated code only — existing schemas are untouched. To adopt it
  in an app that has already migrated, change the column in `db/schema.ts` and
  generate a migration, then fix up the `USING` clause. Drizzle emits a bare
  `::timestamp with time zone` cast, which reinterprets stored values against
  whatever the session's time zone happens to be; name the zone the values were
  actually written in instead:

  ```sql
  ALTER TABLE "posts"
    ALTER COLUMN "published_at" SET DATA TYPE timestamp with time zone
    USING "published_at" AT TIME ZONE 'UTC';
  ```

  `'UTC'` is right for values the app wrote. If the column also carries
  `defaultNow()` rows, they were written in the database session's zone — check
  it with `SHOW TimeZone` before converting, and split the conversion if the two
  sets of rows disagree.

### Patch Changes

- 55d6a28: Make the generated API client CSRF-safe by default. `createApiClient()` now
  copies the `XSRF-TOKEN` cookie into the `X-XSRF-TOKEN` header on
  state-changing requests, so `client.request('posts.store', { body })` no
  longer gets a 403 from the CSRF middleware that ships enabled by default.

  The copy happens only when the request targets the page's own origin — the
  cookie belongs to that origin, and sending it to a third-party `baseUrl`
  would disclose the page's CSRF token. A cross-origin client, or one talking
  to a server configured with `csrf({ cookie: false })`, supplies its own
  `X-XSRF-TOKEN` header; caller-supplied `X-XSRF-TOKEN` / `X-CSRF-TOKEN`
  headers are left untouched whatever their casing. The cookie is read through
  `globalThis`, so the generated module stays import-safe during SSR.

  Requests also carry an explicit `credentials: 'same-origin'` — the fetch
  default, now overridable through the new `credentials` option.

- e2c82da: Type the seeder context against the app's own database dialect

  `SeederContext.db` was hard-typed as `PostgresJsDatabase`, so every seeder was
  typed against PostgreSQL no matter which database the app configured. On MySQL
  and SQLite that made the seeder reject its own `db/schema.ts` — `db.insert()`
  does not accept a `mysqlTable`/`sqliteTable`, and `.onDuplicateKeyUpdate()` is
  not a method on the PostgreSQL insert builder at all. The runtime was always
  fine: the callback receives the real database.

  It was invisible in the default scaffold because `db/` was outside the app's
  `tsconfig.json` `include`, but not everywhere — the API-only template already
  typechecks `db/`, so `guren add auth` on a `--db mysql` API app failed
  `bun run typecheck` on the seeder it had just generated.

  `SeederContext` and `SeederHandler` are now generic over the database, with the
  same `PostgresJsDatabase` default as before, so existing seeders keep compiling.
  `PostgresSeederContext`, `MySqlSeederContext`, `SqliteSeederContext`, and
  `AwsDataApiSeederContext` are exported for the other drivers that seed (D1 does
  not — its `seedDatabase()` throws), and scaffolded apps re-export the one they
  configured from `config/database.ts` as `AppSeederContext`:

  ```ts
  import { defineSeeder } from "@guren/core";
  import type { AppSeederContext } from "../../config/database.js";

  export default defineSeeder(async ({ db }: AppSeederContext) => {
    /* ... */
  });
  ```

  `guren add auth` and `make:seeder` now annotate what they generate, and `db/`
  joined the default template's `tsconfig.json` `include` so the generated
  seeders and schema are actually typechecked. `runSeeders()` and `loadSeeders()`
  accept any dialect's database, which drops the casts the MySQL, SQLite, and
  Aurora Data API drivers needed.

- 02eb9cd: Keep `--db mysql` scaffolds on the MySQL dialect end to end

  `create-guren-app --db mysql` generated a `db/schema.ts` that imported
  `mysqlTable, int, varchar, timestamp` from `@guren/orm/drizzle`. That subpath
  re-exports the PostgreSQL column builders under the unqualified names, so the
  MySQL `users` table was built out of a pg `timestamp`. Nothing reported it:
  drizzle-kit still emitted the same MySQL DDL and the app still typechecked.

  It did leak further, though. `guren add auth` and `add resource` merge new
  columns into the schema's `drizzle-orm/mysql-core` import and skip any name
  already visible in some import line — so with a pg `timestamp` in scope, every
  later date column silently stayed on the wrong dialect too. The scaffold now
  imports from `drizzle-orm/mysql-core`, matching what the patchers emit and what
  the SQLite scaffold already did.

  The demo-user seeder `guren add auth` writes is now dialect-aware. It used
  `.onConflictDoNothing()` unconditionally, which does not exist on MySQL's query
  builder — `db:seed` threw `onConflictDoNothing is not a function` on every MySQL
  app. MySQL now gets the equivalent `.onDuplicateKeyUpdate()` form.

- 559cc79: Render route `body` types as the request shape, not the parsed one

  `ApiRoutes[...]['body']` is consumed as the wire type — generated pages hand it
  to `useForm`, and `createApiClient()` callers build request payloads from it —
  but codegen emitted the schema's post-parse type. Those differ for every
  coercing schema, and `z.coerce.date()` made the difference fatal: the body was
  typed `Date` while a browser can only send an ISO string, so a `make:feature`
  scaffold with a date field did not type-check at all.

  `body` now renders the input side, where a coerced date is a `string` and a
  coerced number is `number | string`. `response` still renders the parsed side,
  and `guren context` keeps showing params/query as the controller receives them.
  A `.pipe()` now resolves both sides independently; `.transform()` continues to
  report its input type, since a transform's output is a function with no
  recoverable type.

  Field _presence_ follows the same split, which it previously did not: a
  `.default()`, `.prefault()` or `.catch()` field may be omitted from a request
  but is always there once parsed, so it is optional in `body` and required in
  `response`. `.readonly()`, `.brand()` and `.nonoptional()` are now understood
  too — the first two previously made an optional field look required.

  **Regenerating may surface new type errors in app code**, and they are pointing
  at something real. A form field previously typed `Date` was already sending a
  string over the wire; one typed `number` may receive `"3"` from an input. Widen
  the local type, or narrow the schema if the route genuinely does not coerce.

  Fixed alongside, all of which blocked the same scaffold from compiling:

  - `z.array()` threw on Zod 4 and took `guren codegen` down with it, for any
    route whose body or output schema contained an array.
  - Zod 3's `ZodPipeline` was not recognized at all, so `z.string().pipe(...)`
    rendered as `unknown` on apps still pinned to Zod 3.
  - `RouteBody<>` constrained its registry to a type with an index signature,
    which the generated `ApiRoutes` interface can never satisfy — the type could
    not be used with the one registry it exists for. The constraint is gone, and
    generated form pages now use `RouteBody<ApiRoutes, 'posts.store'>` in place of
    indexing `ApiRoutes` directly.
  - A scaffolded `json` field validated with `z.record(z.unknown())`, which needs
    an explicit key type on Zod 4 and produces a value Inertia's `FormDataType`
    rejects. It is now `z.record(z.string(), z.any())`, edited through a textarea
    that tolerates mid-edit JSON while flagging it, and rendered with
    `JSON.stringify` instead of being passed to React as an object. A json column
    is also no longer used as the Index page's heading, where React refused to
    render it. Scaffolding a json field now emits a `useState` flag on the form
    pages, so a parse failure is visible rather than silently submitting the last
    value that parsed. Apps that customized this validator keep their own version;
    only newly scaffolded features change.
  - A scaffolded `date` field cast its column straight to `string` in the
    resource, and fed a full ISO timestamp to `<input type="date">`, which renders
    nothing for anything longer than `YYYY-MM-DD`. The resource now normalizes
    through `new Date(...)`, so it survives SQLite handing back a string where
    Postgres hands back a `Date`.
  - The scaffolded Edit page named its submit event `event`, shadowing the record
    prop for any entity whose variable name is also `event`.

  Two known limits, both deliberate:

  - Coerced types are rendered narrower than Zod would actually accept.
    `z.coerce.number()` also takes a `boolean` and `z.coerce.boolean()` takes
    anything at all, but a generated `body` is a type callers must _satisfy_, so
    it stays JSON-native and usable — a bare `boolean` is what drives a
    checkbox's `checked`. Widen the schema if a route really means "anything".
  - `RouteBody<>` returns `Record<string, unknown>` for a registry entry with no
    `body`, including a malformed one. Constraining the registry is not an option:
    a generated `interface` can never satisfy an index signature, which is the
    bug being fixed here.

- 468b898: Point the templates' `@guren/*` ranges at the versions they are published with

  Every template declared `"@guren/orm": "^1.0.0"` and friends, unchanged since
  1.0. A template's `package.json` is the one file in the repository that resolves
  against **npm** rather than the workspace, so those ranges decided what a
  scaffolded app actually installed — 1.3.0 for an ORM the templates had long
  since outgrown. `bun run typecheck` in a fresh app failed on
  `config/database.ts`, which imports the dialect-aware `SqliteSeederContext` that
  only exists in this repository so far.

  Releasing does not fix that on its own: the pending changesets take
  `@guren/orm` to 2.0.0, and a caret range cannot cross a major. `@guren/core` is
  on a minor line, so the same app would have installed core 1.5.0 — which depends
  on orm 2.0.0 — next to orm 1.3.0, putting two copies of the ORM in one process.

  `scripts/sync-template-deps.ts` now writes the ranges from the workspace
  versions, `version-packages` runs it immediately after `changeset version`
  (the first moment the new numbers exist), and the new `audit:template-deps`
  gate asserts they agree, so a range that falls behind fails CI on the PR that
  caused it. Because a rewritten template only reaches users inside a new
  `create-guren-app` tarball — and `create-guren-app` declares no `@guren/*`
  dependency for changesets to follow — the release path also fails if the
  templates changed without `create-guren-app` being bumped.

  None of the existing smokes could see any of this: `smoke:starter` and
  `smoke:starter:packed` both rewrite the scaffolded app's `@guren/*` dependencies
  to builds of the local checkout. The new `smoke:starter:npm` mode leaves the
  template's declared ranges alone and installs from the registry, and runs on a
  scheduled `Published Package Drift` workflow rather than in CI — it is correctly
  red between a template-facing change and the release that publishes what the
  template needs.

## 1.4.0

### Minor Changes

- c8f89d7: Console commands generated by `make:command` are now runnable.

  `make:command` wrote a class to `app/Console/Commands` that nothing ever
  registered — no template, example, or bootstrap built a `ConsoleKernel`, so the
  generated file was dead code unless the user hand-wired a kernel with no
  documentation describing how.

  Scaffolded apps now ship `src/console.ts`, which exports a `ConsoleKernel` as
  `kernel` (the name the serverless recipes already import), plus a
  `bin/console.ts` runner exposed as the `console` package script. `make:command`
  prints the import and `kernel.registerMany()` line needed to wire its output in.

  Registration stays explicit rather than globbing `app/Console/Commands`, so a
  bundled deployment resolves the same commands as a local checkout.

  The new [console commands guide](https://guren.dev/docs/guides/console) covers
  signatures, output and prompt helpers, testing a kernel with `BufferedOutput`,
  and running commands on a server or on Lambda.

- 7d18f07: Name the real cause when a database command fails, and give container-backed apps `db:up`/`db:down`

  `db:migrate` against a database that is not reachable used to report `Failed to
run database migrations: Failed query: CREATE SCHEMA IF NOT EXISTS "drizzle"` —
  the migrator's own bookkeeping statement, not anything the user wrote. The
  driver's `ECONNREFUSED` lived on the error's `cause`, which was discarded. It now
  reports `cannot connect to the database at localhost:54322 (ECONNREFUSED). Is it
running and accepting connections?`, with the host and port only so the
  connection string's credentials stay out of the log. Genuine SQL failures now
  carry the driver's message alongside the query instead of the query alone.

  Three sibling commands had the same blind spot. `db:status` caught an unreachable
  server in the branch written for "the tracker table does not exist yet", so it
  reported every migration as pending and exited 0 — indistinguishable from a
  healthy database with nothing applied; it now fails with the connection error.
  `db:reset` rethrew the driver error untouched, and a message-less
  `AggregateError` printed as a bare `ERROR` line with nothing after it. `db:seed`
  reported the failing statement without the driver's explanation of why it failed.

  Scaffolding with PostgreSQL or MySQL also writes `db:up` and `db:down` scripts
  next to the generated `docker-compose.yml`, so starting the database is
  discoverable from `package.json`. The selected driver is no longer listed in both
  `dependencies` and `devDependencies`, which made `bun install` warn about a
  duplicate dependency on the first command a new project runs.

  The AI agent harness that `agent:init` installs is updated to match: its database
  skill pointed agents at a `db:logs` script that nothing scaffolds, and handed
  container commands to SQLite projects, which have no container.

### Patch Changes

- 27137f9: Console commands are wired up automatically, and `guren check` reports the ones that are not.

  `make:command` wrote a class and printed the registration step for the user to
  perform by hand. Forgetting it left dead code with no signal — the same bug the
  console entrypoint was added to fix, recurring once per generated command.

  `make:command` now performs that wiring: a project-level command is imported
  and appended to `kernel.registerMany([...])` in `src/console.ts`, and
  `bunx guren check` warns about any command class a console entrypoint never
  uses outside its imports.

  `defineModule()` gains a `commands` field alongside `routes` and `providers`,
  so a module's commands reach the root kernel through its public surface:

  ```ts
  // modules/billing/index.ts — make:command --module billing writes this
  export const billingModule = defineModule({
    name: "billing",
    commands: [InvoiceCommand],
  });

  // src/console.ts — add once per module
  kernel.registerMany(billingModule.commands);
  ```

  Previously the only route was re-exporting the command from the module's
  `index.ts`, because importing it directly from `src/console.ts` reaches into
  module internals and fails `guren check --arch`.

  `guren context` now lists console commands, which were invisible to it before.

- 39fd7da: Stop seeding the database on boot in production.

  The scaffolded `config/app.ts` seeded whenever migrations existed, including on
  every serverless cold start. Seeding is one-shot provisioning, not part of
  booting, and the seeder loader resolves raw `db/seeders/*.ts` at runtime —
  which a self-contained bundle has no module resolver for, so a standard app
  crashed on cold start with `ERR_MODULE_NOT_FOUND`. Boot-time seeding is now a
  development convenience that is skipped when `NODE_ENV=production`; run
  seeders explicitly instead.

  Seeders cannot run inside a deployed serverless bundle at all — they are
  ordinary `.ts` modules importing the app's schema, and the function ships
  without `node_modules` or a TypeScript loader. The serverless guide now says
  so, and points at seeding from the project source or shipping the data as a
  migration.

## 1.3.0

### Minor Changes

- 7a128ed: Reload backend changes without restarting the dev server

  `dev:server` now runs `bun --hot bin/serve.ts` in both templates, so edits to
  controllers, routes, and models take effect on the next request instead of
  requiring a manual restart. In the default frontend template, adding a route
  re-runs codegen and reloads once more, then settles.

  Keep `@guren/cli` current before adding the flag to an existing project. The
  reload only settles because codegen leaves `.guren/*.gen.ts` untouched when the
  output is unchanged; older versions rewrote them on every run, and since your
  controllers import those files, each rewrite triggers the next reload.

  State held in the process does not survive a reload: the memory-backed session
  and cache stores are rebuilt empty, and module-level variables are
  reinitialized. External stores — Redis, the database — are unaffected.

  `guren doctor` now counts `dev:server` among the scripts an app is expected to
  have, so its autofix no longer adds a `dev` script that calls a missing one.

- 3d6b5d5: feat: teach scaffolds and the agent harness the docs/spec conventions

  - New apps ship with `docs/adr/0001-record-architecture-decisions.md`,
    a seed ADR explaining the frontmatter convention, `make:adr`, and the
    link checking `guren check` performs.
  - The agent harness gains `.claude/rules/docs-and-spec.md` (glob-scoped
    to docs, schema, models, controllers, routes, and pages): start
    entity work with `guren context <Entity>`, keep doc frontmatter
    current when moving files, regenerate `docs/spec/` views after
    structural changes. Existing apps receive the rule via
    `bunx guren agent:sync`. The harness `CLAUDE.md` (start-here block
    and MCP tool table, now covering `guren context <Entity>`,
    `spec:generate`, `make:adr`, and `guren_entity_context`) applies to
    new `agent:init` installs — `CLAUDE.md` is user-owned and never
    overwritten by sync.

### Patch Changes

- ac6e4ce: Add commented `OAUTH_DISCORD_*` entries to both `.env.example` templates, matching the existing GitHub/Google blocks — `guren make:auth --oauth discord` and `guren add oauth` both point users at `.env.example` for these variable names.

## 1.2.0

### Minor Changes

- 76f0465: Scaffolded apps (`default` and `api-only` blueprints) no longer route test runs into the development SQLite database. `config/database.ts`'s filename resolver now checks `NODE_ENV === 'test'` (which `bun test` sets automatically) and points at `./data/guren.test.db` instead of `./data/guren.db`, unless `DATABASE_URL` is explicitly set — which still wins.

  Also add `@guren/testing` to both templates' `devDependencies`, matching the version format already used for other `@guren/*` packages — previously a fresh scaffold had no path to `TestApp`/controller testing without a manual `bun add -d @guren/testing` first.

## 1.1.0

### Minor Changes

- a3d1191: Add `agent:init` / `agent:sync` commands and install the AI agent harness by default when scaffolding a new app.

  `agent:init` installs the harness (CLAUDE.md, `.claude/` rules, skills, agents, hooks, `.mcp.json`) into any Guren app; `create-guren-app` now runs it automatically after dependency install for every blueprint. The harness wires a verification loop via `.claude/settings.json`: the `guren context` project map is injected at session start, and `guren check` re-runs after edits to routes, controllers, models, schema, or pages, feeding failures back to the agent. `agent:sync` refreshes framework-managed files without touching user-owned `CLAUDE.md`, `.mcp.json`, or `.claude/settings.json`.

## 1.0.0

### Major Changes

- 73d311c: v1.0 Release Candidate

  New subsystems: OAuth, MySQL adapter, typed broadcasting, OpenAPI generation,
  production error pages, request ID/logging middleware, plugin test harness,
  API-only and worker starter kits.

  DX: Golden path standardization, doctor autofixes, CLI consistency,
  upgrade productization, security defaults.

  Quality: Playwright E2E, CI matrix, nightly canary, benchmarks,
  smoke tests for all starter kits.

  Docs: Task-completion guides (en/ja), plugin authoring guide,
  deployment recipes (Docker, Fly.io, VPS, serverless).

  Governance: API stability tiers, deprecation policy, SemVer guidance,
  RFC process, release cadence, issue triage SLAs.

### Minor Changes

- ac73182: Added SSR support, ORM relationships, pagination, and authentication enhancements.

### Patch Changes

- c2f318d: Align all packages to rc.10.
- e74eab5: fix(ci): upgrade to Node 24 for npm OIDC trusted publishing
- 9333048: feat(create-app): add database selection, auto-install, and template version fixes
- 2c9c440: fix(create-app): add postgres and mysql2 deps for bunx compatibility
- afb6248: fix(create-app): remove @guren/cli dependency for bunx compatibility
- d098ccb: fix(create-app): bundle consola and citty for bunx Node.js compatibility
- b3c9414: feat(cli): add @guren/plugin-vercel and remove legacy deploy vercel target
  fix(create-app,orm,cli): fix blog blueprint SQLite support and DX issues
  fix(create-app): comment out VITE_DEV_SERVER_URL in template .env
- 73d311c: Align all packages to rc.9.
- 5fbd7e7: Pinned dependencies to specific versions for consistency across packages
- 83ca2c2: Fix critical scaffold-to-runtime breakages found by dogfooding the published packages:

  - **@guren/server**: stop bundling `@guren/orm` (now a real dependency). The bundled copy created a second `Model`/`DrizzleAdapter` instance, so `configureOrm()` never reached `AuthenticatableModel` and every auth query failed with "database has not been configured" in published apps.
  - **@guren/cli `add auth`**: schema updates and the users migration now respect the app's database dialect (sqlite/postgres/mysql) instead of always emitting Postgres SQL; the migration is generated via drizzle-kit instead of a loose `.sql` file that `db:migrate` never executed; `createApp()` is patched with `auth: {}` so sessions and CSRF actually mount.
  - **@guren/cli `add resource`**: honors `--fields` (previously silently ignored) and adds `--public`; delegates file generation to the `make:feature` templates; registers the route group with typed body contracts — the previous insertion regex never matched the starter template, so routes were silently never registered.
  - **@guren/cli `codegen`**: generates route/data/channel/API-client artifacts by default (previously skipped silently unless `--routes` was passed, leaving `routes.gen.ts` empty).
  - **@guren/orm**: warn when the migrations folder contains loose `.sql` files that the drizzle migrator will not execute; export `jsonb` from `@guren/orm/drizzle`.
  - **@guren/inertia-client**: add missing `./typed-forms` and `./components` export map entries (imports failed to resolve in published apps).
  - **create-guren-app**: `--auth` now runs after dependency installation using the app-local CLI and reports failures honestly (previously it always failed silently when run via bunx, yet printed a success message).
  - Docs: quick start now pins `create-guren-app@rc` (npm `latest` still points at the old 0.2.0 alpha) and reflects the SQLite default.

- 38bd637: Ensure dev asset server resolves and serves Inertia client chunks so the scaffold works in dev.
- d3a0d2c: DX fixes from the i18n dogfooding lap:

  - **Middleware `c.header()` now reaches controller responses.** Handlers and controllers return raw `Response` objects, which bypassed Hono's response construction — headers staged via `c.header()` in upstream middleware (e.g. a locale cookie) were silently dropped. Route responses are now rebuilt through `c.newResponse()`, merging prepared headers (`Set-Cookie` appended, the handler's own headers winning otherwise).
  - **`TestApp.withHeaders()` / `withHeader()`**: send custom request headers on every request (Accept-Language, bearer tokens, …). Like `actingAs()` and `json()`, they return a new `TestApp` and compose freely.
  - **`shareInertiaProps()`** merges shared props over previously registered resolvers, so multiple providers can each contribute (auth, i18n, flash, …) without clobbering one another. `getInertiaSharedPropsResolver()` is now exported for manual composition.
  - **Docs**: global middleware must be attached in a provider's `register()` — routes mount before `boot()`, so `app.use()` from `boot()` never applies. Documented in the architecture guide (en/ja).

- 379d57e: First-class file uploads:

  - **`this.file(name)` / `this.files(name)` controller helpers** — read uploaded files from multipart requests (null/empty-safe, composes with other body reads via Hono's cached parseBody). Previously controllers had to call `this.request.parseBody()` and duck-type the result.
  - **`TestApp` accepts `FormData` bodies** — `csrf.post('/tasks/1/attachments', formData)` sends real multipart requests, so upload endpoints are finally testable.

- f9e7441: fix(cli,create-app): fix `add resource` generating pgTable in SQLite projects
- da8707f: The release build runs build:create-app so the CLI binary is bundled.
- afe4bfd: Two fixes surfaced by dogfooding i18n in a real app:

  - **CSRF cookie refresh no longer wipes other cookies.** `setXsrfCookie` replaced the `Set-Cookie` header on the finalized response, silently dropping any cookie appended by inner middleware or handlers (e.g. a `locale` cookie). It now appends.
  - **`I18nConfig` accepts a `loader` option** as the i18n guide documents. Previously only `path` existed, so `MemoryLoader` (or any custom `TranslationLoader`) could not be injected into `createI18n` / `new I18nManager()`. `loader` takes precedence over `path`.

- 57f6f35: Fixes and features from building a real app (Kadai) on the published packages:

  - **@guren/server: entry bundles now share chunks** (tsup `splitting: true`). Each entry point previously bundled its own copy of module-level state, so `registerJob()` via the root entry and `Worker` via `./queue` used different job registries — jobs failed with "Job class not found". The same duplication affected the mail manager and queue driver globals.
  - **@guren/server: new `SyncDriver` (queue) and `LogTransport` (mail)** — the template `.env` defaults (`QUEUE_CONNECTION=sync`, `MAIL_MAILER=log`) previously named drivers that did not exist. Sync dispatch executes jobs inline with no worker process; the log transport writes full messages to server output. The `add queue` / `add mail` blueprints now honor these env vars and default to sync/log.
  - **@guren/orm: multi-relation type fix** — `findWith(id, ['a', 'b'])` and `with(['a', 'b'])` typed their results as a union of single-relation picks instead of an intersection, making relation properties inaccessible.
  - **@guren/orm: `QueryBuilder.paginate()` accepts an options object** (`{ page, perPage }`) in addition to positional arguments, matching `Model.paginate()`.

- 7fbf1de: Accept Hono middleware as a terminal route handler:

  - **`RouteHandler` now includes `(c, next)` signatures**, so any Hono `MiddlewareHandler` — including `broadcast.sseMiddleware()` and `broadcast.authMiddleware()` — can be passed directly to `router.get()` / `router.post()` as the docs show, without wrapper closures or `as Promise<Response>` casts.
  - **Responses set via `c.res` are honored**: a middleware mounted as a handler that finalizes the response through `next()` or `c.res =` no longer gets clobbered by a synthesized `204 No Content`. Plain handlers returning `undefined` still produce `204`.

- 08ac277: Updated the scaffolded app template so new projects pull in the freshly published prerelease.
- c10691c: Three bug fixes ahead of 1.0:

  - **Nested eager loading now works at any depth** (#15). `User.with('posts.comments.author')` previously loaded two levels and silently left deeper relations unloaded when going through the query builder. `QueryBuilder` now delegates the full dotted path to `Model.loadRelationInto`, which recurses correctly.
  - **Auth context is available to middleware registered before `boot()`** (#13). The fallback auth context (apps without `options.auth`) is attached in the `Application` constructor, and the context resolves its session lazily — so `app.use(requireAuthenticated())` before `boot()` responds 401 instead of throwing, regardless of session middleware ordering.
  - **Route contracts accept array-style query strings** (#12). `?tag=a&tag=b` now reaches query schemas as `{ tag: ['a', 'b'] }` (single occurrences stay plain strings), matching the controller-side `validateQuery` behavior. Schemas that expect a plain string for a key clients may repeat should switch to `z.array(...)` or accept both.
  - **`guren add oauth` now generates code that compiles.** The scaffolded controller named its action `redirect`, shadowing the base `Controller.redirect()` helper (infinite recursion) and failing to typecheck; the route-param validator also rejected `string | undefined`. The action is now `redirectToProvider` and the validator handles missing params.

- a1fc6ec: Two security defaults locked in ahead of 1.0:

  - **Strict mass assignment.** When a model defines `fillable`, `create()`/`update()` now throw a `MassAssignmentException` naming any field outside the allowlist instead of silently discarding it (silent drops surfaced as NOT NULL violations far from the cause, and masked injection attempts). Use the new `forceCreate()` / `forceUpdate()` for trusted server-side data, or set `static strictFillable = false` per model to restore the old behavior. The `guarded` path is unchanged.
  - **`auth.user()` never exposes credentials.** The session guard sanitizes user records before caching or returning them: the password column, remember-token column, and the model's `static hidden` fields are stripped. Credential checks still run on the raw record internally, so login and remember-me behave exactly as before — but sharing `auth.user` into Inertia props no longer leaks `passwordHash` to the browser. Custom user providers can opt in via the new optional `UserProvider.sanitize()`. `guren add auth` now generates the User model with `static hidden = ['passwordHash', 'rememberToken']`.

- f7de890: Final API freeze pass before 1.0, driven by an adversarial pre-release review:

  - **`QueryBuilder.update()` now enforces the fillable allowlist** exactly like `Model.update()` (it previously bypassed mass-assignment protection entirely); `QueryBuilder.forceUpdate()` is the trusted-data escape hatch.
  - **Redis stores are now importable**: `@guren/core/redis` (and `@guren/server/redis`) ship `RedisSessionStore`, `RedisRateLimitStore`, `RedisSlidingWindowRateLimitStore`, `RedisApiTokenStore`, `RedisPasswordResetStore`, `RedisEmailVerificationStore`, and the new `RedisOAuthStateStore`. The default `MemoryOAuthStateStore` is now bounded (10k entries with expiry sweep) to prevent memory-exhaustion DoS.
  - **`PaginationMeta` name collision resolved**: the ORM's pagination meta is now `ModelPaginationMeta`; `PaginationMeta` from `@guren/core` unambiguously refers to the resource/paginator shape.
  - **React is a peer dependency**: `@guren/inertia-client` moves `react`/`react-dom` to peerDependencies, and `@guren/server` makes `@guren/inertia-client` an optional peer — API-only apps no longer pull React transitively.
  - **`@guren/testing/vitest` subpath**: vitest/React helpers move out of the root barrel so `bun:test` users don't need the React test stack; the related peer deps are marked optional.
  - **`Hash` is runtime-safe**: it now points at `DefaultHasher`, which delegates to Bun's scrypt on Bun and the Node implementation elsewhere (Lambda on Node no longer crashes).
  - Smaller freeze items: `ApplicationOptions`/`AuthPluginOptions` exported, unimplemented `Command.callSilent()` removed, `FormRequest` marked `@deprecated`, `MemoryQueueDriver`/`SyncQueueDriver`/`RedisQueueDriver` aliases added, internal ORM plumbing removed from the `@guren/core` allowlist, `nodemailer` bumped to v9 (HIGH advisory), stray `./dist/*` export wildcard removed.
  - **Docs**: broadcasting client flow rewritten around the `connected` handshake and `clientId` subscription (the previous example authorized but never subscribed), array-style query params documented, rc → 1.0.0 migration notes added, MySQL support matrix corrected, rate-limiting/serverless guides point at the shipped Redis stores.

- 4011200: Second round of real-app (Kadai) fixes:

  - **@guren/cli codegen: inherited page props are no longer dropped.** `interface Props extends PaginatedPageProps<T> { ... }` now extracts as an intersection of the heritage clauses and the body. Previously only the body was captured — an empty-bodied extends silently degraded the page contract to `{}` (no type checking at all), and adding any own member made the inherited members vanish from the contract, rejecting valid controller props.
  - **@guren/testing: `TestApp.withCsrf()`** primes CSRF like a real browser — GETs a page, captures the session and XSRF-TOKEN cookies, and sends them (plus `X-XSRF-TOKEN`) on subsequent requests, so mutating endpoints are finally testable against apps with CSRF enabled.
  - **@guren/orm: `GUREN_QUIET_DUPLICATE_ORM=1`** silences the duplicate-copy warning for environments where two copies coexist by design (e.g. monorepo dev with src + dist).

- d8c572a: Fix the project created with the `create-guren-app` command so it can start successfully.
- 8ee89bb: Quality hardening: database-matrix runtime gates, upgrade-path protection, and add-on runtime smokes:

  - **PostgreSQL golden-path gate**: the scaffold→auth→CRUD runtime smoke now also runs against PostgreSQL in CI and the release workflow (dedicated `guren_smoke` database locally so developer data is never touched), verifying dialect-aware scaffolds, `resetDatabase()`, and `migrationStatus()` on pg for every release.
  - **`guren upgrade` works for the rc channel**: previously only `--canary` was supported, leaving rc users with no tool-assisted upgrade. `guren upgrade` now aligns every `@guren/*` package to a resolved dist-tag version (default `rc`, override with `--tag`), and warns when nested duplicate `@guren` copies survive in node_modules with the exact dedupe command.
  - **Duplicate-copy runtime guard**: loading two copies of `@guren/orm` (mixed versions) now prints a loud diagnostic explaining why database access fails and how to fix it, instead of failing silently with "database has not been configured".
  - **`Mail#build()` runs automatically**: scaffolded mailables previously threw "Email must have a subject" because `send()`/`queue()` never invoked `build()` — every user following the `add mail` scaffold hit this. Found by the new add-on runtime smoke, which now dispatches the scaffolded queue job and sends the scaffolded mailable on every release.

- 3add058: Fixed registerDevAssets to resolve the bundled Inertia client via @guren/inertia-client/app, rebuilt @guren/server, and confirmed the scaffolded app now loads without blank-screen 404s.
- 7f52ba4: Add open-source metadata, licensing, and community docs to prepare the packages for an initial public release.
- bba40d6: Runtime release gate, unified drizzle-kit migrations, and richer relations:

  - **Golden-path runtime smoke**: the release workflow now boots a scaffolded app and drives login, CRUD, CSRF, and auth rejection over HTTP before publishing — the class of published-artifact-only breakage fixed in rc.20 can no longer ship.
  - **Migrations unified on drizzle-kit**: `createSqliteDatabase`/`createPostgresDatabase`/`createMySqlDatabase` now expose `resetDatabase()` and `migrationStatus()`, making `guren db:reset`, `db:fresh`, and `db:status` work out of the box (all three previously failed on scaffolded apps). `db:rollback` now explains that drizzle-kit migrations are forward-only and points to `db:reset` or a compensating forward migration; the dead flat-SQL rollback tracker was removed.
  - **Relations**: nested eager loading with dot notation (`User.with('posts.comments')` — previously documented but not implemented) and `withCount()` (`users[0].postsCount`) for hasMany/hasOne/belongsTo/morphMany. Relation declarations no longer need `typeof` guards or `as any` casts; the testing mocks now include relation registrars so model modules load cleanly under Vitest.
  - Templates export `resetDatabase`/`migrationStatus` from config/database.ts and ship `db:reset`/`db:status` scripts; relationship docs updated (EN/JA) with the clean declaration pattern and `withCount`.

- a835522: Secure-by-default hardening and AI-agent tooling:

  - `guren audit` command: validates auth/validation coverage on mutating routes, detects raw SQL, secrets, and mass assignment risks
  - `make:feature` now scaffolds auth checks by default (`--public` to opt out) and supports `--policy`
  - Authorization gate wiring, hardened auth/storage/mail/error rendering
  - Inertia asset version mismatch handling
  - drizzle-orm / drizzle-kit upgraded to 1.0.0-rc.1
  - Migration tracker SQL escaping fix and dependency vulnerability patches

- 42c6053: Make SSE broadcasting actually reachable from clients:

  - **The SSE stream announces the connection** with a `connected` event carrying the `clientId` and any already-subscribed channels. Previously clients had no way to learn their id, and no HTTP path ever subscribed a client to a channel — SSE connections received pings but never a single broadcast event.
  - **`?channels=a,b` query subscriptions** on the SSE endpoint: requested channels are authorized against the connecting user (`sseMiddleware({ getUser })`) and subscribed before the stream starts, so a bare `EventSource` works for public channels.
  - **`POST /broadcasting/auth` subscribes as well as authorizes** when the payload includes the `clientId`, returning `{ authorized, subscribed }` per channel.
  - **Unregistered `private-`/`presence-` channels now default to deny** instead of public access — a missing channel registration no longer silently exposes a private channel.

- 11e876c: first release

## 1.0.0-rc.30

### Patch Changes

- f7de890: Final API freeze pass before 1.0, driven by an adversarial pre-release review:

  - **`QueryBuilder.update()` now enforces the fillable allowlist** exactly like `Model.update()` (it previously bypassed mass-assignment protection entirely); `QueryBuilder.forceUpdate()` is the trusted-data escape hatch.
  - **Redis stores are now importable**: `@guren/core/redis` (and `@guren/server/redis`) ship `RedisSessionStore`, `RedisRateLimitStore`, `RedisSlidingWindowRateLimitStore`, `RedisApiTokenStore`, `RedisPasswordResetStore`, `RedisEmailVerificationStore`, and the new `RedisOAuthStateStore`. The default `MemoryOAuthStateStore` is now bounded (10k entries with expiry sweep) to prevent memory-exhaustion DoS.
  - **`PaginationMeta` name collision resolved**: the ORM's pagination meta is now `ModelPaginationMeta`; `PaginationMeta` from `@guren/core` unambiguously refers to the resource/paginator shape.
  - **React is a peer dependency**: `@guren/inertia-client` moves `react`/`react-dom` to peerDependencies, and `@guren/server` makes `@guren/inertia-client` an optional peer — API-only apps no longer pull React transitively.
  - **`@guren/testing/vitest` subpath**: vitest/React helpers move out of the root barrel so `bun:test` users don't need the React test stack; the related peer deps are marked optional.
  - **`Hash` is runtime-safe**: it now points at `DefaultHasher`, which delegates to Bun's scrypt on Bun and the Node implementation elsewhere (Lambda on Node no longer crashes).
  - Smaller freeze items: `ApplicationOptions`/`AuthPluginOptions` exported, unimplemented `Command.callSilent()` removed, `FormRequest` marked `@deprecated`, `MemoryQueueDriver`/`SyncQueueDriver`/`RedisQueueDriver` aliases added, internal ORM plumbing removed from the `@guren/core` allowlist, `nodemailer` bumped to v9 (HIGH advisory), stray `./dist/*` export wildcard removed.
  - **Docs**: broadcasting client flow rewritten around the `connected` handshake and `clientId` subscription (the previous example authorized but never subscribed), array-style query params documented, rc → 1.0.0 migration notes added, MySQL support matrix corrected, rate-limiting/serverless guides point at the shipped Redis stores.

## 1.0.0-rc.29

### Patch Changes

- a1fc6ec: Two security defaults locked in ahead of 1.0:

  - **Strict mass assignment.** When a model defines `fillable`, `create()`/`update()` now throw a `MassAssignmentException` naming any field outside the allowlist instead of silently discarding it (silent drops surfaced as NOT NULL violations far from the cause, and masked injection attempts). Use the new `forceCreate()` / `forceUpdate()` for trusted server-side data, or set `static strictFillable = false` per model to restore the old behavior. The `guarded` path is unchanged.
  - **`auth.user()` never exposes credentials.** The session guard sanitizes user records before caching or returning them: the password column, remember-token column, and the model's `static hidden` fields are stripped. Credential checks still run on the raw record internally, so login and remember-me behave exactly as before — but sharing `auth.user` into Inertia props no longer leaks `passwordHash` to the browser. Custom user providers can opt in via the new optional `UserProvider.sanitize()`. `guren add auth` now generates the User model with `static hidden = ['passwordHash', 'rememberToken']`.

## 1.0.0-rc.28

### Patch Changes

- c10691c: Three bug fixes ahead of 1.0:

  - **Nested eager loading now works at any depth** (#15). `User.with('posts.comments.author')` previously loaded two levels and silently left deeper relations unloaded when going through the query builder. `QueryBuilder` now delegates the full dotted path to `Model.loadRelationInto`, which recurses correctly.
  - **Auth context is available to middleware registered before `boot()`** (#13). The fallback auth context (apps without `options.auth`) is attached in the `Application` constructor, and the context resolves its session lazily — so `app.use(requireAuthenticated())` before `boot()` responds 401 instead of throwing, regardless of session middleware ordering.
  - **Route contracts accept array-style query strings** (#12). `?tag=a&tag=b` now reaches query schemas as `{ tag: ['a', 'b'] }` (single occurrences stay plain strings), matching the controller-side `validateQuery` behavior. Schemas that expect a plain string for a key clients may repeat should switch to `z.array(...)` or accept both.
  - **`guren add oauth` now generates code that compiles.** The scaffolded controller named its action `redirect`, shadowing the base `Controller.redirect()` helper (infinite recursion) and failing to typecheck; the route-param validator also rejected `string | undefined`. The action is now `redirectToProvider` and the validator handles missing params.

## 1.0.0-rc.27

### Patch Changes

- d3a0d2c: DX fixes from the i18n dogfooding lap:

  - **Middleware `c.header()` now reaches controller responses.** Handlers and controllers return raw `Response` objects, which bypassed Hono's response construction — headers staged via `c.header()` in upstream middleware (e.g. a locale cookie) were silently dropped. Route responses are now rebuilt through `c.newResponse()`, merging prepared headers (`Set-Cookie` appended, the handler's own headers winning otherwise).
  - **`TestApp.withHeaders()` / `withHeader()`**: send custom request headers on every request (Accept-Language, bearer tokens, …). Like `actingAs()` and `json()`, they return a new `TestApp` and compose freely.
  - **`shareInertiaProps()`** merges shared props over previously registered resolvers, so multiple providers can each contribute (auth, i18n, flash, …) without clobbering one another. `getInertiaSharedPropsResolver()` is now exported for manual composition.
  - **Docs**: global middleware must be attached in a provider's `register()` — routes mount before `boot()`, so `app.use()` from `boot()` never applies. Documented in the architecture guide (en/ja).

## 1.0.0-rc.26

### Patch Changes

- afe4bfd: Two fixes surfaced by dogfooding i18n in a real app:

  - **CSRF cookie refresh no longer wipes other cookies.** `setXsrfCookie` replaced the `Set-Cookie` header on the finalized response, silently dropping any cookie appended by inner middleware or handlers (e.g. a `locale` cookie). It now appends.
  - **`I18nConfig` accepts a `loader` option** as the i18n guide documents. Previously only `path` existed, so `MemoryLoader` (or any custom `TranslationLoader`) could not be injected into `createI18n` / `new I18nManager()`. `loader` takes precedence over `path`.

- 7fbf1de: Accept Hono middleware as a terminal route handler:

  - **`RouteHandler` now includes `(c, next)` signatures**, so any Hono `MiddlewareHandler` — including `broadcast.sseMiddleware()` and `broadcast.authMiddleware()` — can be passed directly to `router.get()` / `router.post()` as the docs show, without wrapper closures or `as Promise<Response>` casts.
  - **Responses set via `c.res` are honored**: a middleware mounted as a handler that finalizes the response through `next()` or `c.res =` no longer gets clobbered by a synthesized `204 No Content`. Plain handlers returning `undefined` still produce `204`.

## 1.0.0-rc.25

### Patch Changes

- 42c6053: Make SSE broadcasting actually reachable from clients:

  - **The SSE stream announces the connection** with a `connected` event carrying the `clientId` and any already-subscribed channels. Previously clients had no way to learn their id, and no HTTP path ever subscribed a client to a channel — SSE connections received pings but never a single broadcast event.
  - **`?channels=a,b` query subscriptions** on the SSE endpoint: requested channels are authorized against the connecting user (`sseMiddleware({ getUser })`) and subscribed before the stream starts, so a bare `EventSource` works for public channels.
  - **`POST /broadcasting/auth` subscribes as well as authorizes** when the payload includes the `clientId`, returning `{ authorized, subscribed }` per channel.
  - **Unregistered `private-`/`presence-` channels now default to deny** instead of public access — a missing channel registration no longer silently exposes a private channel.

## 1.0.0-rc.24

### Patch Changes

- 379d57e: First-class file uploads:

  - **`this.file(name)` / `this.files(name)` controller helpers** — read uploaded files from multipart requests (null/empty-safe, composes with other body reads via Hono's cached parseBody). Previously controllers had to call `this.request.parseBody()` and duck-type the result.
  - **`TestApp` accepts `FormData` bodies** — `csrf.post('/tasks/1/attachments', formData)` sends real multipart requests, so upload endpoints are finally testable.

## 1.0.0-rc.23

### Patch Changes

- 4011200: Second round of real-app (Kadai) fixes:

  - **@guren/cli codegen: inherited page props are no longer dropped.** `interface Props extends PaginatedPageProps<T> { ... }` now extracts as an intersection of the heritage clauses and the body. Previously only the body was captured — an empty-bodied extends silently degraded the page contract to `{}` (no type checking at all), and adding any own member made the inherited members vanish from the contract, rejecting valid controller props.
  - **@guren/testing: `TestApp.withCsrf()`** primes CSRF like a real browser — GETs a page, captures the session and XSRF-TOKEN cookies, and sends them (plus `X-XSRF-TOKEN`) on subsequent requests, so mutating endpoints are finally testable against apps with CSRF enabled.
  - **@guren/orm: `GUREN_QUIET_DUPLICATE_ORM=1`** silences the duplicate-copy warning for environments where two copies coexist by design (e.g. monorepo dev with src + dist).

## 1.0.0-rc.22

### Patch Changes

- 57f6f35: Fixes and features from building a real app (Kadai) on the published packages:

  - **@guren/server: entry bundles now share chunks** (tsup `splitting: true`). Each entry point previously bundled its own copy of module-level state, so `registerJob()` via the root entry and `Worker` via `./queue` used different job registries — jobs failed with "Job class not found". The same duplication affected the mail manager and queue driver globals.
  - **@guren/server: new `SyncDriver` (queue) and `LogTransport` (mail)** — the template `.env` defaults (`QUEUE_CONNECTION=sync`, `MAIL_MAILER=log`) previously named drivers that did not exist. Sync dispatch executes jobs inline with no worker process; the log transport writes full messages to server output. The `add queue` / `add mail` blueprints now honor these env vars and default to sync/log.
  - **@guren/orm: multi-relation type fix** — `findWith(id, ['a', 'b'])` and `with(['a', 'b'])` typed their results as a union of single-relation picks instead of an intersection, making relation properties inaccessible.
  - **@guren/orm: `QueryBuilder.paginate()` accepts an options object** (`{ page, perPage }`) in addition to positional arguments, matching `Model.paginate()`.

## 1.0.0-rc.21

### Patch Changes

- 8ee89bb: Quality hardening: database-matrix runtime gates, upgrade-path protection, and add-on runtime smokes:

  - **PostgreSQL golden-path gate**: the scaffold→auth→CRUD runtime smoke now also runs against PostgreSQL in CI and the release workflow (dedicated `guren_smoke` database locally so developer data is never touched), verifying dialect-aware scaffolds, `resetDatabase()`, and `migrationStatus()` on pg for every release.
  - **`guren upgrade` works for the rc channel**: previously only `--canary` was supported, leaving rc users with no tool-assisted upgrade. `guren upgrade` now aligns every `@guren/*` package to a resolved dist-tag version (default `rc`, override with `--tag`), and warns when nested duplicate `@guren` copies survive in node_modules with the exact dedupe command.
  - **Duplicate-copy runtime guard**: loading two copies of `@guren/orm` (mixed versions) now prints a loud diagnostic explaining why database access fails and how to fix it, instead of failing silently with "database has not been configured".
  - **`Mail#build()` runs automatically**: scaffolded mailables previously threw "Email must have a subject" because `send()`/`queue()` never invoked `build()` — every user following the `add mail` scaffold hit this. Found by the new add-on runtime smoke, which now dispatches the scaffolded queue job and sends the scaffolded mailable on every release.

## 1.0.0-rc.20

### Patch Changes

- bba40d6: Runtime release gate, unified drizzle-kit migrations, and richer relations:

  - **Golden-path runtime smoke**: the release workflow now boots a scaffolded app and drives login, CRUD, CSRF, and auth rejection over HTTP before publishing — the class of published-artifact-only breakage fixed in rc.20 can no longer ship.
  - **Migrations unified on drizzle-kit**: `createSqliteDatabase`/`createPostgresDatabase`/`createMySqlDatabase` now expose `resetDatabase()` and `migrationStatus()`, making `guren db:reset`, `db:fresh`, and `db:status` work out of the box (all three previously failed on scaffolded apps). `db:rollback` now explains that drizzle-kit migrations are forward-only and points to `db:reset` or a compensating forward migration; the dead flat-SQL rollback tracker was removed.
  - **Relations**: nested eager loading with dot notation (`User.with('posts.comments')` — previously documented but not implemented) and `withCount()` (`users[0].postsCount`) for hasMany/hasOne/belongsTo/morphMany. Relation declarations no longer need `typeof` guards or `as any` casts; the testing mocks now include relation registrars so model modules load cleanly under Vitest.
  - Templates export `resetDatabase`/`migrationStatus` from config/database.ts and ship `db:reset`/`db:status` scripts; relationship docs updated (EN/JA) with the clean declaration pattern and `withCount`.

## 1.0.0-rc.19

### Patch Changes

- 83ca2c2: Fix critical scaffold-to-runtime breakages found by dogfooding the published packages:

  - **@guren/server**: stop bundling `@guren/orm` (now a real dependency). The bundled copy created a second `Model`/`DrizzleAdapter` instance, so `configureOrm()` never reached `AuthenticatableModel` and every auth query failed with "database has not been configured" in published apps.
  - **@guren/cli `add auth`**: schema updates and the users migration now respect the app's database dialect (sqlite/postgres/mysql) instead of always emitting Postgres SQL; the migration is generated via drizzle-kit instead of a loose `.sql` file that `db:migrate` never executed; `createApp()` is patched with `auth: {}` so sessions and CSRF actually mount.
  - **@guren/cli `add resource`**: honors `--fields` (previously silently ignored) and adds `--public`; delegates file generation to the `make:feature` templates; registers the route group with typed body contracts — the previous insertion regex never matched the starter template, so routes were silently never registered.
  - **@guren/cli `codegen`**: generates route/data/channel/API-client artifacts by default (previously skipped silently unless `--routes` was passed, leaving `routes.gen.ts` empty).
  - **@guren/orm**: warn when the migrations folder contains loose `.sql` files that the drizzle migrator will not execute; export `jsonb` from `@guren/orm/drizzle`.
  - **@guren/inertia-client**: add missing `./typed-forms` and `./components` export map entries (imports failed to resolve in published apps).
  - **create-guren-app**: `--auth` now runs after dependency installation using the app-local CLI and reports failures honestly (previously it always failed silently when run via bunx, yet printed a success message).
  - Docs: quick start now pins `create-guren-app@rc` (npm `latest` still points at the old 0.2.0 alpha) and reflects the SQLite default.

## 1.0.0-rc.18

### Patch Changes

- Secure-by-default hardening and AI-agent tooling:

  - `guren audit` command: validates auth/validation coverage on mutating routes, detects raw SQL, secrets, and mass assignment risks
  - `make:feature` now scaffolds auth checks by default (`--public` to opt out) and supports `--policy`
  - Authorization gate wiring, hardened auth/storage/mail/error rendering
  - Inertia asset version mismatch handling
  - drizzle-orm / drizzle-kit upgraded to 1.0.0-rc.1
  - Migration tracker SQL escaping fix and dependency vulnerability patches

## 1.0.0-rc.17

### Patch Changes

- fix(cli,create-app): fix `add resource` generating pgTable in SQLite projects

## 1.0.0-rc.16

### Patch Changes

- feat(cli): add @guren/plugin-vercel and remove legacy deploy vercel target
  fix(create-app,orm,cli): fix blog blueprint SQLite support and DX issues
  fix(create-app): comment out VITE_DEV_SERVER_URL in template .env

## 1.0.0-rc.15

### Patch Changes

- fix(create-app): bundle consola and citty for bunx Node.js compatibility

## 1.0.0-rc.14

### Patch Changes

- fix(create-app): remove @guren/cli dependency for bunx compatibility

## 1.0.0-rc.13

### Patch Changes

- fix(create-app): add postgres and mysql2 deps for bunx compatibility

## 1.0.0-rc.12

### Patch Changes

- feat(create-app): add database selection, auto-install, and template version fixes
- Updated dependencies
  - @guren/cli@1.0.0-rc.12

## 1.0.0-rc.11

### Patch Changes

- fix(ci): upgrade to Node 24 for npm OIDC trusted publishing
- Updated dependencies
  - @guren/cli@1.0.0-rc.11

## 1.0.0-rc.10

### Patch Changes

- Align all packages to rc.10.
- Updated dependencies
  - @guren/cli@1.0.0-rc.10

## 1.0.0-rc.9

### Patch Changes

- Align all packages to rc.9.
- Updated dependencies
  - @guren/cli@1.0.0-rc.9

## 1.0.0-rc.8

### Major Changes

- v1.0 Release Candidate

  New subsystems: OAuth, MySQL adapter, typed broadcasting, OpenAPI generation,
  production error pages, request ID/logging middleware, plugin test harness,
  API-only and worker starter kits.

  DX: Golden path standardization, doctor autofixes, CLI consistency,
  upgrade productization, security defaults.

  Quality: Playwright E2E, CI matrix, nightly canary, benchmarks,
  smoke tests for all starter kits.

  Docs: Task-completion guides (en/ja), plugin authoring guide,
  deployment recipes (Docker, Fly.io, VPS, serverless).

  Governance: API stability tiers, deprecation policy, SemVer guidance,
  RFC process, release cadence, issue triage SLAs.

### Patch Changes

- Updated dependencies
  - @guren/cli@1.0.0-rc.8

## 0.2.0-alpha.7

### Patch Changes

- Fix the project created with the `create-guren-app` command so it can start successfully.

## 0.2.0-alpha.6

### Minor Changes

- Added SSR support, ORM relationships, pagination, and authentication enhancements.

## 0.1.1-alpha.5

### Patch Changes

- Ensure dev asset server resolves and serves Inertia client chunks so the scaffold works in dev.

## 0.1.1-alpha.4

### Patch Changes

- Fixed registerDevAssets to resolve the bundled Inertia client via @guren/inertia-client/app, rebuilt @guren/server, and confirmed the scaffolded app now loads without blank-screen 404s.

## 0.1.1-alpha.3

### Patch Changes

- The release build runs build:create-app so the CLI binary is bundled.

## 0.1.1-alpha.2

### Patch Changes

- Updated the scaffolded app template so new projects pull in the freshly published prerelease.

## 0.1.1-alpha.1

### Patch Changes

- Pinned dependencies to specific versions for consistency across packages

## 0.1.1-alpha.0

### Patch Changes

- 7f52ba4: Add open-source metadata, licensing, and community docs to prepare the packages for an initial public release.
- first release
