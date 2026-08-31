import 'server-only'

import { and, eq, isNotNull, isNull, ne, or, sql } from 'drizzle-orm'

import { db } from '@/db/client'
import { customers } from '@/db/schema/customers'
import { properties } from '@/db/schema/properties'
import { visits } from '@/db/schema/visits'
import { can } from '@/lib/auth'

import {
  sortExceptions,
  type NoSaltAlternative,
  type NoSaltException,
  type NoSaltExceptionReport,
} from '@/components/office/no-salt-exception-view-model'

import type { Viewer } from './viewer'

// WHERE SOMETHING THAT MELTS WENT DOWN ON A PROPERTY THAT REFUSED IT (TURF-028 (d)).
//
// THE OFFICE HALF OF (d), and it is where the ticket's "requires an explicit reason" is actually
// enforced — see `no-salt-exception-view-model.ts` for why it cannot be enforced in the field without
// trading a liability record for a sentence.
//
// GATED ON `visit:read:all`, the same permission the day board uses: this reads across every property
// rather than one the caller already holds an id for. It selects NO MONEY, deliberately, on a table
// one column away from `revenue_micros` — this surface has no use for it, and a Server Component
// rendering a subset still serialises the whole object into the RSC payload
// (docs/security-baseline.md § 1).

/**
 * PRODUCTS THAT MELT ICE, as stored prefixes.
 *
 * ---------------------------------------------------------------------------
 * THIS IS STRING MATCHING, AND HERE IS WHY THAT IS ACCEPTABLE HERE AND WAS NOT IN THE FIELD
 * ---------------------------------------------------------------------------
 *
 * `materials.ts` refuses to answer the conflict question from text and says so in writing:
 * "no salt used, sanded only" contains the word "salt" and means the opposite, so a keyword check
 * fires on a compliant stop, the crew learns the warning is noise, and it is then ignored on the one
 * stop that mattered. That reasoning is correct and stands — for the CREW.
 *
 * The asymmetry that makes it acceptable on this side is the COST OF A FALSE POSITIVE. In the field it
 * is the crew's trust in every future warning. In the office it is one glance at one row, by someone
 * at a desk who can read the materials line right there and dismiss it. A worklist that occasionally
 * lists something harmless is a worklist; a crew warning that occasionally fires wrongly is noise.
 *
 * MATCHED AS A PREFIX, not a substring, which removes most of the risk anyway. `composeMaterials`
 * always puts the PRODUCT first — `"Bulk salt · ~350 lb"` — so `like 'Bulk salt%'` matches the product
 * slot and cannot be tripped by the word appearing inside a quantity or a note.
 *
 * THE HONEST LIMITATION, and it is WIDER than "an imported row" — the shipped crew UI can produce it.
 * `composeMaterials` deliberately accepts a quantity with NO preset ("QUANTITY WITHOUT A PRODUCT IS
 * STILL RECORDED"), so a crew who types `350 lb bulk salt` into the quantity box and never taps a
 * product stores exactly that. No `Bulk salt%` prefix, so this report does not see it — and
 * `conflictsWithNoSalt` returns false for a null preset, so the crew warning and the reason field never
 * appeared either. That is the most likely way a hurried crew records salt, and it is invisible to BOTH
 * halves of this feature. Filed as TURF-070.
 *
 * WHY IT IS NOT FIXED BY FLAGGING UNRECOGNISED STRINGS, which was the obvious move: the seeded Jan 14
 * row on the very same property reads `Sand on the front walk only — NO SALT property.` — compliant,
 * office-worded, and matching no preset label. Flagging every unrecognised string would put that on the
 * worklist, and one unclearable false positive is the whole "the office learns this screen is noise"
 * failure. The real fix is storing the preset id alongside the text (TURF-029's argument).
 *
 * The narrower original case also still holds: an office-entered or imported row that does
 * not follow the preset format is invisible to this report. The right fix is storing the preset id
 * (TURF-029's argument, not this ticket's). What is NOT the fix is a `materials_conflicted` boolean
 * written by the field UI — that would make the report blind to every row the field UI did not write,
 * including all 14 seeded rows and every office correction, which is the "report of omissions that
 * omits" failure `odometer-gaps.ts` calls the worst possible bug in this shape.
 */
export const MELTING_PREFIXES = [
  'Bulk salt',
  'Bagged salt',
  'Pet-safe de-icer',
  "Customer's own product",
]

/**
 * How many rows the worklist will carry at most.
 *
 * A CAP RATHER THAN A DATE WINDOW, and that is the choice worth recording. A season window was the
 * obvious alternative and it is wrong here: the panel's whole argument is that one exception is a
 * judgement call and five is a crew ignoring the flag, which is a claim about a PATTERN — and cutting
 * the history at a season boundary is exactly how a pattern spanning two winters becomes invisible.
 *
 * 200 is far above what the real operation produces (one no-salt property today, a handful of snow
 * events a winter) and far below a page that cannot be scrolled. If it is ever hit, the correct next
 * feature is a filter, not a bigger number.
 */
const MAX_EXCEPTION_ROWS = 200

/**
 * Whether a melting product is PERMITTED by what the property accepts.
 *
 * Mirrors `conflictsWithNoSalt` in `src/components/field/materials.ts` — a customer who accepts
 * pet-safe de-icer has permitted a product that melts, and listing that as an exception would put a
 * permanently unclearable row on the worklist. One of those is enough to teach the office the screen
 * is noise.
 */
