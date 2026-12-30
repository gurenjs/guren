import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type postgres from 'postgres'
import { hotReloadKey, releaseActiveConnection, replaceActiveConnection } from './active-connections'
import { compileSelectsOn } from './adapters/compiled-selects'
import { DrizzleAdapter } from './adapters/drizzle-adapter'
import { buildMigrationStatus, describeConnectionEndpoint, describeDatabaseFailure, isMissingTrackerTable, migrationFailure, seedFailure, inspectMigrationsFolder, listLocalMigrations, migrateAndReport, noMigrationsToRun, type AppliedMigrationRow, type MigrationRunSummary, type MigrationStatusEntry } from './migration-utils'
import { runSeeders, type SeederRunSummary } from './seeder'
import type { DestructiveMigrationMode } from './migration-guard'
import { singleFlight } from './single-flight'
import { connectionSettings, resolveFor, type ConnectionContext, type ConnectionResolver } from './connection-context'
import { describeServerDatabase, type DatabaseDescription } from './database-description'
import { withPreparedStatements } from './prepared-statements'

type PostgresJsDrizzle = typeof import('drizzle-orm/postgres-js')
type DrizzleConfig = Exclude<Parameters<PostgresJsDrizzle['drizzle']>[0], string>

/** The app client's `max`; docs/en and docs/ja `guides/database.md` state it. */
const DEFAULT_POOL_SIZE = 10

// The postgres driver packages are loaded lazily so importing @guren/orm
// does not require `postgres` to be installed (e.g. SQLite-only apps).
async function loadPostgresModules(): Promise<{
  drizzle: PostgresJsDrizzle['drizzle']
  migrate: typeof import('drizzle-orm/postgres-js/migrator')['migrate']
  postgres: typeof postgres
}> {
  try {
    const [{ drizzle }, { migrate }, postgresModule] = await Promise.all([
      import('drizzle-orm/postgres-js'),
      import('drizzle-orm/postgres-js/migrator'),
      import('postgres'),
    ])
    return { drizzle, migrate, postgres: postgresModule.default }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `createPostgresDatabase() requires the "postgres" package. Install it with \`bun add postgres\`. (${reason})`,
    )
  }
}

export interface PostgresDatabaseOptions {
  migrationsFolder: string | URL
  /**
   * What a boot or `migrateDatabase()` does with a pending migration that drops,
   * narrows or renames without a `-- guren:allow-destructive` comment (RFC 0034):
   * `'warn'` (the v2 default) prints it and applies; `'refuse'` throws first.
   */
  destructiveMigrations?: DestructiveMigrationMode
  connectionString?: ConnectionResolver
  /**
   * Options for the `postgres` client. `prepare: true` also sends the ORM's own
   * queries as named prepared statements, one round trip each instead of two;
   * leave it out behind a pooler that gives each transaction another connection.
   */
  clientOptions?: postgres.Options<Record<string, never>>
  seedersFolder?: string | URL
  /**
   * Drizzle relations for RQB v2 (`db.query.*`): `defineRelations(schema, ...)`
   * from `drizzle-orm`, or `relations()` from `drizzle-orm/_relations` for the
   * RQB v1 partial-upgrade path.
   */
  relations?: Record<string, unknown>
}

export interface PostgresDatabase {
  getDatabase(): Promise<PostgresJsDatabase>
  /** Applies pending drizzle-kit migrations and reports what the folder held. */
  migrateDatabase(): Promise<MigrationRunSummary>
  closeDatabase(): Promise<void>
  /** `context` reaches `connectionString` here and in every later resolution. */
  configureOrm(context?: ConnectionContext): Promise<void>
  /** Runs every seeder in the configured folder and reports what it held. */
  seedDatabase(): Promise<SeederRunSummary>
  /** Drops the public schema (and the drizzle tracker schema), then re-applies migrations — same end state as `guren db:reset`. */
  resetDatabase(): Promise<MigrationRunSummary>
  /** Per-migration applied state derived from the drizzle-kit journal and drizzle.__drizzle_migrations. */
  migrationStatus(): Promise<MigrationStatusEntry[]>
  /** Whether the migrations folder holds a migration. Reads files only, never the database. */
  hasMigrations(): boolean
  /** Where the database lives for `context`, without connecting (RFC 0033 §3); never carries the connection string. */
  describe(context?: ConnectionContext): DatabaseDescription
}

