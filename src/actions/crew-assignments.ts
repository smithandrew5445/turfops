'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, isNull } from 'drizzle-orm'

import { requirePermission } from '@/auth/guard'
import { db } from '@/db/client'
import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
import { crews } from '@/db/schema/crews'
import { businessLocalDate } from '@/lib/datetime'
import { err, ok, type Result } from '@/lib/result'
import { dayBefore, spansOverlap } from '@/components/office/assignment-history-view-model'
import {
  assignEquipmentSchema,
  fieldErrorsFrom,
  reassignEquipmentSchema,
  releaseEquipmentSchema,
} from './crew-assignments.schema'

// SERVER ACTIONS FOR THE ASSIGNMENT HISTORY (TURF-033) — the writers this table has never had.
//
// `crew_equipment_assignments` carries the whole payoff of Slice 2 and until now the seed was its
// only writer, which means the history is accurate exactly as long as the seed is the only thing
// that ever happened. The first real reassignment was unrecordable, and from that moment the
// right-sizing comparison degrades SILENTLY: it does not error, it attributes a visit to the wrong
// machine.
//
// THE ONE RULE THIS FILE EXISTS TO PROTECT: **append a row, close a row, never update in place.**
// There is no action here that changes an open row's crew, and there is no schema for one. Moving
// the 52" stander from Crew A to Crew B is `reassignEquipment`, which CLOSES Crew A's span and
// OPENS Crew B's — two rows out of one submit. A UI that overwrote instead of appending would
// destroy the 5/31 boundary that makes the comparison possible at all:
//
//   Crew A | 36" walk-behind | 0.197 hrs/1000sqft
//   Crew A | 52" Toro        | 0.172   <- 13% faster
//
// That comparison exists ONLY because an assignment row closed when the 36" moved on 5/31.
//
// Every action, in this order and no other:
//   1. requirePermission('equipment:write') as the FIRST statement. A Server Action is a public
//      endpoint (ADR-0002); a screen that renders no Release button protects nothing.
//   2. Zod-parse. Nothing unvalidated reaches step 3.
//   3. The rules a schema cannot see, because they need other rows: does the machine exist, is the
//      crew active, is there already an open assignment, would this span OVERLAP an existing one.
//   4. Persist — inside a transaction where two rows are written.
//   5. Return Result<T> (ADR-0003 §1).
//
// THERE IS NO DELETE. An assignment span is the evidence behind a right-sizing decision, which is
// why `equipment_id` is `on delete restrict` on this table. A span entered by mistake is a problem
// this ticket deliberately does not solve: it needs a "this was a data-entry error" framing and an
// audit trail of its own, not a Delete button beside Release, because the two are indistinguishable
// at the moment of clicking and one of them destroys history.
//
// WHAT THE DATABASE ENFORCES AND WHAT THIS FILE ENFORCES — verified against the live database, and
// worth stating precisely because the split is not obvious:
//
//   DB, `crew_equipment_assignments_one_open_per_equipment` (partial unique on equipment_id where
//     released_on is null): at most ONE OPEN row per machine. Proven — a second open insert fails
//     with 23505. This file's job for that criterion is the READABLE ERROR naming the crew that
//     currently holds the machine, not the enforcement.
//   DB, `crew_equipment_assignments_range_ordered`: released_on >= assigned_on. Again, the inline
//     message is ours; the guard is the database's.
//   DB, `crew_equipment_assignments_crew_fk` (composite, (crew_id, crew) → crews (id, name)): a row
//     must set BOTH the id and the label consistently. `resolveCrew` below is why every write here
//     sets both — writing the label alone is the exact defect that made every `createVisit` fail.
//   THIS FILE, and NOTHING ELSE: **overlapping CLOSED spans.** A partial unique index constrains
//     open rows only, so two overlapping closed spans insert cleanly — verified by probing the live
//     database, where backdating a second span over an existing closed one took the row count from
//     10 to 11 with no error. This ticket REQUIRES backdating, and backdating is exactly how an
//     overlap gets created. Two overlapping spans double-attribute one machine to two crews for the
//     same period, so the Slice 6 join matches one visit to two machines and the
//     hours-per-1000-sqft figure silently splits or doubles. `assertNoOverlap` is the only thing
//     standing between backdating and corrupted job costing.
//
// A DATABASE-LEVEL FIX IS RECOMMENDED AND NOT IMPLEMENTED HERE — `bedrock` owns the schema. An
// exclusion constraint would close the gap for hand-written SQL too:
//   exclude using gist (equipment_id with =, daterange(assigned_on, released_on, '[]') with &&)
// The schema's own note rejected it on portability grounds (it needs `btree_gist`) on the reasoning
// that the class of error "can only be introduced by back-dating a closed row by hand". THAT
// PREMISE IS NOW FALSE: this ticket ships back-dating as a first-class operator action, so the gap
// is reachable from the app and not merely from psql. Reported to `bedrock` rather than migrated.

