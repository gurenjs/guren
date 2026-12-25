---
'@guren/cli': minor
---

`guren check` accepts the document `status` values a project lists in `config/docs.ts`, beside `draft`, `stable` and `deprecated`:

```ts
export default { statuses: ['accepted', 'approved', 'implementing'] }
```

It is for a project whose other documentation tool writes its own values into the same frontmatter. Each such document used to warn, which failed `guren gate`. A value the file does not list still warns, and so does a file that does not load or has another key. A document of `type: lesson` takes the three standard values only, since its rule reaches an agent only at `stable`.

`change:lane` reads a change to `config/docs.ts` as a `gate-input`, so a person reads it. The generated block of `REVIEW.md` lists it, so an app that has a `REVIEW.md` runs `guren change:policy` once after updating.
