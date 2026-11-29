import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { serializeBoard, type Board } from '../src/board/schema'
import { buildDocsGraph, loadDocsGraphBoards, renderDocsGraphMarkdown } from '../src/docs-graph'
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
    note('post_again', 'aggregate', { kind: 'model', name: 'post' }),
    note('ghost', 'aggregate', { kind: 'model', name: 'Ghost' }),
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

describe('boards in the docs graph', () => {
  let workspace: TempWorkspace

  beforeAll(async () => {
    workspace = await createTempWorkspace('guren-cli-docs-graph-boards-')
    await writeWorkspaceFiles(workspace.dir, FILES)
  })

  afterAll(async () => {
    await workspace.cleanup()
  })

  test('should read each board with its linked models once, judged against the models the app has', async () => {
    expect(await loadDocsGraphBoards(workspace.dir)).toEqual([
      { file: 'docs/boards/post-notifications.board.json', title: 'Post notifications', models: [{ name: 'Post', exists: true }, { name: 'Ghost', exists: false }] },
    ])
  })

  test('should draw a board node naming each entity, a model the app lacks as a warn, and share an entity a doc governs', () => {
    const doc = { path: 'docs/entities/Post.md', title: 'Post', type: 'entity', entities: ['Post'], related: [], links: [], citations: [], hasFrontmatter: true } as unknown as DocRef
    const graph = buildDocsGraph([doc], [], [], [{ file: 'docs/boards/a.board.json', title: 'A', models: [{ name: 'Post', exists: true }, { name: 'Ghost', exists: false }] }])
    expect(graph.nodes.filter((node) => node.kind === 'board' || node.kind === 'entity')).toEqual([
      { id: 'entity:Post', kind: 'entity', label: 'Post' },
      { id: 'docs/boards/a.board.json', kind: 'board', label: 'A' },
      { id: 'entity:Ghost', kind: 'entity', label: 'Ghost' },
    ])
    expect(graph.edges.filter((edge) => edge.relation === 'names')).toEqual([
      { from: 'docs/boards/a.board.json', to: 'entity:Post', relation: 'names', verdict: 'pass' },
      { from: 'docs/boards/a.board.json', to: 'entity:Ghost', relation: 'names', verdict: 'warn' },
    ])
  })

  test('should list boards with their titles in the markdown report', () => {
    const graph = buildDocsGraph([], [], [], [{ file: 'docs/boards/a.board.json', title: 'A', models: [] }])
    expect(renderDocsGraphMarkdown({ focus: [], ...graph })).toContain('## Boards (1)\n- docs/boards/a.board.json — A\n')
  })
})
