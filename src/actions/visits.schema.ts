import { z } from 'zod'

import { dollarsToMicros } from '@/lib/money'
import { CANCEL_REASONS, SKIP_REASONS } from '@/domain/visits/status'

// Zod schemas for the visit lifecycle, colocated with the actions that parse them.
//
// PARSE, DON'T TRUST. A Server Action is a public endpoint (ADR-0002): every argument arrives
// from a hostile caller, including the ones the UI "would only ever" send as a hidden field.
// The parsed type is what flows inward; nothing else reaches the domain layer.
//
// The schemas are exported separately from the actions so a test can exercise every validation
// failure without a session, a database, or a request.

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

const uuidField = (label: string) => z.string().uuid(`${label} is not a valid id.`)

/**
 * A Postgres `date` column, as 'YYYY-MM-DD'. NOT `z.coerce.date()`: coercing to a JS Date
 * introduces a timezone the string never had, and a visit scheduled for "Tuesday" would land
 * on Monday for anyone west of UTC (docs/standards.md § Money and time).
 */
const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date in YYYY-MM-DD form.')
  .refine((value) => {
    // Rejects 2026-02-30 and 2026-13-01, which the regex happily accepts. Compared back as a
    // string so the check is purely structural and no local timezone is consulted.
    const parsed = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
  }, 'That date does not exist.')

/**
 * A timestamptz arriving from a form or a fetch. **The offset must be explicit.**
 *
 * NOT `z.coerce.date()`. That calls `new Date(value)`, which accepts an offset-less string and
 * silently applies the SERVER's timezone:
 *
 *   TZ=America/Chicago   new Date('2026-01-15 04:30')  ->  2026-01-15T10:30:00Z
 *   TZ=UTC               new Date('2026-01-15 04:30')  ->  2026-01-15T04:30:00Z
 *
 * The same submitted string therefore means different instants in development and on a UTC
 * host — a six-hour swing decided by an environment variable. It also accepted
 * '1/15/2026' and 'January 15, 2026 4:30 AM' through implementation-defined `Date` parsing.
 *
 * This matters most where it is least recoverable. Arrival and departure times on a snow visit
 * ARE the liability documentation (CLAUDE.md § Domain rules): when a customer claims a fall at
 * 6am, the record of when the lot was cleared is the evidence, and an hours-off timestamp is
 * worse than a missing one because it looks authoritative. Rejecting the ambiguous input is the
 * only safe direction — a crew tablet always has an offset to send, and a caller that omits one
 * has a bug we want to hear about at the boundary rather than in a deposition.
 *
 * The field app sends `new Date().toISOString()`, which always carries 'Z'.
 */
const ISO_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/