export function createPostgresDatabase(options: PostgresDatabaseOptions): PostgresDatabase {
  const { migrationsFolder, destructiveMigrations, connectionString, clientOptions, seedersFolder, relations } = options

  const resolvedMigrationsFolder =
    migrationsFolder instanceof URL ? fileURLToPath(migrationsFolder) : resolve(String(migrationsFolder))
  const resolvedSeedersFolder =
    seedersFolder == null ? undefined : seedersFolder instanceof URL ? fileURLToPath(seedersFolder) : resolve(String(seedersFolder))

  let client: ReturnType<typeof postgres> | undefined
  let activeKey: string | undefined
  // Captured here, not in the connection factory, so the caller of this factory
  // is the frame that identifies the handle across hot reloads.
  const callSite = new Error().stack

  const settings = connectionSettings()

  /** The one fallback rule, so what `describe()` judges is what a connection opens. */
  function connectionStringFrom(value: string | undefined): string | undefined {
    return (value ?? process.env.DATABASE_URL) || undefined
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
   * Tracker rows over an open client. Only a missing tracker means "nothing
   * applied": a denied SELECT, a broken schema, or an unreachable server must
   * not read as all-pending.
   */
  async function readAppliedMigrations(client: ReturnType<typeof postgres>): Promise<AppliedMigrationRow[]> {
    try {
      const rows = await client.unsafe('SELECT name FROM drizzle.__drizzle_migrations')
      return rows.map((row) => ({ name: (row as unknown as { name: string | null }).name, appliedAt: null }))
    } catch (error) {
      if (isMissingTrackerTable(error, 'postgres')) return []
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

      const { drizzle, migrate, postgres: postgresFactory } = await loadPostgresModules()
      const url = resolveConnectionString()
      endpoint = describeConnectionEndpoint(url)
      const migrationClient = postgresFactory(url, {
        max: 1,
        ...clientOptions,
      })

      try {
        const db = drizzle({ client: migrationClient, ...(relations ? { relations } : {}) } as DrizzleConfig)
        // Over the migration client: a second admin connection here would cost
        // a round trip on every cold start.
        await migrateAndReport(resolvedMigrationsFolder, {
          destructiveMigrations,
          dialect: 'postgres',
          readApplied: report ? () => readAppliedMigrations(migrationClient) : undefined,
          migrate: () => migrate(db, { migrationsFolder: resolvedMigrationsFolder }),
        })
      } finally {
        await migrationClient.end({ timeout: 0 })
      }

      return summary
    } catch (error) {
      throw migrationFailure(error, endpoint)
    }
  })

  const database = singleFlight(async (): Promise<PostgresJsDatabase> => {
    await migrations.get()
    const { drizzle, postgres: postgresFactory } = await loadPostgresModules()
    const url = resolveConnectionString()
    // Held locally as well as in closure state: a newer evaluation may close
    // this client while the await below is suspended, which clears `client`.
    // A pool, so one open transaction does not stall every other request; the
    // migration and admin clients stay at one connection. Sockets open on demand.
    const activeClient = postgresFactory(url, {
      max: DEFAULT_POOL_SIZE,
      ...clientOptions,
    })
    client = activeClient

    activeKey = hotReloadKey('postgres', callSite, url)
    if (activeKey) {
      await replaceActiveConnection(activeKey, closeDatabase)
    }

    const prepares = clientOptions?.prepare === true
    const db = drizzle({
      client: prepares ? withPreparedStatements(activeClient) : activeClient,
      ...(relations ? { relations } : {}),
    } as DrizzleConfig)
    if (prepares) compileSelectsOn(db)
    // The application's own handle on the client keeps the options it passes.
    db.$client = activeClient
    return db as unknown as PostgresJsDatabase
  })

  async function closeDatabase(): Promise<void> {
    if (!client) {
      return
    }

    const key = activeKey
    activeKey = undefined

    try {
      await client.end({ timeout: 0 })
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
      throw new Error('No seeders folder configured. Provide "seedersFolder" when calling createPostgresDatabase().')
    }

    const db = await database.get()
    try {
      // Awaited inside the try so a seeder that throws still reaches seedFailure().
      return await runSeeders(db, resolvedSeedersFolder)
    } catch (error) {
      throw seedFailure(error, describeConnectionEndpoint(resolveConnectionString()))
    }
  }

  async function withAdminClient<T>(callback: (client: ReturnType<typeof postgres>) => Promise<T>): Promise<T> {
    const { postgres: postgresFactory } = await loadPostgresModules()
    const url = resolveConnectionString()
    const adminClient = postgresFactory(url, {
      max: 1,
      ...clientOptions,
    })
    try {
      return await callback(adminClient)
    } catch (error) {
      // postgres-js reports an unreachable server as an AggregateError whose
      // message is empty, so rethrowing raw prints a bare "ERROR" line.
      throw new Error(describeDatabaseFailure(error, describeConnectionEndpoint(url)))
    } finally {
      await adminClient.end({ timeout: 0 })
    }
  }

  async function resetDatabase(): Promise<MigrationRunSummary> {
    await withAdminClient(async (adminClient) => {
      await adminClient.unsafe('DROP SCHEMA IF EXISTS public CASCADE')
      await adminClient.unsafe('CREATE SCHEMA public')
      await adminClient.unsafe('DROP SCHEMA IF EXISTS drizzle CASCADE')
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

    return buildMigrationStatus(localMigrations, await withAdminClient(readAppliedMigrations))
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
      return describeServerDatabase('postgres', connectionStringFrom(resolveFor(connectionString, context)), clientOptions)
    },
  }
}

