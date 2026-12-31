---
paths:
  - "resources/js/**"
  - "resources/css/**"
---

# UI: Guren UI tokens

Pages style with the Guren UI design tokens: the `--g-*` custom properties in
`resources/css/guren.css`, whose `@theme inline` block maps them onto Tailwind
as `g-` utilities (`bg-g-page`, `text-g-accent-text`, `border-g-line`,
`rounded-g-card`, `shadow-g-card`); `resources/css/app.css` imports it. Every
color, radius and shadow on a page comes from them. An app with no `guren.css`
gets one from the first `bunx guren make:feature` or `make:auth`, which also
adds the import when `resources/css/app.css` exists.

## The tokens

| Role | Tokens (`--g-…`) | Use |
|------|------------------|-----|
| Surfaces | `page`, `panel`, `raised`, `field`, `ink`, `line`, `line-strong` | `bg-g-page` on the page shell, `bg-g-panel` on cards, `bg-g-field` inside inputs, `bg-g-raised` on hover and on the current item; `border-g-line` separates, `border-g-line-strong` edges what can be pressed or typed in; `ink` is a code or terminal surface, dark in both schemes |
| Text | `heading`, `text`, `text-2`, `muted` | headings, body, secondary text, placeholders and hints |
| On ink | `on-ink`, `on-ink-muted` | text printed on `bg-g-ink` |
| Accent | `accent`, `accent-down`, `accent-text`, `accent-tint`, `on-accent`, `focus` | `bg-g-accent` (hover `bg-g-accent-down`) with `text-g-on-accent` fills the primary action; `text-g-accent-text` is links and accent text, never `text-g-accent` (crimson fails contrast on the dark ground); `outline-g-focus` is the focus ring |
| Signals | `ok`, `warn`, `danger`, each with `-chip` and `-tint` | the plain token is text (`text-g-danger` for a field error), `-chip` is a border, dot or badge fill, `-tint` is a wash behind it |
| Destructive outline | `danger-line` | `border-g-danger-line` on a destructive button |
| Geometry | `r-ctl`, `r-card`, `shadow-card`, `shadow-btn`, `shadow-float` | `rounded-g-ctl` on controls, `rounded-g-card` on cards, `shadow-g-btn` on the primary button, `shadow-g-float` on dialogs and popovers; `shadow-g-card` is transparent until the app sets `--g-shadow-card` |
| Type | `font-sans`, `font-mono` | `font-sans` on the page shell, `font-mono` for code and numbers |
| Tick | `tick` | `bg-[image:var(--g-tick)]` on a thin bar marking the current place, once per screen |

Each color token is mapped as `--color-g-<name>`, so it works with every
Tailwind color prefix (`bg-`, `text-`, `border-`, `outline-`, `accent-`), under
any variant (`placeholder:text-g-muted`).

## The red budget

- `bg-g-accent` fills **one element per screen**: the primary action (a form's
  submit, an index page's "New post"). Every other action is a secondary
  button or a text link.
- A destructive action is an **outline with an explicit verb** ("Delete",
  "Remove member", never "OK" or "Yes"): no red fill on the page where it sits.
- The red fill moves to the destructive action only **inside a confirm step**
  (the dialog or page that asks "Delete this post?"), where it is that step's
  one fill and the cancel beside it is secondary.
- An action repeated on every row, the current page number and the current nav
  item are neutral (`text-g-text-2`, `bg-g-raised`), never crimson.

## Dark mode

`guren.css` redefines the tokens under `@media (prefers-color-scheme: dark)`,
so a page written in tokens is right in both schemes with nothing else to do.
Never write a raw palette color (`text-gray-500`, `bg-red-600`, `bg-white`),
an arbitrary color (`text-[#333]`, `bg-[rgb(…)]`), an inline `style` color, or a
`dark:` pair (`bg-white dark:bg-slate-900`): each hard-codes values the tokens
already switch, and drifts from the theme the moment `guren.css` changes. A
color no token covers is a new token in `resources/css/app.css`, after the
`guren.css` import and under the app's own prefix (`--app-…`, so a later
`guren.css` cannot collide with it): its light value in `:root`, its dark value
in the same media query, and a `--color-app-…` line in an `@theme inline` block
of its own in `app.css`.

## The shared class strings

