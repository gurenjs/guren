import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { readAppConsoleCommands, type AppConsoleCommand } from '../src/console-commands'
import { ParseCache } from '../src/parse-cache'
import { consoleCommandSection, knownConsoleCommands } from '../src/plan/app-state'
import { createTempRoot } from './helpers'

const command = (name: string, signature: string, exported = 'export default '): string =>
  `import { Command } from '@guren/core'\n\n${exported}class ${name} extends Command {\n  static signature = ${signature}\n\n  async handle(): Promise<void> {}\n}\n`

const KERNEL = "import { ConsoleKernel } from '@guren/core'\n"

let root: string

async function app(files: Record<string, string>): Promise<string> {
  const dir = join(root, String(Math.random()).slice(2))
  for (const [path, contents] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true })
    await writeFile(join(dir, path), contents)
  }
  await mkdir(dir, { recursive: true })
  return dir
}

beforeAll(async () => {
  root = await createTempRoot('guren-console-commands-')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('readAppConsoleCommands', () => {
  test('should read each command class with the name its literal signature registers', async () => {
    const dir = await app({
      'app/Console/Commands/PostsScheduledCommand.ts': command('PostsScheduledCommand', "'posts:scheduled {--days=}'"),
      'app/Console/Commands/ImportUsersCommand.ts': command('ImportUsersCommand', '`users:import {file}`', 'export '),
      'modules/billing/app/Console/Commands/InvoiceCommand.ts': command('InvoiceCommand', "'billing:invoice'"),
    })

    expect(await readAppConsoleCommands(dir, new ParseCache())).toEqual({
      commands: [
        { className: 'ImportUsersCommand', file: 'app/Console/Commands/ImportUsersCommand.ts', module: null, name: 'users:import', registered: false },
        { className: 'PostsScheduledCommand', file: 'app/Console/Commands/PostsScheduledCommand.ts', module: null, name: 'posts:scheduled', registered: false },
        { className: 'InvoiceCommand', file: 'modules/billing/app/Console/Commands/InvoiceCommand.ts', module: 'billing', name: 'billing:invoice', registered: false },
      ],
      unparsed: [],
      entry: 'absent',
    })
  })

  test('should leave a signature that is no string literal without a name, and skip a class that declares none', async () => {
    const dir = await app({
      'app/Console/Commands/DynamicCommand.ts': `const NAME = 'dynamic'\n${command('DynamicCommand', 'NAME')}`,
      'app/Console/Commands/BaseCommand.ts': "import { Command } from '@guren/core'\n\nexport abstract class BaseCommand extends Command {}\n",
      'app/Console/Commands/Broken.ts': 'export default class {',
    })
    const reading = await readAppConsoleCommands(dir, new ParseCache())

    expect(reading.commands).toEqual([{ className: 'DynamicCommand', file: 'app/Console/Commands/DynamicCommand.ts', module: null, name: undefined, registered: false }])
    expect(reading.unparsed).toEqual(['app/Console/Commands/Broken.ts'])
  })

  test('should call a command registered once the entry imports its class from its file and uses it as a value', async () => {
    const files = {
      'app/Console/Commands/PostsScheduledCommand.ts': command('PostsScheduledCommand', "'posts:scheduled'"),
      'app/Console/Commands/ImportUsersCommand.ts': command('ImportUsersCommand', "'users:import'", 'export '),
      'app/Console/Commands/UnusedCommand.ts': command('UnusedCommand', "'unused'"),
      'app/Console/Commands/TypedCommand.ts': command('TypedCommand', "'typed'"),
      'lib/PostsScheduledCommand.ts': command('PostsScheduledCommand', "'posts:scheduled'"),
    }
    const registered = async (entry: string): Promise<Record<string, boolean | undefined>> => {
      const reading = await readAppConsoleCommands(await app({ ...files, 'src/console.ts': entry }), new ParseCache())
      return Object.fromEntries(reading.commands.map((entry) => [entry.className, entry.registered]))
    }

    expect(await registered(`${KERNEL}import Scheduled from '../app/Console/Commands/PostsScheduledCommand.js'
import { ImportUsersCommand } from '@/app/Console/Commands/ImportUsersCommand'
import UnusedCommand from '../app/Console/Commands/UnusedCommand.js'
import type TypedCommand from '../app/Console/Commands/TypedCommand.js'

// UnusedCommand is registered elsewhere
console.log('UnusedCommand is not registered')
export const kernel = new ConsoleKernel().registerMany([Scheduled, ImportUsersCommand])
export type Typed = TypedCommand
export type Unused = InstanceType<typeof UnusedCommand>
`)).toEqual({ ImportUsersCommand: true, PostsScheduledCommand: true, TypedCommand: false, UnusedCommand: false })

    // A class of the same name from another file is not the command's.
    expect((await registered(`${KERNEL}import PostsScheduledCommand from '../lib/PostsScheduledCommand.js'\n\nexport const kernel = new ConsoleKernel().registerMany([PostsScheduledCommand])\n`)).PostsScheduledCommand).toBe(false)
  })

  test('should follow the binding a file exports its class under', async () => {
    const body = (name: string): string => `class ${name} extends Command {\n  static signature = '${name.toLowerCase()}'\n}\n`
    const dir = await app({
      'app/Console/Commands/ListedCommand.ts': `import { Command } from '@guren/core'\n${body('ListedCommand')}export { ListedCommand }\n`,
      'app/Console/Commands/RenamedCommand.ts': `import { Command } from '@guren/core'\n${body('RenamedCommand')}export { RenamedCommand as default }\n`,
      'app/Console/Commands/BothCommand.ts': `import { Command } from '@guren/core'\nexport ${body('BothCommand')}export default BothCommand\n`,
      'app/Console/Commands/WrongCommand.ts': `import { Command } from '@guren/core'\nexport ${body('WrongCommand')}`,
      'src/console.ts': `${KERNEL}import { ListedCommand } from '../app/Console/Commands/ListedCommand'
import Renamed from '../app/Console/Commands/RenamedCommand'
import Both from '../app/Console/Commands/BothCommand'
import WrongCommand from '../app/Console/Commands/WrongCommand'

export const kernel = new ConsoleKernel().registerMany([ListedCommand, Renamed, Both, WrongCommand])
`,
    })
    const reading = await readAppConsoleCommands(dir, new ParseCache())

    expect(Object.fromEntries(reading.commands.map((entry) => [entry.className, entry.registered]))).toEqual({ BothCommand: true, ListedCommand: true, RenamedCommand: true, WrongCommand: false })
  })

  test('should keep the name of a signature no top-level class declaration holds', async () => {
    const dir = await app({
      'app/Console/Commands/AnonymousCommand.ts': "import { Command } from '@guren/core'\n\nexport default class extends Command {\n  static signature = 'anonymous'\n}\n",
      'app/Console/Commands/ExpressionCommand.ts': "import { Command } from '@guren/core'\n\nexport const ExpressionCommand = class extends Command {\n  static signature = 'expression'\n}\n",
      'app/Console/Commands/AssignedCommand.ts': "import { Command } from '@guren/core'\n\nexport default class AssignedCommand extends Command {}\nAssignedCommand.signature = 'assigned'\n",
      'app/Console/Commands/ComputedCommand.ts': "import { Command } from '@guren/core'\n\nconst name = () => 'computed'\nexport default class ComputedCommand extends Command {}\nComputedCommand.signature = name()\n",
      'src/console.ts': `${KERNEL}import Anonymous from '../app/Console/Commands/AnonymousCommand'\n\nexport const kernel = new ConsoleKernel().register(Anonymous)\n`,
    })
    const reading = await readAppConsoleCommands(dir, new ParseCache())

    expect(reading.commands.map(({ className, name, registered }) => [className, name, registered])).toEqual([
      [null, 'anonymous', true],
      ['AssignedCommand', 'assigned', false],
      ['ComputedCommand', undefined, false],
      [null, 'expression', undefined],
    ])
    expect(consoleCommandSection(reading)).toEqual({ unreadable: 'the static signature of ComputedCommand in app/Console/Commands/ComputedCommand.ts is not a string literal that names a command' })
    expect(knownConsoleCommands(reading).map((entry) => entry.name)).toEqual(['anonymous', 'assigned', 'expression'])
  })

  test('should read an index file, a literal computed key and an assignment over the declared signature, and no other assignment', async () => {
    const dir = await app({
      'app/Console/Commands/index.ts': command('IndexedCommand', "'indexed'", 'export '),
      'app/Console/Commands/KeyedCommand.ts': "import { Command } from '@guren/core'\n\nexport default class KeyedCommand extends Command {\n  static ['signature'] = 'keyed'\n}\n",
      'app/Console/Commands/ReplacedCommand.ts': `${command('ReplacedCommand', "'before'")}ReplacedCommand.signature = 'after'\n`,
      'app/Console/Commands/SigningCommand.ts': "import { Command } from '@guren/core'\n\nexport default class SigningCommand extends Command {\n  static signature = 'signing'\n\n  async handle(): Promise<void> {\n    const payload: { signature?: string } = {}\n    payload.signature = sign(payload)\n  }\n}\ndeclare function sign(value: unknown): string\n",
    })
    const reading = await readAppConsoleCommands(dir, new ParseCache())

    expect(reading.commands.map(({ className, name }) => [className, name])).toEqual([
      ['KeyedCommand', 'keyed'],
      ['ReplacedCommand', 'after'],
      ['SigningCommand', 'signing'],
      ['IndexedCommand', 'indexed'],
    ])
  })

  test('should not call a command registered by a type export, an export list or a name the entry binds itself', async () => {
    const files = { 'app/Console/Commands/PostsScheduledCommand.ts': command('PostsScheduledCommand', "'posts:scheduled'") }
    const registered = async (rest: string): Promise<boolean | undefined> => {
      const entry = `${KERNEL}import PostsScheduledCommand from '../app/Console/Commands/PostsScheduledCommand'\n\nexport const kernel = new ConsoleKernel()\n${rest}\n`
      return (await readAppConsoleCommands(await app({ ...files, 'src/console.ts': entry }), new ParseCache())).commands[0]!.registered
    }

    expect(await registered('kernel.register(PostsScheduledCommand)')).toBe(true)
    expect(await registered('export function describe(command: PostsScheduledCommand): string {\n  return String(command)\n}\nkernel.register(PostsScheduledCommand)')).toBe(true)
    expect(await registered('export type { PostsScheduledCommand }')).toBe(false)
    expect(await registered('export { PostsScheduledCommand }')).toBe(false)
    expect(await registered('export const names = (PostsScheduledCommand: string): string => PostsScheduledCommand')).toBe(false)
  })

  test('should tell a missing entry from one that does not parse', async () => {
    const files = { 'app/Console/Commands/PostsScheduledCommand.ts': command('PostsScheduledCommand', "'posts:scheduled'") }
    const absent = await readAppConsoleCommands(await app(files), new ParseCache())
    const unparsed = await readAppConsoleCommands(await app({ ...files, 'src/console.ts': 'export const kernel = (' }), new ParseCache())

    expect([absent.entry, absent.commands[0]!.registered]).toEqual(['absent', false])
    expect([unparsed.entry, unparsed.commands[0]!.registered]).toEqual(['unparsed', undefined])
  })
})

describe('consoleCommandSection', () => {
  const entry: Omit<AppConsoleCommand, 'name'> = { className: 'XCommand', file: 'app/Console/Commands/XCommand.ts', module: null, registered: true }

  test('should list each declaration with its root and file, by name', () => {
    const reading = { commands: [{ ...entry, name: 'b' }, { ...entry, name: 'a', module: 'billing' }, { ...entry, name: 'b', module: 'billing' }], unparsed: [], entry: 'present' as const }

    expect(consoleCommandSection(reading)).toEqual([
      { name: 'a', module: 'billing', file: entry.file },
      { name: 'b', module: null, file: entry.file },
      { name: 'b', module: 'billing', file: entry.file },
    ])
  })

  test('should be unreadable while a command file does not parse or a signature names no command', () => {
    expect(consoleCommandSection({ commands: [], unparsed: ['app/Console/Commands/Broken.ts'], entry: 'present' })).toEqual({ unreadable: 'app/Console/Commands/Broken.ts does not parse' })
    expect(consoleCommandSection({ commands: [{ ...entry, name: undefined }], unparsed: [], entry: 'present' })).toEqual({
      unreadable: 'the static signature of XCommand in app/Console/Commands/XCommand.ts is not a string literal that names a command',
    })
    expect(consoleCommandSection({ unreadable: 'app would not open' })).toEqual({ unreadable: 'app would not open' })
  })
})
