import { describe, expect, it, vi } from 'vitest'
import { Command, ConsoleKernel } from '@guren/core'
import { ConsoleResult } from './console'
import { TestApp } from './test-app'

const events: string[] = []

class ScheduledPostsCommand extends Command {
  static override signature = 'posts:scheduled {--days=}'

  async handle(): Promise<void> {
    this.info(`within ${this.option('days', 'any')} days`)
    this.line('14\tThursday\t2026-12-10T09:00:00.000Z')
    this.output.table(['id'], [['14']])
    this.output.write('12\tFriday')
    this.output.write('\t2026-12-11T09:00:00.000Z\n')
    const stream = this.output.stream?.()
    await new Promise<void>((resolve) => stream?.write(new TextEncoder().encode('through the stream\n'), () => resolve()))
    this.warn('one draft skipped')
    this.error('one post has no date')
  }
}

class FailingCommand extends Command {
  static override signature = 'posts:fail'

  async handle(): Promise<number> {
    this.line('started')
    throw new Error('the feed is unreachable')
  }
}

class ExitCodeCommand extends Command {
  static override signature = 'posts:exit {code}'

  async handle(): Promise<number> {
    return Number(this.argument('code'))
  }
}

class SlowCommand extends Command {
  static override signature = 'posts:slow {label}'

  async handle(): Promise<void> {
    const label = this.argument('label')
    events.push(`start ${label}`)
    this.line(`${label} 1`)
    await new Promise((resolve) => setTimeout(resolve, 5))
    this.line(`${label} 2`)
    events.push(`end ${label}`)
  }
}

class UnconstructibleCommand extends Command {
  static override signature = 'posts:broken'

  constructor() {
    super()
    throw new Error('cannot be built')
  }

  async handle(): Promise<void> {}
}

class LoggingCommand extends Command {
  static override signature = 'posts:log'

  async handle(): Promise<void> {
    console.log('printed past the output')
  }
}

function createKernel(): ConsoleKernel {
  return new ConsoleKernel().registerMany([
    ScheduledPostsCommand,
    FailingCommand,
    ExitCodeCommand,
    SlowCommand,
    UnconstructibleCommand,
    LoggingCommand,
  ])
}

const app = TestApp.fromFetch(() => new Response('unused'))

describe('TestApp.console', () => {
  it('should capture what the command writes to its output, line by line and uncoloured', async () => {
    const result = await app.console(createKernel(), 'posts:scheduled', '--days=7')

    expect(result).toBeInstanceOf(ConsoleResult)
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toEqual([
      'INFO  within 7 days',
      '14\tThursday\t2026-12-10T09:00:00.000Z',
      '+----+',
      '| id |',
      '+----+',
      '| 14 |',
      '+----+',
      '12\tFriday\t2026-12-11T09:00:00.000Z',
      'through the stream',
      'WARN  one draft skipped',
    ])
    expect(result.stderr).toEqual(['ERROR  one post has no date'])
  })

  it('should report the exit code and the error of a command that throws', async () => {
    const result = await app.console(createKernel(), 'posts:fail')

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toEqual(['started'])
    expect(result.stderr).toEqual(['ERROR  the feed is unreachable'])
    expect(() => result.assertExitCode(0)).toThrow(
      'Expected exit code 0, got 1\n  ERROR  the feed is unreachable',
    )
    expect(result.assertExitCode(1)).toBe(result)
  })

  it('should pass the arguments through, and run the command when one of them is --help', async () => {
    const kernel = createKernel()

    expect((await app.console(kernel, 'posts:exit', '3')).exitCode).toBe(3)
    expect((await app.console(kernel, 'posts:scheduled', '--help')).stdout).toContain('INFO  within any days')
  })

  it('should put the output of the kernel back, also when the command cannot be built', async () => {
    const kernel = createKernel()
    const original = kernel.getOutput()

    await app.console(kernel, 'posts:scheduled')
    expect(kernel.getOutput()).toBe(original)

    await expect(app.console(kernel, 'posts:broken')).rejects.toThrow('cannot be built')
    expect(kernel.getOutput()).toBe(original)
    expect((await app.console(kernel, 'posts:exit', '0')).exitCode).toBe(0)
  })

  it('should run two calls on one kernel one at a time', async () => {
    const kernel = createKernel()
    events.length = 0

    const [first, second] = await Promise.all([
      app.console(kernel, 'posts:slow', 'a'),
      app.console(kernel, 'posts:slow', 'b'),
    ])

    expect(events).toEqual(['start a', 'end a', 'start b', 'end b'])
    expect(first.stdout).toEqual(['a 1', 'a 2'])
    expect(second.stdout).toEqual(['b 1', 'b 2'])
  })

  it.each(['help', '--help', '-h', 'list', ''])('should reject "%s", which the kernel answers itself', async (name) => {
    await expect(app.console(createKernel(), name)).rejects.toThrow(
      `"${name}" is answered by the kernel itself`,
    )
  })

  it('should reject a name the kernel has not registered', async () => {
    const kernel = createKernel()
    const original = kernel.getOutput()

    await expect(app.console(kernel, 'posts:missing')).rejects.toThrow(
      'the kernel has no command "posts:missing" registered',
    )
    expect(kernel.getOutput()).toBe(original)
  })

  it('should not capture a line the command prints with console.log', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const result = await app.console(createKernel(), 'posts:log')

      expect(result.stdout).toEqual([])
      expect(log).toHaveBeenCalledWith('printed past the output')
    } finally {
      log.mockRestore()
    }
  })

  it('should end a line at a CRLF as at a newline', async () => {
    class CrlfCommand extends Command {
      static override signature = 'posts:crlf'

      async handle(): Promise<void> {
        this.output.write('first\r\nsecond\r\n')
        this.line('third')
      }
    }
    const result = await app.console(new ConsoleKernel().register(CrlfCommand), 'posts:crlf')

    expect(result.stdout).toEqual(['first', 'second', 'third'])
  })

  it('should read the printed rows with assertOrdered()', async () => {
    class RowsCommand extends Command {
      static override signature = 'posts:rows'

      async handle(): Promise<void> {
        this.line('14\tThursday\t2026-12-10T09:00:00.000Z')
        this.line('15\tThursday, later\t2026-12-10T09:00:00.000Z')
        this.line('12\tFriday\t2026-12-11T09:00:00.000Z')
      }
    }
    const result = await app.console(new ConsoleKernel().register(RowsCommand), 'posts:rows')

    expect(() =>
      result.assertExitCode(0).assertOrdered({
        rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } },
        by: [
          { key: 'publishedAt', direction: 'asc' },
          { key: 'id', direction: 'asc', as: 'number' },
        ],
      }),
    ).not.toThrow()
  })
})
