import type { Micros } from '@/lib/money'

// THE PROP SHAPE THE PROPERTY RECORD NEEDS.
//
// Deliberately a VIEW MODEL rather than `InferSelectModel<typeof properties>`: this screen
// renders derived values that no single row carries (average actual mow time across the last
// ten completed visits, the rain-delay chain's outcome, a photo's signed URL). Naming that
// shape here means `conduit`'s query has a target to satisfy, and the components typecheck
// today against static data.
//
// TODO(TURF-006): src/db/queries/properties.ts returns these; delete the placeholder data in
// src/app/(office)/properties/[id]/page.tsx when it lands.

export type Division = 'lawncare' | 'landscape' | 'snow' | 'treatment'

export type AgreementSummary = {
  id: string
  division: Division
  /** "weekly", "biweekly", "seasonal flat" — already humanised by the query. */
  cadenceLabel: string
}

/**
 * Service-time expectations. Two distinct numbers, never one.
 *
 * CORRECTION 2 (docs/domain-rules.md § CORRECTIONS): the wireframe's bare "Mow time: 45 min"
 * conflated an estimate used for quoting and route planning with what the work actually
 * takes. `estimatedMinutes` comes from `properties.estimated_service_minutes`;
 * `averageActualMinutes` is computed from completed visits' arrival/departure span and is
 * null until there is history. The screen labels the first "Est." and shows the second
 * beside it with its sample size, so nobody quotes from a number reality disagrees with.
 */
export type ServiceTimeEstimate = {
  estimatedMinutes: number | null
  averageActualMinutes: number | null
  /** How many completed visits the average is drawn from — an average of 1 is not one. */
  sampleSize: number
}

export type StandingCrewNote = {
  id: string
  body: string
  /** High-stakes flags surface above the free text (domain-rules §6). */
  flag: 'access_code' | 'animal_warning' | 'no_salt' | 'no_pile' | null
}

/**
 * The crew-facing no-salt line, stating WHAT IS PERMITTED INSTEAD (TURF-028 (a), § 6.1).
 *
 * Lives here, and is called from both `db/queries/properties.ts` (office record) and
 * `db/queries/visits.ts` (crew stop), because those two derive the same flag and MUST NOT DRIFT —
 * an office screen promising sand while the crew screen forbids everything is the failure the
 * shared `StandingNotesPanel` was built to prevent, reappearing one layer down.
 *
 * Second sentence, not a replacement for the first: the prohibition still leads, because it is what
 * makes the driver stop and read. The permission follows so a crew standing on ice has an action
 * that is neither "violate the flag" nor "leave a hazard" — the false choice that ADR-0016 turns on.
 *
 * `customer_supplies_own` deliberately says where to look. Left in the garage and unfindable at 4am
 * is the same outcome as not existing.
 */
export function noSaltNoteBody(
  alternative: 'none' | 'sand_or_grit_ok' | 'pet_safe_deicer_ok' | 'customer_supplies_own',
): string {
  switch (alternative) {
    case 'sand_or_grit_ok':
      return 'NO SALT at this property. Sand or grit for traction is OK.'
    case 'pet_safe_deicer_ok':
      return 'NO SALT at this property. A pet-safe / plant-safe de-icer is OK.'
    case 'customer_supplies_own':
      return 'NO SALT at this property. The customer supplies their own product — check the garage or with them before using anything off the truck.'
    case 'none':
      // The one true prohibition, and the only case where "traction material only" is honest.
      return 'NO SALT at this property. Traction material only — nothing that melts.'
  }
}

/**
 * The crew-facing where-not-to-pile line (TURF-037). Shared by the office record and the crew
 * queries for the same reason `noSaltNoteBody` is: the two screens must never word one restriction
 * two ways.
 *
 * The instruction LEADS and the property's own words follow. The glyph alone is ambiguous in
 * sunlight, and "septic field, east side" without a verb could be read as where the pile GOES.
 */
export function noPileNoteBody(restrictions: string): string {
  return `Don’t pile snow: ${restrictions.trim()}`
}

export type PropertyDetails = {
  id: string
  addressLine1: string
  addressLine2: string | null
  city: string
  state: string
  postalCode: string
  propertyType: 'residential' | 'commercial' | 'industrial' | 'municipal'
  turfAreaSqft: number | null
  serviceTime: ServiceTimeEstimate
  gateDetails: string | null
  slopeNotes: string | null
  obstacles: string | null
  parkingNotes: string | null
  /**
   * `crew_notes` VERBATIM, for the inline editor to open on (TURF-002).
   *
   * This is the same column `crewNotes` on `PropertyRecord` is derived from, and the duplication is
   * the point: that array is DISPLAY — it has the three boolean flags synthesised into rows, the
   * four free-text columns merged in, and every body trimmed. Reopening an editor on it would
   * present the operator with four columns fused into one field and save the result back into one
   * of them, destroying the other three. The editor needs the raw string it is going to overwrite.
   */
  crewNotesRaw: string
  // NOTE: there is deliberately no `driveTimeMinutes` field here.
  // CORRECTION 1 (docs/domain-rules.md § CORRECTIONS): drive time is route-sequence and
  // time-of-day dependent — 1418 Kestrel Ridge is 12 minutes from 500 Oak but 3 from 418
  // Kestrel Ridge, and Tuesday's route differs from Friday's. It is computed at route-planning
  // time from lat/lng, or recorded per visit from odometer + timestamps (Slice 4). Storing
  // or displaying it as a property attribute is what makes a route estimate silently wrong.
}

