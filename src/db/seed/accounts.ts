import type { InferInsertModel } from 'drizzle-orm'

import { accounts, users } from '@/db/schema/auth'
import { divisions } from '@/db/schema/divisions'

import { seedId } from './ids'

// Divisions, and the two demo logins.

export const CREW_A = 'Crew A'
export const CREW_B = 'Crew B'

export const DIVISION_LAWNCARE = seedId('division', 'lawncare')
export const DIVISION_LANDSCAPE = seedId('division', 'landscape')
export const DIVISION_SNOW = seedId('division', 'snow')

// Sort order is the operator's mental order (Lawncare first, Snow last), which is also the
// order getRouteForDate sorts the day's stops by.
export const divisionRows: InferInsertModel<typeof divisions>[] = [
  { id: DIVISION_LAWNCARE, name: 'Lawncare', sortOrder: 10, isActive: true },
  { id: DIVISION_LANDSCAPE, name: 'Landscape', sortOrder: 20, isActive: true },
  { id: DIVISION_SNOW, name: 'Snow', sortOrder: 30, isActive: true },
]

export const USER_OFFICE = seedId('user', 'office')
export const USER_CREW = seedId('user', 'crew')

/**
 * DEMO CREDENTIALS — non-secret by design, and the only credentials that should ever be
 * committed to this repository.
 *
 *   office:  demo.office@turfops.example  /  demo-office-2026
 *   crew:    demo.crew@turfops.example    /  demo-crew-2026   (assigned to "Crew A")
 *
 * `.example` is a reserved TLD (RFC 2606), so neither address can receive mail and neither can
 * be mistaken for a real person's inbox by an outbound notification.
 *
 * The crew login is deliberately on Crew A rather than Crew B: Crew A has the fuller history in
 * this seed, so signing in as crew shows a populated /today rather than a thin one.
 *
 * PASSWORD HASHES ARE GENERATED, NOT HARDCODED. Better Auth hashes with scrypt via
 * `@better-auth/utils/password` (verified in node_modules/better-auth/dist/crypto/password.mjs)
 * and its format is `salt:derivedKey` in hex. Rather than paste a literal of that shape — which
 * would silently rot if the library changed its KDF — the seed calls the library's own
 * `hashPassword` at run time, so the stored value is by construction whatever this installed
 * version can verify.
 */
export const DEMO_OFFICE_EMAIL = 'demo.office@turfops.example'
export const DEMO_OFFICE_PASSWORD = 'demo-office-2026'
export const DEMO_CREW_EMAIL = 'demo.crew@turfops.example'
export const DEMO_CREW_PASSWORD = 'demo-crew-2026'

export const userRows: InferInsertModel<typeof users>[] = [
  {
    id: USER_OFFICE,
    email: DEMO_OFFICE_EMAIL,
    name: 'Andrea Whitlock',
    role: 'office',
    // The users_non_crew_has_no_assigned_crew check rejects a crew string on an office row.
    assignedCrew: null,
    emailVerifiedAt: new Date('2026-03-01T14:00:00Z'),
  },
  {
    id: USER_CREW,
    email: DEMO_CREW_EMAIL,
    name: 'Luis Ordoñez',
    role: 'crew',
    // Must match visits.assigned_crew exactly — this string is what turns "today's assigned
    // work only" into a WHERE clause in getRouteForDate.
    assignedCrew: CREW_A,
    emailVerifiedAt: new Date('2026-03-01T14:00:00Z'),
  },
]

/** Credential rows, paired with the plaintext the seed will hash at run time. */
export const credentialRows: {
  row: Omit<InferInsertModel<typeof accounts>, 'passwordHash'>
  password: string
}[] = [
  {
    row: {
      id: seedId('account', 'office-credential'),
      userId: USER_OFFICE,
      providerId: 'credential',
      accountId: DEMO_OFFICE_EMAIL,
    },
    password: DEMO_OFFICE_PASSWORD,
  },
  {
    row: {
      id: seedId('account', 'crew-credential'),
      userId: USER_CREW,
      providerId: 'credential',
      accountId: DEMO_CREW_EMAIL,
    },
    password: DEMO_CREW_PASSWORD,
  },
]
