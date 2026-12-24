# @guren/plugin-markdown

## 0.4.6

### Patch Changes

- 952de74: Raise the `sanitize-html` floor to `^2.18.2`, the release that fixes GHSA-8g6g-w2rq-xcmc (moderate). An installed app picks the fixed version up on its next `bun update`.

  The plugin's default allowlist has no SVG tags, so rendering with the defaults was not affected. An app that adds SVG animation tags (`animate` or `set`) through the plugin's sanitize options should update: a crafted `attributeName` could still point a link at a `javascript:` URL.

## 0.4.5

### Patch Changes

- 9f7acba: The default sanitizer now filters `class` on `span`, `pre` and `code`, as it already did on `div` and `p`. Raw HTML in untrusted markdown could previously put any class from the app's stylesheet on those tags, a full-viewport `fixed inset-0 z-50` overlay included. They now keep marked's `language-*` and what `createShikiHighlight` emits (`shiki`, `shiki-themes`, the names of shiki's bundled themes and `line`), so shiki output is unchanged. A custom highlighter whose output carries other classes, such as highlight.js's `hljs-*`, or a shiki theme loaded under a name shiki does not bundle, loses those classes until a `sanitize` callback adds them to `allowedClasses`. A callback that replaces `allowedClasses` outright now drops classes on these three tags rather than passing every value.
- Updated dependencies
- Updated dependencies [9f7acba]
  - @guren/core@1.29.0

## 0.4.4

### Patch Changes

- eb7cf21: Heading slugs are deduplicated in linear time. A document with many headings sharing one name no longer makes the slugger rescan every earlier suffix, which let a large Markdown body spend quadratic time in rendering.

## 0.4.3

### Patch Changes

- 0cc7bd2: Heading ids no longer spell out HTML entities. A heading with an apostrophe, an ampersand or quotes now slugs from its text, so `## The audit's policy rule` gets `id="the-audits-policy-rule"` (GitHub's id) rather than `the-audit39s-policy-rule`, and `## Inspection & Audit Commands` gets `inspection-audit-commands` rather than `inspection-amp-audit-commands`. Links written against the old ids need updating.
- Updated dependencies [5949b76]
  - @guren/core@1.26.1

## 0.4.2

### Patch Changes

- efc72cc: Require sanitize-html 2.18.1 or later, which fixes GHSA-x3q4-9hxx-gx8m, GHSA-374f-7chj-9948 and GHSA-cv27-6wvh-8x7j.
- Updated dependencies [970ec32]
- Updated dependencies [c80fffb]
- Updated dependencies [cef5220]
- Updated dependencies [5c6f123]
- Updated dependencies [e4707a1]
- Updated dependencies [fbdf3cd]
  - @guren/core@1.25.0

## 0.4.1

### Patch Changes

- b280d7e: Add an npm `description` and `keywords` to every package. Thirteen of the sixteen packages published with neither, so their npm pages and search results showed no summary. The wording states the runtime story once: develop on Bun, deploy to Bun, AWS Lambda (Node.js), Vercel or Cloudflare Workers.
- Updated dependencies [b280d7e]
  - @guren/core@1.20.1

## 0.4.0

### Minor Changes

- a70976a: `createMarkdownRenderer`'s `highlight` callback now receives the fence's whole
  info string as a third argument, beside the language it already got. A fence
  that carries attributes after the language (` ```ts file=app/Models/Post.ts `)
  can then be rendered differently without parsing the markdown a second time.
  Existing highlighters take two arguments and are unaffected.

## 0.3.0

### Minor Changes

- 3eea236: Add a `rewriteImage` option to `createMarkdownRenderer()`, mirroring `rewriteLink` for image `src` attributes. The two resolve against different roots in practice — a markdown link points at another document, an image at a served asset — so an app that rewrites one usually needs to rewrite the other differently.
- 3b55863: Serve opt-in root public assets with the right content type, and export `escapeHtml`.

  `registerRootPublicAssets` now knows the content types for `.js`, `.mjs`, and `.css`. They stay out of the default extension allowlist, so nothing new is exposed — but an app that opts one in no longer has to restate its type to stop the browser refusing an `application/octet-stream` script or stylesheet.

  `@guren/plugin-markdown` exports `escapeHtml`, which consumers passing `sanitize: false` need for anything they hand back through the `highlight` callback.

### Patch Changes

- Updated dependencies [327b4b5]
- Updated dependencies [1161036]
  - @guren/core@1.12.0

## 0.2.1

### Patch Changes

- 8871c4c: Build with tsdown instead of tsup, and emit declarations with the native TypeScript 7 compiler. The public file layout of every package is unchanged (same `dist/*.js` / `dist/*.d.ts` entry names, shebangs, and `exports`); only the internal chunk names differ. tsup is unmaintained and its declaration bundler needs the JavaScript compiler API that TypeScript 7 no longer ships.
- Updated dependencies [deaa5c0]
- Updated dependencies [8871c4c]
  - @guren/core@1.8.1

## 0.2.0

### Minor Changes

- a70e741: Add an `alertLabels` renderer option overriding the label text per alert type (i18n, or a different vocabulary — several types may share one label). Class names are unaffected, and omitted types keep their default label.