/** What the UI gets back. Deliberately not the whole row — a Server Action's return value is
 *  serialized to the client, so this carries the ids the caller needs to re-read and nothing else.
 *  `spansWritten` is 2 for a reassignment and 1 otherwise, which is the assertion the ticket's
 *  "release-then-reassign producing exactly two rows" criterion is about. */
export type AssignmentMutationResult = {
  equipmentId: string
  assignmentId: string
  crewName: string
  spansWritten: number
}

const MACHINE_NOT_FOUND = {
  code: 'EQUIPMENT_NOT_FOUND',
  // Identical whether the machine is absent or soft-deleted: a distinguishable message lets a
  // caller enumerate equipment ids and learn which exist.
  message: 'That machine could not be found.',
} as const

const ASSIGNMENT_NOT_FOUND = {
  code: 'ASSIGNMENT_NOT_FOUND',
  message: 'That assignment could not be found. Reload the page and try again.',
} as const

/**
 * A future date this far out is a typo, not a plan.
 *
 * NOTE THE ASYMMETRY, because it is the ticket's own: there is NO backward bound at all. Backdating
 * is the normal case ("the foreman records Monday's move on Wednesday") and a rule against it would
 * make the feature useless for the workflow it was written for. Forward, a hand-over cannot be
 * recorded before it happens in any useful sense, and a fat-fingered year — 2027 for 2026 — would
 * put a span in the future where it matches no visit and the machine silently vanishes from the
 * analysis. Two weeks of slack rather than zero, because scheduling next Monday's swap on Friday is
 * a real thing a foreman does.
 */
const MAX_FUTURE_DAYS = 14

function isTooFarFuture(date: string, today: string): boolean {
  const limit = new Date(Date.parse(`${today}T00:00:00Z`) + MAX_FUTURE_DAYS * 86_400_000)
  return date > limit.toISOString().slice(0, 10)
}

/**
 * Postgres unique-violation — how a second open assignment arrives if the check below is ever
 * raced. Lifted from equipment.ts, and the cause chain is walked for the reason recorded there:
 * Drizzle wraps the driver error in a `DrizzleQueryError`, and postgres-js's real `PostgresError` —
 * the only object carrying `code: '23505'` — sits on `.cause`. Checking the top level alone turned a
 * duplicate machine name into an unhandled 500. Verified against the live database.
 *
 * Bounded rather than a `while`, so a self-referencing cause cannot spin.
 */
function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    if ((current as { code?: unknown }).code === '23505') return true
    current = (current as { cause?: unknown }).cause
  }
  return false
}

/**
 * A crew id into the (id, name) PAIR that an assignment row must store.
 *
 * THE COMPOSITE FK IS WHY THIS EXISTS. `crew_equipment_assignments` carries `crew_id` (NOT NULL)
 * and the denormalised `crew`, bound by `crew_equipment_assignments_crew_fk` — so a row that sets
 * one without the other is rejected by the FK outright, with a constraint name for a message. This
 * is the same defect that made every `createVisit` fail before it was caught (src/actions/visits.ts
 * resolves the pair the same way), so the label is resolved SERVER-SIDE from the id and the client
 * never sends a crew name at all.
 *
 * ACTIVE ONLY. A retired crew keeps every span it ever held, because those rows are job-costing
 * history and `crews` is retire-never-delete — but it must not be handed a machine tomorrow.
 */
