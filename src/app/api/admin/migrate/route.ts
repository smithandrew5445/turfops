import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'

// APPLY PENDING MIGRATIONS TO WHATEVER DATABASE THIS DEPLOYMENT POINTS AT.
//
// THE DEFECT THIS EXISTS TO CLOSE, because it shipped. Migration 0009 sat on `main` for FOUR DAYS
// while the deployed database had nine of ten applied, so `equipment_daily_logs` did not exist in
// production. Every check was green and truthful the whole time:
//
//   - the unit suite never opens a database (`unit-suite-has-no-database.test.ts` enforces it);
//   - the INTEGRATION suite replays every migration into a SCRATCH database, so 0009 was proven
//     CORRECT while being ABSENT from the database the app reads;
//   - `drizzle-kit check` compares schema.ts to the files in drizzle/, and both agreed.
//
// None of them asks "has the deployed database had these applied?", because answering that needs a
// connection to the real database — which is exactly why no test suite was ever going to ask it. It
// was found by accident when a seed run failed on a missing table. The next symptom would have been
// the feature 500ing on the live demo.
//
// AN AUTHENTICATED ROUTE HANDLER, NOT A BUILD STEP — portability budget rule 3, the same shape as
// `/api/cron/reset-demo`. One endpoint that works behind a Vercel deploy hook in phase 1 and behind
// `curl` in a VPS crontab in phase 2, with no platform primitive in the middle. The alternatives were
// each rejected for a specific reason:
//
//   - `drizzle-kit migrate && next build` would make every PREVIEW build write to the shared
//     database, and it needs drizzle-kit, which is a devDependency the phase-2 Docker image does not
//     install.
//   - Migrating on server startup races: serverless cold starts mean many concurrent boots competing
//     for the same ledger, and a failure takes the whole app down instead of one endpoint.
//
// `drizzle-orm/postgres-js/migrator` RATHER THAN drizzle-kit, and this is what makes the route
// possible at all: `drizzle-orm` is a PRODUCTION dependency while `drizzle-kit` is dev-only, so this
// works in a deployed environment where the CLI does not exist. Verified that the two are
// interchangeable rather than assumed: the migrator hashes each file's contents with sha256 and
// writes `drizzle.__drizzle_migrations`, and the sha256 of `0000_slice1_core_schema.sql` matches the
// hash already in that table byte for byte. Same ledger, same format — so this endpoint cannot
// double-apply a migration drizzle-kit already ran, and vice versa.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// The migrator reads `drizzle/` off the filesystem at request time, so this must never be prerendered
// or its result cached — a cached "already up to date" would be a lie the moment a migration lands.
export const revalidate = 0

const PLACEHOLDER_SECRET = 'replace-me-with-a-generated-secret'

/**
 * Constant-time comparison. A `===` on a secret leaks its length and its matching prefix through
 * timing; the cost of doing it properly is one allocation. Copied deliberately rather than shared
 * with the cron route — see the note in `isAuthorized`.
 */
function matchesSecret(provided: string, expected: string): boolean {
  if (provided.length !== expected.length) return false
  let difference = 0
  for (let index = 0; index < provided.length; index += 1) {
    difference |= provided.charCodeAt(index) ^ expected.charCodeAt(index)
  }
  return difference === 0
}

/**
 * REUSES `CRON_SECRET`, and that is a deliberate call rather than laziness.
 *
 * A second secret would be a second thing to rotate, a second thing to forget, and — the deciding
 * argument — a second thing that can be UNSET while the endpoint is deployed. Both endpoints are
 * "operator, not user" and both fail closed on an unset value, so the blast radius of the shared
 * secret is one already-privileged operator surface rather than two independently-configurable ones.
 *
 * If that trade ever stops holding (a third operator endpoint, or one that a third party must call),
 * split it then — the check is four lines.
 */
function isAuthorized(request: Request): boolean {
  const expected = process.env.CRON_SECRET
  // Unset or still the placeholder means the endpoint is NOT CONFIGURED, and an unconfigured endpoint
  // that writes schema must be unreachable rather than unprotected.
  if (expected === undefined || expected === '' || expected === PLACEHOLDER_SECRET) return false

  const header = request.headers.get('authorization')
  if (header === null || !header.startsWith('Bearer ')) return false

  return matchesSecret(header.slice('Bearer '.length), expected)
}

