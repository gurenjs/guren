/**
 * The one place server decides "which serverless runtime is this". Kept
 * import-free so the session middleware and the Lambda adapter can both read
 * it without either dragging the other in. plugin-cloudflare's
 * `isWorkersRuntime()` reads the same user agent, and is also true in the Cloudflare
 * build's introspection (RFC 0035 §2.1); this is not, since it describes the real process.
 */

export type ServerlessRuntimeId = 'cloudflare' | 'lambda' | 'vercel'

/** The deploy targets' names as the CLI checks report them; the CLI reads these. */
export const SERVERLESS_RUNTIME_LABELS: Readonly<Record<ServerlessRuntimeId, string>> = {
  cloudflare: 'Cloudflare Workers',
  lambda: 'AWS Lambda',
  vercel: 'Vercel',
}

export interface ServerlessRuntime {
  readonly id: ServerlessRuntimeId
  /** The platform's env seen through a local emulator; what that means is the caller's call. */
  readonly emulator?: 'sam-local' | 'vercel-dev'
}

/** The runtime's public answer: Amplify is not a `ServerlessRuntimeId`, so it reads as none here. */
export function detectServerlessRuntime(): ServerlessRuntime | undefined {
  const runtime = detectDeployRuntime()
  return runtime?.id === 'amplify' ? undefined : runtime
}

/** Amplify compute, which `ServerlessRuntimeId` may not name before a major (RFC 0045 §5). */
export interface AmplifyRuntime {
  readonly id: 'amplify'
  readonly emulator?: undefined
}

export type DeployRuntime = ServerlessRuntime | AmplifyRuntime

export const AMPLIFY_RUNTIME_LABEL = 'AWS Amplify'

export const DEPLOY_RUNTIME_LABELS: Readonly<Record<DeployRuntime['id'], string>> = {
  ...SERVERLESS_RUNTIME_LABELS,
  amplify: AMPLIFY_RUNTIME_LABEL,
}

/**
 * Internal: every deploy target, Amplify included. The marker comes first since Amplify compute is a
 * Lambda function and may set `AWS_LAMBDA_FUNCTION_NAME`; `@guren/plugin-amplify`'s wrapper sets it.
 */
export function detectDeployRuntime(): DeployRuntime | undefined {
  if (typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers') {
    return { id: 'cloudflare' }
  }
  if (typeof process === 'undefined') {
    return undefined
  }
  const env = process.env
  if (env.GUREN_SERVERLESS_RUNTIME === 'amplify') {
    return { id: 'amplify' }
  }
  if (env.AWS_LAMBDA_FUNCTION_NAME) {
    return env.AWS_SAM_LOCAL ? { id: 'lambda', emulator: 'sam-local' } : { id: 'lambda' }
  }
  if (env.VERCEL) {
    return env.VERCEL_ENV === 'development' ? { id: 'vercel', emulator: 'vercel-dev' } : { id: 'vercel' }
  }
  return undefined
}