const instant = z
  .string({ message: 'That time is missing.' })
  .trim()
  .transform((value, context) => {
    const match = ISO_INSTANT.exec(value)
    if (match === null) {
      context.addIssue({
        code: 'custom',
        message: 'Send a full ISO 8601 timestamp with a UTC offset, e.g. 2026-01-15T04:30:00Z.',
      })
      return z.NEVER
    }

    // `Date` does not reject an unreal date — it ROLLS OVER. '2026-02-30T04:30:00Z' becomes
    // March 2nd, so a typo would file the liability record on a day the crew was not there.
    // The components are checked directly rather than by comparing the parsed UTC day back to
    // the submitted one: an 8:30pm EST snow push is legitimately '2026-01-15T20:30:00-05:00',
    // which IS 2026-01-16 in UTC, and a same-day comparison would reject exactly the overnight
    // work this validation exists to protect.
    const [, year, month, day, hour, minute, second = '0', offset = 'Z'] = match

    // The OFFSET needs bounding too, and this was missed on the first pass: the regex accepts any
    // [+-]HH:MM, so '+23:00' parsed fine and shifted a liability timestamp 19 hours from where the
    // crew stood — the exact failure this validator exists to prevent, arriving through the one
    // component it did not check. Real offsets span -12:00 to +14:00.
    const offsetMinutes =
      offset === 'Z'
        ? 0
        : (offset.startsWith('-') ? -1 : 1) *
          (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6)))
    const offsetInRange = offsetMinutes >= -12 * 60 && offsetMinutes <= 14 * 60

    const inRange =
      offsetInRange &&
      Number(month) >= 1 &&
      Number(month) <= 12 &&
      Number(day) >= 1 &&
      Number(day) <= new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate() &&
      Number(hour) <= 23 &&
      Number(minute) <= 59 &&
      // 60 is a leap second, which `Date` silently rolls into the next minute.
      Number(second) <= 59

    const parsed = new Date(value)
    if (!inRange || Number.isNaN(parsed.getTime())) {
      context.addIssue({ code: 'custom', message: 'That is not a valid time.' })
      return z.NEVER
    }

    // TIMESTAMP BOUNDS (TURF-059). A future timestamp is rejected nowhere until now: `instant`
    // checks ISO shape, calendar validity, leap seconds and offset range — nothing else. So
    // `2031-08-26T14:00:00Z` stores clean, and so does 1926. Harmless when the value came from
    // `new Date()` on a tablet, but a live defect once a human types it — and it lands in snow
    // liability records and every Slice 6 span.
    //
    // Bounded to a window: a few hours ahead of server now for tablet clock skew, and a year back
    // for retroactive entry. Stricter validation trains crews to lie (TURF-059).
    const now = Date.now()
    const CLOCK_SKEW_GRACE_MS = 4 * 3_600_000 // 4 hours
    const YEAR_MS = 365.25 * 24 * 3_600_000
    const min = now - YEAR_MS
    const max = now + CLOCK_SKEW_GRACE_MS

    const ts = parsed.getTime()
    if (ts > max) {
      context.addIssue({
        code: 'custom',
        message:
          'That time is in the future. Check the device clock, or enter the time this actually happened.',
      })
      return z.NEVER
    }
    if (ts < min) {
      context.addIssue({
        code: 'custom',
        message: 'That time is more than a year old. Enter the time this actually happened.',
      })
      return z.NEVER
    }

    return parsed
  })

/**
 * A trimmed, non-empty string. Trimming BEFORE the length check, because "   " is a blank crew
 * name that the database check constraint would reject with an unreadable error.
 */
const requiredText = (label: string, max = 500) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .max(max, `${label} is too long.`)

const optionalNote = (max = 2_000) =>
  z
    .string()
    .trim()
    .max(max, 'That note is too long.')
    // '' from an untouched textarea means "no note", not a note of zero length.
    .transform((value) => (value === '' ? null : value))
    .nullish()
    .transform((value) => value ?? null)

/**
 * MONEY. Arrives as a decimal STRING and is converted by src/lib/money.ts — never
 * `z.number()`, never `Number()`. A float here is a wrong invoice: 0.1 as a float is not 0.1,
 * and a per-sq-ft rate of $0.0035 has more precision than a float preserves predictably.
 *
 * Output is `bigint` microdollars, which is what the schema column expects.
 */
const moneyMicros = (label: string) =>
  z
    .string()
    .trim()
    .transform((value, context) => {
      const micros = dollarsToMicros(value)
      if (micros === null) {
        context.addIssue({ code: 'custom', message: `${label} is not a valid amount.` })
        return z.NEVER
      }
      if (micros < 0n) {
        context.addIssue({
          code: 'custom',
          message: `${label} cannot be negative. A credit belongs on an invoice.`,
        })
        return z.NEVER
      }
      return micros
    })

/** Optional money: '' from an untouched field means "not recorded", which is different from
 *  zero. A seasonal flat snow contract legitimately bills no revenue per push. */
const optionalMoneyMicros = (label: string) =>
  z
    .union([z.literal(''), z.null(), moneyMicros(label)])
    // `.optional()` must come BEFORE the transform: a transform makes the whole schema
    // non-optional in Zod 4, so applying it last rejects an absent key outright.
    .optional()
    .transform((value) => (value === '' || value === null || value === undefined ? null : value))

/**
 * Labor hours. A decimal STRING for the same reason as money: the column is numeric(6,2) and a
 * float round-trip drifts. Returned as both a string (to store) and a number (for the domain
 * layer's arithmetic checks).
 */
const laborHours = z
  .string()
  .trim()
  .regex(/^\d{1,4}(\.\d{1,2})?$/, 'Labor hours must be a number with at most two decimals.')
  // Zero permitted: a salt-only pass is 2-5 minutes and a Start/Complete inside one minute
  // truncates to 0.00 honestly. The regex already forbids a negative. No floor is applied — see
  // resolveCompletion in src/domain/visits/status.ts for why a floor corrupts job costing.
  .refine((value) => Number(value) >= 0, 'Labor hours cannot be negative.')

