import type { MySql2Database } from 'drizzle-orm/mysql2'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hotReloadKey, releaseActiveConnection, replaceActiveConnection } from './active-connections'
import { DrizzleAdapter } from './adapters/drizzle-adapter'
import { buildMigrationStatus, describeConnectionEndpoint, describeDatabaseFailure, isMissingTrackerTable, migrationFailure, seedFailure, inspectMigrationsFolder, listLocalMigrations, migrateAndReport, noMigrationsToRun, type AppliedMigrationRow, type MigrationRunSummary, type MigrationStatusEntry } from './migration-utils'
import { runSeeders, type SeederRunSummary } from './seeder'
import type { DestructiveMigrationMode } from './migration-guard'
import { singleFlight } from './single-flight'
import { connectionSettings, resolveFor, type ConnectionContext, type ConnectionResolver } from './connection-context'
import { describeServerDatabase, type DatabaseDescription } from './database-description'
import { publicKeyRetrievalDefault } from './mysql-key-retrieval'

type MySqlConnectionOptions = Record<string, unknown>
type MySql2Drizzle = typeof import('drizzle-orm/mysql2')
type CreatePool = typeof import('mysql2')['createPool']
type MySqlPool = ReturnType<CreatePool>
type DrizzleConfig = Exclude<Parameters<MySql2Drizzle['drizzle']>[0], string>

// Lazy so importing @guren/orm does not require `mysql2`. `createPool` comes
// from mysql2's callback API on purpose: handed a `connection:`, drizzle builds
// its own pool through `mysql2/promise`, whose wrapper exposes no `.config` for
// the driver to write `supportBigNumbers` onto, so every query throws before
// reaching a socket. Pools built here go to `drizzle({ client })` instead.
async function loadMySqlModules(): Promise<{
  drizzle: MySql2Drizzle['drizzle']
  migrate: typeof import('drizzle-orm/mysql2/migrator')['migrate']
  createPool: CreatePool
  driverVersion: string | undefined
}> {
  try {
    const [{ drizzle }, { migrate }, { createPool }, driverVersion] = await Promise.all([
      import('drizzle-orm/mysql2'),
      import('drizzle-orm/mysql2/migrator'),
      import('mysql2'),
      readDriverVersion(),
    ])
    return { drizzle, migrate, createPool, driverVersion }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `createMySqlDatabase() requires the "mysql2" package. Install it with \`bun add mysql2\`. (${reason})`,
    )
  }
}

async function readDriverVersion(): Promise<string | undefined> {
  try {
    const manifest = (await import('mysql2/package.json', { with: { type: 'json' } })) as { default?: { version?: unknown } }
    const version = manifest.default?.version
    return typeof version === 'string' ? version : undefined
  } catch {
    return undefined
  }
}

export interface MySqlDatabaseOptions {
  migrationsFolder: string | URL
  /**
   * What a boot or `migrateDatabase()` does with a pending migration that drops,
   * narrows or renames without a `-- guren:allow-destructive` comment (RFC 0034):
   * `'warn'` (the v2 default) prints it and applies; `'refuse'` throws first.
   */
  destructiveMigrations?: DestructiveMigrationMode
  connectionString?: ConnectionResolver
  clientOptions?: MySqlConnectionOptions
  seedersFolder?: string | URL
  /**
   * Drizzle relations for RQB v2 (`db.query.*`): `defineRelations(schema, ...)`
   * from `drizzle-orm`, or `relations()` from `drizzle-orm/_relations` for the
   * RQB v1 partial-upgrade path.
   */
  relations?: Record<string, unknown>
}

export interface MySqlDatabase {
  getDatabase(): Promise<MySql2Database>
  /** Applies pending drizzle-kit migrations and reports what the folder held. */
  migrateDatabase(): Promise<MigrationRunSummary>
  closeDatabase(): Promise<void>
  /** `context` reaches `connectionString` here and in every later resolution. */
  configureOrm(context?: ConnectionContext): Promise<void>
  /** Runs every seeder in the configured folder and reports what it held. */
  seedDatabase(): Promise<SeederRunSummary>
  /** Drops every table and view (including the drizzle migration tracker), then re-applies migrations — same end state as `guren db:reset`. */
  resetDatabase(): Promise<MigrationRunSummary>
  /** Per-migration applied state derived from the drizzle-kit journal and the __drizzle_migrations table. */
  migrationStatus(): Promise<MigrationStatusEntry[]>
  /** Whether the migrations folder holds a migration. Reads files only, never the database. */
  hasMigrations(): boolean
  /** Where the database lives for `context`, without connecting (RFC 0033 §3); never carries the connection string. */
  describe(context?: ConnectionContext): DatabaseDescription
}

