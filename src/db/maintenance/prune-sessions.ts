import { lt } from 'drizzle-orm'

import type { db } from '@/db/client'
import { sessions } from '@/db/schema/auth'

// EXPIRED SESSION PRUNING — a retention bound on employee-adjacent telemetry.
//
// `sessions` stores `ip_address` and `user_agent` alongside a raw bearer token (ADR-0012), and until
// now nothing ever deleted a row: the live demo database had accumulated 658 of them. An expired
// session is dead weight in every respect — it cannot authenticate anyone, because
// `isUsableSession` rejects it on `expires_at` — but the IP address and the device string in it are
// a record of when a named employee was working, kept forever, for no purpose anyone chose.
//
// So this is a data-minimisation control rather than a performance one, and it deliberately does
// NOT touch live sessions: pruning a valid session is a forced sign-out, which on a crew tablet
// mid-route is an outage. `expires_at < now()` is the whole rule.
//
// THIS IS NOT A DESTRUCTIVE PATH IN THE TURF-036 SENSE and is deliberately not behind the
// disposable-database allow-list. It is correct and wanted on the owner's real database — the
// business's own session telemetry is exactly the data that should not be hoarded. It deletes only
// rows that are already unusable, so there is no state a reader could want that it can remove.
//
// `sessions_expires_idx` (src/db/schema/auth.ts) already exists for this sweep and had no caller.
//
// Deliberately NOT the same thing as `revokeSessionsForUser` (referenced in a comment in
// src/db/schema/auth.ts and still unwritten): revocation must kill LIVE sessions on a role change,
// which is the opposite predicate and a different ticket.

/**
 * Delete sessions that expired before `now`. Returns how many went.
 *
 * Takes a writer for the usual reason — a module-level `db` call from inside `db.transaction`
 * self-deadlocks silently on the max:1 pool (docs/standards.md § Database access).
 */
export async function pruneExpiredSessions(
  writer: Pick<typeof db, 'delete'>,
  now: Date = new Date(),
): Promise<number> {
  const deleted = await writer.delete(sessions).where(lt(sessions.expiresAt, now)).returning({ id: sessions.id })

  return deleted.length
}
