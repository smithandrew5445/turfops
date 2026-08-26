import 'server-only'

import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

// GENERIC RATE LIMIT PRIMITIVE, extracted from src/auth/rate-limit-storage.ts (TURF-019).
//
// WHY THIS EXISTS AT ALL — `rateLimit: { storage: 'database' }` is Better Auth's own rate limiter,
// and it DOES NOT WORK ON OUR SCHEMA. That incompatibility is documented in full in
// src/auth/rate-limit-storage.ts (the `incrementOne` adapter bug, the deny-everything hazard), and
// that file remains the Better-Auth-shaped wrapper over this generic implementation. This module
// is what TURF-019's narrowed scope calls for: a reusable throttle for the two upload routes,
// pruning in the cron, and nothing more speculative than that.
//
// EXPLICITLY NOT IMPLEMENTED (per the `sentinel` audit recorded in docs/session-handoff.md
// § "TURF-019 — rate limiting, but only the 80% that matters"): throttling the geocoder (it has
// NO CALLER — verified), the per-service daily absolute cap (no paid API calls exist yet), and
// per-endpoint limits on all 30+ server actions (Neon-only).

/**
 * ONE STATEMENT, ATOMIC, NO READ-THEN-WRITE RACE.
 *
 * The Better Auth docs are explicit that check-and-increment must be a single step, because "N
 * simultaneous requests can no longer all pass a stale read before any increment lands" — and
 * credential stuffing is exactly a burst of simultaneous requests. A `SELECT` followed by an
 * `UPDATE` would reintroduce the bypass that `storage: 'memory'` was rejected for in ADR-0012.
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
 *
 * TAKES THE DATABASE CLIENT AS A PARAMETER rather than importing it, to keep src/lib/ a leaf
 * layer (ADR-0001). Callers import `db` from their own layer and pass it through.
 */
export async function consume(
  executor: Pick<NodePgDatabase, 'execute'>,
  key: string,
  rule: { window: number; max: number },
): Promise<{ allowed: boolean; retryAfter: number | null }> {
  const now = Date.now()
  const windowMs = rule.window * 1000
  const windowStart = now - windowMs

  const rows = await executor.execute(sql`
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
}
