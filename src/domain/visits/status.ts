// Pure visit status rules. No framework, no db, no Drizzle imports (ADR-0001): these are
// plain functions over plain data so they are unit-testable with no database and would
// survive a move off Next.js. The DB check constraints in src/db/schema/visits.ts mirror
// these rules; this module is what produces a readable error instead of a constraint
// violation.

import { err, ok, type Result } from '@/lib/result'

export const VISIT_STATUSES = ['scheduled', 'in_progress', 'complete', 'skipped', 'canceled'] as const
export type VisitStatus = (typeof VISIT_STATUSES)[number]

export const SKIP_REASONS = [
  'rain',
  'snow_below_trigger',
  'equipment_failure',
  'customer_request',
  'gate_locked_no_access',
  'unsafe_conditions',
] as const
export type SkipReason = (typeof SKIP_REASONS)[number]

export const CANCEL_REASONS = [
  'customer_canceled_service',
  'scheduling_error',
  'crew_unavailable',
  'duplicate',
  'converted_to_different_service',
] as const
export type CancelReason = (typeof CANCEL_REASONS)[number]

// Terminal means immutable. A rained-out visit is not re-opened — the office generates a
// new visit and points `rescheduled_to_visit_id` at it, which keeps the delay chain
// traceable instead of overwriting the fact that a skip happened.
const TERMINAL_STATUSES = ['complete', 'skipped', 'canceled'] as const satisfies readonly VisitStatus[]

// `in_progress -> skipped` is legal, and that is a trade fact rather than a convenience.
// "Start" is not a commitment: it is the moment the truck stops, and everything a crew learns
// about whether the job is DOABLE happens after that — you cannot see the back gate, the ice
// under the snow, the loose dog, or the car parked across the drive from the street.
//
// green-thumb's numbers: 1-3 abandonments a week in mowing season, and 5-15 in a SINGLE snow
// night. Without this transition a crew at 3am can neither skip nor cancel (cancel needs
// visit:write:schedule, which crew does not hold), so a dozen visits sit `in_progress` with
// their clocks running until the office wakes up — fabricating multi-hour durations in exactly
// the per-event and revenue-per-worker-hour figures the schema exists to produce.
//
// `canceled` stays office-only. A crew must never be able to make a visit disappear.
const LEGAL_TRANSITIONS: Record<VisitStatus, readonly VisitStatus[]> = {
  scheduled: ['in_progress', 'skipped', 'canceled'],
  in_progress: ['complete', 'skipped', 'canceled'],
  complete: [],
  skipped: [],
  canceled: [],
}

// These reasons are never billable under any agreement in this trade. Billing a customer
// for rain, for below-trigger snow, or for our own equipment failure loses the account.
// `customer_request` and `gate_locked_no_access` are context-dependent: a locked gate is
// billable if it was the customer's error, not if it was our scheduling mistake.
const NEVER_BILLABLE_SKIP_REASONS = [
  'rain',
  'snow_below_trigger',
  'equipment_failure',
  'unsafe_conditions',
] as const satisfies readonly SkipReason[]

const BILLABILITY_IS_CALLERS_CHOICE = [
  'customer_request',
  'gate_locked_no_access',
] as const satisfies readonly SkipReason[]

export function isTerminalStatus(status: VisitStatus): boolean {
  return (TERMINAL_STATUSES as readonly VisitStatus[]).includes(status)
}

export function legalTransitionsFrom(status: VisitStatus): readonly VisitStatus[] {
  return LEGAL_TRANSITIONS[status]
}

export function canTransition(from: VisitStatus, to: VisitStatus): boolean {
  return LEGAL_TRANSITIONS[from].includes(to)
}

export function isSkipReasonBillable(reason: SkipReason): boolean {
  return !(NEVER_BILLABLE_SKIP_REASONS as readonly SkipReason[]).includes(reason)
}

/** Job-costing data a visit must carry to reach `complete`. */
export type CompletionDetails = {
  assignedCrew: string
  arrivalAt: Date
  departureAt: Date
  laborHours: number
  /**
   * How many people were on site (TURF-020). The denominator `laborHours` is meaningless without:
   * `laborHours` is DEFINED as (departure - arrival) x crewSize, so without this the stored number
   * cannot be checked against the timestamps that produced it.
   */
  crewSize: number
  /**
   * Microdollars (src/lib/money.ts). Null is legitimate: a seasonal flat snow contract
   * bills the season, not the individual push.
   */
  revenueMicros: bigint | null
}

