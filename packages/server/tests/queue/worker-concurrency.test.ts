import { afterEach, describe, expect, test } from 'bun:test'
import { Job, enqueueJob, registerJob } from '../../src/queue/Job'
import { Worker } from '../../src/queue/Worker'
import { MemoryDriver } from '../../src/queue/drivers/MemoryDriver'
import type { QueuedJob } from '../../src/queue/types'
import { resetQueueState } from './helpers'

/** A promise each test resolves by hand, so ordering never rests on timers. */
function gate(): { promise: Promise<void>; open: () => void } {
  let open!: () => void
  const promise = new Promise<void>((resolve) => { open = resolve })
  return { promise, open }
}

/** Resolves once `predicate` holds, checking after each macrotask. */
async function until(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 1000 && !predicate(); i++) {
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  expect(predicate()).toBe(true)
}

describe('Worker concurrency', () => {
  afterEach(resetQueueState)

  test('runs one job at a time in queue order by default', async () => {
    const order: number[] = []
    const processed: number[] = []
    let active = 0, peak = 0
    class DefaultOrderJob extends Job<{ n: number }> {
      async handle({ n }: { n: number }) {
        active++; peak = Math.max(peak, active)
        order.push(n)
        await Promise.resolve()
        active--
      }
    }
    registerJob(DefaultOrderJob)
    const driver = new MemoryDriver()
    for (let n = 0; n < 6; n++) await enqueueJob(driver, DefaultOrderJob, { n })

    const worker = new Worker(driver, { stopWhenEmpty: true }, {
      jobProcessed: (job) => { processed.push((job.payload as { n: number }).n) },
    })
    await worker.start()

    expect(order).toEqual([0, 1, 2, 3, 4, 5])
    expect(processed).toEqual([0, 1, 2, 3, 4, 5])
    expect(peak).toBe(1)
    expect(worker.getProcessedJobsCount()).toBe(6)
  })

  test('never has more than `concurrency` jobs in flight', async () => {
    const gates = Array.from({ length: 7 }, gate)
    const started: number[] = []
    let active = 0, peak = 0
    class CappedJob extends Job<{ n: number }> {
      async handle({ n }: { n: number }) {
        active++; peak = Math.max(peak, active)
        started.push(n)
        await gates[n]!.promise
        active--
      }
    }
    registerJob(CappedJob)
    const driver = new MemoryDriver()
    for (let n = 0; n < 7; n++) await enqueueJob(driver, CappedJob, { n })

    const worker = new Worker(driver, { stopWhenEmpty: true, concurrency: 3 })
    const run = worker.start()

    await until(() => started.length === 3)
    expect(await driver.size('default')).toBe(4)
    gates[1]!.open()
    await until(() => started.length === 4)
    expect(active).toBe(3)
    for (const g of gates) g.open()
    await run

    expect(peak).toBe(3)
    expect(started.sort()).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(worker.getProcessedJobsCount()).toBe(7)
  })

  test('a failing job leaves the other in-flight jobs to finish', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)
    const release = gate()
    const failedHooks: number[] = []
    const failedEvents: Array<{ n: number; willRetry: boolean }> = []
    class IsolatedJob extends Job<{ n: number }> {
      async handle({ n }: { n: number }) {
        if (n === 1) throw new Error('boom')
        await release.promise
      }

      override async failed({ n }: { n: number }) { failedHooks.push(n) }
    }
    registerJob(IsolatedJob)
    const driver = new MemoryDriver()
    for (let n = 0; n < 4; n++) await enqueueJob(driver, IsolatedJob, { n }, { maxAttempts: 1 })

    try {
      const worker = new Worker(driver, { stopWhenEmpty: true, concurrency: 4 }, {
        jobFailed: (job, _error, willRetry) => { failedEvents.push({ n: (job.payload as { n: number }).n, willRetry }) },
      })
      const run = worker.start()
      await until(() => failedHooks.length === 1)
      release.open()
      await run

      expect(failedHooks).toEqual([1])
      expect(failedEvents).toEqual([{ n: 1, willRetry: false }])
      expect((await driver.getFailedJobs()).map((job) => job.payload)).toEqual([{ n: 1 }])
      expect(await driver.size('default')).toBe(0)
      expect(worker.getProcessedJobsCount()).toBe(4)
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  test('a driver error rejects start() only after the other jobs settle', async () => {
    const othersStarted = gate()
    const release = gate()
    const finished: number[] = []
    let started = 0
    class DriverErrorJob extends Job<{ n: number }> {
      async handle({ n }: { n: number }) {
        if (n === 0) {
          await othersStarted.promise
          throw new Error('job failed')
        }
        if (++started === 2) othersStarted.open()
        await release.promise
        finished.push(n)
      }
    }
    registerJob(DriverErrorJob)
    class BrokenFailDriver extends MemoryDriver {
      failCalls = 0
      override async fail(): Promise<void> {
        this.failCalls++
        throw new Error('fail() unavailable')
      }
    }
    const driver = new BrokenFailDriver()
    for (let n = 0; n < 3; n++) await enqueueJob(driver, DriverErrorJob, { n }, { maxAttempts: 1 })

    const worker = new Worker(driver, { stopWhenEmpty: true, concurrency: 3 })
    let rejected = false
    const run = worker.start().then(() => undefined, (error: Error) => { rejected = true; return error })
    await until(() => driver.failCalls === 1)
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(rejected).toBe(false)
    release.open()
    const error = await run

    expect(error).toBeInstanceOf(Error)
    expect(error?.message).toBe('fail() unavailable')
    expect(finished.sort()).toEqual([1, 2])
    expect(worker.isRunning()).toBe(false)
  })

  test('a pop() that throws rejects start() after the jobs in flight settle', async () => {
    const release = gate()
    let finished = 0
    class PopErrorJob extends Job {
      async handle() {
        await release.promise
        finished++
      }
    }
    registerJob(PopErrorJob)
    class BrokenPopDriver extends MemoryDriver {
      pops = 0
      override async pop(queue: string): Promise<QueuedJob | null> {
        if (++this.pops === 3) throw new Error('pop unavailable')
        return super.pop(queue)
      }
    }
    const driver = new BrokenPopDriver()
    for (let n = 0; n < 4; n++) await enqueueJob(driver, PopErrorJob, {})

    const worker = new Worker(driver, { concurrency: 3 })
    let rejected = false
    const run = worker.start().then(() => undefined, (error: Error) => { rejected = true; return error })
    await until(() => driver.pops === 3)
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(rejected).toBe(false)
    release.open()
    const error = await run

    expect(error?.message).toBe('pop unavailable')
    expect(finished).toBe(2)
    expect(worker.isRunning()).toBe(false)
  })

  test('stop() stops popping and start() waits for every in-flight job', async () => {
    const release = gate()
    let started = 0, finished = 0, stopped = 0
    class ShutdownJob extends Job {
      async handle() {
        started++
        await release.promise
        finished++
      }
    }
    registerJob(ShutdownJob)
    class CountingDriver extends MemoryDriver {
      pops = 0
      override async pop(queue: string): Promise<QueuedJob | null> {
        this.pops++
        return super.pop(queue)
      }
    }
    const driver = new CountingDriver()
    for (let n = 0; n < 5; n++) await enqueueJob(driver, ShutdownJob, {})

    const worker = new Worker(driver, { concurrency: 2 }, { workerStopped: () => { stopped++ } })
    let settled = false
    const run = worker.start().then(() => { settled = true })
    await until(() => started === 2)

    const stopping = worker.stop()
    const popsAtStop = driver.pops
    await new Promise<void>((resolve) => setTimeout(resolve, 20))
    expect(settled).toBe(false)
    expect(worker.isRunning()).toBe(true)

    release.open()
    await Promise.all([run, stopping])
    expect(finished).toBe(2)
    expect(stopped).toBe(1)
    expect(driver.pops).toBe(popsAtStop)
    expect(await driver.size('default')).toBe(3)
  })

  test('maxJobs caps the jobs started, not only the jobs finished', async () => {
    let started = 0
    class MaxJobsJob extends Job {
      async handle() { started++; await Promise.resolve() }
    }
    registerJob(MaxJobsJob)
    const driver = new MemoryDriver()
    for (let n = 0; n < 5; n++) await enqueueJob(driver, MaxJobsJob, {})

    const worker = new Worker(driver, { concurrency: 4, maxJobs: 2 })
    await worker.start()

    expect(started).toBe(2)
    expect(worker.getProcessedJobsCount()).toBe(2)
    expect(await driver.size('default')).toBe(3)
  })

  test('stopWhenEmpty picks up a retry released while other jobs are in flight', async () => {
    const release = gate()
    const attempts = new Map<number, number>()
    class RetryDrainJob extends Job<{ n: number }> {
      static override backoff = 0
      async handle({ n }: { n: number }) {
        const attempt = (attempts.get(n) ?? 0) + 1
        attempts.set(n, attempt)
        if (n === 0 && attempt === 1) throw new Error('retry me')
        if (n === 1) await release.promise
      }
    }
    registerJob(RetryDrainJob)
    const driver = new MemoryDriver()
    for (let n = 0; n < 2; n++) await enqueueJob(driver, RetryDrainJob, { n }, { maxAttempts: 2 })

    const worker = new Worker(driver, { stopWhenEmpty: true, concurrency: 2 })
    const run = worker.start()
    await until(() => attempts.get(0) === 2)
    release.open()
    await run

    expect(attempts.get(0)).toBe(2)
    expect(attempts.get(1)).toBe(1)
    expect(await driver.size('default')).toBe(0)
    expect(await driver.getFailedJobs()).toEqual([])
  })

  test.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('refuses concurrency %p', (concurrency) => {
    expect(() => new Worker(new MemoryDriver(), { concurrency })).toThrow(RangeError)
  })
})
