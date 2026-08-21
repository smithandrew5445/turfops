import 'server-only'

import { sql } from 'drizzle-orm'

import { db } from '@/db/client'

// Better Auth's rate-limit counter, stored in Postgres by ONE atomic statement.
//
// WHY THIS FILE EXISTS AT ALL — `rateLimit: { storage: 'database' }` DOES NOT WORK ON OUR SCHEMA.
//
// ADR-0012 § 5 specifies `storage: 'database'`, and it was verified by reading the limiter, not
// by running it. Running it shows the counter never advances past 1, so the limit fires on the
// SECOND request and then stays stuck — every subsequent request is a 429 for the rest of the
// window, including a legitimate one. Measured: 6 wrong-password sign-ins returned
// `401, 429, 429, 429, 429, 429`, and `rate_limits` held `count = 1` throughout.
//
// The cause is a genuine incompatibility between two things ADR-0012 got individually right:
//
//   1. `getAuthTables()` declares the `rateLimit` model with exactly three fields — `key`,
//      `count`, `lastRequest`. There is NO `id`. So the ADR correctly made `key` the primary
//      key, with no surrogate id and no second index.
//   2. The Drizzle adapter's `incrementOne` resolves `schemaModel['id']` and bails with
//      `if (!idColumn) return null` (@better-auth/drizzle-adapter/dist/index.mjs:518) before it
//      ever builds the UPDATE. On a table with no `id` property it can only ever return null.
//
// The limiter reads that null as "the conditional increment did not apply", i.e. "the limit is
// reached", and denies (rate-limiter/index.mjs:139-169). Nothing is misconfigured on our side:
// the library's own declared schema for this model is incompatible with its own adapter's
// increment path. Verified directly — calling `adapter.incrementOne` against `rate_limits`
// returns `null` and leaves `count` at 1.
//
// A DENY-EVERYTHING LIMITER IS WORSE THAN NO LIMITER. It locks the owner out of their own
// business at 4am during a snow event after one typo, which is an availability failure on the
// exact path that must not fail. So this is not a cosmetic fix.
//
// `customStorage` is the library's own supported seam for this (`BetterAuthRateLimitOptions`),
// and it takes precedence over `storage`. We implement the one method it requires. This is not
// a fork, not a patch, and not an adapter wrapper — ADR-0012 rejected those for the SESSION
// path, and the reasoning holds here: this touches one narrow, documented interface with a
// single method, and it does not sit on the session read path.

/**
 * ONE STATEMENT, ATOMIC, NO READ-THEN-WRITE RACE.
 *
 * The library's own interface docs are explicit that check-and-increment must be a single step,
 * because "N simultaneous requests can no longer all pass a stale read before any increment
 * lands" — and credential stuffing is exactly a burst of simultaneous requests. A
 * `SELECT` followed by an `UPDATE` would reintroduce the bypass that `storage: 'memory'` was
 * rejected for in the first place.
 *
 * `INSERT … ON CONFLICT (key) DO UPDATE … WHERE` gives that in one round trip:
 *
 *   - no row yet          → insert `count = 1`, allow.
 *   - window has elapsed  → reset to `count = 1`, allow (a rolling window, not a fixed bucket).
 *   - within window, under the max → `count + 1`, allow.
 *   - within window, at the max    → the `WHERE` blocks the update, nothing is written, and
 *                                    `RETURNING` yields no row. Deny.
 *
 * Postgres takes a row lock on conflict, so concurrent requests for one key serialize rather
 * than interleave. The `lastRequest` read in the second CTE column is from the pre-statement
 * snapshot, which is correct precisely in the branch that needs it: when we deny, nothing was
 * written, so the stored timestamp is still the one `retryAfter` must be computed from.
 */
export const postgresRateLimitStorage = {
  async consume(
    key: string,
    rule: { window: number; max: number },
  ): Promise<{ allowed: boolean; retryAfter: number | null }> {
    const now = Date.now()
    const windowMs = rule.window * 1000
    const windowStart = now - windowMs

    const rows = await db.execute(sql`
      with attempt as (
        insert into rate_limits (key, count, last_request)
        values (${key}, 1, ${now})
        on conflict (key) do update
          set count = case
                        when rate_limits.last_request <= ${windowStart} then 1
                        else rate_limits.count + 1
                      end,
              last_request = ${now}
          where rate_limits.last_request <= ${windowStart}
             or rate_limits.count < ${rule.max}
        returning count
      )
      select
        (select count from attempt) as allowed_count,
        (select last_request from rate_limits where key = ${key}) as prior_last_request
    `)

    const row = rows[0] as { allowed_count: number | null; prior_last_request: string | null }

    // A returned count means the statement applied, which is the allow signal.
    if (row?.allowed_count !== null && row?.allowed_count !== undefined) {
      return { allowed: true, retryAfter: null }
    }

    // Denied. `last_request` is a bigint, so the driver hands it back as a STRING — the same
    // trap docs/standards.md flags for money columns. `Number()` is safe here specifically
    // because epoch milliseconds stay exact in a float64 until the year 287396.
    const priorLastRequest = row?.prior_last_request ? Number(row.prior_last_request) : now
    const elapsedSeconds = Math.floor((now - priorLastRequest) / 1000)

    // Never zero or negative: a `Retry-After: 0` invites an immediate retry, which is the
    // behaviour the limit exists to prevent.
    const retryAfter = Math.max(1, rule.window - elapsedSeconds)
    return { allowed: false, retryAfter }
  },
}