/**
 * HOW MANY PEOPLE WERE ON SITE (TURF-020).
 *
 * A NUMBER, not a decimal string — unlike labor hours, this counts people, so there is no precision
 * to lose and `smallint` is the column. Coerced because an HTML form sends a string even from a
 * stepper.
 *
 * Bounds match `visits_crew_size_plausible` exactly. Duplicating them here is deliberate: the
 * database is the guarantee, but a constraint violation surfaces as a 500 while this surfaces as an
 * inline field error the crew can actually fix (ADR-0003).
 */
const crewSize = z.coerce
  .number({ message: 'Crew size must be a number.' })
  .int('Crew size must be a whole number of people.')
  .min(1, 'At least one person was on site.')
  .max(20, 'That crew size looks wrong. Enter the number of people on site.')

/**
 * IDEMPOTENCY KEY — the field app's retry contract (ADR-0003 §3). Client-generated, one per
 * user INTENT rather than one per request, so five taps at a spinner carry the same key and
 * produce one record.
 *
 * Length-bounded and character-restricted: it is stored in `visit_status_events.idempotency_key`
 * and participates in a unique index, so an unbounded string is a denial-of-service on the
 * index. A UUID from `crypto.randomUUID()` is the expected form.
 */
const idempotencyKey = z
  .string()
  .trim()
  .min(8, 'That request is missing a retry key.')
  .max(128, 'That retry key is too long.')
  .regex(/^[A-Za-z0-9_-]+$/, 'That retry key has invalid characters.')

/**
 * THE CREW'S LOCAL BUSINESS DATE AT THE MOMENT OF THE TAP — not at the moment of the flush.
 *
 * `authorizeVisitRow` scopes a crew write to `visit.scheduledDate === scope.localDate`, and the
 * scope's date is resolved on the SERVER when the request arrives. For an online tap those are the
 * same day, so this looks redundant. Offline, it is the difference between a saved record and a
 * lost one:
 *
 *   11:52pm — crew taps Complete on a snow push. Queued; no signal.
 *   12:07am — signal returns, the queue flushes.
 *   The server resolves localDate as the NEW day, the visit's scheduledDate is the OLD day,
 *   and the crew's own completion is rejected as VISIT_NOT_FOUND.
 *
 * Snow is overnight work (CLAUDE.md), so that is most of December through March, and the rejected
 * write is a liability record. Verified against `businessLocalDate` before this field existed:
 * tap 2026-01-13, flush 2026-01-14, no match.
 *
 * Sent by the client and therefore NOT TRUSTED as authority — it may only ever NARROW what the
 * scope already allows. `authorizeVisitRow` accepts the visit if its scheduled date matches either
 * the server's date or this carried date, and the carried date is bounded to a small window so a
 * hostile caller cannot claim last month's route.
 */
const workDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date in YYYY-MM-DD form.')
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
  }, 'That date does not exist.')

// ---------------------------------------------------------------------------
// Crew-facing field mutations — every one carries an idempotency key
// ---------------------------------------------------------------------------

export const startVisitSchema = z.object({
  visitId: uuidField('Visit'),
  idempotencyKey,
  /** The crew's local business date when they TAPPED. See `workDate`. */
  workDate: workDate.optional(),
  /** When the crew actually arrived, which is not when the request reached us: a tablet that
   *  was offline for an hour must record the real arrival, not the sync time. */
  arrivalAt: instant,
})

