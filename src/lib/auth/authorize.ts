import { type Result, err, ok } from '../result'
import { forbiddenError, unauthenticatedError } from './errors'
import { type Permission, type Role, type VisitScope, can, canAll, visitScopeFor } from './roles'
import { type Session, isUsableSession } from './session'

// The authorization DECISION, pure and synchronous. No cookies, no database, no Next.js —
// which is why every role/permission pair, including the denials, is unit-testable without
// a request (src/lib/auth/authorize.test.ts).
//
// src/auth/guard.ts is the thin server-side wrapper that fetches the session and calls
// these. Splitting decision from retrieval is what stops the tests from needing a
// framework, and it keeps the policy inside src/lib where domain/ may read it.

// What an authorized caller receives. Carrying the scope means a caller cannot "forget" to
// filter: the WHERE clause arrives with the permission.
export type Authorized = {
  session: Session
  role: Role
  scope: VisitScope
}

export type AuthzOptions = {
  // Required to resolve a crew member's "today". Passed in rather than read from the clock
  // here because the correct day boundary is the crew's LOCAL day, and src/lib is not
  // allowed to own timezone policy.
  localDate?: string | null
}

function authorizedFrom(session: Session, options: AuthzOptions): Authorized {
  return {
    session,
    role: session.role,
    scope: visitScopeFor(session.role, {
      assignedCrew: session.assignedCrew,
      localDate: options.localDate ?? null,
    }),
  }
}

// Authenticated only. Use when the resource is the caller's own account. Anything touching
// customer, property, visit, or money data wants requirePermission instead.
export function authorizeSession(
  session: Session | null,
  options: AuthzOptions = {},
  now: Date = new Date(),
): Result<Authorized> {
  if (!isUsableSession(session, now)) return err(unauthenticatedError())
  // isUsableSession already rejected null; the narrowing is not visible to TS across the
  // helper boundary, so re-check rather than assert (docs/standards.md: no `!`).
  if (!session) return err(unauthenticatedError())
  return ok(authorizedFrom(session, options))
}

// Role-based gate. Kept because routing and layouts genuinely think in roles ("this is the
// office shell"). Prefer authorizePermission for data access: roles change, capabilities
// are what the code actually depends on.
export function authorizeRole(
  session: Session | null,
  allowed: readonly Role[],
  options: AuthzOptions = {},
  now: Date = new Date(),
): Result<Authorized> {
  const authenticated = authorizeSession(session, options, now)
  if (!authenticated.ok) return authenticated
  if (!allowed.includes(authenticated.data.role)) return err(forbiddenError())
  return authenticated
}

// The one to reach for by default. Every permission is denied unless explicitly granted in
// ROLE_PERMISSIONS, so a new capability starts life inaccessible.
export function authorizePermission(
  session: Session | null,
  permission: Permission,
  options: AuthzOptions = {},
  now: Date = new Date(),
): Result<Authorized> {
  const authenticated = authorizeSession(session, options, now)
  if (!authenticated.ok) return authenticated
  if (!can(authenticated.data.role, permission)) return err(forbiddenError())
  return authenticated
}

// All of them, not any. An Action that both reads pricing and writes a schedule needs both,
// and "any" would be a silent privilege upgrade.
export function authorizeAllPermissions(
  session: Session | null,
  permissions: readonly Permission[],
  options: AuthzOptions = {},
  now: Date = new Date(),
): Result<Authorized> {
  const authenticated = authorizeSession(session, options, now)
  if (!authenticated.ok) return authenticated
  if (permissions.length === 0) return err(forbiddenError())
  if (!canAll(authenticated.data.role, permissions)) return err(forbiddenError())
  return authenticated
}
