import 'server-only'

import {
  type Authorized,
  type Permission,
  type Role,
  type Session,
  authorizeAllPermissions,
  authorizePermission,
  authorizeRole,
  authorizeSession,
} from '@/lib/auth'
import type { Result } from '@/lib/result'
import { getSessionProvider } from './session-provider'

// THE FIRST STATEMENT OF EVERY SERVER ACTION.
//
// A Server Action is a public endpoint (ADR-0002): Next.js exposes it as a callable URL and
// anyone can invoke it with arbitrary arguments. "The office layout doesn't render this
// button" protects nothing. These guards return Result (ADR-0003 § 1), so TypeScript makes
// the denial branch impossible to ignore — a thrown error could be swallowed by an
// enclosing try/catch and fall through to the happy path.
//
//   'use server'
//   export async function completeVisit(input: unknown): Promise<Result<Visit>> {
//     const auth = await requirePermission('visit:write:field_progress')
//     if (!auth.ok) return auth
//     const parsed = completeVisitSchema.safeParse(input)   // then validate
//     ...                                                    // then use auth.data.scope
//   }

// The operation's local calendar day, used to bound a crew member's "today". The business
// runs in one timezone (single-tenant, one metro area), so this is configuration rather
// than per-user state. Resolved server-side: a client-supplied date would let a crew tablet
// ask for a different day's route.
const BUSINESS_TIME_ZONE = process.env.BUSINESS_TIME_ZONE ?? 'America/New_York'

function businessLocalDate(now: Date = new Date()): string {
  // en-CA yields ISO-ordered YYYY-MM-DD, which sorts correctly and matches a Postgres
  // `date`. Never assembled from getMonth()/getDate() — that silently uses the server's
  // timezone, and a 4am snow event lands on the wrong day (docs/standards.md).
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

export async function getCurrentSession(): Promise<Session | null> {
  return getSessionProvider().getSession()
}

// Authenticated only. Correct for "my own account" operations; anything reading customer,
// property, visit, or money data wants requirePermission.
export async function requireSession(): Promise<Result<Authorized>> {
  const session = await getCurrentSession()
  return authorizeSession(session, { localDate: businessLocalDate() })
}

// Role gate. Use for route shells and layouts, which genuinely think in roles.
export async function requireRole(...allowed: Role[]): Promise<Result<Authorized>> {
  const session = await getCurrentSession()
  return authorizeRole(session, allowed, { localDate: businessLocalDate() })
}

// The default. Capabilities are what code depends on; roles are how humans are labelled.
export async function requirePermission(permission: Permission): Promise<Result<Authorized>> {
  const session = await getCurrentSession()
  return authorizePermission(session, permission, { localDate: businessLocalDate() })
}

// All of them, never any: an Action needing two capabilities must hold both.
export async function requireAllPermissions(
  ...permissions: Permission[]
): Promise<Result<Authorized>> {
  const session = await getCurrentSession()
  return authorizeAllPermissions(session, permissions, { localDate: businessLocalDate() })
}
