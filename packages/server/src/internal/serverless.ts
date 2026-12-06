/**
 * The deploy runtimes beyond the public `ServerlessRuntimeId`, for the CLI's deploy checks
 * and the session warning (RFC 0045 §5). Internal per `contributing/api-stability.md`.
 */
export { AMPLIFY_RUNTIME_LABEL, DEPLOY_RUNTIME_LABELS, detectDeployRuntime } from '../runtime/serverless'
export type { AmplifyRuntime, DeployRuntime } from '../runtime/serverless'