async function resolveCrew(crewId: string): Promise<Result<{ crewId: string; crewName: string }>> {
  const rows = await db
    .select({ id: crews.id, name: crews.name, isActive: crews.isActive })
    .from(crews)
    .where(eq(crews.id, crewId))
    .limit(1)

  const crew = rows[0]
  if (crew === undefined || !crew.isActive) {
    return err({
      code: 'CREW_NOT_AVAILABLE',
      message: 'That crew is not available. Reload and choose another.',
      fields: { crewId: 'Choose an active crew.' },
    })
  }

  return ok({ crewId: crew.id, crewName: crew.name })
}

/** The machine, or a not-found Result. Soft-deleted rows are not found: a soft delete means the row
 *  was a mistaken entry, and hanging new history off it would resurrect the duplicate. */
async function loadMachine(equipmentId: string): Promise<Result<{ id: string; name: string }>> {
  const rows = await db
    .select({ id: equipment.id, name: equipment.name })
    .from(equipment)
    .where(and(eq(equipment.id, equipmentId), isNull(equipment.deletedAt)))
    .limit(1)

  const machine = rows[0]
  if (machine === undefined) return err(MACHINE_NOT_FOUND)
  return ok(machine)
}

/** Every span on a machine — the input to both the open-row check and the overlap check. */
async function loadSpans(
  equipmentId: string,
): Promise<
  readonly { id: string; crew: string; assignedOn: string; releasedOn: string | null }[]
> {
  return db
    .select({
      id: crewEquipmentAssignments.id,
      crew: crewEquipmentAssignments.crew,
      assignedOn: crewEquipmentAssignments.assignedOn,
      releasedOn: crewEquipmentAssignments.releasedOn,
    })
    .from(crewEquipmentAssignments)
    .where(eq(crewEquipmentAssignments.equipmentId, equipmentId))
}

/**
 * THE ONE-OPEN-ASSIGNMENT INVARIANT, AS A READABLE SENTENCE.
 *
 * The database already enforces it — the partial unique index rejects the second open row with
 * `duplicate key value violates unique constraint`. That string is worse than useless to a foreman:
 * it does not say which machine, and it does not say WHO HAS IT, which is the one fact they need to
 * decide what to do next. So this check exists to name the crew, per the ticket's criterion, and the
 * index remains the authority for the concurrent case.
 */
function assertNoOpenAssignment(
  spans: readonly { crew: string; releasedOn: string | null }[],
): Result<null> {
  const open = spans.find((span) => span.releasedOn === null)
  if (open === undefined) return ok(null)

  const message = `${open.crew} still has this machine. Release it from ${open.crew} first — that closes their span and keeps the history intact.`
  return err({
    code: 'ASSIGNMENT_ALREADY_OPEN',
    message,
    // Against the crew picker, which is the control the operator has to act on.
    fields: { crewId: message },
  })
}

/**
 * THE OVERLAP CHECK — the real gap, and the only guard standing between backdating and a corrupted
 * right-sizing figure.
 *
 * The partial unique index constrains OPEN rows only, so two overlapping CLOSED spans insert
 * cleanly (verified: 10 rows to 11, no error). Two spans covering one machine for the same period
 * double-attribute it, and the Slice 6 query then joins one visit to two machines — the
 * hours-per-1000-sqft number splits or doubles with no indication that anything went wrong. It is
 * the worst class of defect this table can have, because the output stays plausible.
 *
 * `ignoreId` is the span being closed by a reassignment: it is about to change, so comparing the new
 * span against its pre-update self would always report an overlap.
 */
function assertNoOverlap(
  candidate: { assignedOn: string; releasedOn: string | null },
  spans: readonly { id: string; crew: string; assignedOn: string; releasedOn: string | null }[],
  ignoreId: string | null = null,
): Result<null> {
  const clash = spans.find(
    (span) => span.id !== ignoreId && spansOverlap(candidate, span),
  )
  if (clash === undefined) return ok(null)

  const until = clash.releasedOn === null ? 'onward' : `to ${clash.releasedOn}`
  const message = `That overlaps ${clash.crew}’s span (${clash.assignedOn} ${until}). One machine cannot be with two crews on the same day — the right-sizing comparison would count those days twice.`
  return err({
    code: 'ASSIGNMENT_OVERLAP',
    message,
    // Against the date, because the date is what has to change — the crew is usually right.
    fields: { assignedOn: message, handoverOn: message, releasedOn: message },
  })
}