export const completeVisitSchema = z.object({
  visitId: uuidField('Visit'),
  idempotencyKey,
  /** The crew's local business date when they TAPPED. See `workDate`. */
  workDate: workDate.optional(),
  assignedCrew: requiredText('Crew', 120),
  arrivalAt: instant,
  departureAt: instant,
  laborHours,
  crewSize,
  equipmentUsed: optionalNote(500),
  crewNote: optionalNote(),
  /** Snow only. The domain and the database both reject it on a non-snow visit. */
  accumulationInches: z
    .union([
      z.literal(''),
      z
        .string()
        .trim()
        .regex(/^\d{1,3}(\.\d)?$/, 'Accumulation must be inches, at most one decimal.'),
    ])
    .nullish()
    .transform((value) => (value === '' || value === null || value === undefined ? null : value)),
  materialsUsed: optionalNote(500),
  /**
   * WHY A MELTING PRODUCT WENT DOWN ON A PROPERTY THAT REFUSED IT (TURF-028 (d)).
   *
   * OPTIONAL, and that is the ruling rather than an oversight. The ticket asked for a REQUIRED
   * reason; requiring it here would reject the whole completion, which loses the arrival and
   * departure timestamps travelling in the same payload — the snow liability record — over a
   * missing sentence. The requirement is enforced on the office worklist instead, against an actor
   * who can be blocked at no cost (`getNoSaltExceptions`).
   *
   * 300 rather than `optionalNote`'s 2,000 default: this is one sentence typed with gloves on, and a
   * tighter bound is the honest shape of the field.
   */
  noSaltExceptionReason: optionalNote(300),
  /** Who was at the stop, as typed (TURF-069). Optional, so an app version that predates it and an entry
   *  already queued offline both still complete. */
  whoWasHere: optionalNote(300),
  /** Office-only. A crew caller supplying revenue is rejected by the action's permission check,
   *  not silently ignored — silently dropping a field a caller believes was saved is the
   *  ADR-0003 failure mode. */
  revenueMicros: optionalMoneyMicros('Revenue'),
  materialsCostMicros: optionalMoneyMicros('Materials cost'),
  materialsBilledMicros: optionalMoneyMicros('Materials billed'),
})

export const skipVisitSchema = z.object({
  visitId: uuidField('Visit'),
  idempotencyKey,
  /** The crew's local business date when they TAPPED. See `workDate`. */
  workDate: workDate.optional(),
  // The enum from the domain module, not a re-typed copy: a reason added there without being
  // added here would be silently rejected at the boundary.
  reason: z.enum(SKIP_REASONS, { message: 'Choose a skip reason.' }),
  /** Only consulted for the context-dependent reasons. Undefined is meaningful — the domain
   *  layer demands an explicit answer rather than defaulting, because defaulting either way
   *  quietly bills or forgives real money. */
  isBillable: z.boolean().optional(),
  note: optionalNote(),
})

// ---------------------------------------------------------------------------
// Office scheduling mutations — no idempotency key
// ---------------------------------------------------------------------------
// An office user cancelling or rescheduling is on a desktop with a reliable connection and gets
// a confirmation dialog. Adding a key here would be ceremony without a retry story behind it.

export const cancelVisitSchema = z.object({
  visitId: uuidField('Visit'),
  reason: z.enum(CANCEL_REASONS, { message: 'Choose a cancel reason.' }),
  note: optionalNote(),
})

export const rescheduleVisitSchema = z.object({
  visitId: uuidField('Visit'),
  /** The new date for the REPLACEMENT visit. The original is skipped or canceled and points at
   *  the replacement, which keeps the rain-delay chain traceable instead of overwriting the fact
   *  that a delay happened (src/domain/visits/status.ts). */
  scheduledDate: calendarDate,
  reason: z.enum(SKIP_REASONS, { message: 'Choose a reason for moving this visit.' }),
  isBillable: z.boolean().optional(),
  note: optionalNote(),
  /**
   * Optional crew reassignment — a rained-out Tuesday route often moves to a different crew.
   *
   * A CREW ID, not a name. Null (or absent) means "keep the original's crew", which is the common
   * case and why this is not required. See `createVisitSchema.crewId` for why the label is never
   * accepted from a caller.
   */
  crewId: z
    .union([z.literal(''), z.null(), uuidField('Crew')])
    // `.optional()` before the transform, as with `optionalMoneyMicros`: a transform makes the
    // whole schema non-optional in Zod 4, so applying it last rejects an absent key outright.
    .optional()
    .transform((value) => (value === '' || value === null || value === undefined ? null : value)),
})

// ---------------------------------------------------------------------------
// Route sequencing (TURF-068)
// ---------------------------------------------------------------------------

/**
 * How many stops one crew's day may be re-sequenced in a single call.
 *
 * 200 is far above any real day — the seeded demo's biggest crew-day is 7 stops, and a two-person
 * crew physically cannot mow 200 lawns — and it exists so a hostile caller cannot make the server
 * build an unbounded `CASE` expression. Not a business rule; a bound on work per request.
 */
