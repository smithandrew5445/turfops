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

function resolveCompletion(completion: CompletionDetails): Result<TransitionOutcome> {
  const fields: Record<string, string> = {}

  if (completion.assignedCrew.trim() === '') {
    fields.assignedCrew = 'Record which crew did the work.'
  }

  const arrival = completion.arrivalAt.getTime()
  const departure = completion.departureAt.getTime()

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
  if (!Number.isFinite(completion.laborHours) || completion.laborHours < 0) {
    fields.laborHours = 'Labor hours cannot be negative.'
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