/**
 * ASSIGN A MACHINE TO A CREW — open a new span.
 *
 * Works identically for a CARRIER and for a mower, which is the ticket's own criterion: a truck or
 * a trailer legitimately stays open across the season boundary while a plow closes, so there is no
 * category branch anywhere in this file and no season logic. "Close an assignment when the machine
 * physically moves" is the whole rule (src/db/schema/equipment.ts) — write it as "close at season
 * end" and you also close the truck and the trailer, and then "what am I on today" returns nothing
 * for a crew for six months and the field screen looks broken.
 */
export async function assignEquipment(
  input: unknown,
  today: string = businessLocalDate(),
): Promise<Result<AssignmentMutationResult>> {
  const auth = await requirePermission('equipment:write')
  if (!auth.ok) return auth

  const parsed = assignEquipmentSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  if (isTooFarFuture(data.assignedOn, today)) {
    return err({
      code: 'ASSIGNED_ON_TOO_FAR_FUTURE',
      message: 'That date is more than two weeks out — check the year.',
      fields: { assignedOn: 'That date is more than two weeks out — check the year.' },
    })
  }

  const machine = await loadMachine(data.equipmentId)
  if (!machine.ok) return machine

  const crew = await resolveCrew(data.crewId)
  if (!crew.ok) return crew

  const spans = await loadSpans(data.equipmentId)

  const openCheck = assertNoOpenAssignment(spans)
  if (!openCheck.ok) return openCheck

  const overlapCheck = assertNoOverlap({ assignedOn: data.assignedOn, releasedOn: null }, spans)
  if (!overlapCheck.ok) return overlapCheck

  try {
    const inserted = await db
      .insert(crewEquipmentAssignments)
      .values({
        equipmentId: data.equipmentId,
        // BOTH crew columns, from the resolved pair. Writing only the label fails
        // `crew_equipment_assignments_crew_fk` outright — the defect that broke every createVisit.
        crewId: crew.data.crewId,
        crew: crew.data.crewName,
        assignedOn: data.assignedOn,
        reason: data.reason,
        assignedByUserId: auth.data.session.userId,
      })
      .returning({ id: crewEquipmentAssignments.id })

    const row = inserted[0]
    // An insert with no returned row means the statement did not do what its type says. Thrown
    // rather than returned so it reaches an error boundary and a log (ADR-0003's split).
    if (row === undefined) throw new Error('assignEquipment: insert returned no row.')

    revalidateAssignment(data.equipmentId)
    return ok({
      equipmentId: data.equipmentId,
      assignmentId: row.id,
      crewName: crew.data.crewName,
      spansWritten: 1,
    })
  } catch (error) {
    // The concurrent case the pre-check cannot cover: two foremen assigning the same machine at
    // once. The index is the authority and this turns its 23505 into the same readable sentence.
    if (isUniqueViolation(error)) {
      const message = 'Another crew was given this machine while you were filling this in. Reload to see who has it.'
      return err({ code: 'ASSIGNMENT_ALREADY_OPEN', message, fields: { crewId: message } })
    }
    throw error
  }
}

/**
 * RELEASE A MACHINE — close the open span with a date and a reason.
 *
 * THE ONLY WAY AN ASSIGNMENT ENDS. There is no path in this file that mutates an open row's crew,
 * which is the ticket's explicit prohibition: a UI presenting assignment as an editable dropdown
 * overwrites history instead of appending to it, and the 5/31 boundary the comparison rests on
 * would be gone with no trace that it ever existed.
 *
 * The reason is REQUIRED here and optional on assignment, because this is the boundary the Slice 6
 * report reads a year later — it is what lets the report say which before/after was a deliberate
 * trial and which was just the 61 being in the shop.
 */