export const MAX_STOPS_PER_REORDER = 200

/**
 * REORDER ONE CREW'S STOPS FOR ONE DAY.
 *
 * THE WHOLE ORDERED LIST, NOT A SINGLE MOVE, and this is the central design decision rather than a
 * convenience. Three reasons:
 *
 *  1. **It is idempotent.** Replaying "put these ids in this order" twice is a no-op. Replaying
 *     "move stop 3 up one" twice moves it two places, and the office board is exactly the kind of
 *     screen that gets double-clicked on a bad connection.
 *  2. **It cannot half-apply.** A move expressed relatively depends on the client and the server
 *     agreeing about the current order. They will not: another dispatcher may have reordered, or a
 *     crew may have completed a stop, between the page render and the click. Sending the intended
 *     final state makes a stale client wrong loudly (an id that is no longer on that crew's day
 *     fails validation) rather than quietly reordering the wrong stop.
 *  3. **The write is one statement either way.** A single move still has to renumber everything
 *     after it, so the "smaller" payload buys no smaller write.
 *
 * `visitIds` IS THE ORDER. Position in the array is the intent; the server assigns the gap-based
 * numbers. A caller never sends a `display_sequence` value, which is what stops a hand-crafted
 * request from writing 2147483647 and pinning a stop to the end of every future day.
 */
export const reorderRouteSchema = z.object({
  /** The day being sequenced. The action rejects anything but today — see `reorderRoute`. */
  scheduledDate: calendarDate,
  /**
   * WHICH CREW'S DAY, as an id.
   *
   * NOT NULLABLE, unlike `rescheduleVisitSchema.crewId`: this names the column being reordered, and
   * "reorder the unassigned stops" is not a dispatch decision anyone makes — an unassigned stop has
   * no route to be third in. The action verifies every named visit belongs to this crew, so the
   * field is also the scope check, not merely a label.
   */
  crewId: uuidField('Crew'),
  /**
   * The visit ids in their intended order, first stop first.
   *
   * DUPLICATES REJECTED rather than de-duplicated. A repeated id means the client's model of the
   * day is broken, and silently collapsing it would write an order the operator never saw.
   */
  visitIds: z
    .array(uuidField('Visit'))
    .min(2, 'Reordering needs at least two stops.')
    .max(MAX_STOPS_PER_REORDER, 'That is more stops than one crew can have in a day.')
    .refine(
      (ids) => new Set(ids).size === ids.length,
      'The same stop appears twice in that order.',
    ),
})

/**
 * RECORDING WHY A MELTING PRODUCT WENT DOWN, AFTER THE FACT (TURF-028 (d)).
 *
 * WHY THIS EXISTS AND WHAT WAS WRONG WITHOUT IT. `completeVisit` was the ONLY writer of
 * `no_salt_exception_reason`, and `complete` is a terminal status — so the reason could only ever be
 * typed in the seconds between tapping the preset and tapping Complete, by the crew, on that device.
 * The office worklist then said "Ask Crew B" with nowhere to put the answer, and every unexplained row
 * would sit on `/board` forever. That is precisely the "permanently unclearable row" the query module
 * argues teaches the office the whole screen is noise.
 *
 * So the answer to the phone call has a home. The office asks, the crew remembers, and the sentence
 * lands on the visit it belongs to.
 *
 * REQUIRED HERE, unlike on the completion. That asymmetry is the ticket's design, not an
 * inconsistency: refusing a completion for a missing sentence costs the arrival and departure
 * timestamps that ARE the snow liability record, while refusing THIS write costs an office user one
 * retype at a desk. The requirement is enforced against the actor who can be blocked at no cost.
 */
export const recordNoSaltReasonSchema = z.object({
  visitId: uuidField('Visit'),
  /**
   * NOT `optionalNote` — a blank submission is a validation error rather than a silent clear.
   *
   * Clearing an existing reason is not offered at all: the field is a record of what was said, and an
   * office control that can erase it turns a liability record into something editable to nothing. A
   * wrong reason is corrected by overwriting it with the right one, which leaves a reason there.
   */
  reason: z
    .string()
    .trim()
    .min(1, 'Write what made it necessary.')
    .max(300, 'Keep it to a sentence — 300 characters.'),
})

