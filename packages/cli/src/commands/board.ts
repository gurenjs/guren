import { resolve } from 'node:path'

import { readAppDefaultLocale } from '../app-locale'
import { seedBoardFromApp, type SeededBoard } from '../board/from-app'
import { BoardOpsDocumentSchema, boardOpsOf } from '../board/ops'
import { boardSlug, deriveBoardSlug } from '../board/schema'
import { applyBoardOpsFile, createBoard, readBoard, type AppliedBoardOpsFile } from '../board/store'
import { renderBoardOutline } from '../board/text'
import { CliError, formatSchemaIssues } from '../cli-error'
import { defineCommand } from '../define-command'
import { readJsonWithinLimit, recoverStdinDash } from '../plan/feedback'

const boardArg = {
  type: 'positional',
  description: 'The board\'s slug: docs/boards/<slug>.board.json.',
  required: true,
  valueHint: 'post-notifications',
} as const

const appArg = {
  type: 'string',
  description: 'Application root directory.',
} as const

function formatApplied(result: AppliedBoardOpsFile, sent: number): string {
  const lines = [`Applied ${result.applied} of ${sent} operations to ${result.file}${result.changed ? '' : ' (the file did not change)'}.`]
  for (const drop of result.dropped) lines.push(`  dropped #${drop.index + 1} (${drop.op}): ${drop.reason}`)
  return lines.join('\n')
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

/** Where the board may miss an arrow: each call not followed to a class, and each file that did not parse, the first few by place. */
function missedArrows(seeded: SeededBoard): string[] {
  const listed = (heading: string, places: string[]): string[] => {
    if (places.length === 0) return []
    const shown = places.slice(0, 10)
    return [heading, ...shown.map((place) => `  ${place}`), ...(places.length > shown.length ? [`  and ${places.length - shown.length} more (--json lists them all)`] : [])]
  }
  const unread = [...seeded.unread.map((entry) => `${entry.file}:${entry.line} (${entry.form})`), ...seeded.unparsed.map((file) => `${file} (did not parse)`)]
  const outside = seeded.outsideActions.map((call) => `${call.file}:${call.line} (${call.member})`)
  return [
    ...listed(`The board may miss arrows from ${plural(unread.length, 'place')} the reader could not follow to a class:`, unread),
    ...listed(`Left out ${plural(outside.length, 'call')} made in a controller member that is no action (the action calling it has no arrow):`, outside),
  ]
}

export const boardNewCommand = defineCommand({
  meta: {
    name: 'board:new',
    description:
      'Create an event-storming board at docs/boards/<slug>.board.json (RFC 0041), empty, or with --from-app seeded from the code\'s event flow (RFC 0044 §3): an event note per event, a command note per action that causes something and per job, a reaction per listener, an external note per mail and notification, an arrow per pair and a section per module, each note linked. The slug comes from --slug, else from an ASCII title. Refuses a slug that exists, and a seeded board past a board limit. Loads no application; --from-app reads its source, importing none of it.',
  },
  args: {
    title: {
      type: 'positional',
      description: 'The board\'s title, in any language.',
      required: true,
      valueHint: 'Post notifications',
    },
    slug: {
      type: 'string',
      description: 'Lowercase letters, digits and dashes. Required when the title has no ASCII form.',
      valueHint: 'post-notifications',
    },
    locale: {
      type: 'string',
      description: 'BCP 47 tag of the language the notes are written in. Defaults to the application\'s default locale, else en.',
      valueHint: 'ja',
    },
    'from-app': {
      type: 'boolean',
      description: 'Seed the board from the code\'s event flow.',
      default: false,
    },
    module: {
      type: 'string',
      description: 'With --from-app: only this module\'s notes ("app" for the project root).',
      valueHint: 'billing',
    },
    event: {
      type: 'string',
      description: 'With --from-app: only this event, what causes it, its listeners and what they send.',
      valueHint: 'PostCreated',
    },
    app: appArg,
    json: {
      type: 'boolean',
      description: 'Print { slug, file } as JSON, with { notes, arrows, sections, unread, unparsed, outsideActions } under --from-app.',
      default: false,
    },
  },
  async run({ args }) {
    const appRoot = resolve(args.app ?? process.cwd())
    const fromApp = args['from-app']
    if (!fromApp && (args.module !== undefined || args.event !== undefined)) throw new CliError('--module and --event narrow --from-app; pass --from-app with them.')
    const slug = args.slug === undefined ? deriveBoardSlug(args.title) : boardSlug(args.slug)
    if (slug === undefined) throw new CliError(`"${args.title}" has no ASCII form to name the file by. Pass one with --slug.`)
    const locale = args.locale ?? (await readAppDefaultLocale(appRoot)) ?? 'en'
    const seeded = fromApp ? await seedBoardFromApp(appRoot, { title: args.title, locale, module: args.module, event: args.event }) : undefined
    const { file } = await createBoard(appRoot, { slug, title: args.title, locale, board: seeded?.board })
    if (args.json) {
      const counts = seeded && {
        notes: seeded.board.notes.length,
        arrows: seeded.board.arrows.length,
        sections: seeded.board.sections.length,
        unread: seeded.unread.map(({ file: at, line, form }) => ({ file: at, line, form })),
        unparsed: seeded.unparsed,
        outsideActions: seeded.outsideActions,
      }
      console.log(JSON.stringify({ slug, file, ...counts }, null, 2))
      return
    }
    const lines = [file]
    if (seeded) {
      lines.push(`Seeded ${plural(seeded.board.notes.length, 'note')} and ${plural(seeded.board.arrows.length, 'arrow')} in ${plural(seeded.board.sections.length, 'section')} from the code.`, ...missedArrows(seeded))
    }
    lines.push(`Read it with: guren board:show ${slug}`, `Edit it with: guren board:apply ${slug} --ops <file>`)
    console.log(lines.join('\n'))
  },
})

export const boardShowCommand = defineCommand({
  meta: {
    name: 'board:show',
    description:
      'Print a board as an outline (RFC 0041): each section with its notes in flow order, every arrow on the note it leaves, questions under the note they are about. Coordinates are not shown and carry no meaning. Loads no application.',
  },
  args: {
    board: boardArg,
    app: appArg,
    json: {
      type: 'boolean',
      description: 'Print the board document instead of the outline.',
      default: false,
    },
  },
  async run({ args }) {
    const slug = boardSlug(args.board)
    const board = await readBoard(resolve(args.app ?? process.cwd()), slug)
    process.stdout.write(args.json ? `${JSON.stringify(board, null, 2)}\n` : renderBoardOutline(board, slug))
  },
})

export const boardStatusCommand = defineCommand({
  meta: {
    name: 'board:status',
    description:
      'Per note, whether its link names an element the application has (present), one a plan adds (planned), or neither (missing), the notes that lead nowhere (RFC 0041 §3), and each arrow read against the event flow (RFC 0044 §3). Judged against the open plans, or the --plan file whether or not it is approved. Reads the application as plan:status does, importing db/schema.ts and the validator files. Advisory: once the board and a --plan file read, exits 0.',
  },
  args: {
    board: boardArg,
    plan: {
      type: 'string',
      description: 'A plan file to judge the links against in place of the open plans, approved or not.',
      valueHint: 'docs/plans/post-notifications/plan.json',
    },
    app: appArg,
    json: {
      type: 'boolean',
      description: 'Print the report as JSON.',
      default: false,
    },
  },
  async run({ args }) {
    const slug = boardSlug(args.board)
    if (args.plan === '') throw new CliError('--plan needs a plan file.')
    const appRoot = resolve(args.app ?? process.cwd())
    const [{ boardStatus, formatBoardStatus }, { loadPlanAppState }] = await Promise.all([import('../board/status'), import('../plan/app-state')])
    const report = await boardStatus(appRoot, slug, { plan: args.plan, app: () => loadPlanAppState(appRoot, { detail: true }) })
    console.log(args.json ? JSON.stringify(report, null, 2) : formatBoardStatus(report))
  },
})

export const boardApplyCommand = defineCommand({
  meta: {
    name: 'board:apply',
    description:
      'Edit a board with a list of operations (RFC 0041): add, edit, move, remove, connect, disconnect, link, section, unsection. A note added without coordinates is placed for you. An operation that cannot apply is dropped and reported, and the rest still apply; the exit code stays 0. Loads no application.',
  },
  args: {
    board: boardArg,
    ops: {
      type: 'string',
      description: 'A JSON file holding the operations, as an array or as { "ops": [...] }; - reads standard input.',
      required: true,
      valueHint: 'ops.json',
    },
    app: appArg,
    json: {
      type: 'boolean',
      description: 'Print { file, changed, applied, dropped } as JSON.',
      default: false,
    },
  },
  async run({ args, rawArgs }) {
    const slug = boardSlug(args.board)
    const source = recoverStdinDash(args.ops, 'ops', rawArgs)
    if (source === undefined || source === '') throw new CliError('--ops needs a file, or - for standard input.')

    const { document, origin } = await readJsonWithinLimit(source, { what: 'operations' })
    const parsed = BoardOpsDocumentSchema.safeParse(document)
    if (!parsed.success) throw new CliError(`The operations on ${origin} do not match their schema:\n${formatSchemaIssues(parsed.error)}`)
    const ops = boardOpsOf(parsed.data)

    const result = await applyBoardOpsFile(resolve(args.app ?? process.cwd()), slug, ops)
    const { file, changed, applied, dropped } = result
    console.log(args.json ? JSON.stringify({ file, changed, applied, dropped }, null, 2) : formatApplied(result, ops.length))
  },
})