/**
 * THE PROPERTY, SHAPED FOR THE EDIT FORM (TURF-010) — every value a string or a boolean.
 *
 * Deliberately NOT `PropertyDetails`. That type is what the record RENDERS: it carries numbers, and
 * `serviceTime` carries an average derived from ten visits. A form must round-trip its own values
 * unchanged, so it needs the raw column as text — and it must never be handed a derived figure,
 * because saving the form would then overwrite the owner's own estimate with a number the app
 * computed (ADR-0014). Two shapes because they answer two questions.
 *
 * There is no `latitude`, `longitude`, `geocodedAt` or `geocodeSource` here: the form does not set
 * them, the four move as one unit under `properties_geocode_complete`, and geocoding is deferred
 * (TURF-010, ADR-0007).
 */
export type PropertyFormValues = {
  id: string
  customerId: string
  label: string
  addressLine1: string
  addressLine2: string
  city: string
  state: string
  postalCode: string
  type: 'residential' | 'commercial' | 'industrial' | 'municipal'
  /** Whole square feet as plain digits — no thousands separator, or the next save is rejected. */
  turfAreaSqft: string
  /** Whole minutes as plain digits. The ESTIMATE the owner types, never the derived average. */
  estimatedServiceMinutes: string
  gateDetails: string
  obstacles: string
  slopeNotes: string
  parkingNotes: string
  /** Verbatim from the column, newlines and blank lines intact (TURF-002). */
  crewNotes: string
  requiresAccessCode: boolean
  hasAnimalWarning: boolean
  isNoSalt: boolean
  /** Only meaningful when `isNoSalt` — the form rejects an alternative without the flag, matching
   *  `properties_no_salt_alternative_needs_flag`. */
  noSaltAlternative: 'none' | 'sand_or_grit_ok' | 'pet_safe_deicer_ok' | 'customer_supplies_own'
  /** Where snow may not be piled (TURF-037). Empty string when there is no restriction: the
   *  column is null then, and the form normalises blank back to null. */
  snowPileRestrictions: string
}

/**
 * An account a property can be attached to.
 *
 * `status` is here so a suspended account can be LABELLED rather than hidden: adding a property to
 * an account on hold for non-payment is legitimate — the hold governs whether we do the work, not
 * whether the address exists — but the operator should know before choosing it.
 */
export type CustomerOption = {
  id: string
  name: string
  status: 'active' | 'suspended' | 'inactive'
}

export type CustomerContact = {
  id: string
  name: string
  phone: string | null
  email: string | null
  /** "Prefers email · Invoices emailed via QuickBooks" */
  preferencesLabel: string | null
  customerSinceLabel: string | null
  status: 'active' | 'suspended' | 'inactive'
}

export type VisitPhoto = {
  id: string
  /** Presigned by the storage adapter in the query layer — never a raw bucket URL. */
  url: string | null
  alt: string
}

/**
 * Materials on a visit.
 *
 * CORRECTION 7 (docs/domain-rules.md § CORRECTIONS): the wireframe's snow visit showed
 * accumulation and service area but no salt line. Snow visits ALWAYS record materials and
 * salting against a `no_salt` standing note is a liability event, so the feed must show it.
 * Mowing uses no billable materials, so this is null there and the line does not render —
 * conditional, not an empty row.
 */
export type VisitMaterials = {
  /** "50 lbs salt" — free text in Slice 1, structured line items later. */
  summary: string
  /**
   * What the customer was CHARGED. Deliberately the only money here.
   *
   * There is no `costMicros`. What we PAID for the salt does not belong on this page, for the
   * same reason `labor_cost_micros` is not selected here: the property record gets turned
   * around and screen-shared with the customer during a billing dispute. Billed is a number
   * the customer already has on their invoice and can check our math against; cost is our
   * purchase price, and "$12 cost, $45 billed" on a shared screen ends the relationship, not
   * the dispute — the markup is legitimate (spreader, the 2am trip to the pile, bagged-salt
   * premium in a shortage year) but nobody wins that argument at a kitchen table.
   *
   * The margin question is real and belongs on the Slice 6 account keep/drop roll-up, per
   * ACCOUNT per SEASON — one visit's salt margin is noise, because the load was bought at a
   * bulk price and spread across a night. `visits.materials_cost_micros` is still written
   * today so that report has data when it ships (green-thumb; CLAUDE.md § Job costing).
   *
   * This field was previously present and hardcoded null, which is a trap: a permanently-null
   * field with a real name reads as an oversight, and the next reader "fixes" it by wiring the
   * column in. Absence reads as a decision.
   */
  billedMicros: Micros | null
}

