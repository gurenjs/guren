---
paths:
  - "packages/cli/src/make-feature.ts"
  - "packages/cli/src/scaffold-templates.ts"
  - "packages/cli/src/make-module.ts"
  - "packages/cli/src/make-*.ts"
  - "packages/cli/src/add-ui.ts"
  - "packages/cli/templates/scaffold/**"
  - "packages/cli/tests/make-*.test.ts"
  - "packages/cli/tests/scaffold-*.test.ts"
---

# make:* and scaffold templates

## Commands

- `bunx guren make:feature Post --fields "title:string,body:text,published:boolean"`: CRUD scaffold (store/update require auth by default); with config/navigation.ts, adds the index page's entry through `appendNavigationEntry()` (`can: ['viewAny', Post]` with --policy, only once db/schema.ts exports the table the model imports; none for --prototype or for --module with --policy; a refusal is a warning after the files are written), and frames the four pages in `resources/js/components/Layout.tsx` when its default export function's props are `children`, an optional boolean `wide` and nothing else required (`featurePageFrame()`), the index page `wide`
- `bunx guren make:feature Post --fields "title:string,body:text" --test`: With a controller test (tests/controllers/PostController.test.ts)
- `bunx guren make:feature Post --fields "title:string" --factory`: Also generate a model factory in db/factories
- `bunx guren make:feature Post --fields "title:string" --public`: Skip auth checks in mutating actions
- `bunx guren make:feature Post --fields "title:string" --policy`: Also generate a policy and enforce it in store/update
- `bunx guren make:feature Post --fields "title:string" --attach "cover:one,images:many"`: Attachable model + attach-aware store/destroy (requires `guren add attachments` first; RFC 0013 Part 4)
- `bunx guren make:policy Post`: Authorization policy scaffold (app/Policies)
- `bunx guren make:validator Post --fields "title:string,body:text"`: Zod schemas (route params, list query, payload) in app/Http/Validators
- `bunx guren make:module Billing`: Scaffold modules/billing/{index.ts,routes.ts,db/schema.ts}, wire into src/app.ts
- `bunx guren make:controller Invoice --module billing`: Most make:* commands accept --module to scaffold inside a module instead of the project root
- `bunx guren add ui`: Copy the token-styled components (Button, Label, Input, Textarea, Select, Checkbox, Field, Card, LinkCard, Alert, Pagination) into resources/js/components/ui/ (RFC 0036); names narrow it, --diff prints a copy against the template, --force replaces it; the guren-ui-components doctor check and guren upgrade keep unedited copies current

## Files

- `packages/cli/src/make-feature.ts`: AI agent: CRUD feature scaffolding
- `packages/cli/src/scaffold-templates.ts`: Loader for static scaffold templates shipped as real sources under `packages/cli/templates/scaffold/` (typechecked by `typecheck:templates`); flag-dependent output stays in `build*Template()` functions, and `tests/scaffold-output.test.ts` parse-gates both
- `packages/cli/src/make-module.ts`: AI agent: application module scaffolding (`make:module`, see RFC 0002)
