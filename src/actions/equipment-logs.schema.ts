import { z } from 'zod'

// Zod schema for the daily odometer / hour-meter log (TURF-060), colocated with its action.
//
// PARSE, DON'T TRUST. A Server Action is a public endpoint (ADR-0002): every argument arrives from a
// hostile caller, including the ones the UI "would only ever" send as a hidden field. Exported
// separately from the action so a test can exercise every validation failure without a session, a
// database, or a request.

/**
 * A Postgres `date` column, as 'YYYY-MM-DD'. NOT `z.coerce.date()`: coercing to a JS Date
 * introduces a timezone the string never had, and a log entered for "Tuesday" would land on Monday
 * for anyone west of UTC (docs/standards.md § Money and time). `log_date` is a calendar date
 * precisely because an overnight snow run belongs to ONE work day.
 *
 * Duplicated from visits.schema.ts rather than shared, for now: two copies of a six-line validator
 * is cheaper than a `schemas/primitives` module that every action file imports, and the two can
 * legitimately diverge (this one gets a future bound below; a visit's scheduled date must not).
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
 * THE FUTURE BOUND THAT POSTGRES CANNOT ENFORCE.
 *
 * The ticket is explicit: no future-date CHECK, because it needs a non-immutable function and
 * Postgres forbids that in a constraint. So this is the ONLY thing standing between a typo and a
 * mileage row dated 2027 — which would sit ahead of every real reading, become the prefill source
 * for every subsequent day, and silently poison an annual total that a deduction is claimed from.
 *
 * ONE DAY of slack, not zero. A crew tablet's clock can be ahead, and an overnight snow crew
 * legitimately closes out a shift after midnight — `businessLocalDate` handles the business-day
 * question, but a device an hour fast must not be told its reading is invalid at 4am. A year back
 * is permitted for retroactive entry from a paper log, which is the practice this feature replaces.
 */
const logDate = calendarDate.superRefine((value, context) => {
  const day = new Date(`${value}T00:00:00Z`).getTime()
  const now = Date.now()
  const DAY_MS = 86_400_000

  if (day > now + DAY_MS) {
    context.addIssue({
      code: 'custom',
      message: 'That date is in the future. Check the device clock, or pick the day this was driven.',
    })
  }
  if (day < now - 366 * DAY_MS) {
    context.addIssue({
      code: 'custom',
      message: 'That date is more than a year old. Enter the day this was actually driven.',
    })
  }
})

/**
 * AN ODOMETER READING. Bounds mirror `equipment_daily_logs_start_plausible` exactly.
 *
 * Duplicating the database's bounds here is deliberate, and the same reasoning as `crewSize` in
 * visits.schema.ts: the constraint is the guarantee, but a constraint violation surfaces as an
 * opaque 500 while this surfaces as an inline field error the foreman can fix (ADR-0003). 2,000,000
 * is beyond a commercial truck's working life and still tight enough to catch the extra-digit
 * transposition — typing 1234567 for 123456.
 *
 * AN INTEGER, NOT A DECIMAL. The column is `integer` and a dash reads whole miles. Coerced because
 * an HTML number input sends a string.
 */
const odometerReading = z.coerce
  .number({ message: 'Enter the odometer reading as a number.' })
  .int('Enter whole miles, with no decimal point.')
  .min(0, 'An odometer cannot be negative.')
  .max(2_000_000, 'That reading looks wrong. Check for an extra digit.')

/**
 * An optional reading. `''` from an untouched input means "not recorded", which is NOT zero — a
 * truck that did not move still has a dash reading, and 0 would be a false record rather than a
 * missing one.
 *
 * NOT A `z.union([z.literal(''), z.null(), odometerReading])`, which is the pattern
 * visits.schema.ts uses for optional money — and it is wrong for a NUMBER field. A union reports
 * its own failure when every branch fails, so '112398.5' produced the message "Invalid input"
 * instead of "Enter whole miles, with no decimal point." Caught by a test asserting the MESSAGE
 * rather than merely that parsing failed: the rejection was already correct, so a test checking
 * only `success === false` would have passed while the crew got told nothing useful.
 *
 * A pipe instead: normalise the empty forms to null FIRST, then apply the reading schema to
 * whatever is left, so its messages survive.
 */
