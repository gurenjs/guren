import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { serializeBoard, type Board } from '../src/board/schema'
import { buildDocsGraph, buildDocsGraphReport, loadDocsGraphBoards, renderDocsGraphMarkdown } from '../src/docs-graph'
import type { DocRef } from '../src/docs-index'
import { createTempWorkspace, writeWorkspaceFiles, type TempWorkspace } from './helpers'

/** Event-storming boards in the docs graph (RFC 0044 §3), on a fixture of their own. */
const note = (id: string, kind: Board['notes'][number]['kind'], link?: Board['notes'][number]['link']): Board['notes'][number] => ({ id, kind, text: id, x: 0, y: 0, ...(link ? { link } : {}) })
const BOARD: Board = {
  boardVersion: 1,
  title: 'Post notifications',
  locale: 'en',
  notes: [
    note('post', 'aggregate', { kind: 'model', name: 'Post' }),
    note('post_again', 'aggregate', { kind: 'model', name: 'Post' }),
    note('post_lower', 'aggregate', { kind: 'model', name: 'post' }),
    note('ghost', 'aggregate', { kind: 'model', name: 'Ghost' }),
    note('invoice', 'aggregate', { kind: 'model', name: 'Post', module: 'billing' }),
    note('published', 'event', { kind: 'event', name: 'PostPublished' }),
    note('loose', 'question'),
  ],
  arrows: [],
  sections: [],
}

const FILES: Record<string, string> = {
  'package.json': '{}',
  'app/Models/Post.ts': "import { defineModel } from '@guren/core'\nimport { posts } from '../../db/schema'\n\nexport class Post extends defineModel(posts) {}\n",
  'docs/boards/post-notifications.board.json': serializeBoard(BOARD),
  'docs/boards/broken.board.json': '{ not json',
}

const doc = (path: string, fields: Partial<DocRef>): DocRef =>
  ({ path, title: path, type: 'entity', entities: [], related: [], links: [], citations: [], hasFrontmatter: true, ...fields }) as unknown as DocRef

describe('boards in the docs graph', () => {
  let workspace: TempWorkspace

  beforeAll(async () => {
    workspace = await createTempWorkspace('guren-cli-docs-graph-boards-')
    await writeWorkspaceFiles(workspace.dir, FILES)
  })

  afterAll(async () => {
    await workspace.cleanup()
  })

  test('should judge each model link as board:status does, by its exact name and module, and report a board that will not read', async () => {
    const { boards, unread } = await loadDocsGraphBoards(workspace.dir)
    expect(boards).toEqual([{
      file: 'docs/boards/post-notifications.board.json',
      title: 'Post notifications',
      // In note-id order, as `serializeBoard()` writes the notes.
      models: [
        { name: 'Ghost', exists: false },
        { name: 'Post', module: 'billing', exists: false },
        { name: 'Post', exists: true },
        { name: 'post', exists: false },
      ],
    }])
    expect(unread).toHaveLength(1)
    expect(unread[0]).toContain('docs/boards/broken.board.json')
  })

  test('should keep a board a doc links to a board, and share one entity node whatever the spelling, its edge the worst verdict', () => {
    const boards = {
      boards: [
        { file: 'docs/boards/a.board.json', title: 'A', models: [{ name: 'Post', exists: true }, { name: 'post', exists: false }, { name: 'Ghost', exists: false }] },
        { file: 'docs/boards/b.board.json', title: 'B', models: [{ name: 'POST', exists: false }, { name: 'ghost', exists: false }] },
      ],
      unread: [],
    }
    const docs = [doc('docs/entities/Post.md', { entities: ['post'], links: ['../boards/a.board.json'] }), doc('docs/adr/0001.md', { entities: ['Post'] })]
    const graph = buildDocsGraph(docs, [], [], boards)
    expect(graph.edges.filter((edge) => edge.relation === 'governs').map((edge) => edge.to)).toEqual(['entity:post', 'entity:post'])
    expect(graph.nodes.filter((node) => node.kind !== 'doc')).toEqual([
      { id: 'docs/boards/a.board.json', kind: 'board', label: 'A' },
      { id: 'docs/boards/b.board.json', kind: 'board', label: 'B' },
      { id: 'entity:post', kind: 'entity', label: 'post' },
      { id: 'entity:Ghost', kind: 'entity', label: 'Ghost' },
    ])
    expect(graph.edges.filter((edge) => edge.relation === 'names')).toEqual([
      { from: 'docs/boards/a.board.json', to: 'entity:post', relation: 'names', verdict: 'warn' },
      { from: 'docs/boards/a.board.json', to: 'entity:Ghost', relation: 'names', verdict: 'warn' },
      { from: 'docs/boards/b.board.json', to: 'entity:post', relation: 'names', verdict: 'warn' },
      { from: 'docs/boards/b.board.json', to: 'entity:Ghost', relation: 'names', verdict: 'warn' },
    ])
    expect(graph.unread).toBeUndefined()
  })

  test('should reach a board through docs:graph --entity, and carry what would not read', async () => {
    const report = await buildDocsGraphReport({ cwd: workspace.dir, entity: 'post' })
    expect(report.nodes.map((node) => `${node.kind} ${node.id}`)).toEqual(['board docs/boards/post-notifications.board.json', 'entity entity:Post'])
    expect(report.edges).toEqual([{ from: 'docs/boards/post-notifications.board.json', to: 'entity:Post', relation: 'names', verdict: 'warn' }])
    expect(report.unread?.[0]).toContain('docs/boards/broken.board.json')
  })

  test('should list boards with their titles, and what would not read, in the markdown report', () => {
    const graph = buildDocsGraph([], [], [], { boards: [{ file: 'docs/boards/a.board.json', title: 'A', models: [] }], unread: ['docs/boards/b.board.json is not valid JSON'] })
    const text = renderDocsGraphMarkdown({ focus: [], ...graph })
    expect(text).toContain('## Boards (1)\n- docs/boards/a.board.json — A\n')
    expect(text).toContain('## Not read (1)\n- docs/boards/b.board.json is not valid JSON\n')
  })
})
