// THE GUARD THAT STANDS BETWEEN A DESTRUCTIVE SCRIPT AND THE OWNER'S REAL DATA.
//
// Shared deliberately: TURF-036's demo reset needs it, and TURF-034 needs the same check before
// it points a test run at a scratch database. Two copies of this rule would drift, and the
// failure mode of the copy that drifted is deleting rows nobody can get back.
//
// THE RULE IS THE DATABASE NAME, AND IT IS AN ALLOW-LIST. Anything not recognised as disposable
// is refused. A deny-list would have to enumerate every database that matters, and the one it
// forgot is the one that gets dropped.
//
// `turfops` IS NOT ON THE LIST, AND THAT IS THE POINT.
//
// Today that name is the owner's live database AND the demo (see docs/tickets/TURF-036). Those two
// roles have opposite requirements: one must never lose a row, the other must lose every row a
// stranger wrote. No script can tell them apart from inside, because from inside they are the same
// database. So the reset refuses to run against `turfops` at all, and the demo deployment has to
// use its own connection string pointing at `turfops_demo`. That refusal is not an inconvenience
// to work around later — it is the mechanism that makes TURF-036's first acceptance criterion
// ("the demo deployment's database is not the business's database") enforced rather than merely
// documented.
//
// There is NO ENVIRONMENT VARIABLE OVERRIDE, on purpose. An override is the thing that gets
// exported into the wrong shell at 1am, and it would convert this file from a guarantee into a
// suggestion.

/** Names that are disposable by construction. Exact matches only. */
const DISPOSABLE_NAMES: readonly string[] = ['turfops_demo', 'turfops_test', 'turfops_e2e', 'turfops_scratch']

/**
 * Suffixes that mark a database as disposable, so a throwaway copy (`turfops_pg_dump_scratch`)
 * needs no edit here. A bare `turfops` matches none of them, which is the case that matters.
 */
const DISPOSABLE_SUFFIX = /_(demo|test|e2e|scratch)$/

const POSTGRES_PROTOCOLS: readonly string[] = ['postgres:', 'postgresql:']

export type DatabaseTarget =
  | { isDisposable: true; name: string }
  | { isDisposable: false; name: string | null; reason: string }

/**
 * What database does this connection string point at, and may a destructive script touch it?
 *
 * Pure and synchronous so every branch — including the refusals, which are the branches that
 * matter — is unit-testable without a database or an environment variable.
 */
export function describeDatabaseTarget(connectionString: string | undefined): DatabaseTarget {
  if (connectionString === undefined || connectionString.trim() === '') {
    return { isDisposable: false, name: null, reason: 'DATABASE_URL is not set.' }
  }

  let parsed: URL
  try {
    parsed = new URL(connectionString)
  } catch {
    return { isDisposable: false, name: null, reason: 'DATABASE_URL is not a parseable URL.' }
  }

  if (!POSTGRES_PROTOCOLS.includes(parsed.protocol)) {
    return {
      isDisposable: false,
      name: null,
      reason: `DATABASE_URL is not a Postgres URL (protocol "${parsed.protocol}").`,
    }
  }

  // `postgres://host:5432/turfops_demo` → "turfops_demo". Decoded, because a name with a legal
  // percent-escape in it must be compared as the name Postgres sees, not as the bytes in the URL.
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''))
  if (name === '') {
    return { isDisposable: false, name: null, reason: 'DATABASE_URL names no database.' }
  }

  if (DISPOSABLE_NAMES.includes(name) || DISPOSABLE_SUFFIX.test(name)) {
    return { isDisposable: true, name }
  }

  return {
    isDisposable: false,
    name,
    reason:
      `Refusing to run a destructive script against the database "${name}". ` +
      'Only databases named one of ' +
      `${DISPOSABLE_NAMES.join(', ')} — or ending in _demo, _test, _e2e or _scratch — may be ` +
      'reset. The business database is deliberately not on that list: point DATABASE_URL at the ' +
      'demo database instead. See docs/security-baseline.md § 4a.',
  }
}

/**
 * Throws rather than returning a Result, and that is the right shape here.
 *
 * A destructive script aimed at the wrong database is a configuration error, not an expected
 * failure the caller should get a chance to handle (ADR-0003 § 2). A `Result` invites
 * `if (!guard.ok)` to be written as a warning and stepped past; a throw ends the process.
 */
export function assertDisposableDatabase(connectionString: string | undefined): string {
  const target = describeDatabaseTarget(connectionString)
  if (!target.isDisposable) throw new Error(target.reason)
  return target.name
}
