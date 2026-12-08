import { Database } from 'bun:sqlite'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Model } from '../src/Model'
import { DrizzleAdapter } from '../src/adapters/drizzle-adapter'
import { CONCURRENT_READS } from '../src/internal-keys'

export const countries = sqliteTable('countries', { id: integer('id').primaryKey(), name: text('name').notNull() })
export const people = sqliteTable('people', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  countryId: integer('country_id').notNull(),
})
export const profiles = sqliteTable('profiles', {
  id: integer('id').primaryKey(),
  personId: integer('person_id').notNull(),
  bio: text('bio').notNull(),
})
export const articles = sqliteTable('articles', {
  id: integer('id').primaryKey(),
  title: text('title').notNull(),
  personId: integer('person_id').notNull(),
})
export const clips = sqliteTable('clips', { id: integer('id').primaryKey(), title: text('title').notNull() })
export const pictures = sqliteTable('pictures', {
  id: integer('id').primaryKey(),
  url: text('url').notNull(),
  imageableType: text('imageable_type').notNull(),
  imageableId: integer('imageable_id').notNull(),
})

const DDL = `
create table countries (id integer primary key, name text not null);
create table people (id integer primary key, name text not null, country_id integer not null);
create table profiles (id integer primary key, person_id integer not null, bio text not null);
create table articles (id integer primary key, title text not null, person_id integer not null);
create table clips (id integer primary key, title text not null);
create table pictures (id integer primary key, url text not null, imageable_type text not null, imageable_id integer not null);
insert into countries values (1, 'JP'), (2, 'FR'), (3, 'BR');
insert into people values (1, 'Aiko', 1), (2, 'Ben', 2), (3, 'Chie', 1), (4, 'Dan', 3);
insert into profiles values (1, 1, 'b1'), (2, 3, 'b3'), (3, 4, 'b4');
insert into articles values (1, 'a1', 1), (2, 'a2', 1), (3, 'a3', 2), (4, 'a4', 3), (5, 'a5', 1), (6, 'a6', 1), (7, 'a7', 1);
insert into clips values (1, 'v1'), (2, 'v2');
insert into pictures values (1, 'i1', 'Article', 1), (2, 'i2', 'Article', 1), (3, 'i3', 'Clip', 2), (4, 'i4', 'Article', 4), (5, 'i5', 'Clip', 1), (6, 'i6', 'Article', 9);
`

/** What one wrapped adapter does and has seen; tests set the hooks. */
export interface RelationReadControl {
  concurrent: boolean
  delayMs: (table: string, call: number, method: string) => number
  afterRead: (table: string, call: number, method: string) => void
  tables: string[]
  calls: number
  inFlight: number
  maxInFlight: number
}

const PASS_THROUGH = new Set<PropertyKey>(['configure', 'getDatabase', 'maxInListSize', 'executor', 'queueExecution', 'transaction'])

function tableName(table: unknown): string {
  return (table as Record<symbol, string | undefined>)[Symbol.for('drizzle:Name')] ?? ''
}

function newControl(): RelationReadControl {
  return { concurrent: true, delayMs: () => 0, afterRead: () => undefined, tables: [], calls: 0, inFlight: 0, maxInFlight: 0 }
}

// `probe: false` hides CONCURRENT_READS, the shape of a custom adapter that never opted in.
function wrapAdapter(control: RelationReadControl, probe: boolean): unknown {
  const target = DrizzleAdapter as unknown as Record<PropertyKey, unknown>
  return new Proxy(target, {
    get(base, key) {
      const value = Reflect.get(base, key)
      if (key === CONCURRENT_READS) {
        if (!probe) return undefined
        return (options: unknown) => control.concurrent && (value as (o: unknown) => boolean).call(base, options)
      }
      if (typeof value !== 'function') return value
      if (PASS_THROUGH.has(key)) return value.bind(base)
      return async (...args: unknown[]) => {
        const table = tableName(args[0])
        control.calls += 1
        const call = control.calls
        control.tables.push(table)
        control.inFlight += 1
        control.maxInFlight = Math.max(control.maxInFlight, control.inFlight)
        try {
          const ms = control.delayMs(table, call, String(key))
          if (ms > 0) await Bun.sleep(ms)
          const result = await (value as (...a: unknown[]) => unknown).apply(base, args)
          control.afterRead(table, call, String(key))
          return result
        } finally {
          control.inFlight -= 1
        }
      }
    },
  })
}

/**
 * One in-memory database behind two wrappers of the real Drizzle adapter: `Base`
 * models use one that allows overlap while `control.concurrent` holds, `PlainBase`
 * models one with no CONCURRENT_READS at all. Each wrapper counts its own reads.
 */
export function openRelationsSqlite(): {
  control: RelationReadControl
  plain: RelationReadControl
  Base: typeof Model
  PlainBase: typeof Model
  sqlite: Database
  drain(): Promise<void>
  close(): void
} {
  const sqlite = new Database(':memory:')
  sqlite.exec(DDL)
  DrizzleAdapter.configure(drizzle({ client: sqlite }) as never)
  const control = newControl()
  const plain = newControl()

  class Base extends Model {}
  Base.useAdapter(wrapAdapter(control, true) as never)
  class PlainBase extends Model {}
  PlainBase.useAdapter(wrapAdapter(plain, false) as never)

  return {
    control,
    plain,
    Base,
    PlainBase,
    sqlite,
    // A read the caller discarded may still be running; wait for it before the next count.
    async drain() {
      while (control.inFlight > 0 || plain.inFlight > 0) await Bun.sleep(1)
      for (const each of [control, plain]) {
        each.calls = 0
        each.maxInFlight = 0
        each.tables = []
      }
    },
    close() {
      sqlite.close()
    },
  }
}
