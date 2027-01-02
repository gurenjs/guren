---
paths:
  - "packages/cli/src/audit.ts"
  - "packages/cli/src/authorization-audit.ts"
  - "packages/cli/src/csrf-exemption-audit.ts"
  - "packages/cli/src/oxlint/nullish-env-default.js"
  - "packages/cli/src/oxlint/await-async-assertion.js"
  - "packages/cli/src/audit-*.ts"
  - "packages/cli/src/data-exposure-audit.ts"
  - "packages/cli/src/column-consumers.ts"
  - "packages/cli/src/oxlint/**"
  - "packages/cli/tests/audit*.test.ts"
  - "packages/cli/tests/data-exposure-audit.test.ts"
  - "packages/cli/tests/oxlint-*.test.ts"
---

# guren audit and the shipped lint rules

## Commands

- `bunx guren audit`: Security audit: validation/auth on mutating routes, raw SQL, secrets (the text files of every published MCP skill included, RFC 0042 §1.6), mass assignment, CSRF exemptions (app source, plus a scan of installed Guren-facing packages — the only surface that sees a plugin's); agent-exposed routes (RFC 0016) get the stricter treatment — an unverifiable body-validation warn becomes a fail, and destructiveHint: false on an action that deletes, updates, or force-writes warns; in-process agents' local tools (RFC 0029 §2.4) are listed under their own heading (`aiLocalTools` in JSON), with a warn when a tool's `execute` writes through a Model whose table an `.agent()` route also uses; `exposure-sensitive-column:<Model>.<column>:<file>:<where>` (RFC 0039 §7) warns when a sensitive or `hidden` column reaches `this.inertia()` props, `this.json()` or a Resource's `toArray()`, read by `column-consumers.ts` (`sinks: true`) and judged in `data-exposure-audit.ts`, with values it cannot follow listed under `dataExposure.unread`
- `bunx guren audit --json`: Audit results as JSON (exits non-zero on failures)

## Files

- `packages/cli/src/audit.ts`: AI agent: security audit (validation, auth, raw SQL, secrets). The route-level rules read the introspected app (RFC 0026 §5) when `guren audit` introspects (by default, unless `--no-introspect` or `--routes`, and only once the routes file registers a mutating or body-carrying route; `runAudit()` only with `introspect`, `true` or the run `guren gate` shares with its check stage): `manifestAuthVerdict()` judges the resolved `middleware[]`, where an authorization-only chain stays a warning (a guest reaches the gate with a `null` user) and a name nothing registers is a warning judged ahead of any guard (never passed), naming what introspection skipped that could register it (`skippedRegistrars()`). A failed introspection is one `introspection-unavailable` warning and a provider that threw sends the rules back to the routes file, whose path (`authMiddlewareVerdict()`, name-keyed bodies, every collision) is kept whole. Raw SQL, secrets, mass assignment and CSRF exemptions stay source scans
- `packages/cli/src/authorization-audit.ts`: `guren audit`'s policy rule: a mutating controller route, or a GET route to an `edit` action (a record's edit form, which fails on a literal check of a read ability only, such as `view`), whose action body names (beyond loading a record it only reads fields of) a model with an `app/Policies/<Model>Policy.ts` (the name `make:policy` writes, never the `gate.policy()` binding) must show `this.authorize()`/`this.can()`, a gate asked by hand, the policy class, or an `authorization` middleware capability on the chain (`AuditedRoute.chainAuthorizes`, from the manifest or the routes file); an unread body is a warn, never a pass. Model and policy are paired within one app root, as `make:adr` and `plan` pair them. Advisory throughout, content-activated on the first policy; a `// guren-audit-ignore` in a comment above the action (`ControllerMethodInfo.leadingComments`) reports the finding `ignored` rather than dropping it. The model reference is import-aware (an alias, a default or a namespace import of the model file) and falls back to the bare name. Also the one place `GUEST_PATH_PATTERN` lives, which the authentication rule in `audit.ts` shares
- `packages/cli/src/csrf-exemption-audit.ts`: AI agent: who exempts a path from CSRF verification. `declareCookielessAuthPath()` is public on `Application`, so an installed package can call it from `node_modules`, where the source scan never looks. Introspection (RFC 0026) registers the app without booting it, and its manifest carries no exemption list (Decision 4), so this reads the JS each Guren-facing dependency ships. It names packages, never paths: the path is an argument computed at boot. A package it cannot read is `partial` coverage and its own warning — reporting "no exemptions" for a directory that would not open is the one answer worse than none (part of `guren audit`)
- `packages/cli/src/oxlint/nullish-env-default.js`: The lint rule for `process.env.FOO ?? 'default'`, which falls back only on `undefined` and so keeps a blank `FOO=` as `''` — a store, disk, host or port named `''`, or `Number('')` = 0. Reports a non-empty literal fallback only: `?? ''` is identical under either operator, and a non-literal fallback cannot be judged from syntax. Ships to scaffolded apps through `@guren/cli/oxlint`, because the defect it was written for lived in scaffold output
- `packages/cli/src/oxlint/await-async-assertion.js`: The lint rule for a bare `expect(...).rejects` / `.resolves` statement, an assertion that can never fail its test. `typescript/no-floating-promises` cannot see it on a `bun:test` file (bun-types declares the chain as returning `void`) and oxlint's jest plugin does not recognise `expect` imported from `bun:test`, so this syntactic, import-agnostic rule closes the gap. `.oxlintrc.json` wires it; the header has the details