export async function releaseEquipment(
  input: unknown,
  today: string = businessLocalDate(),
): Promise<Result<AssignmentMutationResult>> {
  const auth = await requirePermission('equipment:write')
  if (!auth.ok) return auth

  const parsed = releaseEquipmentSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  if (isTooFarFuture(data.releasedOn, today)) {
    return err({
      code: 'RELEASED_ON_TOO_FAR_FUTURE',
      message: 'That date is more than two weeks out — check the year.',
      fields: { releasedOn: 'That date is more than two weeks out — check the year.' },
    })
  }

  const target = await loadOpenSpan(data.assignmentId)
  if (!target.ok) return target
  const span = target.data

  // Mirrors `crew_equipment_assignments_range_ordered`. The DB check exists; the FORM MUST SAY SO
  // (the ticket's criterion), because a release before the hand-over is always a typo and it
  // produces a range that matches no visit at all — the machine silently disappears from the
  // analysis rather than erroring.
  if (data.releasedOn < span.assignedOn) {
    const message = `It came off before it went on. This machine went to ${span.crew} on ${span.assignedOn}, so it cannot have come back before then.`
    return err({
      code: 'RELEASED_BEFORE_ASSIGNED',
      message,
      fields: { releasedOn: message },
    })
  }

  const spans = await loadSpans(span.equipmentId)
  const overlapCheck = assertNoOverlap(
    { assignedOn: span.assignedOn, releasedOn: data.releasedOn },
    spans,
    span.id,
  )
  if (!overlapCheck.ok) return overlapCheck

  const updated = await db
    .update(crewEquipmentAssignments)
    .set({ releasedOn: data.releasedOn, reason: data.reason, updatedAt: new Date() })
    // `released_on is null` stays in the WHERE alongside the id: it makes the close idempotent
    // against a double submit, and it means a span someone else closed a second ago is reported as
    // gone rather than silently re-closed with a different date.
    .where(
      and(
        eq(crewEquipmentAssignments.id, span.id),
        isNull(crewEquipmentAssignments.releasedOn),
      ),
    )
    .returning({ id: crewEquipmentAssignments.id })

  const row = updated[0]
  if (row === undefined) return err(ASSIGNMENT_NOT_FOUND)

  revalidateAssignment(span.equipmentId)
  return ok({
    equipmentId: span.equipmentId,
    assignmentId: row.id,
    crewName: span.crew,
    spansWritten: 1,
  })
}

/**
 * MOVE A MACHINE FROM ONE CREW TO ANOTHER — judgement call 2, and the operation the ticket's
 * failure story is about.
 *
 * ONE SUBMIT, TWO ROWS, ONE TRANSACTION. The outgoing crew's span is closed on the day BEFORE the
 * hand-over and the incoming crew's span opens ON the hand-over day, because the ranges are
 * inclusive on both ends (the schema says so at the column: "a machine handed over on the 14th
 * worked the 14th for the new crew"). Closing on the hand-over day instead would double-attribute
 * that one day — the exact silent double-count `assertNoOverlap` exists to prevent, arriving through
 * our own write rather than through a hand-typed one.
 *
 * A TRANSACTION BECAUSE HALF OF THIS IS WORSE THAN NEITHER. Close-then-crash leaves the machine
 * assigned to nobody, which reads as "we don't own it" in the report. Open-then-crash cannot happen
 * in this order, but would be a second open row the index rejects anyway.
 *
 * Inside the transaction every statement uses `tx`, never the module-level `db` — outside production
 * the pool is `max: 1`, so a nested `db` call queues behind the connection its own transaction is
 * holding, and that deadlock presents as a SILENT HANG with no error and no log
 * (docs/standards.md § Database access).
 */
