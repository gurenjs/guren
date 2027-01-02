---
paths:
  - "packages/server/src/http/Application.ts"
  - "packages/server/src/http/request-container.ts"
  - "packages/server/src/http/default-application.ts"
  - "packages/server/src/mvc/Controller.ts"
  - "packages/server/src/mvc/Router.ts"
  - "packages/server/src/errors/ExceptionHandler.ts"
  - "packages/orm/src/Model.ts"
  - "packages/orm/src/ModelNotFoundException.ts"
  - "packages/server/src/container/defineModule.ts"
---

# Application, request container, error handler

## Files

- `packages/server/src/http/Application.ts`: Main server class
- `packages/server/src/http/request-container.ts`: The one place a middleware reaches the container of the `Application` serving its request (RFC 0023 §2): `CONTAINER_CONTEXT_KEY`, stamped by the app's first middleware, and `getRequestContainer(ctx)` / `tryGetRequestContainer(ctx)`. A bare Hono app carries no stamp, which is why the optional form exists
- `packages/server/src/http/default-application.ts`: The ambient `Application` (RFC 0023 §3): what a helper with no handle to pass (`encrypt()`, `t()`, `Job.dispatch()`, `resolve()`) resolves from. Last-constructed wins, as `bun test` needs; a second construction beside a live default marks the choice ambiguous and the next ambient call warns once, naming `useAsDefaultApplication()`. `resetDefaultApplication()` is the test seam that replaces every `set*(undefined)`
- `packages/server/src/mvc/Controller.ts`: Base controller (validateBody/Query/Params)
- `packages/server/src/mvc/Router.ts`: Instance-based route registry
- `packages/server/src/errors/ExceptionHandler.ts`: Exception handler (duck-type statusCode)
- `packages/orm/src/Model.ts`: Base model class (findOrFail)
- `packages/orm/src/ModelNotFoundException.ts`: 404 exception for models
- `packages/server/src/container/defineModule.ts`: `defineModule()` + `GurenModule` type, auto-exported via `@guren/core`