// ---------------------------------------------------------------------------
// Cross-crew help (TURF-045)
// ---------------------------------------------------------------------------

/**
 * ANOTHER CREW HELPED ON THIS VISIT — office-only, recorded after the fact.
 *
 * WHY THE OFFICE AND NOT THE CREW. Three places could own this and each is defensible; the office
 * won for phase 1 because it is the path that keeps working when nobody taps anything. The office
 * reconciles the day anyway, and the alternative — a crew picking a visit that is NOT on their own
 * route — needs a search surface on a gloved-hands screen that `green-thumb` and `field-scout` have
 * not designed. Recorded in TURF-045; a crew path can be added later against this same table.
 *
 * WHAT IT FIXES, stated because the defect is live and measurable. `/board` sums `visits.labor_hours`
 * grouped by the VISIT's crew, so an assisting crew's hours are credited to nobody. On the seeded
 * route for 2026-08-23 the board reads Crew A 4.07 hours while Crew A also worked 1.25 assist hours —
 * a 23% understatement of their day, and the same hours inflate nobody, so the error is invisible in
 * any total.
 */
export const recordVisitAssistSchema = z.object({
  visitId: uuidField('Visit'),
  /**
   * A CREW ID, never a label. TURF-031's rule: nothing string-matches a crew, because 'Crew A' and
   * 'crew a' were two permitted rows for one crew — which is the double-count
   * `visit_crew_assists_visit_crew_unique` exists to prevent, and it can only prevent it on the id.
   */
  crewId: uuidField('Crew'),
  /**
   * Hours the helping crew worked, summed across their people — the same definition as
   * `visits.labor_hours`, so two people for an hour is 2.00.
   *
   * REQUIRED HERE even though the column is nullable. The column allows null so the seed can express
   * partial knowledge ("we know Crew A helped, not for how long"), which is a real historical state.
   * But a form submitted TODAY has an operator in front of it who is recording the help precisely
   * because they know about it — accepting a blank would manufacture the partial state rather than
   * record one, and an assist with no hours moves no number, so it is a row that looks like progress
   * and does nothing.
   */
  laborHours: laborHours.refine(
    (value) => Number(value) > 0,
    'An assist of zero hours records nothing. Remove it instead.',
  ),
  /**
   * How many of them came. OPTIONAL, and the asymmetry is deliberate and mirrors
   * `visit_crew_assists_size_needs_hours` exactly: hours without a headcount is useful partial
   * knowledge, a headcount without hours is not, since 3 people for an unknown duration cannot be
   * added to anyone's worker-hours.
   *
   * So the form may omit the count — the office often knows a crew came for the afternoon without
   * knowing whether two or three of them did.
   */
  assistingCrewSize: z
    .union([z.literal(''), z.null(), crewSize])
    // `.optional()` before the transform, as elsewhere in this file: a transform makes the whole
    // schema non-optional in Zod 4, so applying it last rejects an absent key outright.
    .optional()
    .transform((value) => (value === '' || value === null || value === undefined ? null : value)),
})

export const removeVisitAssistSchema = z.object({
  visitId: uuidField('Visit'),
  crewId: uuidField('Crew'),
})

export const createVisitSchema = z.object({
  propertyId: uuidField('Property'),
  divisionId: uuidField('Division'),
  serviceType: z.enum(
    ['mowing', 'cleanup_spring', 'cleanup_fall', 'snow', 'landscape', 'treatment'],
    { message: 'Choose a service type.' },
  ),
  scheduledDate: calendarDate,
  /**
   * TURF-008 acceptance criteria: date, division, and crew are all required on create.
   *
   * A CREW ID, AND THE LABEL IS NEVER ACCEPTED FROM THE CALLER. Migration 0003 landed after this
   * schema was written: `visits` now carries both `crew_id` and `assigned_crew`, bound by the
   * composite FK `(crew_id, assigned_crew) → crews (id, name)` and by the check
   * `visits_crew_id_and_label_together`. So a row must set both, consistently.
   *
   * Taking the id and resolving the name server-side is the only shape that cannot produce a
   * mismatched pair. Taking a name instead would mean looking the id up FROM client text, so a
   * typo becomes "crew not found" on a value the operator picked from a list; taking both would
   * let a hostile caller submit Crew A's id under Crew B's name and be rejected by a raw FK
   * violation instead of a readable message. The label is derived, never submitted.
   */
  crewId: uuidField('Crew'),
  equipmentUsed: optionalNote(500),
  /** Optional at creation: a one-off job is often booked before it is priced. */
  revenueMicros: optionalMoneyMicros('Revenue'),
  crewNote: optionalNote(),
})

