import type { InferInsertModel } from 'drizzle-orm'

import { accounts, users } from '@/db/schema/auth'
import { crews } from '@/db/schema/crews'
import { divisions } from '@/db/schema/divisions'

import { seedId } from './ids'

// Divisions, crews, and the two demo logins.

export const CREW_A = 'Crew A'
export const CREW_B = 'Crew B'

export const CREW_A_ID = seedId('crew', 'crew-a')
export const CREW_B_ID = seedId('crew', 'crew-b')

/**
 * The two crews the demo runs (TURF-031).
 *
 * `colorTone` REPRODUCES WHAT THE HASH ALREADY PRODUCES TODAY — 'Crew A' → snow, 'Crew B' →
 * complete, computed from `crewToneFor`'s FNV-1a over the normalized label
 * (src/db/queries/properties-list.ts) and verified against it in crews.test.ts. Seeding the
 * colours the demo already shows means applying this migration does not silently repaint the
 * master address list, which would look like a regression in a screenshot and would make the
 * before/after check on the demo harder to read than it needs to be. A follow-up moving the view
 * model onto the stored column is therefore a no-op on screen, which is exactly the property that
 * makes it safe to do separately.
 *
 * `sortOrder` 10/20 in tens, matching `divisionRows`, so a crew can be inserted between two
 * without renumbering the rest.
 */
export const crewRows: InferInsertModel<typeof crews>[] = [
  { id: CREW_A_ID, name: CREW_A, colorTone: 'snow', sortOrder: 10, isActive: true },
  { id: CREW_B_ID, name: CREW_B, colorTone: 'complete', sortOrder: 20, isActive: true },
]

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

/**
 * The crew id for a seeded crew label.
 *
 * ONE LOOKUP, USED EVERYWHERE, rather than a `crewId` written out beside each of the ~90 `crew:
 * CREW_A` literals in data.ts and equipment.ts. Those literals already say which crew the row
 * belongs to; making the author restate it as an id is a second chance to get it wrong, and the
 * failure would be a visit filed under the wrong crew — silent, and precisely the class of error
 * TURF-031 exists to remove.
 *
 * THROWS on an unknown label rather than returning undefined. A typo'd crew in the seed must stop
 * the seed, not insert a row with a null crew that the composite FK would then reject with a
 * constraint name instead of the label that caused it.
 */
export function crewIdFor(label: string): string {
  // Keyed off a plain record rather than `crewRows.find`, because `id` is OPTIONAL on
  // InferInsertModel (the column defaults) and so narrows to `string | undefined` there. A `!` or
  // an `as` to silence that would be the wrong fix (docs/standards.md) — the map is the type that
  // is actually true here.
  const byName: Record<string, string> = { [CREW_A]: CREW_A_ID, [CREW_B]: CREW_B_ID }
  const id = byName[label]
  if (id === undefined) throw new Error(`Seed refers to an unknown crew: ${JSON.stringify(label)}`)
  return id
}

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
    // The users_non_crew_has_no_assigned_crew check rejects a crew string on an office row, and
    // users_crew_id_and_label_together requires the id to be absent with it.
    crewId: null,
    assignedCrew: null,
    // Verified, so the demo logins skip the verification gate. A boolean, not a timestamp —
    // Better Auth owns this column's shape (ADR-0012).
    emailVerified: true,
  },
  {
    id: USER_CREW,
    email: DEMO_CREW_EMAIL,
    name: 'Luis Ordoñez',
    role: 'crew',
    // `crew_id` is what turns "today's assigned work only" into a WHERE clause. The label beside
    // it is no longer required to be kept in step by hand: `users_crew_fk` is a composite FK on
    // (crew_id, assigned_crew) → crews (id, name), so a mismatch here is now a failed insert
    // rather than a crew login opening to an empty day.
    crewId: CREW_A_ID,
    assignedCrew: CREW_A,
    // Verified, so the demo logins skip the verification gate. A boolean, not a timestamp —
    // Better Auth owns this column's shape (ADR-0012).
    emailVerified: true,
  },
]

/**
 * The synthetic issuer Better Auth writes for email+password accounts:
 * `createLocalAccountIssuer('credential')` → `'local:credential'`
 * (@better-auth/core/dist/db/schema/account.mjs:38-40, used at sign-up.mjs:246).
 *
 * Hardcoded rather than imported because it is a *stored data value* — a migration-visible
 * string that must not change silently under us. If a library upgrade changes the format, the
 * sign-in assertion in the auth tests fails loudly, which is the behaviour we want. That is
 * the opposite trade from the password hash below, which is generated precisely because it
 * must track the library's KDF.
 */
export const CREDENTIAL_ISSUER = 'local:credential'

/**
 * Credential rows, paired with the plaintext the seed will hash at run time.
 *
 * `accountId` IS THE USER ID, NOT THE EMAIL. Sign-in finds the credential account with
 * `providerId === 'credential' && issuer === credentialIssuer && accountId === user.id`
 * (sign-in.mjs:319), and sign-up writes `accountId: createdUser.id` (sign-up.mjs:247). An
 * earlier version of this seed stored the email here, which would have let sign-in fail to
 * find the account for both demo logins with a correct password.
 */
export const credentialRows: {
  row: Omit<InferInsertModel<typeof accounts>, 'password'>
  password: string
}[] = [
  {
    row: {
      id: seedId('account', 'office-credential'),
      userId: USER_OFFICE,
      providerId: 'credential',
      issuer: CREDENTIAL_ISSUER,
      accountId: USER_OFFICE,
    },
    password: DEMO_OFFICE_PASSWORD,
  },
  {
    row: {
      id: seedId('account', 'crew-credential'),
      userId: USER_CREW,
      providerId: 'credential',
      issuer: CREDENTIAL_ISSUER,
      accountId: USER_CREW,
    },
    password: DEMO_CREW_PASSWORD,
  },
]
