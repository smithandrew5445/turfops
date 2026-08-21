import { describe, expect, it } from 'vitest'

import { toAppSession } from './better-auth-session-provider'

// The mapping from Better Auth's session onto our `Session` is where the fail-closed decision
// actually gets made, so it is the part that most needs testing. These run with no database, no
// cookie and no request — which is only possible because the mapping is separated from the I/O.

const EXPIRES = new Date('2026-09-20T00:00:00.000Z')

function raw(
  session: Record<string, unknown> = {},
  user: Record<string, unknown> = {},
): Parameters<typeof toAppSession>[0] {
  return {
    session: {
      userId: 'ac0838f4-9045-51b3-a14f-8f204ddc91f3',
      expiresAt: EXPIRES,
      role: 'office',
      assignedCrew: null,
      ...session,
    },
    user: {
      id: 'ac0838f4-9045-51b3-a14f-8f204ddc91f3',
      email: 'demo.office@turfops.example',
      name: 'Andrea Whitlock',
      ...user,
    },
  } as Parameters<typeof toAppSession>[0]
}

describe('toAppSession', () => {
  it('maps an office session, carrying the role from the session row', () => {
    const session = toAppSession(raw())

    expect(session).toEqual({
      userId: 'ac0838f4-9045-51b3-a14f-8f204ddc91f3',
      email: 'demo.office@turfops.example',
      name: 'Andrea Whitlock',
      role: 'office',
      assignedCrew: null,
      expiresAt: EXPIRES,
    })
  })

  it('carries assignedCrew for a crew session', () => {
    // This is the field that turns "today's assigned work only" into a WHERE clause, so losing
    // it in the mapping would silently widen or empty every crew read.
    const session = toAppSession(raw({ role: 'crew', assignedCrew: 'Crew A' }))

    expect(session?.role).toBe('crew')
    expect(session?.assignedCrew).toBe('Crew A')
  })

  // THE FAIL-CLOSED CASES. Every one of these is a shape where "recovering" by defaulting
  // something would be an authorization bug, so each must deny rather than repair.
  it.each([
    ['role missing entirely', { role: undefined }],
    ['role null', { role: null }],
    ['role an unrecognised string', { role: 'superuser' }],
    ['role the empty string', { role: '' }],
    ['role a boolean', { role: true }],
    ['role a number', { role: 1 }],
    ['role an object', { role: { name: 'office' } }],
    // Case matters: the enum values are lowercase, and a case-insensitive match here would
    // accept a value the database CHECK constraints would never have stored.
    ['role differing in case', { role: 'Office' }],
  ])('returns null when %s', (_label, override) => {
    expect(toAppSession(raw(override))).toBeNull()
  })

  it('does not invent a role when one is missing, even for a valid-looking user', () => {
    // The specific failure this guards: defaulting an absent role to the more common one.
    // There is no safe default — `office` grants everything and `crew` grants a real subset.
    const session = toAppSession(raw({ role: undefined }, { email: 'someone@turfops.example' }))

    expect(session).toBeNull()
  })

  it('accepts the customer role and leaves it for the guards to reject', () => {
    // `customer` is storable and not enabled (ENABLED_ROLES). It maps through rather than being
    // rejected here, because `isUsableSession` is the one place that decides which roles are
    // live — a second copy of that policy in this file is how the two drift apart.
    const session = toAppSession(raw({ role: 'customer' }))

    expect(session?.role).toBe('customer')
  })

  it.each([
    ['a number', 42],
    ['an object', { crew: 'Crew A' }],
    ['a boolean', false],
  ])('coerces an assignedCrew that is %s to null rather than trusting it', (_label, value) => {
    // Null is the safe direction: `isUsableSession` denies a crew session without a crew string,
    // so an unparseable value becomes a denial rather than a bad WHERE clause.
    const session = toAppSession(raw({ role: 'crew', assignedCrew: value }))

    expect(session?.assignedCrew).toBeNull()
  })

  it('leaves expiry to isUsableSession rather than checking it twice', () => {
    // An already-expired session still MAPS. The guards apply `isUsableSession`, which owns
    // expiry; re-checking it here would create a second policy that can disagree with the first.
    const expired = toAppSession(raw({ expiresAt: new Date('2020-01-01T00:00:00.000Z') }))

    expect(expired).not.toBeNull()
    expect(expired?.expiresAt).toEqual(new Date('2020-01-01T00:00:00.000Z'))
  })

  it('takes identity from the user row and authorization from the session row', () => {
    // The split is deliberate: role is denormalised onto `sessions` so authorization needs no
    // per-request join (TURF-011), while email and name are display fields off `users`.
    const session = toAppSession(
      raw({ role: 'crew', assignedCrew: 'Crew B' }, { email: 'luis@turfops.example', name: 'Luis' }),
    )

    expect(session?.email).toBe('luis@turfops.example')
    expect(session?.name).toBe('Luis')
    expect(session?.role).toBe('crew')
  })

  it('never returns a token, password or session id', () => {
    // The Session type has no field for any of these, and this asserts the mapping does not
    // spread extra keys through. A token reaching a Server Component payload is a leak.
    const session = toAppSession(
      raw({ token: 'a-real-looking-token', id: 'session-id' }, { password: 'a-hash' }),
    )

    expect(Object.keys(session ?? {}).sort()).toEqual([
      'assignedCrew',
      'email',
      'expiresAt',
      'name',
      'role',
      'userId',
    ])
  })
})
