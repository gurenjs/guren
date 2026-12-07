import type { OutputInterface } from '@guren/server'

import { assertLinesOrdered } from './order'
import type { OrderExpectation, OrderLineRows } from './order'
import { assertLineRows } from './rows'
import type { RowsExpectation } from './rows'

/**
 * What `TestApp.console()` needs of a console kernel. Structural, so the kernel an
 * application builds over its own copy of the framework is accepted.
 */
export interface TestConsoleKernel {
  handle(argv: string[], options?: { helpFlags?: boolean }): Promise<number>
  hasCommand(name: string): boolean
  getOutput(): OutputInterface
  setOutput(output: OutputInterface): unknown
}

const STDERR_TAIL = 10

/** The result of one console command run through `TestApp.console()`. */
export class ConsoleResult {
  readonly exitCode: number

  /** One entry per line the command wrote to its output. */
  readonly stdout: string[]

  /** One entry per line the command wrote to its output as an error. */
  readonly stderr: string[]

  constructor(exitCode: number, stdout: string[], stderr: string[]) {
    this.exitCode = exitCode
    this.stdout = stdout
    this.stderr = stderr
  }

  assertExitCode(expected: number): this {
    if (this.exitCode !== expected) {
      const tail = this.stderr.slice(-STDERR_TAIL).map((line) => `  ${line}`)
      throw new Error([`Expected exit code ${expected}, got ${this.exitCode}`, ...tail].join('\n'))
    }
    return this
  }

  /**
   * Assert the rows the command printed are in the given order, and that the rows
   * could have shown a violation (RFC 0046 §2).
   */
  assertOrdered(expectation: OrderExpectation<OrderLineRows>): this {
    if (!('lines' in expectation.rows)) {
      throw new Error('assertOrdered(): a console result is read with `rows: { lines: … }`')
    }
    assertLinesOrdered(this.stdout, expectation)
    return this
  }

  /**
   * Assert the rows the command printed hold a row matching `has` and none matching
   * `missing` (RFC 0047 §1).
   */
  assertRows(expectation: RowsExpectation<OrderLineRows>): this {
    if (!('lines' in expectation.rows)) {
      throw new Error('assertRows(): a console result is read with `rows: { lines: … }`')
    }
    assertLineRows(this.stdout, expectation)
    return this
  }
}

type WritableConstructor = typeof import('node:stream').Writable

function capture(Writable: WritableConstructor): { stream: NodeJS.WriteStream; lines(): string[] } {
  let text = ''
  const decoder = new TextDecoder()
  // A real stream: a command may hand `output.stream()` to readline or await a write's callback.
  const stream = new Writable({
    decodeStrings: false,
    write(chunk: string | Uint8Array, _encoding, done) {
      text += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })
      done()
    },
  })
  return {
    stream: stream as unknown as NodeJS.WriteStream,
    lines: () => {
      const lines = text.split(/\r?\n/)
      if (lines[lines.length - 1] === '') lines.pop()
      return lines
    },
  }
}

// `handle()` answers these before it looks a command up, whatever is registered under them.
const KERNEL_ANSWERED = new Set(['', 'help', '--help', '-h', 'list'])

// The output is the kernel's, so two calls on one kernel must not overlap.
const queues = new WeakMap<object, Promise<void>>()

/** Run one registered command in process, with the kernel's output captured for the call. */
export async function runConsoleCommand(
  kernel: TestConsoleKernel,
  name: string,
  args: string[],
): Promise<ConsoleResult> {
  if (KERNEL_ANSWERED.has(name)) {
    throw new Error(`TestApp.console(): "${name}" is answered by the kernel itself, not by a command`)
  }
  if (!kernel.hasCommand(name)) {
    throw new Error(`TestApp.console(): the kernel has no command "${name}" registered`)
  }

  const previous = queues.get(kernel) ?? Promise.resolve()
  const run = previous.then(async () => {
    // At the call, not at import: a suite that mocks `@guren/server` may not export `Output`.
    const { Output } = await import('@guren/server')
    const { Writable } = await import('node:stream')
    const stdout = capture(Writable)
    const stderr = capture(Writable)
    const original = kernel.getOutput()
    kernel.setOutput(new Output({ colors: false, stdout: stdout.stream, stderr: stderr.stream }))
    try {
      const exitCode = await kernel.handle([name, ...args], { helpFlags: false })
      return new ConsoleResult(exitCode, stdout.lines(), stderr.lines())
    } finally {
      kernel.setOutput(original)
    }
  })
  queues.set(
    kernel,
    run.then(
      () => undefined,
      () => undefined,
    ),
  )
  return run
}
