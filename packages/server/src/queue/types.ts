import type { ContainerLike } from '../container/types'

/** Serialized job data stored in the queue. */
export interface QueuedJob<T = unknown> {
  id: string

  /** The job class name; the registry resolves it back to the class. */
  name: string

  payload: T

  queue: string

  /** Deliveries already completed; the worker adds one for the run it starts. */
  attempts: number

  maxAttempts: number

  availableAt: Date

  createdAt: Date

  reservedAt: Date | null

  lastError?: string

  /** Opaque reservation owner, supplied by drivers that fence stale workers. */
  reservationToken?: string
}

/** Failed job record. */
export interface FailedJob<T = unknown> extends QueuedJob<T> {
  failedAt: Date

  error: string

  stack?: string
}

/** Implement to add a queue backend. */
export interface QueueDriver {
  push(job: QueuedJob): Promise<void>

  /**
   * Reconcile `attempts` here when the backend counts redeliveries itself:
   * a driver that leaves the body's count alone restarts the retry limit on
   * every redelivery, since nothing rewrites a message already on the queue.
   */
  pop(queue: string): Promise<QueuedJob | null>

  /**
   * Release a job for retry. The driver owns the delay: one with nothing to wait
   * in (`SyncDriver`) may run the job again before this resolves.
   */
  release(job: QueuedJob, delayMs?: number): Promise<void>

  delete(jobId: string, reservationToken?: string): Promise<void>

  /** Drivers with expiring reservations renew them while handle() is still running. */
  readonly heartbeatInterval?: number
  extendReservation?(job: QueuedJob): Promise<boolean>

  fail(job: QueuedJob, error: Error): Promise<void>

  size(queue: string): Promise<number>

  getFailedJobs(queue?: string): Promise<FailedJob[]>

  retryFailedJob(jobId: string): Promise<void>

  deleteFailedJob(jobId: string): Promise<void>

  clear(): Promise<void>
}

/** Options for creating a job. */
export interface JobOptions {
  /**
   * Queue to dispatch the job to.
   * @default 'default'
   */
  queue?: string

  /**
   * Delay in milliseconds before the job is available.
   * @default 0
   */
  delay?: number

  /**
   * Maximum number of attempts.
   * @default 3
   */
  maxAttempts?: number
}

/** Worker options. */
export interface WorkerOptions {
  /**
   * The container of the app whose jobs this worker runs; each job receives it
   * through `setContainer()` before `handle()` (RFC 0023 §2). Without it a job
   * resolves from the default application.
   */
  container?: ContainerLike

  /**
   * Queues to process (in priority order).
   * @default ['default']
   */
  queues?: string[]

  /**
   * Sleep time in milliseconds when no jobs are available.
   * @default 1000
   */
  sleep?: number

  /**
   * Maximum number of jobs to process before stopping.
   * Set to 0 for unlimited.
   * @default 0
   */
  maxJobs?: number

  /**
   * Requests cancellation after this many milliseconds. Retries wait for handle() to settle.
   * @default 60000
   */
  timeout?: number

  /**
   * Stop the worker when no jobs are available.
   * Useful for one-shot processing or testing.
   * @default false
   */
  stopWhenEmpty?: boolean

  /**
   * Jobs run at once in this worker; a positive integer. Above 1, one loop still
   * pops one job at a time, and jobs may finish, retry and fail out of order.
   * Helps jobs that wait on I/O; CPU-bound jobs share one thread and gain nothing.
   * @default 1
   */
  concurrency?: number
}

/** Job handler function type. */
export type JobHandler<T = unknown> = (payload: T) => void | Promise<void>

/** Job failure handler function type. */
export type JobFailureHandler<T = unknown> = (payload: T, error: Error) => void | Promise<void>