export type VisitStatus = 'scheduled' | 'in_progress' | 'complete' | 'skipped' | 'canceled'

export type ServiceType =
  | 'mowing'
  | 'cleanup_spring'
  | 'cleanup_fall'
  | 'snow'
  | 'landscape'
  | 'treatment'

export type SkipDetails = {
  reason:
    | 'rain'
    | 'snow_below_trigger'
    | 'equipment_failure'
    | 'customer_request'
    | 'gate_locked_no_access'
    | 'unsafe_conditions'
  note: string | null
  isBillable: boolean
  /** The rain-delay chain: skipped Aug 7 → completed Aug 8 (CORRECTION 5). */
  rescheduledTo: { visitId: string; dateLabel: string; status: VisitStatus } | null
}

/**
 * One entry in the unified activity thread.
 *
 * `kind` exists with a single member today so quotes and invoices can be added as further
 * members without restructuring the feed (TURF-006 notes). The renderer switches on it.
 */
/**
 * Another crew that helped on this visit, ready to render (TURF-045).
 *
 * PRE-FORMATTED, like every other label on this type. `hoursLabel` is null when the office knows a
 * crew helped but not for how long — legitimate partial knowledge that the schema permits and the
 * renderer must state rather than fill in.
 *
 * NO MONEY, and there is no field here able to hold it. An assist feeds the per-crew hours roll-up,
 * which is office-only; the assist itself is a crew name, a headcount and a duration.
 */
export type VisitAssist = {
  /** Needed by the remove control: the unique key is (visit_id, crew_id), never the label. */
  crewId: string
  crewName: string
  /** "1.25 hr", or null when the hours were never recorded. */
  hoursLabel: string | null
  /** "2 people" / "1 person", or null when the headcount is unknown. */
  peopleLabel: string | null
}

export type ActivityEntry = {
  kind: 'visit'
  id: string
  status: VisitStatus
  serviceType: ServiceType
  /** Pre-formatted in the business timezone by the caller — see src/lib/datetime.ts. */
  occurredAtLabel: string
  // No sortKey. The thread arrives already ordered by the SQL `order by scheduled_date desc,
  // created_at desc`, and re-sorting in the client on a derived string would be a second
  // ordering to keep in agreement with the first. When a second `kind` joins the feed and
  // entries from two sources must interleave, the merge will need a comparable instant — add
  // it then, with the merge that uses it, rather than carrying an unread field until.
  crewNote: string | null
  /** Who the crew said was there, as typed (TURF-069). Null on most visits. */
  whoWasHere: string | null
  /** Set only when the recorded headcount and the crew list disagree for that day (TURF-069). */
  rosterNote: string | null
  photos: readonly VisitPhoto[]
  materials: VisitMaterials | null
  /** Null on a seasonal-flat snow push that is not separately billed — not "missing". */
  /**
   * `null` means "no separate revenue on purpose" — a seasonal-flat snow push bills the season, so
   * the row says so rather than showing $0.00.
   *
   * The key is **ABSENT** when the viewer may not read money. Those are different facts and must
   * not collapse: the renderer states the null case as an assertion ("Seasonal contract — not
   * separately billed"), so a redacted row rendered as null tells a crew member a false thing
   * about the business. TURF-018 will give crew a scoped property view, which is when that
   * becomes reachable.
   */
  revenueMicros?: Micros | null
  invoice: { id: string; number: string } | null
  accumulationInches: string | null
  /** "Driveway + walk" — snow only. */
  serviceArea: string | null
  laborHoursLabel: string | null
  /**
   * The crew booked on this visit, as recorded on `visits.assigned_crew`.
   *
   * Carried so the assist control can EXCLUDE it from the crew list — "Crew B helped Crew B" would
   * add that crew's hours to their own total twice, through two statements that cannot see each
   * other, and the unique index cannot catch it (TURF-045).
   *
   * Null on an unassigned visit, which is a real state: a stop nobody is booked on is exactly what an
   * owner needs to see, so it is not defaulted to a placeholder crew name.
   */
  assignedCrew: string | null
  /**
   * Crews that helped on this visit, beyond the one booked on it (TURF-045).
   *
   * Empty is the common case and renders as nothing at all — an "no other crew helped" line on every
   * row in a 25-entry thread would be noise about a non-event.
   */
  assists: readonly VisitAssist[]
  /** Set when actual labor exceeded the estimate; rendered as a warning, not an error. */
  overageNote: string | null
  skip: SkipDetails | null
  /** Snow liability record note — arrival/departure are required on a snow visit. */
  isLiabilityRecord: boolean
}

export type PropertyRecord = {
  property: PropertyDetails
  customer: CustomerContact
  agreements: readonly AgreementSummary[]
  crewNotes: readonly StandingCrewNote[]
  activity: readonly ActivityEntry[]
  /** Drives the "Load earlier activity" affordance without a second count query. */
  hasEarlierActivity: boolean
  earlierActivityRangeLabel: string | null
  /** Which page of the thread this is. `all` is bounded, so it can still be full (TURF-066). */
  activityHistory: 'recent' | 'all'
}
