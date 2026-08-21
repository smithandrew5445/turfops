import { type Role, isEnabledRole } from './roles'

// The session shape, framework-free so `domain/` and pure tests can use it. Everything the
// authorization decision needs is here, which is what satisfies TURF-011's "session
// includes role; no per-request DB lookup required".
//
// The cost of denormalising role into the session: a role change must revoke that user's
// sessions, or a demoted user keeps office access until their cookie expires. That is a
// documented obligation, not an oversight — see docs/security-baseline.md.
export type Session = {
  userId: string
  email: string
  name: string
  role: Role

  // Present only for crew. Joins the login to visits.assigned_crew, which is what makes
  // "today's assigned work only" a WHERE clause.
  assignedCrew: string | null

  expiresAt: Date
}

// A session whose role is not enabled in this slice (`customer`) is treated as no session
// at all. Fails closed, so shipping the enum value before the portal exists cannot grant
// anything.
export function isUsableSession(session: Session | null, now: Date = new Date()): boolean {
  if (!session) return false
  if (!isEnabledRole(session.role)) return false
  if (session.expiresAt.getTime() <= now.getTime()) return false
  if (session.role === 'crew' && !session.assignedCrew) return false
  return true
}