function permittedPairs(): { prefix: string; alternative: NoSaltAlternative }[] {
  return [
    { prefix: 'Pet-safe de-icer', alternative: 'pet_safe_deicer_ok' },
    { prefix: "Customer's own product", alternative: 'customer_supplies_own' },
  ]
}

export async function getNoSaltExceptions(viewer: Viewer): Promise<NoSaltExceptionReport> {
  if (!can(viewer.role, 'visit:read:all')) {
    return { rows: [], noSaltPropertyCount: 0 }
  }

  // THE DENOMINATOR FIRST, AND IT SHORT-CIRCUITS. The panel renders nothing when no property carries
  // the restriction, so an operation without one was paying a four-way `like` scan with no usable index
  // on every board load to fetch rows nobody would see. One cheap indexed count instead.
  //
  // NOT PARALLEL ANY MORE, and that is the trade: on the common path (a restriction exists) this is two
  // sequential round trips rather than two concurrent ones. Worth it — the queries are milliseconds and
  // the branch removes the whole second query for every deployment that has no no-salt property at all.
  const propertyCount = await noSaltPropertyCount()
  if (propertyCount === 0) return { rows: [], noSaltPropertyCount: 0 }

  return { rows: sortExceptions(await exceptionRows()), noSaltPropertyCount: propertyCount }
}

async function exceptionRows(): Promise<readonly NoSaltException[]> {
  // The prefix match, as one OR over the product slot.
  const melts = or(
    ...MELTING_PREFIXES.map((prefix) => sql`${visits.materialsUsed} like ${`${prefix}%`}`),
  )

  // AND NOT ONE THE PROPERTY PERMITS. Expressed as a NOT over the permitted pairs rather than by
  // enumerating the forbidden combinations: there are two permitted pairs and eight forbidden ones, and
  // the short list is the one that stays correct when a fifth alternative is added to the enum.
  const notPermitted = and(
    ...permittedPairs().map(
      ({ prefix, alternative }) =>
        sql`not (${visits.materialsUsed} like ${`${prefix}%`}
                and ${properties.noSaltAlternative} = ${alternative})`,
    ),
  )

  const found = await db
    .select({
      visitId: visits.id,
      propertyId: properties.id,
      addressLine1: properties.addressLine1,
      customerName: customers.name,
      scheduledDate: visits.scheduledDate,
      crewName: visits.assignedCrew,
      materialsUsed: visits.materialsUsed,
      exceptionReason: visits.noSaltExceptionReason,
      permitted: properties.noSaltAlternative,
    })
    .from(visits)
    .innerJoin(properties, eq(properties.id, visits.propertyId))
    .innerJoin(customers, eq(customers.id, properties.customerId))
    .where(
      and(
        eq(properties.isNoSalt, true),
        isNotNull(visits.materialsUsed),
        isNull(visits.deletedAt),
        // THE PROPERTY AND THE CUSTOMER TOO, not only the visit. Every comparable query filters all
        // three (`todays-route.ts`, `properties-list.ts`, `property-activity.ts`, `customers.ts`) and
        // omitting them here would put a deleted account on an office worklist — and would let the
        // numerator disagree with the denominator below, which counts only live properties. "1
        // application across 0 properties" is worse than either number alone.
        isNull(properties.deletedAt),
        isNull(customers.deletedAt),
        // A CANCELED VISIT SPREAD NOTHING. Excluded rather than filtered in the view model, so the
        // denominator and the rows agree — and so a canceled row cannot sit unclearable on a worklist.
        ne(visits.status, 'canceled'),
        melts,
        notPermitted,
      ),
    )
    // BOUNDED, and the bound is honest rather than silent. Unlimited was fine against 150 properties
    // and three winters; it is a screen-long list on the highest-traffic office page at 500. Ordered
    // newest-first in SQL so the cap drops the OLDEST rows — the ones whose answer has already decayed
    // past recovering, which is the same argument the panel's footer makes.
    //
    // `sortExceptions` still reorders what comes back (unexplained above explained). That is not
    // redundant: this ORDER BY decides WHICH rows survive the cap, the view model decides how the
    // survivors read.
    .orderBy(sql`${visits.scheduledDate} desc`, sql`${visits.id} asc`)
    .limit(MAX_EXCEPTION_ROWS)

  return found.map((row) => ({
    ...row,
    // Non-null by the `isNotNull` predicate above; narrowed here rather than asserted, because the
    // predicate and the type are enforced in different places and only one of them is checked.
    materialsUsed: row.materialsUsed ?? '',
    permitted: row.permitted,
  }))
}

/**
 * How many properties carry the restriction at all — the denominator.
 *
 * ACTIVE ONLY, matching what the office would count by hand. A sold property's history stays in the
 * rows above (it is a real past application on a real record) while the denominator describes the book
 * as it is today, which is the figure the office reasons about.
 */
async function noSaltPropertyCount(): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(properties)
    .where(
      and(
        eq(properties.isNoSalt, true),
        eq(properties.isActive, true),
        // Soft-delete, matching the rows above. Without it the denominator can exceed what any row can
        // belong to, which is the disagreement this pair exists to avoid.
        isNull(properties.deletedAt),
      ),
    )

  return Number(row?.count ?? 0)
}