export async function reassignEquipment(
  input: unknown,
  today: string = businessLocalDate(),
): Promise<Result<AssignmentMutationResult>> {
  const auth = await requirePermission('equipment:write')
  if (!auth.ok) return auth

  const parsed = reassignEquipmentSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  if (isTooFarFuture(data.handoverOn, today)) {
    return err({
      code: 'HANDOVER_TOO_FAR_FUTURE',
      message: 'That date is more than two weeks out — check the year.',
      fields: { handoverOn: 'That date is more than two weeks out — check the year.' },
    })
  }

  const target = await loadOpenSpan(data.assignmentId)
  if (!target.ok) return target
  const span = target.data

  const crew = await resolveCrew(data.crewId)
  if (!crew.ok) return crew

  if (crew.data.crewId === span.crewId) {
    const message = `${span.crew} already has this machine. Pick the crew it is moving TO, or release it instead.`
    return err({ code: 'ASSIGNMENT_SAME_CREW', message, fields: { crewId: message } })
  }

  // The outgoing span's last day. `<=` rather than `<`: a hand-over on the same day the machine was
  // assigned would close the span the day before it opened, which the range check rejects — and
  // "it went out and came back the same day" is a correction, not a move.
  const closedOn = dayBefore(data.handoverOn)
  if (closedOn < span.assignedOn) {
    const message = `This machine only went to ${span.crew} on ${span.assignedOn}, so it cannot move on to another crew before then. If that first date was wrong, release it and assign it again.`
    return err({ code: 'HANDOVER_BEFORE_ASSIGNED', message, fields: { handoverOn: message } })
  }

  const spans = await loadSpans(span.equipmentId)

  // BOTH new spans are checked, not just the incoming one. The outgoing span SHRINKS, so it cannot
  // newly overlap anything — but the incoming one is brand new and a backdated hand-over can land
  // it on top of an older closed span, which is precisely the corruption path.
  const outgoingCheck = assertNoOverlap(
    { assignedOn: span.assignedOn, releasedOn: closedOn },
    spans,
    span.id,
  )
  if (!outgoingCheck.ok) return outgoingCheck

  const incomingCheck = assertNoOverlap(
    { assignedOn: data.handoverOn, releasedOn: null },
    spans,
    span.id,
  )
  if (!incomingCheck.ok) return incomingCheck

  try {
    const opened = await db.transaction(async (tx) => {
      const closed = await tx
        .update(crewEquipmentAssignments)
        .set({ releasedOn: closedOn, reason: data.reason, updatedAt: new Date() })
        .where(
          and(
            eq(crewEquipmentAssignments.id, span.id),
            isNull(crewEquipmentAssignments.releasedOn),
          ),
        )
        .returning({ id: crewEquipmentAssignments.id })

      // A double submit finds the span already closed and writes NOTHING — no second open row for
      // the new crew, which is what a naive retry would create. Thrown so the transaction rolls
      // back; caught below and returned as a Result.
      if (closed[0] === undefined) throw new StaleAssignmentError()

      const inserted = await tx
        .insert(crewEquipmentAssignments)
        .values({
          equipmentId: span.equipmentId,
          crewId: crew.data.crewId,
          crew: crew.data.crewName,
          assignedOn: data.handoverOn,
          reason: data.reason,
          assignedByUserId: auth.data.session.userId,
        })
        .returning({ id: crewEquipmentAssignments.id })

      const row = inserted[0]
      if (row === undefined) throw new Error('reassignEquipment: insert returned no row.')
      return row.id
    })

    revalidateAssignment(span.equipmentId)
    return ok({
      equipmentId: span.equipmentId,
      assignmentId: opened,
      crewName: crew.data.crewName,
      // TWO ROWS FROM ONE SUBMIT — the ticket's "release-then-reassign producing exactly two rows".
      spansWritten: 2,
    })
  } catch (error) {
    if (error instanceof StaleAssignmentError) return err(ASSIGNMENT_NOT_FOUND)
    if (isUniqueViolation(error)) {
      const message = 'Someone else moved this machine while you were filling this in. Reload to see who has it.'
      return err({ code: 'ASSIGNMENT_ALREADY_OPEN', message, fields: { crewId: message } })
    }
    throw error
  }
}

/** Signals "the open span you were looking at is no longer open" from inside the transaction, so
 *  the rollback and the Result branch are the same code path. A named class rather than a string
 *  match, so a genuine database error is never mistaken for this. */
class StaleAssignmentError extends Error {}

/**
 * The OPEN span with this id, or a not-found Result.
 *
 * BY ROW ID AND `released_on is null`, both. Loading by machine and picking the open row would let a
 * stale page close a span the operator never saw; requiring the row to still be open means a page
 * left sitting since yesterday's release closes nothing rather than reopening a settled boundary.
 */
