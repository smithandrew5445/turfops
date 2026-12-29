import { lt, sql } from 'drizzle-orm'

import type { db } from '@/db/client'
import { rateLimits } from '@/db/schema/auth'

// EXPIRED RATE-LIMIT PRUNING (TURF-019).
//
// Rows in `rate_limits` whose window has fully elapsed are garbage: the limiter resets an expired
// row to `count = 1` on the next request for that key (src/lib/rate-limit/consume.ts), so a row
// more than `window` seconds old cannot affect any live decision. Keeping it is wasting space and
// slowing the table scan for no purpose.
//
// PRUNES CONSERVATIVELY. The window varies by key (`photo-upload:*` is 60s, sign-in rate limits
// are 10s per ADR-0012), and we do not parse keys to extract their window. So this prunes only rows
// whose `last_request` is older than THE LONGEST WINDOW IN USE, which is safe for all keys: if a
// row is too old for the slowest-decaying limit, it is too old for all limits.
//
// THE LONGEST WINDOW IS CURRENTLY ONE DAY (the public quote form, TURF-090). If a new limiter
// is added with a longer window, this constant must be updated — otherwise pruning would delete rows
// that are still within their window, which would reset a legitimately-throttled key and allow it
// through. That is a correctness bug, not a performance one, so getting this wrong is observable.
//
// NOT DESTRUCTIVE IN THE TURF-036 SENSE. This deletes only rows that are already expired and cannot
// affect authorization or availability, so there is no business state a production database needs
// that it would remove. It is correct and wanted on the owner's real database, deliberately not
// behind the disposable-database allow-list (matching `pruneExpiredSessions`).

export const LONGEST_WINDOW_SECONDS = 86_400

/**
 * Delete rate-limit rows whose window has elapsed. Returns how many went.
 *
 * Takes a writer for the usual reason — a module-level `db` call from inside `db.transaction`
 * self-deadlocks silently on the max:1 pool (docs/standards.md § Database access).
 */
export async function pruneExpiredRateLimits(
  writer: Pick<typeof db, 'delete'>,
  now: Date = new Date(),
): Promise<number> {
  // `last_request` is epoch milliseconds (bigint stored as number per the schema), so the cutoff
  // is computed in milliseconds and compared directly. A row whose `last_request` is more than
  // LONGEST_WINDOW_SECONDS ago is expired under every rate limit rule and safe to delete.
  const cutoffMs = now.getTime() - LONGEST_WINDOW_SECONDS * 1000

  const deleted = await writer
    .delete(rateLimits)
    .where(lt(rateLimits.lastRequest, cutoffMs))
    .returning({ key: rateLimits.key })

  return deleted.length
}
