import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import * as schema from '@/db/schema'

// THE INTEGRATION HARNESS (TURF-034): a scratch database, every migration replayed, dropped at the end.
//
// WHY THIS EXISTS. All 1391 unit tests mock the database, so they answer "does my code do what I told
// it to" and are structurally incapable of answering "will Postgres accept this". Three defects shipped
// because only the first question was ever asked:
//
//   1. `createVisit` wrote `assigned_crew` without `crew_id`, violating a check constraint added by a
//      later migration. Every visit creation would have failed in production; 910 tests were green.
//   2. A duplicate equipment name returned a 500 rather than an inline error, because the driver's
//      error code lives on `.cause` — and the unit test passed against a hand-built error object that
//      did not have the shape the real driver produces.
//   3. `customers.invoice_delivery_method` defaulted to a value its own check constraint forbade, so a
//      name-only insert was impossible. No test had ever inserted a minimal customer.
//
// A mock cannot see a check constraint, a unique index, or a column default. That is the whole gap.
//
// THIS DOUBLES AS A MIGRATION-REPLAY TEST, which is worth as much as the assertions. `drizzle-kit
// check` catches drift between the schema files and the snapshots; it does NOT catch a migration that
// cannot execute. Replaying from empty on every run proves the migrations build the schema they claim
// to — something currently only ever verified by hand.

/**
 * THE SCRATCH DATABASE NAME, and it is not configurable.
 *
 * `_scratch` is on the disposable allow-list in `src/db/destructive/allowed-database.ts`, so even the
 * destructive guard agrees this is throwaway. Hardcoded rather than read from an environment variable
 * because an override is the thing that gets exported into the wrong shell at 1am — the same reasoning
 * that file gives for having no override of its own.
 */
const SCRATCH_DATABASE = 'turfops_integration_scratch'

/** Databases this harness must never touch, whatever the environment says. */
const FORBIDDEN_DATABASES = ['turfops', 'turfops_demo'] as const

export type Sql = ReturnType<typeof postgres>
export type Db = ReturnType<typeof drizzle<typeof schema>>
export type DbTx = Parameters<Parameters<Db['transaction']>[0]>[0]

/**
 * The admin connection string, derived from `DATABASE_URL` by swapping only the database name.
 *
 * Host, port, user and password come from the developer's own working setup, so the harness needs no
 * second set of credentials — and it cannot silently connect somewhere else, because everything except
 * the database name is inherited.
 */
function connectionFor(databaseName: string): string {
  const base = process.env.DATABASE_URL
  if (base === undefined || base.trim() === '') {
    throw new Error(
      'DATABASE_URL is not set. The integration suite derives its scratch connection from it — ' +
        'set it to your normal development database and the suite will create its own alongside.',
    )
  }

  const url = new URL(base)
  url.pathname = `/${databaseName}`
  return url.toString()
}

/**
 * REFUSE TO PROCEED IF THE TARGET IS NOT THE SCRATCH DATABASE.
 *
 * The failure mode of getting this wrong is dropping the owner's live data, so the check is explicit
 * and runs before any connection is opened. `sentinel` asked for exactly this in the ticket.
 *
 * It checks the name we are ABOUT to use rather than trusting the caller, and it also rejects the two
 * real databases by name — belt and braces, because the two conditions fail differently: a typo in
 * SCRATCH_DATABASE would pass an "is it forbidden" check while pointing somewhere unintended.
 */
function assertScratchTarget(databaseName: string): void {
  if (databaseName !== SCRATCH_DATABASE) {
    throw new Error(
      `Integration tests may only run against "${SCRATCH_DATABASE}", not "${databaseName}".`,
    )
  }
  if ((FORBIDDEN_DATABASES as readonly string[]).includes(databaseName)) {
    throw new Error(`Refusing to run integration tests against "${databaseName}".`)
  }
}

/** Migration files in journal order — lexical order matches, since they are zero-padded by drizzle-kit. */
function migrationFiles(): string[] {
  const dir = join(process.cwd(), 'drizzle')
  return readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => join(dir, name))
}

/** `psql`-free DDL execution: the driver runs each statement, so no external binary is required. */
async function replayMigrations(sql: Sql): Promise<number> {
  const files = migrationFiles()
  if (files.length === 0) throw new Error('No migrations found in drizzle/ — nothing to replay.')

  for (const file of files) {
    const contents = readFileSync(file, 'utf8')

    // drizzle-kit's own separator. Splitting on it rather than on ';' is required: a `$$`-quoted
    // function body or a check constraint containing a semicolon would be cut in half by a naive split.
    const statements = contents
      .split('--> statement-breakpoint')
      .map((statement) => statement.trim())
      .filter((statement) => statement !== '')

    for (const statement of statements) {
      // `sql.unsafe` because this is DDL from our own repository, not user input. Parameterised queries
      // cannot express `CREATE TABLE`.
      await sql.unsafe(statement)
    }
  }

  return files.length
}

/**
 * Create the scratch database, replay every migration, and hand back both raw and Drizzle-wrapped connections.
 *
 * DROPS AND RECREATES rather than reusing: a leftover database from a crashed run would carry rows the
 * assertions do not expect, and "it passed because a previous run left the row there" is the failure
 * this suite exists to make impossible.
 *
 * RETURNS BOTH `sql` (raw postgres-js) AND `db` (Drizzle-wrapped): tests that use raw SQL or need only
 * `sql.unsafe` can use the raw client; tests that use Drizzle's query builder (`insert`, `select`, etc.)
 * or call functions expecting a Drizzle interface must use `db`.
 */