async function loadOpenSpan(assignmentId: string): Promise<
  Result<{
    id: string
    equipmentId: string
    crewId: string
    crew: string
    assignedOn: string
  }>
> {
  const rows = await db
    .select({
      id: crewEquipmentAssignments.id,
      equipmentId: crewEquipmentAssignments.equipmentId,
      crewId: crewEquipmentAssignments.crewId,
      crew: crewEquipmentAssignments.crew,
      assignedOn: crewEquipmentAssignments.assignedOn,
    })
    .from(crewEquipmentAssignments)
    .where(
      and(
        eq(crewEquipmentAssignments.id, assignmentId),
        isNull(crewEquipmentAssignments.releasedOn),
      ),
    )
    .limit(1)

  const span = rows[0]
  if (span === undefined) return err(ASSIGNMENT_NOT_FOUND)
  return ok(span)
}

/** The fleet list shows who holds each machine, so both paths are stale after any write here. */
function revalidateAssignment(equipmentId: string): void {
  revalidatePath('/equipment')
  revalidatePath(`/equipment/${equipmentId}/assignments`)
}

// ---------------------------------------------------------------------------
// The forms' entry points
// ---------------------------------------------------------------------------

/** What `useActionState` holds between attempts. The error branch only — a success revalidates and
 *  the page re-renders with the new span in it. */
export type AssignmentFormState = {
  result?: Result<AssignmentMutationResult>
}

/**
 * FormData is interpreted HERE, on the server, and that ordering is the whole progressive-
 * enhancement story: a native form POST delivers FormData and nothing else, so an action expecting
 * a pre-built object would only work once the bundle had loaded (ADR-0002). Every value arrives as
 * a string and NOTHING is interpreted here — `formData.get` feeds the schema directly, so the Zod
 * parse remains the single place a raw string becomes a typed value.
 *
 * NO REDIRECT ON SUCCESS, unlike the equipment form. The operator's next action after recording a
 * move is to LOOK AT THE HISTORY they just changed — the two spans either side of the boundary are
 * the confirmation that the append worked. Redirecting to the fleet list would hide exactly that.
 */
export async function submitAssignEquipmentForm(
  _previous: AssignmentFormState,
  formData: FormData,
): Promise<AssignmentFormState> {
  const result = await assignEquipment({
    equipmentId: formData.get('equipmentId'),
    crewId: formData.get('crewId'),
    assignedOn: formData.get('assignedOn'),
    reason: formData.get('reason'),
  })
  return { result }
}

/**
 * THE MOVE FORM — one form, one date, one reason, and a destination that may be "nobody".
 *
 * Judgement call 2 in its final shape. The foreman's sentence is "the stander went to Crew B on
 * Monday", which is ONE fact, so it is one form: a crew picker whose first option is "Nobody — it
 * came off" turns the two operations into one control. Empty destination means RELEASE (the blade
 * came off and went on a stand); a crew means REASSIGN, which closes the outgoing span and opens the
 * incoming one.
 *
 * A FORM HAS ONE ACTION, which is why the branch is here rather than in the component: choosing the
 * endpoint client-side would put the decision in code that does not run without JavaScript, and the
 * whole no-JS story rests on this being a native POST. The two underlying actions stay separate and
 * directly testable — this only routes.
 *
 * The date field is named `movedOn` in the form and mapped to each action's own field name, so the
 * inline error can land on either. `assertNoOverlap` populates all three date keys for the same
 * reason.
 */
export async function submitMoveEquipmentForm(
  _previous: AssignmentFormState,
  formData: FormData,
): Promise<AssignmentFormState> {
  const assignmentId = formData.get('assignmentId')
  const movedOn = formData.get('movedOn')
  const reason = formData.get('reason')
  const crewId = formData.get('crewId')

  // '' from the "Nobody — it came off" option is a first-class answer, not missing input: a machine
  // coming off a truck and onto a stand in the shop is the true state for eight months of the year.
  const isRelease = typeof crewId !== 'string' || crewId.trim() === ''

  const result = isRelease
    ? await releaseEquipment({ assignmentId, releasedOn: movedOn, reason })
    : await reassignEquipment({ assignmentId, crewId, handoverOn: movedOn, reason })

  return { result }
}