export type SkipDetails = {
  reason: SkipReason
  /**
   * Only consulted for the context-dependent reasons. For rain, below-trigger snow,
   * equipment failure and unsafe conditions the answer is forced to false, because letting
   * a caller bill those is a business error, not a preference.
   */
  isBillable?: boolean
  note?: string | null
}

export type CancelDetails = {
  reason: CancelReason
  canceledByUserId: string
  note?: string | null
}

export type TransitionInput =
  | { to: 'in_progress' }
  | { to: 'complete'; completion: CompletionDetails }
  | { to: 'skipped'; skip: SkipDetails }
  | { to: 'canceled'; cancel: CancelDetails }

/** The resolved, storable outcome of a legal transition. */
export type TransitionOutcome = {
  status: VisitStatus
  isBillable: boolean | null
  skipReason: SkipReason | null
  skipNote: string | null
  cancelReason: CancelReason | null
  cancelNote: string | null
  canceledByUserId: string | null
}

const EMPTY_OUTCOME: Omit<TransitionOutcome, 'status'> = {
  isBillable: null,
  skipReason: null,
  skipNote: null,
  cancelReason: null,
  cancelNote: null,
  canceledByUserId: null,
}

export function transitionVisitStatus(
  from: VisitStatus,
  input: TransitionInput,
): Result<TransitionOutcome> {
  if (from === input.to) {
    return err({
      code: 'VISIT_TRANSITION_NO_OP',
      message: `This visit is already ${readableStatus(from)}.`,
    })
  }

  if (isTerminalStatus(from)) {
    return err({
      code: 'VISIT_TERMINAL_STATE',
      message: `A ${readableStatus(from)} visit cannot be changed. Create a new visit instead.`,
    })
  }

  if (!canTransition(from, input.to)) {
    return err({
      code: 'VISIT_ILLEGAL_TRANSITION',
      message: `A visit cannot go from ${readableStatus(from)} to ${readableStatus(input.to)}.`,
    })
  }

  if (input.to === 'in_progress') return ok({ status: 'in_progress', ...EMPTY_OUTCOME })
  if (input.to === 'complete') return resolveCompletion(input.completion)
  if (input.to === 'skipped') return resolveSkip(input.skip)
  return resolveCancel(input.cancel)
}

/**
 * How uncertain the recorded visit span is, in hours (TURF-020).
 *
 * Arrival and departure are foreman-recorded to the nearest few minutes, often at the end of a route
 * — see the column comments on `visits.arrival_at`. So the span itself carries rounding error, and a
 * 4-minute salt pass can collapse to a recorded span of ZERO while three people honestly worked 0.20
 * hours. This is added to the span BEFORE multiplying by the headcount, because each worker
 * contributes their own share of that error.
 *
 * Kept as a named constant because `visits_labor_hours_reconcile` hardcodes the same `5.0/60.0` and
 * the two must not drift: if this layer is stricter, the foreman gets a field error the database
 * would have allowed; if it is looser, he gets an opaque 500 instead of a fixable message.
 */
export const SPAN_GRACE_HOURS = 5 / 60

/**
 * Validate that timestamps, labor hours and crew size reconcile (TURF-020, TURF-059).
 *
 * Extracted so both completion AND correction can call it — correcting a span without re-validating
 * labor hours would silently produce a row whose hours no longer reconcile with its own timestamps,
 * reintroducing the unauditable number TURF-020 existed to kill.
 */
