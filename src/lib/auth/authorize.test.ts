import { describe, expect, it } from 'vitest'
import {
  authorizeAllPermissions,
  authorizePermission,
  authorizeRole,
  authorizeSession,
} from './authorize'
import { AUTH_ERROR_CODES } from './errors'
import { PERMISSIONS, type Permission, type Role } from './roles'
import { type Session, isUsableSession } from './session'

const NOW = new Date('2026-08-21T14:00:00Z')
const FUTURE = new Date('2026-09-21T14:00:00Z')
const PAST = new Date('2026-08-20T14:00:00Z')

function session(overrides: Partial<Session> = {}): Session {
  return {
    userId: 'u-office',
    email: 'owner@example.com',
    name: 'Owner',
    role: 'office',
    assignedCrew: null,
    expiresAt: FUTURE,
    ...overrides,
  }
}

const officeSession = session()
const crewSession = session({
  userId: 'u-crew',
  email: 'crew2@example.com',
  name: 'Crew 2 Lead',
  role: 'crew',
  assignedCrew: 'Crew 2',
})

const OPTIONS = { localDate: '2026-08-21' }

describe('isUsableSession', () => {
  it('accepts a live office session', () => {
    expect(isUsableSession(officeSession, NOW)).toBe(true)
  })

  it('accepts a live crew session with a crew assignment', () => {
    expect(isUsableSession(crewSession, NOW)).toBe(true)
  })

  it('rejects null', () => {
    expect(isUsableSession(null, NOW)).toBe(false)
  })

  it('rejects an expired session', () => {
    expect(isUsableSession(session({ expiresAt: PAST }), NOW)).toBe(false)
  })

  it('rejects a session expiring exactly now — the boundary is closed', () => {
    expect(isUsableSession(session({ expiresAt: NOW }), NOW)).toBe(false)
  })

  it('rejects the unbuilt customer role even with a valid cookie', () => {
    expect(isUsableSession(session({ role: 'customer' }), NOW)).toBe(false)
  })

  it('rejects a forged role value', () => {
    expect(isUsableSession(session({ role: 'admin' as Role }), NOW)).toBe(false)
  })

  it('rejects a crew session with no crew assignment', () => {
    // A crew login that cannot be scoped must not become an unscoped login.
    expect(isUsableSession(session({ role: 'crew', assignedCrew: null }), NOW)).toBe(false)
  })
})

