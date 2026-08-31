// THE PROP SHAPE FOR THE NO-SALT EXCEPTION WORKLIST (TURF-028 (d)).
//
// Declared component-side and imported BY the query, for the same reason `odometer-gap-view-model.ts`
// is: components may not import from `@/db/*` (eslint.config.mjs, ADR-0001), so the shared contract
// lives on this side of that line.
//
// ---------------------------------------------------------------------------
// WHY THE ENFORCEMENT IS HERE AND NOT ON THE CREW SCREEN
// ---------------------------------------------------------------------------
//
// TURF-028 (d) asked for a REQUIRED reason when a melting product is recorded against a property that
// refused it. In the field that is unbuildable: requiring it means refusing the completion, and a
// refused completion loses the arrival and departure timestamps travelling in the same payload —
// which on a snow visit ARE the liability record. Every version of that block trades a $400 replanted
// bed for a slip-and-fall defence. ADR-0016 already declined the same trade in front of Start.
//
// So the requirement moved to the actor who can be blocked at no cost. The crew records freely with an
// inline reason field asked at the one moment the answer is known; a row with no reason lands HERE and
// stays until someone writes one. Nobody is blocked in the dark, and the requirement is still real.
//
// THE ODOMETER GAP REPORT IS THE PRECEDENT, deliberately: same shape, same reasoning — a fact that
// cannot be forced at capture time is enforced by reporting its ABSENCE to the office, with a
// denominator so a reader can judge the list, and with the decay stated so the row gets acted on
// while the answer still exists.
//
// AND THE GAP THIS CLOSES IS REAL, not hypothetical. Before this, NO office surface anywhere said a
// conflict had happened: `deriveMaterials` renders `materials_used` as an undifferentiated string, and
// nothing joined a visit's materials against `properties.is_no_salt`. A crew salting a no-salt
// property in January produced a record visually identical to every other materials line in the
// thread — and the office's first notice was the customer's phone call in April about dead beds. The
// warning fired at 4:12am to an audience of one person, who then drove away.

/**
 * ONE VISIT WHERE SOMETHING THAT MELTS WENT DOWN ON A PROPERTY THAT REFUSED IT.
 *
 * Both explained and unexplained rows are carried, because the office needs different things from
 * each and a list of only the unexplained ones would hide the pattern: one salt application on a
 * no-salt property across a season is a judgement call, five is a crew ignoring the flag.
 */
export type NoSaltException = {
  visitId: string
  propertyId: string
  addressLine1: string
  customerName: string
  /** 'YYYY-MM-DD'. The office asks "when", not "how long ago". */
  scheduledDate: string
  /** The crew to ask. Null when the visit carries none, which the row states rather than hides. */
  crewName: string | null
  /** `visits.materials_used` verbatim — what was actually recorded, not a re-derived summary. */
  materialsUsed: string
  /**
   * The reason, or NULL — and null is the whole point of the list.
   *
   * A row with a reason is FYI: the office can see the call that was made and why, before the customer
   * rings. A row without one is WORK: somebody has to be asked while they still remember, and the
   * answer decays exactly the way a missing odometer reading does.
   */
  exceptionReason: string | null
  /** What the property DOES permit, so the row can say it. */
  permitted: NoSaltAlternative
}

export type NoSaltAlternative =
  | 'none'
  | 'sand_or_grit_ok'
  | 'pet_safe_deicer_ok'
  | 'customer_supplies_own'

export type NoSaltExceptionReport = {
  /** Unexplained first — see `sortExceptions`. */
  rows: readonly NoSaltException[]
  /**
   * How many no-salt properties exist at all.
   *
   * THE DENOMINATOR, and it is on the panel rather than kept internal. "2 unexplained applications"
   * reads very differently against 1 no-salt property than against 30, and the office needs to know
   * which situation it is looking at before deciding whether to chase anyone — the same argument the
   * odometer panel's "3 of 5 logged" line makes.
   */
  noSaltPropertyCount: number
}

/** How many rows still need an answer. Derived, so the panel and the query cannot disagree. */
export function unexplainedCount(rows: readonly NoSaltException[]): number {
  return rows.filter((row) => row.exceptionReason === null).length
}

/**
 * Unexplained rows first, then most recent first within each group.
 *
 * WHY NOT PURELY BY DATE. This is a worklist, and the actionable rows have to be at the top or a
 * season of explained applications buries the two that need a phone call. Within each group the newest
 * comes first because the answer decays: a crew asked today about last night remembers, and a crew
 * asked in April about January does not.
 */
export function sortExceptions(
  rows: readonly NoSaltException[],
): readonly NoSaltException[] {
  return [...rows].sort((a, b) => {
    const aUnexplained = a.exceptionReason === null
    const bUnexplained = b.exceptionReason === null
    if (aUnexplained !== bUnexplained) return aUnexplained ? -1 : 1
    // Descending by date. String comparison is correct for 'YYYY-MM-DD' and avoids constructing a
    // Date, which would introduce a timezone a calendar date does not have.
    if (a.scheduledDate !== b.scheduledDate) return a.scheduledDate < b.scheduledDate ? 1 : -1
    // Stable tiebreak, so two applications on one day do not shuffle between page loads.
    return a.visitId < b.visitId ? -1 : 1
  })
}
