import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// THE MIGRATOR BEHIND `/api/admin/migrate`, PROVEN AGAINST A REAL EMPTY DATABASE (TURF-060 fallout).
//
// WHAT THIS ANSWERS THAT NOTHING ELSE DOES. The endpoint exists because migration 0009 sat committed
// for four days while the deployed database had nine of ten applied — and every check was green, because
// none of them asks "has the deployed database had these applied?". This file asks the next question
// down: does the migrator the ENDPOINT uses actually take an empty database to the current schema, and
// is it safe to call on every deploy?
//
// WHY IT USES ITS OWN SCRATCH DATABASE RATHER THAN `integration/harness.ts`. The harness replays each
// `.sql` file with `sql.unsafe` and deliberately never writes `drizzle.__drizzle_migrations` — correct
// for its purpose (proving the SCHEMA is right), and useless here: a database with the full schema and
// an EMPTY ledger makes the migrator replay migration 0000 and die on "type already exists". Found by
// running it rather than by reading, and it is the reason this file is separate.
//
// WHY THE DISTINCTION BETWEEN THE TWO TOOLS MATTERS ENOUGH TO TEST. `drizzle-kit` is a devDependency
// and does not exist in a deployed environment, so the endpoint uses
// `drizzle-orm/postgres-js/migrator`, a production dependency. Different code paths, same files, same
// ledger table. If they ever disagreed about the ledger format the endpoint would either re-apply
// migrations that already ran (loud DDL failure) or skip ones that had not (silent drift, far worse).

const MIGRATIONS_FOLDER = join(process.cwd(), 'drizzle')

/**
 * Its own scratch database, named distinctly from the harness's so the two can never collide — this
 * file and `harness.ts` both create and drop databases, and a shared name would mean one file dropping
 * the other's out from under it.
 */
const SCRATCH = 'turfops_migrator_scratch'

/** The admin connection, derived from `DATABASE_URL` by swapping ONLY the database name — so it cannot
 *  silently point somewhere else, and needs no second set of credentials. Same reasoning as harness.ts. */
function connectionFor(databaseName: string): string {
  const base = process.env.DATABASE_URL
  if (base === undefined || base.trim() === '') {
    throw new Error('DATABASE_URL is not set; this suite derives its scratch connection from it.')
  }
  const url = new URL(base)
  url.pathname = `/${databaseName}`
  return url.toString()
}

/** The connection CREATE/DROP is issued from: DATABASE_URL unchanged, never the scratch database. */
function adminConnection(): string {
  const base = process.env.DATABASE_URL
  if (base === undefined || base.trim() === '') {
    throw new Error('DATABASE_URL is not set; this suite derives its scratch connection from it.')
  }
  const name = decodeURIComponent(new URL(base).pathname.slice(1))
  if (name === '' || name === SCRATCH) {
    throw new Error(`DATABASE_URL must name a database other than ${SCRATCH} to issue CREATE/DROP from.`)
  }
  return connectionFor(name)
}

/**
 * REFUSE ANY TARGET BUT THE SCRATCH NAME, before a connection is opened.
 *
 * The failure mode of getting this wrong is dropping the demo database, so the check is explicit and
 * also rejects the two real names by name — belt and braces, because a typo in `SCRATCH` would pass an
 * "is it forbidden" check while pointing somewhere unintended.
 */
function assertScratchTarget(databaseName: string): void {
  const forbidden = ['turfops', 'turfops_demo', 'postgres', 'neondb']
  if (databaseName !== SCRATCH || forbidden.includes(databaseName)) {
    throw new Error(`Refusing to create or drop "${databaseName}" — only ${SCRATCH} is disposable.`)
  }
}

let sql: ReturnType<typeof postgres>

beforeAll(async () => {
  assertScratchTarget(SCRATCH)

  // Issue CREATE/DROP from a database OTHER than the scratch one: Postgres refuses to drop a database
  // while connected to it. Which one is the portability question. `postgres` does not exist on Neon,
  // and the `neondb` this used to hardcode exists ONLY on Neon, so the suite failed on local Postgres
  // and would on the phase-2 VPS. The database DATABASE_URL already names exists on every host.
  const admin = postgres(adminConnection(), { max: 1, onnotice: () => {} })
  try {
    await admin.unsafe(
      `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${SCRATCH}' and pid <> pg_backend_pid()`,
    )
    await admin.unsafe(`drop database if exists ${SCRATCH}`)
    await admin.unsafe(`create database ${SCRATCH}`)
  } finally {
    await admin.end()
  }

  sql = postgres(connectionFor(SCRATCH), { max: 1, onnotice: () => {} })
}, 180_000)

afterAll(async () => {
  if (sql === undefined) return
  await sql.end()

  assertScratchTarget(SCRATCH)
  const admin = postgres(adminConnection(), { max: 1, onnotice: () => {} })
  try {
    await admin.unsafe(
      `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${SCRATCH}' and pid <> pg_backend_pid()`,
    )
    await admin.unsafe(`drop database if exists ${SCRATCH}`)
  } finally {
    await admin.end()
  }
}, 180_000)