export function validateVisitSpan(input: {
  arrivalAt: Date
  departureAt: Date
  laborHours: number
  crewSize: number
}): Result<true> {
  const fields: Record<string, string> = {}

  const arrival = input.arrivalAt.getTime()
  const departure = input.departureAt.getTime()

  if (!Number.isFinite(arrival)) fields.arrivalAt = 'Arrival time is not a valid time.'
  if (!Number.isFinite(departure)) fields.departureAt = 'Departure time is not a valid time.'

  // A departure before arrival yields negative labor hours, which silently corrupts
  // revenue-per-hour for that crew's whole week.
  if (Number.isFinite(arrival) && Number.isFinite(departure) && departure < arrival) {
    fields.departureAt = 'Departure cannot be before arrival.'
  }

  // ZERO IS LEGAL, AND NO FLOOR IS APPLIED. EVER.
  //
  // The 4-minute visit is the most common short job in this trade: a salt-only de-ice pass is
  // 2-5 minutes and you may do twenty of them in one freezing-rain night. A crew tapping Start
  // and Complete inside the same minute is not a mis-tap, and rejecting it told them their honest
  // record was invalid (green-thumb).
  //
  // The floor is the part that matters. Rounding twenty salt passes up to a quarter hour each
  // stores 5.0 labor hours against 1.2 actually worked, which divides revenue-per-worker-hour by
  // four for that night. The owner then reads his winter numbers, concludes salt-only routes lose
  // money, and drops the highest-margin work in the business — high revenue, near-zero time,
  // trivial equipment wear. That is not a distorted report; it is a wrong keep/drop decision, one
  // of the seven features CLAUDE.md says are all this one record.
  //
  // Stored labor time is a MEASUREMENT. It is never adjusted to make billing convenient. Minimum
  // charges and trip charges are real and belong on the agreement, applied at invoicing (TURF-016
  // territory), because once a measurement is inflated to serve a price the original is gone.
  if (!Number.isFinite(input.laborHours) || input.laborHours < 0) {
    fields.laborHours = 'Labor hours cannot be negative.'
  }

  // CREW SIZE, AND THE RECONCILIATION IT MAKES POSSIBLE (TURF-020).
  //
  // Bounds mirror `visits_crew_size_plausible`. The database is the real guarantee; this exists so a
  // bad value is an inline field error the crew can fix rather than a 500 (ADR-0003).
  if (!Number.isInteger(input.crewSize) || input.crewSize < 1 || input.crewSize > 20) {
    fields.crewSize = 'Record how many people were on site.'
  } else if (
    Number.isFinite(arrival) &&
    Number.isFinite(departure) &&
    departure >= arrival &&
    Number.isFinite(input.laborHours) &&
    input.laborHours >= 0
  ) {
    // LABOR HOURS CANNOT EXCEED WHAT THE CREW COULD PHYSICALLY HAVE WORKED.
    //
    // Asymmetric, and mirrors `visits_labor_hours_reconcile` — see that constraint for the full
    // reasoning. Briefly: below the product is normal (breaks, a hand leaving early, travel inside
    // the window), above it is impossible.
    //
    // THE TWO TOLERANCE TERMS MUST MATCH THE CONSTRAINT EXACTLY, or this layer rejects rows the
    // database would accept (or worse, accepts rows it then refuses with a 500). `SPAN_GRACE_HOURS`
    // is inside the multiplication because arrival and departure are foreman-rounded to the nearest
    // few minutes and that error is per-worker; the 0.01 is numeric(6,2) storage rounding.
    //
    // Catching it HERE rather than only at the database is what makes it fixable: the foreman gets
    // "that is more hours than N people could work in that window" against the field, while the
    // constraint violation he would otherwise get is an opaque failure at the end of a long day.
    const elapsedHours = (departure - arrival) / 3_600_000
    const maximum = (elapsedHours + SPAN_GRACE_HOURS) * input.crewSize + 0.01
    if (input.laborHours > maximum) {
      fields.laborHours =
        `That is more hours than ${input.crewSize} ` +
        `${input.crewSize === 1 ? 'person' : 'people'} could work between the arrival and ` +
        'departure times. Check the times, the hours, and the crew size.'
    }
  }

  if (Object.keys(fields).length > 0) {
    return err({ code: 'VALIDATION_FAILED', message: 'Check the values and try again.', fields })
  }

  return ok(true)
}

