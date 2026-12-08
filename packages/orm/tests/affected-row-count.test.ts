import { describe, expect, test } from 'bun:test'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { DrizzleAdapter } from '../src/adapters/drizzle-adapter'
import type { DrizzleDatabase } from '../src/adapters/drizzle-types'

const items = pgTable('items', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
})

/** A postgres-js `Result`: an array of the returned rows that also carries the command's `count`. */
function postgresJsResult(count: number): unknown {
  return Object.assign([], { count, command: 'UPDATE' })
}

/**
 * What each driver resolves a write without RETURNING to, as its drizzle
 * session hands it back. Builders are thenables, as drizzle's are.
 */
const DRIVER_RESULTS: Array<[string, unknown]> = [
  ['postgres-js', postgresJsResult(4)],
  ['mysql2', [{ fieldCount: 0, affectedRows: 4, insertId: 0, changedRows: 2 }, undefined]],
  ['bun:sqlite', { changes: 4, lastInsertRowid: 0 }],
  ['D1', { success: true, results: [], meta: { changes: 4, rows_written: 8, last_row_id: 0 } }],
  ['AWS Data API', { numberOfRecordsUpdated: 4, records: undefined, rows: [] }],
  ['node-postgres', { rowCount: 4, rows: [], command: 'UPDATE' }],
  ['libsql', { rowsAffected: 4, rows: [], columns: [] }],
]

/** A database whose update and delete resolve to `result` and record whether RETURNING was asked for. */
function databaseResolvingTo(result: unknown): { returningCalls: number } {
  const state = { returningCalls: 0 }
  const builder = (): Record<string, unknown> => {
    const query: Record<string, unknown> = {
      set: () => query,
      where: () => query,
      returning: async () => {
        state.returningCalls += 1
        return []
      },
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject),
    }
    return query
  }
  const db = {
    select: () => ({ from: () => ({}) }),
    insert: () => ({ values: () => ({}) }),
    update: builder,
    delete: builder,
  }
  DrizzleAdapter.configure(db as unknown as DrizzleDatabase)
  return state
}

describe('DrizzleAdapter.updateCountAdvanced and deleteCountAdvanced', () => {
  for (const [driver, result] of DRIVER_RESULTS) {
    test(`should read the count ${driver} reports, without RETURNING`, async () => {
      const state = databaseResolvingTo(result)

      expect(await DrizzleAdapter.updateCountAdvanced?.(items, [], { name: 'x' })).toBe(4)
      expect(await DrizzleAdapter.deleteCountAdvanced?.(items, [])).toBe(4)
      expect(state.returningCalls).toBe(0)
    })
  }

  test('should read a count of 0 as 0', async () => {
    databaseResolvingTo(postgresJsResult(0))

    expect(await DrizzleAdapter.deleteCountAdvanced?.(items, [])).toBe(0)
  })

  test('should throw rather than guess when the driver reports no count', async () => {
    databaseResolvingTo([])

    await expect(DrizzleAdapter.updateCountAdvanced!(items, [], { name: 'x' })).rejects.toThrow('reported no count')
    await expect(DrizzleAdapter.deleteCountAdvanced!(items, [])).rejects.toThrow('reported no count')
  })
})