/** The ledger, read exactly as the endpoint reads it. */
async function appliedCount(): Promise<number> {
  const [exists] = await sql<{ present: boolean }[]>`
    select to_regclass('drizzle.__drizzle_migrations') is not null as present
  `
  if (exists?.present !== true) return 0
  const [row] = await sql<{ count: number }[]>`
    select count(*)::int as count from drizzle.__drizzle_migrations
  `
  return row?.count ?? 0
}

function migrationFilesOnDisk(): string[] {
  return readdirSync(MIGRATIONS_FOLDER)
    .filter((name) => name.endsWith('.sql'))
    .sort()
}

describe('the migrator the deploy endpoint uses', () => {
  it('starts from genuinely nothing', async () => {
    // The premise every assertion below rests on. If the database were not empty, "it applied all ten"
    // would be true of a no-op.
    expect(await appliedCount()).toBe(0)
    const [equipment] = await sql<{ present: boolean }[]>`
      select to_regclass('public.equipment_daily_logs') is not null as present
    `
    expect(equipment?.present).toBe(false)
  })

  it('takes an empty database to the full schema, writing one ledger row per migration', async () => {
    const onDisk = migrationFilesOnDisk()
    expect(onDisk.length).toBeGreaterThan(0)

    await migrate(drizzle(sql), { migrationsFolder: MIGRATIONS_FOLDER })

    // Counted against the files on disk, so adding a migration updates the expectation automatically —
    // a hardcoded 10 would go stale on the next one.
    expect(await appliedCount()).toBe(onDisk.length)

    // AND THE SCHEMA IS REALLY THERE, not just the ledger. A migrator that wrote ledger rows without
    // running the DDL would satisfy the count and be catastrophic — that is the exact shape of the bug
    // this endpoint exists to prevent, so it is asserted rather than assumed.
    const [table] = await sql<{ present: boolean }[]>`
      select to_regclass('public.equipment_daily_logs') is not null as present
    `
    expect(table?.present).toBe(true)

    const [constraint] = await sql<{ n: number }[]>`
      select count(*)::int as n from pg_constraint where conname = 'equipment_id_category_unique'
    `
    expect(constraint?.n).toBe(1)
  }, 180_000)

  it('is IDEMPOTENT — a second call applies nothing and does not throw', async () => {
    // THE PROPERTY THE ENDPOINT DEPENDS ON. It is called on every deploy and most deploys carry no new
    // migration, so "already up to date" must be a silent success. It also means a retried deploy hook
    // or a double-click cannot corrupt anything.
    const before = await appliedCount()

    await migrate(drizzle(sql), { migrationsFolder: MIGRATIONS_FOLDER })

    expect(await appliedCount()).toBe(before)
  }, 180_000)

  it('shares one ledger format with drizzle-kit, hash for hash and in order', async () => {
    // What proves the two tools are INTERCHANGEABLE rather than merely both "working". The hash is
    // recomputed here rather than trusting either tool's word for it.
    const expected = migrationFilesOnDisk().map((name) =>
      createHash('sha256').update(readFileSync(join(MIGRATIONS_FOLDER, name)).toString()).digest('hex'),
    )

    const rows = await sql<{ hash: string }[]>`
      select hash from drizzle.__drizzle_migrations order by created_at
    `

    // ORDER MATTERS, and this is the assertion that encodes a real incident. The ledger is ordered by
    // `created_at`, which comes from the journal's own `when`. Restoring a row by hand with the WRONG
    // `created_at` (0008's timestamp on 0009's row) put two rows on the same value, and the migrator —
    // which selects by max(created_at) — concluded 0009 was unapplied and tried to replay it. Ordering
    // drift is therefore not cosmetic; it makes the endpoint attempt DDL that already exists.
    expect(rows.map((row) => row.hash)).toEqual(expected)
  })

  it('fails LOUDLY when the ledger is behind the schema, rather than silently skipping', async () => {
    // Deleting a ledger row leaves the DDL in place and the ledger claiming it never ran. The migrator
    // must then try to replay it and FAIL — a migrator that swallowed this would leave the ledger
    // permanently disagreeing with the schema while reporting success, which is undetectable drift.
    //
    // Observed for real before this test existed: the endpoint answered with the failing
    // `ALTER TABLE ... ADD CONSTRAINT equipment_id_category_unique`, which is exactly right.
    const [last] = await sql<{ hash: string; created_at: string }[]>`
      select hash, created_at from drizzle.__drizzle_migrations order by created_at desc limit 1
    `
    if (last === undefined) throw new Error('expected a ledger row to remove')

    await sql`delete from drizzle.__drizzle_migrations where hash = ${last.hash}`

    await expect(migrate(drizzle(sql), { migrationsFolder: MIGRATIONS_FOLDER })).rejects.toThrow()

    // Restored so the suite leaves the ledger consistent, using the values read back rather than
    // retyped — copying a timestamp by hand is what caused the incident above.
    await sql`
      insert into drizzle.__drizzle_migrations (hash, created_at)
      values (${last.hash}, ${Number(last.created_at)})
    `
    expect(await appliedCount()).toBe(migrationFilesOnDisk().length)
  }, 180_000)
})
