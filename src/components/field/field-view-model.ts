import type { ServiceType, StandingCrewNote, VisitStatus } from '@/components/office/property-view-model'

// THE PROP SHAPE THE CREW SCREEN NEEDS.
//
// Note what is ABSENT and cannot be added: there is no revenue, price, rate, invoice, labor
// cost or customer-terms field anywhere in this file. That is not an oversight to be filled in
// later — crew must not read financials (docs/standards.md § Security, TURF-011).
//
// THIS FILE IS THE TYPE-LEVEL LAYER, and it is the one that does the most work: omitting the
// fields makes "no pricing in the field view" a TYPE ERROR to violate rather than a rule someone
// remembers. Two runtime layers sit under it, because a type only constrains code the compiler
// sees — a `...row` spread, a `Record<string, unknown>`, or an `as` cast walks straight past it:
//   - src/db/queries/todays-route.ts omits the money COLUMN from the SELECT for a viewer
//     without `financials:read`, so the value is never fetched.
//   - src/db/queries/visits.ts calls assertNoRestrictedFields on the assembled `FieldDay`
//     before returning it, which throws if either of the above is ever broken.
// See docs/security-baseline.md § 1.
//
// TODO(TURF-007): src/db/queries/visits.ts returns this, scoped to
// { kind: 'assigned_today', assignedCrew, localDate } from visitScopeFor(). Delete the
// placeholder data in src/app/(field)/today/page.tsx when it lands.

export type FieldDivision = 'lawncare' | 'landscape' | 'snow' | 'treatment'

/**
 * THE SERVICE HOLD — the crew-visible consequence of a non-paying account (roadmap Slice 2,
 * docs/domain-rules.md § 5: "non-payment, hard visual block on field screen so crews don't work").
 *
 * WHAT THIS TYPE DELIBERATELY CANNOT HOLD, and it is the whole point of it being a named type
 * rather than two loose strings: there is no balance, no amount, no days-overdue, no invoice
 * number. `headline` and `instruction` are FIXED copy chosen in src/db/queries/visits.ts — they
 * are not interpolated from a customer record, so there is no seam through which "owes $840"
 * could arrive. The crew needs to know NOT TO WORK; the arrears are the office's business
 * (CLAUDE.md § Job costing — per-worker and per-account money is office-only, forever).
 *
 * `reason` is a single-member union on purpose. `inactive` is NOT a hold: an inactive customer is
 * a CLOSED account, and a closed account with a visit on today's route is a scheduling mistake
 * for the office to fix, not a payment dispute for a crew to stand in a driveway over. Widening
 * this union is a deliberate act with its own copy, not a truthy check on "status !== active".
 */
export type ServiceHold = {
  reason: 'suspended'
  /** Imperative, readable at arm's length in sun. "Do not work — account on hold". */
  headline: string
  /** One sentence of what to do instead. Never an amount. */
  instruction: string
}

/** One line on the route list. Address and timing only — no account, no money. */
export type RouteStop = {
  visitId: string
  /** Position in the route, 1-based. `sort_order`, manually sequenced (CLAUDE.md § Cost). */
  sequence: number
  addressLine1: string
  serviceLabel: string
  division: FieldDivision
  status: VisitStatus
  /**
   * "2 min away", "14 min drive", "8:14am".
   *
   * CORRECTION 1 (docs/domain-rules.md § CORRECTIONS): drive time is legitimate HERE and only
   * here. It is computed at route-planning time from the geocoded coordinates of THIS stop and
   * the one before it in the sequence, which is why it lives on a route stop and not on the
   * property record. Reorder the route and this number changes; the property does not.
   */
  contextLabel: string | null
  /** Set on a skipped stop so the crew sees why without opening it. */
  skipLabel: string | null
  /**
   * Non-null when this account is on hold. On the row it renders as a loud marker BEFORE the crew
   * taps in, because the failure mode is a crew who drives to stop 7, unloads, and only then
   * learns not to work. Null on the overwhelming majority of stops.
   */
  hold: ServiceHold | null
  /**
   * High-stakes flags carried onto the ROW, not only the stop detail (TURF-028 (c)).
   *
   * The driver plans the night from this list at 03:40. A flag shown only after they arrive and tap
   * in has already lost the chance to change the order they drive in — or to check the truck has sand
   * on it before leaving the shop.
   *
   * Already filtered by service type (TURF-028 (b)) by the same matrix the stop detail uses, so a flag
   * hidden on the detail cannot reappear here. Empty on most stops.
   */
  flags: readonly NonNullable<StandingCrewNote['flag']>[]
}

/** One item of work to tick off. Presets, not typing (field-scout). */
export type ScopeItem = {
  id: string
  label: string
  /** "8,400 sq ft", "(Apr–Jun)" — the qualifier, kept out of the label so it can be dimmed. */
  qualifier: string | null
  isDone: boolean
}

export type LastVisitContext = {
  dateLabel: string
  crewNote: string | null
  photos: readonly { id: string; url: string | null; alt: string }[]
}

