import { Database } from 'bun:sqlite'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Model } from '../src/Model'
import { DrizzleAdapter } from '../src/adapters/drizzle-adapter'
import { CONCURRENT_READS } from '../src/internal-keys'

export const users = sqliteTable('users', { id: integer('id').primaryKey(), name: text('name').notNull() })
export const posts = sqliteTable('posts', {
  id: integer('id').primaryKey(),
  title: text('title').notNull(),
  authorId: integer('author_id').notNull(),
})
export const comments = sqliteTable('comments', {
  id: integer('id').primaryKey(),
  body: text('body').notNull(),
  postId: integer('post_id').notNull(),
  authorId: integer('author_id').notNull(),
})
export const tags = sqliteTable('tags', { id: integer('id').primaryKey(), name: text('name').notNull() })
export const postTags = sqliteTable('post_tags', { postId: integer('post_id').notNull(), tagId: integer('tag_id').notNull() })
export const likes = sqliteTable('likes', { id: integer('id').primaryKey(), postId: integer('post_id').notNull() })

const DDL = `
create table users (id integer primary key, name text not null);
create table posts (id integer primary key, title text not null, author_id integer not null);
create table comments (id integer primary key, body text not null, post_id integer not null, author_id integer not null);
create table tags (id integer primary key, name text not null);
create table post_tags (post_id integer not null, tag_id integer not null);
create table likes (id integer primary key, post_id integer not null);
insert into users values (1, 'Alice'), (2, 'Bob'), (3, 'Cara');
insert into posts values (1, 'p1', 1), (2, 'p2', 1), (3, 'p3', 2), (4, 'p4', 3), (5, 'p5', 2), (6, 'p6', 1), (7, 'p7', 3);
insert into comments values (1, 'c1', 1, 2), (2, 'c2', 1, 3), (3, 'c3', 2, 1), (4, 'c4', 3, 1), (5, 'c5', 5, 3), (6, 'c6', 7, 2);
insert into tags values (1, 't1'), (2, 't2'), (3, 't3');
insert into post_tags values (1, 1), (1, 2), (2, 3), (3, 1), (5, 2), (7, 3);
insert into likes values (1, 1), (2, 1), (3, 2), (4, 6);
`

/** What the delaying adapter does and has seen; tests set the first three. */
export interface ReadControl {
  concurrent: boolean
  delayMs: (table: string) => number
  failOn: (table: string, call: number) => Error | undefined
  calls: number
  inFlight: number
  maxInFlight: number
}

const PASS_THROUGH = new Set<PropertyKey>(['configure', 'getDatabase', 'maxInListSize', 'executor', 'queueExecution', 'transaction'])

function tableName(table: unknown): string {
  return (table as Record<symbol, string | undefined>)[Symbol.for('drizzle:Name')] ?? ''
}

/**
 * A fresh in-memory database behind the real Drizzle adapter, wrapped so every
 * read waits `delayMs` and is counted while in flight. `concurrent: false` makes
 * the adapter refuse overlap, which is the one-at-a-time path to compare against.
 */
export function openDelayedSqlite(): { control: ReadControl; Base: typeof Model; drain(): Promise<void>; close(): void } {
  const sqlite = new Database(':memory:')
  sqlite.exec(DDL)
  DrizzleAdapter.configure(drizzle({ client: sqlite }) as never)
  const control: ReadControl = {
    concurrent: true, delayMs: () => 0, failOn: () => undefined, calls: 0, inFlight: 0, maxInFlight: 0,
  }

  const target = DrizzleAdapter as unknown as Record<PropertyKey, unknown>
  const adapter = new Proxy(target, {
    get(base, key) {
      const value = Reflect.get(base, key)
      if (key === CONCURRENT_READS) {
        return (options: unknown) => control.concurrent && (value as (o: unknown) => boolean).call(base, options)
      }
      if (typeof value !== 'function') return value
      if (PASS_THROUGH.has(key)) return value.bind(base)
      return async (...args: unknown[]) => {
        const table = tableName(args[0])
        control.calls += 1
        const call = control.calls
        control.inFlight += 1
        control.maxInFlight = Math.max(control.maxInFlight, control.inFlight)
        try {
          const ms = control.delayMs(table)
          if (ms > 0) await Bun.sleep(ms)
          const failure = control.failOn(table, call)
          if (failure) throw failure
          return await (value as (...a: unknown[]) => unknown).apply(base, args)
        } finally {
          control.inFlight -= 1
        }
      }
    },
  })

  class Base extends Model {}
  Base.useAdapter(adapter as never)

  return {
    control,
    Base,
    // A read the caller discarded may still be running; wait for it before the next count.
    async drain() {
      while (control.inFlight > 0) await Bun.sleep(1)
      control.calls = 0
      control.maxInFlight = 0
    },
    close() {
      sqlite.close()
    },
  }
}

/** The outcome of `run` as one string, so key order and the error message both count. */
export async function outcomeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    return `value ${JSON.stringify(await run())}`
  } catch (error) {
    return `error ${(error as Error).message}`
  }
}
