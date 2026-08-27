import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import postgres from 'postgres'

// IS THE DATABASE ACTUALLY ON THE LATEST MIGRATION? (TURF-060 fallout.)
//
// THE DEFECT THIS EXISTS TO CATCH, because it happened and nothing could see it. Migration 0009 sat
// committed on `main` for four days while the deployed demo database had nine of ten applied, so
// `equipment_daily_logs` did not exist there. Every test passed the whole time:
//
//   - The unit suite never opens a database (`unit-suite-has-no-database.test.ts` enforces that).
//   - The INTEGRATION suite creates a scratch database and replays every migration into it, so 0009
//     was proven CORRECT while being ABSENT from the database the app actually reads.
//   - `drizzle-kit check` compares schema.ts to the files in drizzle/ — both were in agreement.
//
// Every one of those checks was passing and truthful. The question none of them asks is the one that
// mattered: "has the deployed database had these applied?" That question needs a connection to the
// real database, which is precisely why no test suite was ever going to ask it.
//
// It was found by accident — a seed run failed on a missing table. Without that, the first symptom
// would have been the feature 500ing on the live demo.
//
// DELIBERATELY READ-ONLY. It does not apply anything. A script that silently migrated a production
// database as a side effect of a check would be a far worse idea than the gap it closes: `db:migrate`
// stays an explicit, deliberate act. This only reports.

const MIGRATIONS_DIR = 'drizzle'

/** Migration files on disk, which are the source of truth for what SHOULD be applied. */
function migrationsOnDisk(): string[] {
  return readdirSync(join(process.cwd(), MIGRATIONS_DIR))
    .filter((name) => name.endsWith('.sql'))
    .sort()
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL
  if (url === undefined || url === '') {
    process.stderr.write(
      'DATABASE_URL is not set. This check compares the migrations on disk against the ones a real ' +
        'database has applied, so it needs a connection string.\n',
    )
    process.exitCode = 1
    return
  }

  const onDisk = migrationsOnDisk()
  // `max: 1` and no notices: this is a single short read, and drizzle's schema-creation notices are
  // noise in a check whose whole output is one verdict.
  const sql = postgres(url, { max: 1, onnotice: () => {} })

  try {
    // The database NAME, not the connection string — a URL carries a password and this output belongs
    // in CI logs and terminal scrollback.
    const [target] = await sql<{ name: string }[]>`select current_database() as name`
    const databaseName = target?.name ?? 'unknown'

    // `to_regclass` rather than a query that throws: a database with no drizzle schema at all is a
    // meaningful answer ("nothing has ever been applied"), not an error to crash on.
    const [exists] = await sql<{ present: boolean }[]>`
      select to_regclass('drizzle.__drizzle_migrations') is not null as present
    `

    if (exists?.present !== true) {
      process.stderr.write(
        `FAIL  "${databaseName}" has no drizzle migration table at all — no migration has ever been ` +
          `applied to it, while ${onDisk.length} exist on disk.\n` +
          '      Run: npm run db:migrate\n',
      )
      process.exitCode = 1
      return
    }

    const [applied] = await sql<{ count: number }[]>`
      select count(*)::int as count from drizzle.__drizzle_migrations
    `
    const appliedCount = applied?.count ?? 0

    // COUNTS, NOT HASHES, and the limitation is stated rather than hidden. Drizzle stores a hash per
    // applied migration, but it hashes the file's CONTENT — so comparing hashes here would also fire
    // on a migration that was edited after being applied, which is a different (and rarer) problem
    // with a different fix. The failure that actually occurred was a missing migration, and a count
    // catches that unambiguously. `drizzle-kit check` covers schema-vs-files drift separately.
    if (appliedCount < onDisk.length) {
      const missing = onDisk.slice(appliedCount)
      process.stderr.write(
        `FAIL  "${databaseName}" has ${appliedCount} of ${onDisk.length} migrations applied.\n` +
          `      Not applied: ${missing.join(', ')}\n` +
          '      Run: npm run db:migrate\n',
      )
      process.exitCode = 1
      return
    }

    if (appliedCount > onDisk.length) {
      // The other direction, which is not a failure but IS worth saying out loud: the database is
      // ahead of this checkout. Ordinary on a branch that predates a migration on main; alarming if
      // you believed you were up to date.
      process.stdout.write(
        `WARN  "${databaseName}" has ${appliedCount} migrations applied but only ${onDisk.length} ` +
          'exist in this checkout. The database is AHEAD of this branch.\n',
      )
      return
    }

    process.stdout.write(
      `OK    "${databaseName}" has all ${onDisk.length} migrations applied.\n`,
    )
  } finally {
    await sql.end()
  }
}

main().catch((cause: unknown) => {
  process.stderr.write(`Migration check failed: ${String(cause)}\n`)
  process.exitCode = 1
})