export type CurrentVisit = {
  visitId: string
  propertyId: string
  addressLine1: string
  city: string
  division: FieldDivision
  serviceType: ServiceType
  serviceLabel: string
  status: VisitStatus
  /**
   * The ESTIMATE, and labelled as one on screen (CORRECTION 2). The crew screen shows only
   * the estimate — average-actual is an office analysis number, and putting "avg 52 min" in
   * front of a crew turns a planning figure into a stopwatch they are being judged against.
   */
  estimatedMinutes: number | null
  /** Null until the crew starts the visit. Rendered as a static string, not a live ticker. */
  startedAtLabel: string | null
  /**
   * The SAME instant as `startedAtLabel`, ISO with an offset, for the completion payload
   * (TURF-013).
   *
   * Not redundant with the label, and not a formatting concern. `completeVisit` requires the real
   * `arrivalAt` — the DB check `visits_complete_requires_costing` will not accept a completion
   * without it, and `laborHours` is computed from the span. A formatted "9:22am" cannot be parsed
   * back into an instant without inventing a date and a zone, and inventing a zone on a liability
   * timestamp is the failure the `instant` validator in visits.schema.ts exists to prevent.
   *
   * It is a TIMESTAMP, not money: it passes `assertNoRestrictedFields` and there is still no field
   * on this type able to hold a price.
   */
  arrivalAtIso: string | null
  elapsedMinutes: number | null
  /**
   * The crew this visit is assigned to, for the completion payload. Presentation-adjacent only —
   * it never widens what is readable, which is `scope`'s job (src/db/queries/viewer.ts).
   */
  assignedCrew: string
  /**
   * NO SALT ON THIS PROPERTY, and what it accepts instead (TURF-028's materials capture).
   *
   * ALREADY ON THE SCREEN AS A FLAG — `deriveStandingNotes` turns `isNoSalt` into a `no_salt` note
   * in the standing panel. So why carry it again as a column: the panel carries the customer's WHY
   * in prose, and the materials control needs the OPERATIONAL answer as data — which product is
   * permitted, so the comparison against what was spread is a lookup rather than a string search
   * through a note (`conflictsWithNoSalt`). The enum exists for exactly that; its own schema comment
   * says so.
   *
   * NEITHER FIELD IS MONEY, so both pass `assertNoRestrictedFields` and there is still nothing on
   * this type able to hold a price.
   */
  isNoSalt: boolean
  noSaltAlternative: 'none' | 'sand_or_grit_ok' | 'pet_safe_deicer_ok' | 'customer_supplies_own'
  /** Geo URI for the native maps handoff — built by the query, not the component. */
  navigationHref: string
  crewNotes: readonly StandingCrewNote[]
  /**
   * When the standing notes last CHANGED, already humanised ("18 Aug", "yesterday 6:00pm").
   *
   * SEPARATE FROM THE ROUTE'S FRESHNESS, deliberately (TURF-028 (e), domain-rules § 6.4). The route
   * is volatile and the notes are near-static — they change on the order of months — so one blended
   * figure makes a gate code correct since March read as alarmingly old, and a crew who learns the
   * freshness label overstates staleness is a crew who ignores it the once it matters.
   *
   * Null when the property has no notes at all, because a date on an empty panel is noise.
   */
  crewNotesUpdatedLabel: string | null
  scope: readonly ScopeItem[]
  lastVisit: LastVisitContext | null
  /**
   * Non-null when this account is on hold. Drives the full-width block panel above the job card
   * and the STARTING gate in visit-action-bar.tsx. See that file for how hard "hard block" is.
   */
  hold: ServiceHold | null
  /** "Finished 4:04am" or "Skipped". Null while the stop can still be worked. */
  closedLabel: string | null
}

export type FieldDay = {
  /** "Thursday, Aug 20" */
  dayLabel: string
  crewLabel: string
  sequence: number
  totalStops: number
  remainingStops: number
  /** "+8 min" / "-22 min" against the day's estimates. Pace, never productivity. */
  paceLabel: string | null
  isAheadOfPace: boolean
  currentVisit: CurrentVisit | null
  /** Every stop in route order, so any of them can be opened without another request. */
  visits: readonly CurrentVisit[]
  route: readonly RouteStop[]
  /**
   * The headcount the crew-size stepper starts at (TURF-020).
   *
   * ON THE DAY, NOT ON THE STOP, because crew composition is a property of the day: the same people
   * are in the truck at stop 7 as at stop 6. Resolved from the day's already-completed stops, so the
   * common case costs the crew zero taps — see `resolveInitialCrewSize` for why a default of 1 would
   * actively corrupt the number this ticket exists to make auditable.
   *
   * A COUNT OF PEOPLE, so it passes `assertNoRestrictedFields`: there is still no field on this type
   * able to hold money. It is also the crew's own entry being read back to them, not an office
   * analysis figure — per-worker profitability stays office-only (CLAUDE.md).
   */
  initialCrewSize: number
  /**
   * Who this crew typed at its previous stop this shift, to start the next one with (TURF-069). Their
   * own words back, never the office roster. Null when they left it blank or the shift has just begun.
   */
  carriedNames: string | null
}

export const SKIP_REASON_PRESETS = [
  { id: 'rain', label: 'Rain' },
  { id: 'snow_below_trigger', label: 'Below trigger depth' },
  { id: 'equipment_failure', label: 'Equipment failure' },
  { id: 'gate_locked_no_access', label: 'Gate locked — no access' },
  { id: 'unsafe_conditions', label: 'Unsafe conditions' },
  { id: 'customer_request', label: 'Customer asked us to skip' },
] as const
