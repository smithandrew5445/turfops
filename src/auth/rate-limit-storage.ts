import 'server-only'

import { db } from '@/db/client'
import { consume } from '@/lib/rate-limit/consume'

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
//
// TURF-019 extracted the generic implementation to src/lib/rate-limit/consume.ts so the two
// upload routes can use it. This remains as the thin Better-Auth-shaped wrapper.

/**
 * Better Auth rate limit storage implementation. Delegates to the generic consume() primitive.
 *
 * The SQL implementation and its comment block (the ONE STATEMENT, ATOMIC, NO READ-THEN-WRITE
 * RACE note, and the statement-by-statement breakdown of the INSERT … ON CONFLICT) now live in
 * src/lib/rate-limit/consume.ts — that is the single source of truth for the limiter.
 */
export const postgresRateLimitStorage = {
  async consume(key: string, rule: { window: number; max: number }) {
    return consume(db, key, rule)
  },
}