function resolveCompletion(completion: CompletionDetails): Result<TransitionOutcome> {
  const fields: Record<string, string> = {}

  if (completion.assignedCrew.trim() === '') {
    fields.assignedCrew = 'Record which crew did the work.'
  }

  // Validate the span, hours and crew size together (TURF-020, TURF-059).
  const spanResult = validateVisitSpan({
    arrivalAt: completion.arrivalAt,
    departureAt: completion.departureAt,
    laborHours: completion.laborHours,
    crewSize: completion.crewSize,
  })
  if (!spanResult.ok) {
    Object.assign(fields, spanResult.error.fields)
  }

  if (completion.revenueMicros !== null) {
    if (typeof completion.revenueMicros !== 'bigint') {
      // Money is integer microdollars everywhere. A non-bigint here means someone passed
      // dollars and every downstream total would be off by 100x.
      fields.revenueMicros = 'Revenue must be an integer number of microdollars.'
    } else if (completion.revenueMicros < 0n) {
      fields.revenueMicros = 'Revenue cannot be negative. Credits belong on an invoice.'
    }
  }

  if (Object.keys(fields).length > 0) {
    return err({
      code: 'VISIT_COMPLETION_INCOMPLETE',
      message: 'This visit is missing the job-costing details a completed visit must record.',
      fields,
    })
  }

  return ok({ status: 'complete', ...EMPTY_OUTCOME })
}

function resolveSkip(skip: SkipDetails): Result<TransitionOutcome> {
  // The reason is what makes `skipped` honest. Without a structured reason crews mark
  // rain-outs `complete` to avoid friction, and the job-costing data becomes worthless.
  if (!SKIP_REASONS.includes(skip.reason)) {
    return err({
      code: 'VISIT_SKIP_REASON_REQUIRED',
      message: 'Choose a skip reason.',
      fields: { skipReason: 'Choose a skip reason.' },
    })
  }

  if (!isSkipReasonBillable(skip.reason)) {
    if (skip.isBillable === true) {
      return err({
        code: 'VISIT_SKIP_NOT_BILLABLE',
        message: `A visit skipped for ${readableSkipReason(skip.reason)} cannot be billed.`,
        fields: { isBillable: 'This skip reason is never billable.' },
      })
    }
    return ok({
      ...EMPTY_OUTCOME,
      status: 'skipped',
      isBillable: false,
      skipReason: skip.reason,
      skipNote: skip.note ?? null,
    })
  }

  // Context-dependent reasons need an explicit answer rather than a default, because
  // defaulting either way quietly bills or forgives real money.
  if (skip.isBillable === undefined) {
    return err({
      code: 'VISIT_SKIP_BILLABILITY_REQUIRED',
      message: `Billability depends on the circumstances for ${readableSkipReason(skip.reason)}. Say whether this visit is billable.`,
      fields: { isBillable: 'Choose whether this skipped visit is billable.' },
    })
  }

  return ok({
    ...EMPTY_OUTCOME,
    status: 'skipped',
    isBillable: skip.isBillable,
    skipReason: skip.reason,
    skipNote: skip.note ?? null,
  })
}

function resolveCancel(cancel: CancelDetails): Result<TransitionOutcome> {
  if (!CANCEL_REASONS.includes(cancel.reason)) {
    return err({
      code: 'VISIT_CANCEL_REASON_REQUIRED',
      message: 'Choose a cancel reason.',
      fields: { cancelReason: 'Choose a cancel reason.' },
    })
  }

  // Office-versus-crew attribution is the point of recording this: "we booked it wrong"
  // and "the crew no-showed" are different problems with different fixes.
  if (cancel.canceledByUserId.trim() === '') {
    return err({
      code: 'VISIT_CANCEL_ACTOR_REQUIRED',
      message: 'A canceled visit must record who canceled it.',
      fields: { canceledByUserId: 'Missing the user who canceled this visit.' },
    })
  }

  return ok({
    ...EMPTY_OUTCOME,
    status: 'canceled',
    cancelReason: cancel.reason,
    cancelNote: cancel.note ?? null,
    canceledByUserId: cancel.canceledByUserId,
  })
}

const STATUS_LABELS: Record<VisitStatus, string> = {
  scheduled: 'scheduled',
  in_progress: 'in progress',
  complete: 'complete',
  skipped: 'skipped',
  canceled: 'canceled',
}

const SKIP_REASON_LABELS: Record<SkipReason, string> = {
  rain: 'rain',
  snow_below_trigger: 'snow below the trigger depth',
  equipment_failure: 'equipment failure',
  customer_request: 'a customer request',
  gate_locked_no_access: 'a locked gate',
  unsafe_conditions: 'unsafe conditions',
}

function readableStatus(status: VisitStatus): string {
  return STATUS_LABELS[status]
}

function readableSkipReason(reason: SkipReason): string {
  return SKIP_REASON_LABELS[reason]
}
