import { z } from 'zod'

// Zod schemas for the assignment history, colocated with the actions that parse them (TURF-033).
//
// PARSE, DON'T TRUST. A Server Action is a public endpoint (ADR-0002): every argument arrives from
// a hostile caller, including the ones the UI "would only ever" send. There is no client-side
// validation anywhere in this feature that is not also here.
//
// THERE IS DELIBERATELY NO `updateAssignmentSchema`. The ticket forbids an edit-in-place path that
// mutates an open row's crew, and the way to make that unreachable is not to build a schema for it:
// the only two shapes below are "open a new row" and "close the open row". A machine moving from
// Crew A to Crew B is a close plus an open, which is what makes the history append-only.
//
// The schemas are exported separately from the actions so a test can exercise every validation
// failure without a session, a database, or a request.

const uuidField = (label: string) => z.string().uuid(`${label} is not a valid id.`)

/**
 * A Postgres `date` column, as 'YYYY-MM-DD'. NOT `z.coerce.date()`: coercing to a JS Date
 * introduces a timezone the string never had, and a hand-over recorded for "Monday" would land on
 * Sunday for anyone west of UTC (docs/standards.md § Money and time). The same helper shape as
 * `calendarDate` in visits.schema.ts, restated because these are the only two callers and a shared
 * date primitive would be a third file for six lines.
 */
const calendarDate = (label: string) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date in YYYY-MM-DD form.')
    .refine((value) => {
      // Rejects 2026-02-30 and 2026-13-01, which the regex happily accepts — `Date` does not
      // reject an unreal date, it ROLLS OVER, so a typo would file the move in the wrong month.
      // Compared back as a string so the check is purely structural and no local timezone is read.
      const parsed = new Date(`${value}T00:00:00Z`)
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
    }, 'That date does not exist.')

/**
 * WHY THE MACHINE MOVED. Free text, and optional on an assignment while REQUIRED on a release.
 *
 * The asymmetry is the ticket's own ("release a machine with a `released_on` date and a `reason`")
 * and it is right for a reason worth stating: an assignment's reason is usually "season start",
 * which the date already says, but a RELEASE is the boundary the Slice 6 report reads. The schema
 * says it too — the reason column is "the column that makes the roadmap's stated purpose legible a
 * year later", turning an anonymous date boundary into a labelled experiment so the report can say
 * which before/after was deliberate and which was just the 61 being in the shop.
 *
 * Free text rather than an enum, deliberately: the reasons are narrative ("Trial: comparing the 52
 * stander against the 61 ZTR on the Cedar Ridge route") and an enum would collapse the useful half
 * of them into `other`.
 */
const optionalReason = z
  .string()
  .trim()
  .max(2_000, 'That reason is too long.')
  .transform((value) => (value === '' ? null : value))
  .nullish()
  .transform((value) => value ?? null)

const requiredReason = z
  .string()
  .trim()
  .min(
    1,
    'Say why it moved — this is the note the right-sizing comparison is read against a year later.',
  )
  .max(2_000, 'That reason is too long.')

/**
 * OPEN AN ASSIGNMENT. The machine, the crew, the date it actually changed hands.
 *
 * `assignedOn` IS AN OPERATOR-SET DATE AND BACKDATING IS THE NORMAL CASE — the ticket says so
 * outright ("the foreman records Monday's move on Wednesday"). So there is no "not in the past"
 * rule here and there must not be one. The future is a different matter: see `MAX_FUTURE_DAYS` in
 * the action, which is a soft plausibility bound rather than a domain rule.
 */
export const assignEquipmentSchema = z.object({
  equipmentId: uuidField('The machine'),
  crewId: uuidField('The crew'),
  assignedOn: calendarDate('The date it changed hands'),
  reason: optionalReason,
})

/**
 * CLOSE THE OPEN ASSIGNMENT. Identified by the ASSIGNMENT ROW's id, not by the machine.
 *
 * By the row id deliberately: "release the machine" would have the server pick which row to close,
 * and a concurrent second release would then close whichever row it found — silently closing a span
 * the caller never saw. The id is what the operator was looking at when they clicked, so a stale
 * page closes nothing rather than the wrong thing.
 */
export const releaseEquipmentSchema = z.object({
  assignmentId: uuidField('The assignment'),
  releasedOn: calendarDate('The date it came off'),
  reason: requiredReason,
})

/**
 * RELEASE-AND-REASSIGN IN ONE SUBMIT — judgement call 2.
 *
 * The foreman thinks "the stander went to Crew B on Monday", which is ONE event. Making them close
 * a row and then open a row is two forms for one fact, and the failure mode of a two-step chore is
 * that step two does not get done — leaving the machine assigned to nobody, which reads as "we
 * don't own it" in the very report this table exists to feed.
 *
 * So it is one form, and the APPEND-ONLY nature is carried by the write rather than by the number
 * of screens: one date produces TWO rows (the outgoing crew's span closed on the day before, the
 * incoming crew's span opened on the hand-off day), the history shows both, and the reason is
 * required because this is the boundary that gets read a year later. A single `handoverOn` field
 * rather than a released-on plus an assigned-on pair, because two date inputs for one event is how
 * an off-by-one gap or an overlap gets typed in by hand.
 */
export const reassignEquipmentSchema = z.object({
  assignmentId: uuidField('The assignment'),
  crewId: uuidField('The crew'),
  handoverOn: calendarDate('The date it changed hands'),
  reason: requiredReason,
})

export type AssignEquipmentInput = z.output<typeof assignEquipmentSchema>
export type ReleaseEquipmentInput = z.output<typeof releaseEquipmentSchema>
export type ReassignEquipmentInput = z.output<typeof reassignEquipmentSchema>

/** One Zod-error translation for every action file — lifted to src/lib once a third caller needed
 *  it. Re-exported here so an action imports its schema module and nothing else. */
export { fieldErrorsFrom } from '@/lib/field-errors'