The scaffolded pages (`make:feature`, `make:auth`) and the components they
import use these strings. Reuse them for the same element rather than writing
a new input or button style:

| Element | Classes |
|---------|---------|
| Page shell | `min-h-screen bg-g-page font-sans text-g-text` |
| Field label | `block text-sm font-bold text-g-heading` |
| Text input, textarea, select | `w-full rounded-g-ctl border border-g-line-strong bg-g-field px-3 py-2 text-g-text transition sm:text-sm outline-none placeholder:text-g-muted focus:outline-solid focus:outline-2 focus:-outline-offset-1 focus:outline-g-focus` (after `mt-1` under its label) |
| Checkbox | `h-4 w-4 rounded accent-g-accent` |
| Field error | `mt-1 text-sm text-g-danger` |
| Primary button | `rounded-g-ctl border border-transparent bg-g-accent px-4 py-2 text-sm font-bold text-g-on-accent shadow-g-btn transition hover:bg-g-accent-down` |
| Full-width submit | the primary button plus `w-full` first and `disabled:cursor-not-allowed disabled:border-g-line disabled:bg-g-raised disabled:text-g-muted disabled:shadow-none` last |
| Secondary button | `rounded-g-ctl border border-g-line-strong bg-g-panel px-4 py-2 text-sm font-bold text-g-text transition hover:border-g-muted` |
| Destructive button | `rounded-g-ctl border border-g-danger-line px-3 py-1 text-sm font-bold text-g-danger transition hover:border-g-danger hover:bg-g-danger-tint` |
| Text link on its own | `text-g-accent-text transition hover:underline` |
| Text link inside a sentence | `text-g-accent-text underline underline-offset-2 transition hover:no-underline` |
| Card | `rounded-g-card border border-g-line bg-g-panel p-4 shadow-g-card` |

A message to the user goes in `Alert`, with `title` for what happened and
`action` for the next step. A card that opens something is a `LinkCard`: its
title is the card's one link, stretched over the card, and a second control goes
in `actions`, beside that link. Never wrap a card in a link.

When a page repeats one of these, lift it into a constant or a component in
the app rather than letting the copies diverge.

A link inside a sentence ("Don't have an account? Sign up") is underlined
before anyone hovers it: its color alone does not set it apart from the words
around it, which axe reports as `link-in-text-block`. A link on a line or in a
row of its own (a nav item, "Back", "Edit") keeps the plain text link style.

A control that sets `outline-none` needs `focus:outline-solid` beside its
`focus:outline-2`: in Tailwind v4 `outline-none` sets the outline style to
`none`, `outline-2` only sets the width, and the focused control shows no ring.
Buttons, checkboxes and links keep the browser's own focus ring, so never give
them `outline-none`.

## The components

`resources/js/components/ui/` holds the components `bunx guren add ui` copies
(`bunx guren add ui Pagination` copies one). The scaffolded pages import them,
and `guren upgrade` refreshes a copy only while it is unedited. Use one before
writing the element by hand:

| Component | Use |
|-----------|-----|
| `Button` | a button: `variant` is `primary`, `secondary`, `danger` or `ghost`, `block` for a form's one submit; `buttonClass()` gives the same classes to an Inertia `<Link>` |
| `Label`, `Input`, `Textarea`, `Select`, `Checkbox` | one form control each, in the shared class strings; `aria-invalid` turns a control to the danger tone |
| `Field` | one form key: its label, control, hint and the server's error, wired by `useField` |
| `Card` | a panel, `as="article"` for one item of a list |
| `LinkCard` | a card that opens something |
| `Alert` | a message to the user, `tone` `ok`, `warn` or `danger` |
| `Pagination` | a paginator's page links: `<Pagination links={pagination.links} />`, which renders nothing for a single page |

## Imports

Pages run in the browser. A file under `resources/js/` never imports a value
from `drizzle-orm`, a database driver, `@guren/orm` or `@guren/core` (an
`import type` is fine): load the data in the controller and pass it as props.
The same holds for the app's own server code: a page takes a Resource's payload
with `import type { PostResourceData } from '@/app/Http/Resources/PostResource'`
and never imports a value from `app/`, `config/`, `db/`, `routes/` or `src/`,
since Vite would bundle that file for the browser. Both are a `guren check`
failure in an app whose `guren.arch.ts` has the default rules.