/** Migration files on disk, from the journal — the same list and order the migrator will replay. */
function migrationsOnDisk(): string[] {
  const journalPath = join(process.cwd(), 'drizzle', 'meta', '_journal.json')
  const journal: unknown = JSON.parse(readFileSync(journalPath, 'utf8'))
  if (typeof journal !== 'object' || journal === null || !('entries' in journal)) return []
  const { entries } = journal as { entries?: unknown }
  if (!Array.isArray(entries)) return []
  return entries
    .map((entry) => (typeof entry === 'object' && entry !== null && 'tag' in entry ? entry.tag : null))
    .filter((tag): tag is string => typeof tag === 'string')
}

async function handle(request: Request): Promise<Response> {
  // BEFORE anything else, and it returns 404 rather than 401: an unauthenticated caller learns
  // nothing about whether a migrate endpoint exists on this deployment.
  if (!isAuthorized(request)) {
    return Response.json({ error: 'Not found.' }, { status: 404 })
  }

  const url = process.env.DATABASE_URL
  if (url === undefined || url === '') {
    return Response.json({ error: 'DATABASE_URL is not set.' }, { status: 500 })
  }

  /**
   * ITS OWN SINGLE-USE CONNECTION, never the shared `db` proxy, for two independent reasons:
   *
   *   1. `db` is a pool of 10 in production. `migrate()` takes an advisory lock and runs DDL, and
   *      handing it a pooled client means the lock and the DDL can land on different connections.
   *   2. `max: 1` guarantees the whole replay is serialised on one connection, which is what makes
   *      two concurrent calls to this endpoint safe: the second blocks on the lock, then finds
   *      nothing to do because the first already wrote the ledger.
   *
   * Closed in `finally` — a leaked connection on a free-tier instance is a real cost, and this route
   * is invoked by an operator rather than by traffic, so there is no pool to keep warm.
   */
  const sql = postgres(url, { max: 1, onnotice: () => {} })

  try {
    const before = await appliedCount(sql)
    const expected = migrationsOnDisk()

    // IDEMPOTENT BY THE LEDGER, not by this code. `migrate()` reads
    // `drizzle.__drizzle_migrations` and replays only what is missing, so calling this endpoint on
    // every deploy — or twice by accident — applies nothing the second time.
    await migrate(drizzle(sql), { migrationsFolder: join(process.cwd(), 'drizzle') })

    const after = await appliedCount(sql)

    return Response.json({
      // The database NAME, never the connection string: this response lands in deploy logs and
      // terminal scrollback, and the URL carries a password.
      database: await currentDatabase(sql),
      migrationsOnDisk: expected.length,
      appliedBefore: before,
      appliedAfter: after,
      // Named, so a deploy log says WHICH migration ran rather than only that the count moved.
      applied: expected.slice(before, after),
      // The honest word for "nothing to do", which is the expected outcome of most deploys.
      status: after === before ? 'already-up-to-date' : 'migrated',
    })
  } catch (cause: unknown) {
    // A failed migration is reported, not swallowed. The message is the operator's only clue and
    // this endpoint has no user to protect it from — but it is behind the secret, so a
    // constraint-violation message reaching the caller is reaching an operator.
    return Response.json(
      { error: cause instanceof Error ? cause.message : String(cause) },
      { status: 500 },
    )
  } finally {
    await sql.end()
  }
}

async function appliedCount(sql: ReturnType<typeof postgres>): Promise<number> {
  // `to_regclass` rather than a query that throws: a database with no drizzle schema is a meaningful
  // answer ("nothing has ever been applied"), not an error.
  const [exists] = await sql<{ present: boolean }[]>`
    select to_regclass('drizzle.__drizzle_migrations') is not null as present
  `
  if (exists?.present !== true) return 0

  const [row] = await sql<{ count: number }[]>`
    select count(*)::int as count from drizzle.__drizzle_migrations
  `
  return row?.count ?? 0
}

async function currentDatabase(sql: ReturnType<typeof postgres>): Promise<string> {
  const [row] = await sql<{ name: string }[]>`select current_database() as name`
  return row?.name ?? 'unknown'
}

// POST, because it changes schema. A GET that runs DDL is one browser prefetch or one link-preview
// bot away from running itself.
export const POST = handle
