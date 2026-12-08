import { describe, expect, test } from 'bun:test'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { DrizzleAdapter } from '../src/adapters/drizzle-adapter'
import { Model, type PlainObject } from '../src/Model'
import type { ORMAdapterAdvanced } from '../src/QueryBuilder'
import { SoftDeletes } from '../src/SoftDeletes'
import { useSqlite } from './sqlite-fixture'

// Against the real bun:sqlite driver: the count comes from the driver's own
// `changes`, which a mocked adapter would decide for itself.

const notesTable = sqliteTable('notes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
})

type NoteRecord = typeof notesTable.$inferSelect

class Note extends Model<NoteRecord> {
  static override table = notesTable
  static override fillable = ['title']
}

class TrashableNote extends SoftDeletes(Model<NoteRecord>) {
  static override table = notesTable
}

const DDL = `
  CREATE TABLE notes (id integer primary key autoincrement, title text not null, deleted_at integer);
  INSERT INTO notes (title) VALUES ('a'), ('a'), ('a'), ('b'), ('b');
`

describe('bulk update and delete with { returning: false } (bun:sqlite)', () => {
  const log: string[] = []
  const sqlite = useSqlite(DDL, { log })

  const titles = () => sqlite().query('SELECT title FROM notes ORDER BY id').all().map((row) => (row as { title: string }).title)

  test('should update without RETURNING and resolve to the rows matched', async () => {
    const count = await Note.where({ title: 'a' }).update({ title: 'c' }, { returning: false })

    expect(count).toBe(3)
    expect(log).toEqual(['update "notes" set "title" = ? where "notes"."title" = ?'])
    expect(titles()).toEqual(['c', 'c', 'c', 'b', 'b'])
  })

  test('should resolve to 0 when the condition matches nothing', async () => {
    expect(await Note.where({ title: 'z' }).update({ title: 'c' }, { returning: false })).toBe(0)
    expect(await Note.where({ title: 'z' }).delete({ returning: false })).toBe(0)
  })

  test('should apply fillable to update({ returning: false }) as it does without the option', async () => {
    await expect(Note.where({ title: 'a' }).update({ deletedAt: null }, { returning: false })).rejects.toThrow('deletedAt')
    expect(log).toEqual([])
  })

  test('should forceUpdate without RETURNING', async () => {
    const count = await Note.where({ title: 'b' }).forceUpdate({ title: 'd' }, { returning: false })

    expect(count).toBe(2)
    expect(log).toEqual(['update "notes" set "title" = ? where "notes"."title" = ?'])
  })

  test('should delete without RETURNING and resolve to the rows deleted', async () => {
    const count = await Note.where({ title: 'a' }).delete({ returning: false })

    expect(count).toBe(3)
    expect(log).toEqual(['delete from "notes" where "notes"."title" = ?'])
    expect(titles()).toEqual(['b', 'b'])
  })

  test('should mark rows deleted on a SoftDeletes model and count them', async () => {
    const count = await TrashableNote.where({ title: 'a' }).delete({ returning: false })

    expect(count).toBe(3)
    expect(log).toHaveLength(1)
    expect(log[0]).toStartWith('update "notes" set "deleted_at" = ?')
    expect(log[0]).not.toContain('returning')
    expect(sqlite().query('SELECT COUNT(*) AS n FROM notes WHERE deleted_at IS NOT NULL').get()).toEqual({ n: 3 })
  })

  test('should run inside the transaction it is handed', async () => {
    await expect(Note.transaction(async (trx) => {
      expect(await Note.newQuery({ trx }).where({ title: 'a' }).delete({ returning: false })).toBe(3)
      throw new Error('roll back')
    })).rejects.toThrow('roll back')

    expect(titles()).toEqual(['a', 'a', 'a', 'b', 'b'])
  })

  test('should keep RETURNING and the first row without the option', async () => {
    const updated = await Note.where({ title: 'a' }).update({ title: 'c' })
    const deleted = await Note.where({ title: 'b' }).delete()

    expect(updated).toMatchObject({ id: 1, title: 'c' })
    expect(deleted).toMatchObject({ id: 4, title: 'b' })
    expect(log.every((sql) => sql.includes('returning'))).toBe(true)
  })

  test('should keep RETURNING with { returning: true }', async () => {
    expect(await Note.where({ title: 'a' }).update({ title: 'c' }, { returning: true })).toMatchObject({ id: 1 })
    expect(log[0]).toContain('returning')
  })
})

describe('bulk writes with { returning: false } on an adapter that cannot count', () => {
  const sqlite = useSqlite(DDL)

  function rowAdapter(): ORMAdapterAdvanced {
    const base = DrizzleAdapter as ORMAdapterAdvanced
    return {
      findMany: base.findMany,
      findUnique: base.findUnique,
      create: base.create,
      update: base.update,
      delete: base.delete,
      updateAdvanced: base.updateAdvanced,
      deleteAdvanced: base.deleteAdvanced,
    }
  }

  class RowAdapterNote extends Model<NoteRecord> {
    static override table = notesTable
    static override fillable = ['title']
  }

  test('should refuse before writing', async () => {
    const previous = Model.getAdapter()
    Model.useAdapter(rowAdapter())
    try {
      await expect(RowAdapterNote.where({ title: 'a' }).update({ title: 'c' }, { returning: false })).rejects.toThrow('updateCountAdvanced')
      await expect(RowAdapterNote.where({ title: 'a' }).delete({ returning: false })).rejects.toThrow('deleteCountAdvanced')
      expect((await RowAdapterNote.where({ title: 'a' }).delete()) as PlainObject).toMatchObject({ title: 'a' })
    } finally {
      Model.useAdapter(previous)
    }

    expect(sqlite().query("SELECT COUNT(*) AS n FROM notes WHERE title = 'c'").get()).toEqual({ n: 0 })
  })
})