export function createMySqlDatabase(options: MySqlDatabaseOptions): MySqlDatabase {
  const { migrationsFolder, destructiveMigrations, connectionString, clientOptions, seedersFolder, relations } = options

  const resolvedMigrationsFolder =
    migrationsFolder instanceof URL ? fileURLToPath(migrationsFolder) : resolve(String(migrationsFolder))
  const resolvedSeedersFolder =
    seedersFolder == null ? undefined : seedersFolder instanceof URL ? fileURLToPath(seedersFolder) : resolve(String(seedersFolder))

  let client: MySqlPool | undefined
  let activeKey: string | undefined
  // Captured here, not in the connection factory, so the caller of this factory
  // is the frame that identifies the handle across hot reloads.
  const callSite = new Error().stack

  const settings = connectionSettings()

  /** The one fallback rule, so what `describe()` judges is what a connection opens. */
  function connectionStringFrom(value: string | undefined): string | undefined {
    return (value ?? process.env.DATABASE_URL) || undefined
  }

  function poolOptions(url: string, driverVersion: string | undefined): Parameters<CreatePool>[0] {
    return { uri: url, ...publicKeyRetrievalDefault(url, clientOptions, driverVersion), ...clientOptions }
  }

  function resolveConnectionString(): string {
    const resolved = connectionStringFrom(settings.resolve(connectionString))

    if (!resolved) {
      throw new Error('DATABASE_URL is not set and no connection string was provided.')
    }

    return resolved
  }

  // A reset drops the tracker along with everything else, so the re-apply that
  // follows reads as all-pending. Reporting it would put the whole migration
  // list on the console for every `db:reset` and every `resetDatabase()` in a
  // test's `beforeEach`, which is where the report stops being readable.
  let reapplyingAfterReset = false

  /**
   * Tracker rows over an open handle. Only a missing tracker means "nothing
   * applied": a denied SELECT or an unreachable server must not read as
   * all-pending.
   */
  async function readAppliedMigrations(adminDb: MySql2Database): Promise<AppliedMigrationRow[]> {
    const { sql } = await import('drizzle-orm')
    try {
      const [rows] = (await adminDb.execute(
        sql.raw('SELECT name, applied_at FROM __drizzle_migrations'),
      )) as unknown as [Array<{ name: string | null; applied_at: string | Date | null }>]
      return rows.map((row) => ({ name: row.name, appliedAt: row.applied_at }))
    } catch (error) {
      if (isMissingTrackerTable(error, 'mysql')) return []
      throw error
    }
  }

  const migrations = singleFlight(async (): Promise<MigrationRunSummary> => {
    // Read and cleared before the first await, so it describes this attempt and
    // not one a later reset started.
    const report = !reapplyingAfterReset
    reapplyingAfterReset = false

    // Resolved below, not up front: resolveConnectionString() throws when
    // nothing is configured, so it must not run before the early return.
    let endpoint: string | undefined

    try {
      const summary = inspectMigrationsFolder(resolvedMigrationsFolder)
      if (summary.migrationsFound === 0) {
        return noMigrationsToRun(summary)
      }

      const { drizzle, migrate, createPool, driverVersion } = await loadMySqlModules()
      const url = resolveConnectionString()
      endpoint = describeConnectionEndpoint(url)
      const migrationClient = createPool(poolOptions(url, driverVersion))

      try {
        const migrationDb = drizzle({
          client: migrationClient,
          ...(relations ? { relations } : {}),
        } as DrizzleConfig)
        // Over the migration pool: a second admin pool here would cost a
        // connect on every cold start.
        await migrateAndReport(resolvedMigrationsFolder, {
          destructiveMigrations,
          dialect: 'mysql',
          readApplied: report ? () => readAppliedMigrations(migrationDb as unknown as MySql2Database) : undefined,
          migrate: () => migrate(migrationDb, { migrationsFolder: resolvedMigrationsFolder }),
        })
      } finally {
        await closePool(migrationClient)
      }

      return summary
    } catch (error) {
      throw migrationFailure(error, endpoint)
    }
  })

  const database = singleFlight(async (): Promise<MySql2Database> => {
    await migrations.get()
    const { drizzle, createPool, driverVersion } = await loadMySqlModules()
    const url = resolveConnectionString()
    // Held locally as well as in closure state: a newer evaluation may close
    // this client while the await below is suspended, which clears `client`.
    const activeClient = createPool(poolOptions(url, driverVersion))
    client = activeClient

    activeKey = hotReloadKey('mysql', callSite, url)
    if (activeKey) {
      await replaceActiveConnection(activeKey, closeDatabase)
    }

    return drizzle({
      client: activeClient,
      ...(relations ? { relations } : {}),
    } as DrizzleConfig) as unknown as MySql2Database
  })

  async function closeDatabase(): Promise<void> {
    if (!client) {
      return
    }

    const key = activeKey
    activeKey = undefined

    try {
      await closePool(client)
    } finally {
      client = undefined
      database.reset()
      if (key) {
        releaseActiveConnection(key, closeDatabase)
      }
    }
  }

  async function configureOrm(context?: ConnectionContext): Promise<void> {
    if (settings.remember(context)) {
      await closeDatabase()
      migrations.reset()
    }
    const db = await database.get()
    DrizzleAdapter.configure(db as unknown as Parameters<typeof DrizzleAdapter.configure>[0])
  }

  async function seedDatabase(): Promise<SeederRunSummary> {
    if (!resolvedSeedersFolder) {
      throw new Error('No seeders folder configured. Provide "seedersFolder" when calling createMySqlDatabase().')
    }

    const db = await database.get()
    try {
      // Awaited inside the try so a seeder that throws still reaches seedFailure().
      return await runSeeders(db, resolvedSeedersFolder)
    } catch (error) {
      throw seedFailure(error, describeConnectionEndpoint(resolveConnectionString()))
    }
  }

  async function withAdminDb<T>(callback: (db: MySql2Database) => Promise<T>): Promise<T> {
    const { drizzle, createPool, driverVersion } = await loadMySqlModules()
    const url = resolveConnectionString()
    const adminClient = createPool(poolOptions(url, driverVersion))
    const adminDb = drizzle({ client: adminClient } as DrizzleConfig) as unknown as MySql2Database

    try {
      return await callback(adminDb)
    } catch (error) {
      // Rethrowing raw would surface the driver's bare code with no message.
      throw new Error(describeDatabaseFailure(error, describeConnectionEndpoint(url)))
    } finally {
      await closePool(adminClient)
    }
  }

  async function resetDatabase(): Promise<MigrationRunSummary> {
    const { sql } = await import('drizzle-orm')

    await withAdminDb(async (adminDb) => {
      // information_schema.tables lists views alongside base tables, and MySQL
      // answers DROP TABLE on a view with a warning rather than an error — so
      // dropping every row as a table leaves views standing behind a
      // successful-looking reset. Hence table_type.
      const [rows] = (await adminDb.execute(
        sql.raw(
          'SELECT table_name AS name, table_type AS type FROM information_schema.tables WHERE table_schema = DATABASE()',
        ),
      )) as unknown as [Array<{ name: string; type: string }>]

      await adminDb.execute(sql.raw('SET FOREIGN_KEY_CHECKS = 0'))
      try {
        for (const { name, type } of rows) {
          const identifier = sql.identifier(name)
          await adminDb.execute(
            type === 'VIEW' ? sql`DROP VIEW IF EXISTS ${identifier}` : sql`DROP TABLE IF EXISTS ${identifier}`,
          )
        }
      } finally {
        await adminDb.execute(sql.raw('SET FOREIGN_KEY_CHECKS = 1'))
      }
    })

    // A reset ends on a migrated database, like `guren db:reset`. Dropping the
    // memo re-applies from scratch; a caller that then migrates again hits the
    // fresh memo and no-ops.
    migrations.reset()
    reapplyingAfterReset = true
    return migrations.get()
  }

  function hasMigrations(): boolean {
    return listLocalMigrations(resolvedMigrationsFolder).length > 0
  }

  async function migrationStatus(): Promise<MigrationStatusEntry[]> {
    const localMigrations = listLocalMigrations(resolvedMigrationsFolder)
    if (localMigrations.length === 0) return []

    return buildMigrationStatus(localMigrations, await withAdminDb(readAppliedMigrations))
  }

  return {
    getDatabase: database.get,
    migrateDatabase: migrations.get,
    closeDatabase,
    configureOrm,
    seedDatabase,
    resetDatabase,
    migrationStatus,
    hasMigrations,
    describe(context) {
      return describeServerDatabase('mysql', connectionStringFrom(resolveFor(connectionString, context)), clientOptions)
    },
  }
}

async function closePool(pool: MySqlPool): Promise<void> {
  await new Promise<void>((resolveClose, rejectClose) => {
    pool.end((error) => (error ? rejectClose(error) : resolveClose()))
  })
}

