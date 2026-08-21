import 'server-only'

import { headers } from 'next/headers'

import { type Session, isRole } from '@/lib/auth'

import { auth } from './better-auth'
import type { SessionProvider } from './session-provider'

// The real `SessionProvider`: the one place that knows a session comes from a Better Auth
// cookie. Everything above it (guard.ts, every Server Action, every test) talks to the
// `SessionProvider` interface and does not change.

/**
 * Maps Better Auth's `{ session, user }` onto our `Session`.
 *
 * SEPARATE FROM THE I/O AND EXPORTED SO IT IS DIRECTLY TESTABLE without a cookie jar, a
 * request, or a database. The mapping is where a fail-closed decision actually gets made, so it
 * is the part that most needs a test.
 *
 * RETURNS NULL RATHER THAN A PARTIAL SESSION, ALWAYS. Every branch below is a case where we
 * could plausibly "recover" by defaulting something, and defaulting any of them is how an
 * authorization bug ships:
 *
 *   - a missing/invalid `role` must NEVER become a default role (there is no safe default; the
 *     enabled roles are `office` and `crew`, and both grant more than nothing);
 *   - `role` arrives as `unknown` because it is one of OUR `additionalFields`, so the library
 *     types it loosely. It is validated here rather than asserted with `as`.
 *
 * Note what is NOT re-checked here: expiry, and the crew-must-have-a-crew-string rule. Those
 * belong to `isUsableSession`, which every guard already applies through `authorize*`. Copying
 * them into this file would create a second policy that can drift from the first.
 */
export function toAppSession(raw: {
  session: { userId: string; expiresAt: Date } & Record<string, unknown>
  user: { id: string; email: string; name: string } & Record<string, unknown>
}): Session | null {
  const { session, user } = raw

  // From `session.additionalFields`, populated by the create hook — not from `users`, so
  // authorization needs no per-request join (TURF-011).
  if (!isRole(session.role)) return null

  // `assigned_crew` is nullable in the database and only meaningful for crew. Anything that is
  // neither a string nor null is a shape we do not understand, so it becomes null and
  // `isUsableSession` then denies any crew session that needed it.
  const assignedCrew = typeof session.assignedCrew === 'string' ? session.assignedCrew : null

  return {
    userId: session.userId,
    email: user.email,
    name: user.name,
    role: session.role,
    assignedCrew,
    expiresAt: session.expiresAt,
  }
}

/**
 * FAILS CLOSED ON EVERY PATH. `getSession` reaches the database, so it can throw for reasons
 * that have nothing to do with the caller's credentials — a dead connection, a pool timeout
 * mid-snow-event. A thrown error here would escape `getCurrentSession()`, which the guards call
 * without a try/catch, and surface as a 500 instead of a denial.
 *
 * The throw is swallowed into `null`, which every guard turns into `UNAUTHENTICATED`. Deny is
 * the only safe reading of "we could not determine who you are".
 *
 * NOTHING FROM THE ERROR IS LOGGED OR RETURNED. A Better Auth error can carry the session token
 * or a cookie value in its message, and this path runs on every authenticated request. Only the
 * FACT of the failure is recorded (docs/security-baseline.md § 3: log the fact, never the
 * credential).
 */
export const betterAuthSessionProvider: SessionProvider = {
  async getSession(): Promise<Session | null> {
    try {
      const raw = await auth.api.getSession({ headers: await headers() })
      if (!raw) return null
      return toAppSession(raw)
    } catch {
      console.error('Session resolution failed; denying the request.')
      return null
    }
  },
}