/**
 * Correct arrival/departure timestamps on a completed visit (TURF-059).
 *
 * THE BIGGEST TRAP (TURF-059 ticket): timestamps ALONE must be rejected. `labor_hours` was validated
 * against the OLD span. Narrowing a span flips a passing row into a `visits_labor_hours_reconcile`
 * violation — an opaque 500 for a crew at end of day — while WIDENING it throws nothing and silently
 * leaves a labor figure that no longer reconciles with its own timestamps, reintroducing the
 * unauditable number TURF-020 was written to eliminate.
 *
 * All four required together, so the correction re-validates.
 */
export const correctVisitTimestampsSchema = z.object({
  visitId: uuidField('Visit'),
  idempotencyKey,
  /** The crew's local business date when they TAPPED. See `workDate`. */
  workDate: workDate.optional(),
  arrivalAt: instant,
  departureAt: instant,
  laborHours,
  crewSize,
})

// The parsed types are what the actions and the domain layer see. Derived, never hand-written
// alongside the schema (docs/standards.md § TypeScript).
export type StartVisitInput = z.output<typeof startVisitSchema>
export type CompleteVisitInput = z.output<typeof completeVisitSchema>
export type SkipVisitInput = z.output<typeof skipVisitSchema>
export type CancelVisitInput = z.output<typeof cancelVisitSchema>
export type RescheduleVisitInput = z.output<typeof rescheduleVisitSchema>
export type CreateVisitInput = z.output<typeof createVisitSchema>
export type RecordVisitAssistInput = z.output<typeof recordVisitAssistSchema>
export type RemoveVisitAssistInput = z.output<typeof removeVisitAssistSchema>
export type CorrectVisitTimestampsInput = z.output<typeof correctVisitTimestampsSchema>

// ---------------------------------------------------------------------------
// Error translation
// ---------------------------------------------------------------------------

/**
 * A Zod error into our `AppError.fields` shape, so `palette` can render each message inline
 * against its input (ADR-0003 §1).
 *
 * The path is joined with '.' so a nested field is addressable. First message per field wins:
 * showing a user three reasons one input is wrong is noise.
 */
// Lifted to src/lib/field-errors.ts once a third action file needed it; re-exported here so
// every action keeps importing its schema module and nothing else.
export { fieldErrorsFrom } from '@/lib/field-errors'

/**
 * How many visits the schedule may hold in total (TURF-051).
 *
 * THE MULTIPLIER, and it is what makes the per-visit photo cap mean anything. `MAX_PHOTOS_PER_VISIT`
 * bounds one visit at 20; without a bound on VISITS the total storage a caller can create is
 * 20 × unlimited. On the public demo the credentials are printed on an indexed page, so that is a
 * script rather than a hypothesis — and every stored photo is ~300KB in a bucket whose lock rule
 * prevents deletion for 120 days.
 *
 * 20,000 IS SIZED FROM THE REAL BUSINESS, not from a round number. At ~150 properties on weekly
 * mowing plus snow events, a full year is roughly 8,000 visits, so this is several years of real
 * operation — the owner will never meet it, and if they approach it the right answer is archiving
 * completed seasons rather than raising a constant. The seeded demo carries 71.
 *
 * Worst case with both caps: 20,000 × 20 × ~300KB is still far more than a free tier, which is why
 * the SEPARATE DEMO BUCKET (no lock rule, 30-day lifecycle) is the control that actually bounds cost.
 * These caps stop the unbounded case; the bucket makes what does land deletable. Both, not either.
 *
 * ENFORCED ON EVERY DEPLOYMENT. See src/lib/demo/demo-mode.ts for why this is not flag-gated: a
 * per-deployment branch puts the untested path on the owner's own instance.
 */
export const MAX_VISITS = 20_000