const optionalReading = z
  .preprocess(
    (value) => (value === '' || value === null || value === undefined ? null : value),
    odometerReading.nullable(),
  )
  .transform((value) => value ?? null)

const uuidField = (label: string) => z.string().uuid(`${label} is not a valid id.`)

/**
 * IDEMPOTENCY KEY — the field app's retry contract (ADR-0003 §3). Client-generated, one per user
 * INTENT rather than per request, so five taps at a spinner carry the same key.
 *
 * Length-bounded and character-restricted because it is replayed through the outbox; an unbounded
 * string from a hostile caller is a denial-of-service. A `crypto.randomUUID()` is the expected form.
 *
 * NOTE what dedupes this write and what does not. Unlike a visit transition, there is no
 * `(id, idempotency_key)` unique index to catch a replay — the guarantee here is
 * `unique (equipment_id, log_date)`, which makes the write an UPSERT, so a replay updates the same
 * row rather than inserting a second. The key is carried for the audit trail and for symmetry with
 * the other queued actions, not as the dedupe mechanism.
 */
const idempotencyKey = z
  .string()
  .trim()
  .min(8, 'That request is missing a retry key.')
  .max(128, 'That retry key is too long.')
  .regex(/^[A-Za-z0-9_-]+$/, 'That retry key has invalid characters.')

/**
 * RECORD A DAY'S READING FOR ONE MACHINE (TURF-060).
 *
 * `equipmentCategory` is NOT accepted from the caller, and that is the same decision
 * `createVisitSchema` makes about a crew label: the composite FK
 * `(equipment_id, equipment_category) → equipment(id, category)` means the pair cannot disagree, so
 * taking both from a caller would let a hostile one submit a truck's id under `skid_steer` and be
 * refused by a raw FK violation instead of a readable message. The action resolves the category
 * from the equipment row that owns it.
 */
export const recordEquipmentLogSchema = z
  .object({
    equipmentId: uuidField('Equipment'),
    idempotencyKey,
    logDate,
    startMiles: optionalReading,
    endMiles: optionalReading,
    note: z
      .string()
      .trim()
      .max(2_000, 'That note is too long.')
      .transform((value) => (value === '' ? null : value))
      .nullish()
      .transform((value) => value ?? null),
  })
  /**
   * AT LEAST ONE READING — mirrors `equipment_daily_logs_at_least_one_reading`.
   *
   * A row with a date, a truck and no number looks like a kept record and is not, and it would fool
   * the gap report into reporting a reading that does not exist. Refused here so the foreman sees
   * "enter a reading" rather than a 500.
   */
  .refine((value) => value.startMiles !== null || value.endMiles !== null, {
    message: 'Enter at least one reading — the start or the end of the day.',
    path: ['endMiles'],
  })
  /**
   * `end >= start` — mirrors `equipment_daily_logs_end_not_before_start`, the ONE hard monotonicity
   * rule. Both numbers are on the same form in front of the same person, and a negative day
   * corrupts an annual total.
   *
   * DAY-TO-DAY MONOTONICITY IS DELIBERATELY NOT CHECKED, here or anywhere. `today.start` below
   * `yesterday.end` is a SOFT flag on the office gap report, never a rejection: a transposed digit
   * at 8pm must not block a foreman trying to close out the day, and stricter validation trains
   * crews to lie (TURF-059).
   */
  .refine(
    (value) =>
      value.startMiles === null || value.endMiles === null || value.endMiles >= value.startMiles,
    {
      message: 'The end reading cannot be lower than the start reading.',
      path: ['endMiles'],
    },
  )

export type RecordEquipmentLogInput = z.output<typeof recordEquipmentLogSchema>
