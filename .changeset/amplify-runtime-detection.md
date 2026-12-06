---
'@guren/server': minor
---

The session middleware's per-process store warning names AWS Amplify when `@guren/plugin-amplify`'s build marks the process (`GUREN_SERVERLESS_RUNTIME=amplify`). `detectServerlessRuntime()` keeps its type and returns `undefined` there, so `isLambda()` stays false on Amplify compute even when `AWS_LAMBDA_FUNCTION_NAME` is set. The deploy runtimes beyond `ServerlessRuntimeId` are read through the internal `@guren/server/internal/serverless` subpath.