export async function createScratchDatabase(): Promise<{
  sql: Sql
  db: Db
  migrationCount: number
}> {
  assertScratchTarget(SCRATCH_DATABASE)

  // Connect to the DEFAULT database to issue CREATE/DROP: Postgres refuses to drop a database while
  // connected to it.
  const admin = postgres(connectionFor('postgres'), { max: 1, onnotice: () => {} })
  try {
    // Terminate anything still attached from a crashed run, or the DROP blocks indefinitely.
    await admin.unsafe(
      `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${SCRATCH_DATABASE}' and pid <> pg_backend_pid()`,
    )
    await admin.unsafe(`drop database if exists ${SCRATCH_DATABASE}`)
    await admin.unsafe(`create database ${SCRATCH_DATABASE}`)
  } finally {
    await admin.end()
  }

  const sql = postgres(connectionFor(SCRATCH_DATABASE), { max: 1, onnotice: () => {} })
  const db = drizzle(sql, { schema })
  const migrationCount = await replayMigrations(sql)
  return { sql, db, migrationCount }
}

/** Close the connection and drop the database. Safe to call twice. */
export async function dropScratchDatabase(sql: Sql): Promise<void> {
  assertScratchTarget(SCRATCH_DATABASE)
  await sql.end()

  const admin = postgres(connectionFor('postgres'), { max: 1, onnotice: () => {} })
  try {
    await admin.unsafe(
      `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${SCRATCH_DATABASE}' and pid <> pg_backend_pid()`,
    )
    await admin.unsafe(`drop database if exists ${SCRATCH_DATABASE}`)
  } finally {
    await admin.end()
  }
}

/**
 * Run a function inside a transaction that ALWAYS rolls back (raw postgres-js version).
 *
 * This is what makes the tests order-independent: nothing any assertion writes survives it, so no test
 * can depend on another's rows and none has to clean up after itself. The rollback is unconditional —
 * on success as well as on failure — because a test that PASSES and leaves a row behind is the more
 * dangerous case: it makes the next test pass for the wrong reason.
 *
 * The abort is signalled by throwing a sentinel and swallowing it, which is how postgres-js rolls back.
 *
 * USE THIS VERSION for tests using raw SQL (template literals, `.unsafe()`). For tests using Drizzle's
 * query builder (`.insert()`, `.select()`, etc.) or calling functions that expect a Drizzle interface,
 * use `inDrizzleTransaction` instead.
 */
export async function inRolledBackTransaction<T>(
  sql: Sql,
  body: (tx: Sql) => Promise<T>,
): Promise<T> {
  const ROLLBACK = Symbol('rollback')
  let result: T | undefined
  let captured: unknown = ROLLBACK

  try {
    await sql.begin(async (tx) => {
      try {
        result = await body(tx as unknown as Sql)
      } catch (error) {
        captured = error
      }
      // Always abort, whether the body succeeded or threw.
      throw ROLLBACK
    })
  } catch (error) {
    if (error !== ROLLBACK) throw error
  }

  if (captured !== ROLLBACK) throw captured
  return result as T
}

/**
 * Run a function inside a Drizzle transaction that ALWAYS rolls back.
 *
 * THE DRIZZLE VERSION: provides a Drizzle-wrapped transaction that supports `.insert()`, `.select()`,
 * `.update()`, `.delete()`, and `.execute()` for raw queries. Use this when calling functions that
 * expect a Drizzle database interface (e.g., `consume()`, `pruneExpiredRateLimits()`) or when using
 * the query builder.
 *
 * For raw SQL using template literals or `.unsafe()`, use `inRolledBackTransaction` instead.
 */
export async function inDrizzleTransaction<T>(
  db: Db,
  body: (tx: DbTx) => Promise<T>,
): Promise<T> {
  const ROLLBACK = Symbol('rollback')
  let result: T | undefined
  let captured: unknown = ROLLBACK

  try {
    await db.transaction(async (tx) => {
      try {
        result = await body(tx)
      } catch (error) {
        captured = error
      }
      // Always abort, whether the body succeeded or threw.
      throw ROLLBACK
    })
  } catch (error) {
    if (error !== ROLLBACK) throw error
  }

  if (captured !== ROLLBACK) throw captured
  return result as T
}

/**
 * Assert that a statement is REJECTED, and by the constraint we meant.
 *
 * Naming the constraint is the point. `expect(...).rejects.toThrow()` would pass when a completely
 * different constraint fires — a typo in a column name, a missing NOT NULL — and would report a
 * guarantee that does not exist. This is the assertion shape TURF-034 asks for.
 */
export async function expectRejectedBy(
  constraintName: string,
  run: () => Promise<unknown>,
): Promise<void> {
  try {
    await run()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!message.includes(constraintName)) {
      throw new Error(
        `Expected rejection by "${constraintName}", but got a different error:\n  ${message}`,
      )
    }
    return
  }
  throw new Error(`Expected "${constraintName}" to reject this statement, but it succeeded.`)
}

/** The scratch database's name, for tests that assert the guard. */
export const SCRATCH_DATABASE_NAME = SCRATCH_DATABASE

/**
 * Exposed for the guard's own test — a pure check, callable without a connection.
 *
 * The guard is the one piece of this file whose failure mode is dropping the owner's data, so it is
 * tested directly rather than only implicitly through a passing suite.
 */
export const assertScratchTargetForTest = assertScratchTarget
