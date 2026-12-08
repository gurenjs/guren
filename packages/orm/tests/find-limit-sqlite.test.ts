import { describe, expect, it } from 'bun:test'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Model } from '../src/Model'
import { ModelNotFoundException } from '../src/ModelNotFoundException'
import { useSqlite } from './sqlite-fixture'

// `find(value, key)` on a non-unique key reads one row, not every match.
const membersTable = sqliteTable('members', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  team: text('team').notNull(),
  email: text('email').notNull(),
})

type MemberRecord = typeof membersTable.$inferSelect

class Member extends Model<MemberRecord> {
  static override table = membersTable
}

describe('find() bounds its read (bun:sqlite)', () => {
  const log: string[] = []
  useSqlite(`
    CREATE TABLE members (id integer primary key autoincrement, team text not null, email text not null);
    INSERT INTO members (team, email) VALUES
      ('red', 'a@example.com'),
      ('red', 'b@example.com'),
      ('red', 'c@example.com'),
      ('blue', 'd@example.com');
  `, { log })

  it('renders LIMIT on a primary-key find', async () => {
    const member = await Member.find(2)

    expect(member?.email).toBe('b@example.com')
    expect(log).toHaveLength(1)
    expect(log[0]).toMatch(/where "members"\."id" = \? limit \?$/)
  })

  it('returns the first matching row for a key several rows share', async () => {
    const member = await Member.find('red', 'team')

    expect(member?.id).toBe(1)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatch(/where "members"\."team" = \? limit \?$/)
  })

  it('finds by a unique non-primary key', async () => {
    const member = await Member.findOrFail('d@example.com', 'email')

    expect(member.team).toBe('blue')
  })

  it('returns null, and findOrFail throws a 404, when nothing matches', async () => {
    expect(await Member.find('green', 'team')).toBeNull()

    const error = await Member.findOrFail('green', 'team').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ModelNotFoundException)
    expect((error as ModelNotFoundException).statusCode).toBe(404)
  })
})
