import { integer, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core'
import { defineModel, type PlainObject } from '../src/Model'
import type { QueryBuilder } from '../src/QueryBuilder'
import { SoftDeletes } from '../src/SoftDeletes'

type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
function assertType<T extends true>(_value?: T): void {}

const tasks = pgTable('tasks', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  priority: integer('priority').notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
})

class Task extends defineModel(tasks) {}
class TrashableTask extends SoftDeletes(defineModel(tasks)) {}
type TaskRecord = typeof tasks.$inferSelect

// `ReturnType` and `Parameters` read the last overload, which keeps today's signature.
type TaskQuery = QueryBuilder<TaskRecord>
assertType<Equals<Awaited<ReturnType<TaskQuery['update']>>, TaskRecord>>()
assertType<Equals<Parameters<TaskQuery['update']>, [data: PlainObject, options?: { set?: PlainObject }]>>()
assertType<Equals<Awaited<ReturnType<TaskQuery['forceUpdate']>>, TaskRecord>>()
assertType<Equals<Parameters<TaskQuery['forceUpdate']>, [data: PlainObject]>>()
assertType<Equals<Awaited<ReturnType<TaskQuery['delete']>>, number | PlainObject | void>>()

declare const flag: boolean

async function bulkWrites(): Promise<void> {
  // Without the option, update() and delete() resolve as they always have.
  const updated = await Task.where({ priority: 1 }).update({ title: 'x' })
  assertType<Equals<typeof updated, TaskRecord>>()
  const updatedWithSet = await Task.where({ priority: 1 }).update({ title: 'x' }, { set: { priority: 2 } })
  assertType<Equals<typeof updatedWithSet, TaskRecord>>()
  const forced = await Task.where({ priority: 1 }).forceUpdate({ title: 'x' })
  assertType<Equals<typeof forced, TaskRecord>>()
  const deleted = await Task.where({ priority: 1 }).delete()
  assertType<Equals<typeof deleted, number | PlainObject | void>>()

  // `returning: false` narrows each to the number of rows.
  const updateCount = await Task.where({ priority: 1 }).update({ title: 'x' }, { returning: false })
  assertType<Equals<typeof updateCount, number>>()
  const updateCountWithSet = await Task.where({ priority: 1 }).update({ title: 'x' }, { set: { priority: 2 }, returning: false })
  assertType<Equals<typeof updateCountWithSet, number>>()
  const forceCount = await Task.where({ priority: 1 }).forceUpdate({ title: 'x' }, { returning: false })
  assertType<Equals<typeof forceCount, number>>()
  const deleteCount = await Task.where({ priority: 1 }).delete({ returning: false })
  assertType<Equals<typeof deleteCount, number>>()
  const trashCount = await TrashableTask.where({ priority: 1 }).delete({ returning: false })
  assertType<Equals<typeof trashCount, number>>()

  // `returning: true` is the default spelled out.
  const explicit = await Task.where({ priority: 1 }).update({ title: 'x' }, { returning: true })
  assertType<Equals<typeof explicit, TaskRecord>>()

  // A flag known only at run time widens to either result.
  const either = await Task.where({ priority: 1 }).update({ title: 'x' }, { returning: flag })
  assertType<Equals<typeof either, TaskRecord | number>>()
}

void bulkWrites
