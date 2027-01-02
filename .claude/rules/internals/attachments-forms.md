---
paths:
  - "packages/cli/src/attachments-check.ts"
  - "packages/cli/src/attachments-types.ts"
  - "packages/cli/src/forms-types.ts"
  - "packages/cli/src/add-attachments.ts"
  - "packages/cli/tests/*attachments*.test.ts"
  - "packages/cli/tests/forms-types.test.ts"
---

# Attachments and generated forms

## Files

- `packages/cli/src/attachments-check.ts`: AI agent: attachments wiring checks — a `configureAttachments()` binding a table the schema does not export, an `Attachable(...)` model in an app with no `configureAttachments()` at all, and the RFC 0015 delivery rules (`delivery` configured with no `registerAttachmentRoutes()` route; `serve: 'redirect'` on a non-presigning driver); all otherwise only fail at runtime (part of `guren check`). Judged from the manifest's engine (`configured`, `table`, `disk`, `disks`, `delivery.mounted` together with the named route's controller) and the storage manager's drivers; a disk's `root` and `Attachable(...)` model detection stay on source. An engine configured only in `boot()` is past what introspection runs, so a call inside a function with no engine in the manifest is judged from its options in source, against the registered routes and storage drivers (`AttachmentsWiring.registered`); only when every call runs whenever its file loads, no source `import()`s it and no `createApp({ boot })` was skipped does `attachments-model:*` fail from the manifest. With no manifest at all the mount and the redirect disks are `attachments-delivery-unverified:*` / `attachments-serve-redirect-unverified:*`, advisory, while the table stays on source, where a missing export (which fails the introspection) is found. Table names follow the session rule (`attributeManifestTable()`): absence is never a fail, and a verdict no config file can carry is keyed on the rule alone, never dropped
- `packages/cli/src/attachments-types.ts`: AI agent: cross-boundary attachment maps (`.guren/attachments.gen.ts` from `Attachable(...)` declarations, RFC 0013)
- `packages/cli/src/forms-types.ts`: `.guren/forms.gen.ts` (RFC 0036 §2.1): one `RouteFormContract` per named POST, PUT, PATCH or DELETE route with an object body schema (a body-bound QUERY route takes no form), from the definitions `api-client.gen.ts` renders, each key read through the shared Zod walker (`io: 'input'`, `.nullable()` folded back, an unrenderable key kept as `unknown` with the `required` `permitsOmission()` gives). Written only when the app depends on `@guren/inertia-client` and its installed copy exports `./forms`; otherwise a stale file is removed and codegen prints the upgrade line. `guren check` renders the expected file in memory and warns on any difference. `FieldContract` is restated from `@guren/inertia-client/forms`, which the CLI cannot import; `tests/forms-types.test.ts` pins the two, and `FieldInput` against the plan view `input` enum
