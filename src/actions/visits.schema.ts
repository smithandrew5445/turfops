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
 * A timestamptz arriving from a form or a fetch. Accepts an ISO 8601 string only — a bare
 * 'YYYY-MM-DD HH:mm' has no offset, and guessing one is how a 4am snow event lands on the wrong
 * day. The field screen sends `new Date().toISOString()`.
 */
const instant = z.coerce
  .date()
  .refine((value) => !Number.isNaN(value.getTime()), 'That is not a valid time.')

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
  .refine((value) => Number(value) > 0, 'Labor hours must be greater than zero.')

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

// ---------------------------------------------------------------------------
// Crew-facing field mutations — every one carries an idempotency key
// ---------------------------------------------------------------------------

export const startVisitSchema = z.object({
  visitId: uuidField('Visit'),
  idempotencyKey,
  /** When the crew actually arrived, which is not when the request reached us: a tablet that
   *  was offline for an hour must record the real arrival, not the sync time. */
  arrivalAt: instant,
})

export const completeVisitSchema = z.object({
  visitId: uuidField('Visit'),
  idempotencyKey,
  assignedCrew: requiredText('Crew', 120),
  arrivalAt: instant,
  departureAt: instant,
  laborHours,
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
  /** Optional crew reassignment — a rained-out Tuesday route often moves to a different crew. */
  assignedCrew: z
    .string()
    .trim()
    .max(120, 'Crew name is too long.')
    .nullish()
    .transform((value) => (value === '' || value === undefined ? null : value)),
})

export const createVisitSchema = z.object({
  propertyId: uuidField('Property'),
  divisionId: uuidField('Division'),
  serviceType: z.enum(
    ['mowing', 'cleanup_spring', 'cleanup_fall', 'snow', 'landscape', 'treatment'],
    { message: 'Choose a service type.' },
  ),
  scheduledDate: calendarDate,
  // TURF-008 acceptance criteria: date, division, and crew are all required on create.
  assignedCrew: requiredText('Crew', 120),
  equipmentUsed: optionalNote(500),
  /** Optional at creation: a one-off job is often booked before it is priced. */
  revenueMicros: optionalMoneyMicros('Revenue'),
  crewNote: optionalNote(),
})

// The parsed types are what the actions and the domain layer see. Derived, never hand-written
// alongside the schema (docs/standards.md § TypeScript).
export type StartVisitInput = z.output<typeof startVisitSchema>
export type CompleteVisitInput = z.output<typeof completeVisitSchema>
export type SkipVisitInput = z.output<typeof skipVisitSchema>
export type CancelVisitInput = z.output<typeof cancelVisitSchema>
export type RescheduleVisitInput = z.output<typeof rescheduleVisitSchema>
export type CreateVisitInput = z.output<typeof createVisitSchema>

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
export function fieldErrorsFrom(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : '_form'
    if (!Object.hasOwn(fields, key)) fields[key] = issue.message
  }
  return fields
}