describe('authorizeSession', () => {
  it('authorizes office and carries the all-rows scope', () => {
    const result = authorizeSession(officeSession, OPTIONS, NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.role).toBe('office')
    expect(result.data.scope).toEqual({ kind: 'all' })
  })

  it("authorizes crew and carries today's assigned scope, so the caller cannot forget to filter", () => {
    const result = authorizeSession(crewSession, OPTIONS, NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.scope).toEqual({
      kind: 'assigned_today',
      assignedCrew: 'Crew 2',
      localDate: '2026-08-21',
    })
  })

  it('returns UNAUTHENTICATED for no session — a Result, never a throw (ADR-0003)', () => {
    const result = authorizeSession(null, OPTIONS, NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(AUTH_ERROR_CODES.unauthenticated)
  })

  it('returns UNAUTHENTICATED for an expired session', () => {
    const result = authorizeSession(session({ expiresAt: PAST }), OPTIONS, NOW)
    expect(result.ok).toBe(false)
  })

  it('scopes crew to none when the local date is missing', () => {
    const result = authorizeSession(crewSession, {}, NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.scope).toEqual({ kind: 'none' })
  })
})

describe('authorizeRole', () => {
  it('allows a listed role', () => {
    expect(authorizeRole(officeSession, ['office'], OPTIONS, NOW).ok).toBe(true)
    expect(authorizeRole(crewSession, ['crew'], OPTIONS, NOW).ok).toBe(true)
    expect(authorizeRole(crewSession, ['office', 'crew'], OPTIONS, NOW).ok).toBe(true)
  })

  it('FORBIDS crew from an office-only guard', () => {
    const result = authorizeRole(crewSession, ['office'], OPTIONS, NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(AUTH_ERROR_CODES.forbidden)
  })

  it('FORBIDS office from a crew-only guard, so a role list is honoured literally', () => {
    expect(authorizeRole(officeSession, ['crew'], OPTIONS, NOW).ok).toBe(false)
  })

  it('denies an empty allow-list rather than treating it as "anyone"', () => {
    expect(authorizeRole(officeSession, [], OPTIONS, NOW).ok).toBe(false)
  })

  it('reports UNAUTHENTICATED, not FORBIDDEN, when there is no session at all', () => {
    const result = authorizeRole(null, ['office'], OPTIONS, NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(AUTH_ERROR_CODES.unauthenticated)
  })

  it('FORBIDS the customer role from a list that names it, because it is not enabled', () => {
    const result = authorizeRole(session({ role: 'customer' }), ['customer'], OPTIONS, NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(AUTH_ERROR_CODES.unauthenticated)
  })
})

// The full matrix again, this time through the guard rather than the policy function, so
// removing a check inside authorizePermission fails these tests.
const CREW_ALLOWED: readonly Permission[] = [
  'visit:read:assigned_today',
  'visit:write:field_progress',
  'customer:read:for_assigned_visit',
  'property:read:for_assigned_visit',
  'photo:write',
  'photo:read:for_assigned_visit',
  // Slice 3, and the first crew grant not scoped to today's assigned work: the shop binder is content,
  // not a dispatched row, so there is nothing to scope it by. `info:write` stays office-only.
  'info:read',
  // TURF-060, the odometer banner. The scoped equipment pair — read the machines this crew holds
  // (a query with no price column) and write a dash reading for one. `equipment:read:list` and
  // `equipment:write` remain forbidden; that contrast is the reason these are named separately.
  'equipment:read:assigned',
  'equipment:write:daily_log',
]

describe('authorizePermission — every permission, both roles, including denials', () => {
  for (const permission of PERMISSIONS) {
    it(`office is allowed ${permission}`, () => {
      expect(authorizePermission(officeSession, permission, OPTIONS, NOW).ok).toBe(true)
    })
  }

  for (const permission of PERMISSIONS) {
    const allowed = CREW_ALLOWED.includes(permission)
    it(`crew is ${allowed ? 'allowed' : 'FORBIDDEN'} ${permission}`, () => {
      const result = authorizePermission(crewSession, permission, OPTIONS, NOW)
      expect(result.ok).toBe(allowed)
      if (!result.ok) expect(result.error.code).toBe(AUTH_ERROR_CODES.forbidden)
    })
  }

  for (const permission of PERMISSIONS) {
    it(`an anonymous caller is denied ${permission}`, () => {
      // ADR-0002: a Server Action is a public URL. This is the raw-POST case.
      const result = authorizePermission(null, permission, OPTIONS, NOW)
      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.error.code).toBe(AUTH_ERROR_CODES.unauthenticated)
    })
  }

  it('denies a crew caller whose session was tampered to drop the crew assignment', () => {
    const tampered = session({ role: 'crew', assignedCrew: null })
    expect(authorizePermission(tampered, 'visit:read:assigned_today', OPTIONS, NOW).ok).toBe(false)
  })

  it('denies an expired office session for a financial read', () => {
    const stale = session({ expiresAt: PAST })
    expect(authorizePermission(stale, 'financials:read', OPTIONS, NOW).ok).toBe(false)
  })
})

describe('authorizeAllPermissions', () => {
  it('allows office to hold pricing and financials together', () => {
    expect(
      authorizeAllPermissions(officeSession, ['pricing:read', 'financials:read'], OPTIONS, NOW).ok,
    ).toBe(true)
  })

  it('FORBIDS crew when it holds one of two — "any" semantics would be a privilege upgrade', () => {
    const result = authorizeAllPermissions(
      crewSession,
      ['visit:write:field_progress', 'financials:read'],
      OPTIONS,
      NOW,
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.code).toBe(AUTH_ERROR_CODES.forbidden)
  })

  it('allows crew when it holds all of them', () => {
    expect(
      authorizeAllPermissions(
        crewSession,
        ['visit:read:assigned_today', 'photo:write'],
        OPTIONS,
        NOW,
      ).ok,
    ).toBe(true)
  })

  it('denies an empty permission list rather than allowing everything through', () => {
    // canAll([]) is vacuously true, so the guard must reject empty explicitly. Without this,
    // requireAllPermissions() with no arguments would be a wide-open Action.
    expect(authorizeAllPermissions(officeSession, [], OPTIONS, NOW).ok).toBe(false)
  })
})

describe('denial messages do not leak the policy', () => {
  it('gives crew the same message regardless of which permission was denied', () => {
    const a = authorizePermission(crewSession, 'financials:read', OPTIONS, NOW)
    const b = authorizePermission(crewSession, 'user:manage', OPTIONS, NOW)
    expect(a.ok).toBe(false)
    expect(b.ok).toBe(false)
    if (a.ok || b.ok) return
    // Naming the permission would let an attacker map the model from denial text.
    expect(a.error.message).toBe(b.error.message)
    expect(a.error.message).not.toMatch(/financial|office|permission|role/i)
  })

  it('never puts an internal identifier in a user-facing message', () => {
    const result = authorizePermission(crewSession, 'customer:read:list', OPTIONS, NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.message).not.toContain('customer:read:list')
    expect(result.error.message).not.toContain(crewSession.userId)
  })
})

describe('guard removal detection', () => {
  // The point of the whole file: if any authorize* function is reduced to `return ok(...)`,
  // these must fail. Asserted directly so the intent is not just implied.
  it('fails if the permission check is removed', () => {
    expect(authorizePermission(crewSession, 'financials:read', OPTIONS, NOW).ok).toBe(false)
  })

  it('fails if the authentication check is removed', () => {
    expect(authorizeSession(null, OPTIONS, NOW).ok).toBe(false)
  })

  it('fails if the expiry check is removed', () => {
    expect(authorizePermission(session({ expiresAt: PAST }), 'visit:read:all', OPTIONS, NOW).ok).toBe(
      false,
    )
  })

  it('fails if the role check is removed', () => {
    expect(authorizeRole(crewSession, ['office'], OPTIONS, NOW).ok).toBe(false)
  })

  // A role change must revoke sessions, because role is denormalised into the session row
  // (TURF-011: no per-request DB lookup). This encodes the obligation: an old session still
  // carrying `office` authorizes as office, which is exactly why revocation is required.
  it('documents that a stale session keeps its old role until revoked', () => {
    const demoted = session({ userId: 'u-1', role: 'office' })
    expect(authorizePermission(demoted, 'financials:read', OPTIONS, NOW).ok).toBe(true)
    // Same user, session reissued as crew: the denial only happens once the row is replaced.
    const reissued = session({ userId: 'u-1', role: 'crew', assignedCrew: 'Crew 1' })
    expect(authorizePermission(reissued, 'financials:read', OPTIONS, NOW).ok).toBe(false)
  })
})
