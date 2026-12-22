'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { and, count, eq, inArray, isNull, ne, sql } from 'drizzle-orm'

import { requirePermission } from '@/auth/guard'
import { db } from '@/db/client'
import { crews } from '@/db/schema/crews'
import { properties } from '@/db/schema/properties'
import { visitCrewAssists, visitStatusEvents, visits } from '@/db/schema/visits'
import {
  type CancelReason,
  type SkipReason,
  type VisitStatus,
  transitionVisitStatus,
  validateVisitSpan,
} from '@/domain/visits/status'
import type { Authorized } from '@/lib/auth'
import { businessLocalDate } from '@/lib/datetime'
import { err, ok, type Result } from '@/lib/result'
import {
  cancelVisitSchema,
  completeVisitSchema,
  correctVisitTimestampsSchema,
  MAX_VISITS,
  createVisitSchema,
  fieldErrorsFrom,
  recordNoSaltReasonSchema,
  recordVisitAssistSchema,
  removeVisitAssistSchema,
  reorderRouteSchema,
  rescheduleVisitSchema,
  skipVisitSchema,
  startVisitSchema,
} from './visits.schema'

// SERVER ACTIONS FOR THE VISIT LIFECYCLE.
//
// Every action in this file, in this order and no other:
//   1. requirePermission(...) as the FIRST statement. A Server Action is a public endpoint
//      (ADR-0002): Next.js exposes it as a callable URL and anyone can POST arbitrary
//      arguments at it. The UI having hidden a button protects nothing.
//   2. Zod-parse the input. Nothing unvalidated reaches step 3.
//   3. Call the PURE transition logic in src/domain/visits/status.ts. The rules are not
//      reimplemented here — this file orchestrates, it does not decide.
//   4. Persist.
//   5. Return Result<T> (ADR-0003 §1).
//
// The order matters beyond tidiness: validating before authorizing leaks which fields exist to
// an unauthenticated prober, and persisting before consulting the domain layer is how an
// illegal transition becomes a database constraint violation instead of a readable message.

// What the UI gets back. Deliberately not the whole row: `revenue_micros` and
// `labor_cost_micros` live on `visits`, and a Server Action's return value is serialized to the
// client (conduit non-negotiable: return only what the caller needs).
export type VisitMutationResult = {
  visitId: string
  status: VisitStatus
  /** True when an idempotency key matched an existing event, so the UI can distinguish "saved"
   *  from "already saved" and not double-count in an optimistic list. */
  wasAlreadyApplied: boolean
}

export type CreatedVisit = {
  visitId: string
  propertyId: string
  scheduledDate: string
  status: VisitStatus
}

export type RescheduledVisit = {
  originalVisitId: string
  replacementVisitId: string
  scheduledDate: string
}

// ---------------------------------------------------------------------------
// Shared plumbing
// ---------------------------------------------------------------------------

const VISIT_NOT_FOUND = {
  code: 'VISIT_NOT_FOUND',
  // Identical whether the visit is absent, soft-deleted, or simply not this crew's: a
  // distinguishable message lets a caller enumerate visit ids and learn which exist.
  message: 'That visit could not be found.',
} as const

/** The current state a transition decision needs. Explicit columns — no money selected, because
 *  nothing here needs it and a crew-invoked action must not load it into memory. */
type VisitStateRow = {
  id: string
  status: VisitStatus
  propertyId: string
  divisionId: string
  serviceType: 'mowing' | 'cleanup_spring' | 'cleanup_fall' | 'snow' | 'landscape' | 'treatment'
  scheduledDate: string
  /** Selected alongside the label because a replacement visit must copy BOTH or trip the
   *  `visits_crew_id_and_label_together` check. Nullable: a visit can exist before dispatch
   *  decides who takes it. */
  crewId: string | null
  assignedCrew: string | null
  arrivalAt: Date | null
  /** Loaded for correctVisitTimestamps to refuse invoiced visits. */
  invoiceId: string | null
  /**
   * Whether the PROPERTY refuses salt (TURF-028 (d)).
   *
   * A join, and it is worth one, because the no-salt reason is only meaningful against a property that
   * carries the restriction — and the client cannot be the authority on that. A crew types a reason at
   * 4:10am; the office clears `is_no_salt` at 4:20 because the customer relented; the crew's `/today`
   * re-renders, the warning and its textarea unmount, and `draft.noSaltReason` is still in
   * localStorage and still on the payload. Without this the completion stores an explanation for a
   * conflict that no longer exists, on a property the worklist will never surface — so nobody ever
   * sees the contradiction. Checked here rather than trusted from the payload.
   */
  propertyIsNoSalt: boolean
}

async function loadVisitState(visitId: string): Promise<VisitStateRow | null> {
  const rows = await db
    .select({
      id: visits.id,
      status: visits.status,
      propertyId: visits.propertyId,
      divisionId: visits.divisionId,
      serviceType: visits.serviceType,
      scheduledDate: visits.scheduledDate,
      crewId: visits.crewId,
      assignedCrew: visits.assignedCrew,
      arrivalAt: visits.arrivalAt,
      invoiceId: visits.invoiceId,
      propertyIsNoSalt: properties.isNoSalt,
    })
    .from(visits)
    // INNER, not left: a visit cannot exist without a property (`visits.property_id` is NOT NULL with
    // an FK), so there is no row this drops that the previous query returned.
    .innerJoin(properties, eq(properties.id, visits.propertyId))
    .where(and(eq(visits.id, visitId), isNull(visits.deletedAt)))
    .limit(1)

  return rows[0] ?? null
}

/**
 * A crew id into the (id, name) PAIR that a visit row must store.
 *
 * WHY THIS LOOKUP EXISTS AT ALL, given the caller picked from a list this app rendered: `visits`
 * carries `crew_id` and the denormalised `assigned_crew`, bound by the composite FK
 * `(crew_id, assigned_crew) → crews (id, name)` plus the check `visits_crew_id_and_label_together`
 * (src/db/schema/visits.ts). Both columns or neither, and they cannot disagree. The schema
 * deliberately accepts only the id, so the name has to be read from the row that owns it — a
 * caller-supplied label would either be redundant or a lie.
 *
 * ACTIVE ONLY. A retired crew keeps its history but cannot be assigned NEW work: it will not be
 * there on Tuesday. The FK alone would happily accept it, so this is the check that refuses, and it
 * refuses with a field error rather than letting a stale form succeed silently.
 */
async function resolveCrew(
  crewId: string,
): Promise<Result<{ crewId: string; assignedCrew: string }>> {
  const rows = await db
    .select({ id: crews.id, name: crews.name, isActive: crews.isActive })
    .from(crews)
    .where(eq(crews.id, crewId))
    .limit(1)

  const crew = rows[0]
  if (crew === undefined || !crew.isActive) {
    return err({
      code: 'CREW_NOT_ASSIGNABLE',
      message: 'That crew is not available. Reload and choose another.',
      fields: { crewId: 'Choose an active crew.' },
    })
  }

  return ok({ crewId: crew.id, assignedCrew: crew.name })
}

/**
 * Row-level authorization, not just role-level.
 *
 * A crew member holds `visit:write:field_progress` for THEIR OWN work on TODAY'S route. Holding
 * the permission is not permission to complete an arbitrary visit id: without this check, any
 * crew tablet could close out another crew's whole week. The scope arrives from the guard, so
 * the WHERE clause and the permission travel together (src/lib/auth/authorize.ts).
 */
function authorizeVisitRow(
  auth: Authorized,
  visit: VisitStateRow,
  /**
   * The crew's local business date at the moment they TAPPED, carried by an offline write.
   * Client-supplied, so it may only ever widen the DATE check by one bounded step — never the
   * crew check, and never into an unbounded past.
   */
  claimedWorkDate?: string,
): Result<true> {
  const { scope } = auth
  if (scope.kind === 'all') return ok(true)
  if (scope.kind === 'none') return err(VISIT_NOT_FOUND)

  if (visit.assignedCrew !== scope.assignedCrew) return err(VISIT_NOT_FOUND)

  // THE MIDNIGHT PROBLEM. `scope.localDate` is resolved on the SERVER when the request arrives.
  // A snow push tapped at 11:52pm and flushed at 12:07am reaches a server whose local date has
  // already rolled over, so the crew's own completion was rejected as VISIT_NOT_FOUND — verified
  // against businessLocalDate: tap 2026-01-13, flush 2026-01-14, no match. Snow is overnight work
  // (CLAUDE.md), so that is most of December through March, and the discarded write is a liability
  // record (field-scout, TURF-013).
  //
  // So a queued write may present the date it was tapped on. The claim is bounded rather than
  // trusted: it must be the day immediately before the server's date. That covers the only real
  // case — a queue flushing across one midnight — while refusing a tablet that asks to close out
  // last week's route, which is the hole this check exists to close.
  if (visit.scheduledDate === scope.localDate) return ok(true)

  if (claimedWorkDate !== undefined && visit.scheduledDate === claimedWorkDate) {
    const dayBefore = new Date(`${scope.localDate}T00:00:00Z`)
    dayBefore.setUTCDate(dayBefore.getUTCDate() - 1)
    if (claimedWorkDate === dayBefore.toISOString().slice(0, 10)) return ok(true)
  }

  return err(VISIT_NOT_FOUND)
}

/**
 * IDEMPOTENCY, the field app's retry contract (ADR-0003 §3).
 *
 * HOW IT WORKS
 * `visit_status_events` carries a unique constraint on (visit_id, idempotency_key). Every
 * crew-facing transition inserts its event and its visit update inside ONE transaction, with the
 * event insert first. A replayed request therefore violates the unique index and the whole
 * transaction rolls back — including the visit update. Five taps at a spinner produce one event
 * and one state change.
 *
 * WHY THE CONSTRAINT AND NOT A PRIOR SELECT
 * A check-then-insert has a race: two concurrent taps both read "no event" and both write. The
 * database is the only place that can serialize this correctly, so the constraint is the
 * mechanism and the pre-read below is only a fast path for the common sequential retry.
 *
 * WHY THIS IS NOT AN ERROR
 * A replay returns the CURRENT state with `wasAlreadyApplied: true`, not a failure. A crew
 * member whose second tap showed "already completed — error" would tap again.
 */
async function findAppliedEvent(
  visitId: string,
  key: string,
): Promise<{ toStatus: VisitStatus } | null> {
  const rows = await db
    .select({ toStatus: visitStatusEvents.toStatus })
    .from(visitStatusEvents)
    .where(
      and(eq(visitStatusEvents.visitId, visitId), eq(visitStatusEvents.idempotencyKey, key)),
    )
    .limit(1)

  return rows[0] ?? null
}

/** Postgres unique-violation. Detected by SQLSTATE, never by matching the message text, which is
 *  localized and changes between versions. */
function isUniqueViolation(cause: unknown): boolean {
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'code' in cause &&
    (cause as { code?: unknown }).code === '23505'
  )
}

type VisitUpdate = Partial<typeof visits.$inferInsert>

/**
 * Apply a transition: insert the audit event and update the visit, atomically.
 *
 * `idempotencyKey` is null for office actions, where the unique index permits many null-keyed
 * events per visit — which is correct, because an office user rescheduling twice deliberately
 * means two transitions.
 */
async function applyTransition(input: {
  visitId: string
  fromStatus: VisitStatus
  toStatus: VisitStatus
  actorUserId: string
  idempotencyKey: string | null
  update: VisitUpdate
}): Promise<Result<VisitMutationResult>> {
  try {
    await db.transaction(async (tx) => {
      // Event FIRST. If this violates the idempotency constraint, the update never runs.
      await tx.insert(visitStatusEvents).values({
        visitId: input.visitId,
        fromStatus: input.fromStatus,
        toStatus: input.toStatus,
        actorUserId: input.actorUserId,
        idempotencyKey: input.idempotencyKey,
      })

      // The status guard in the WHERE clause is the second half of the concurrency story: two
      // different requests racing to move the same visit out of `scheduled` means the loser
      // updates zero rows and the domain layer's decision is not silently overwritten.
      const updated = await tx
        .update(visits)
        .set({ ...input.update, updatedAt: new Date() })
        .where(
          and(
            eq(visits.id, input.visitId),
            eq(visits.status, input.fromStatus),
            isNull(visits.deletedAt),
          ),
        )
        .returning({ id: visits.id })

      if (updated.length === 0) {
        // Rolls back the event insert too. Thrown rather than returned because the enclosing
        // transaction callback has no other way to abort.
        throw new ConcurrentTransitionError()
      }
    })
  } catch (cause) {
    if (isUniqueViolation(cause)) {
      // A replay. Report the state as it now stands.
      const current = await loadVisitState(input.visitId)
      return ok({
        visitId: input.visitId,
        status: current?.status ?? input.toStatus,
        wasAlreadyApplied: true,
      })
    }

    if (cause instanceof ConcurrentTransitionError) {
      return err({
        code: 'VISIT_CHANGED_CONCURRENTLY',
        message: 'Someone else updated this visit. Reload and try again.',
      })
    }

    // Anything else is an unexpected failure — a dead connection, a check constraint we failed
    // to mirror in the domain layer. NOT wrapped in a friendly Result: it throws, is logged with
    // full detail server-side, and reaches an error.tsx boundary (ADR-0003 §2). Swallowing it
    // here would hide the bug behind "something went wrong".
    throw cause
  }

  return ok({ visitId: input.visitId, status: input.toStatus, wasAlreadyApplied: false })
}

class ConcurrentTransitionError extends Error {
  constructor() {
    super('Visit status changed between the read and the write.')
    this.name = 'ConcurrentTransitionError'
  }
}

/** Refresh the two screens a visit change is visible on. `revalidatePath`, not `revalidateTag`:
 *  these are uncached dynamic reads, and Next 16's revalidateTag now requires a cacheLife
 *  profile that would be meaningless here (node_modules/next/dist/docs — version-16 §revalidateTag). */
function revalidateVisitSurfaces(propertyId: string): void {
  revalidatePath(`/properties/${propertyId}`)
  // '/today', not '/field' or '/route' — neither of those paths exists, so the field screen
  // a crew member is looking at was never revalidated and they saw stale data after
  // completing a stop.
  revalidatePath('/today')
}

// ---------------------------------------------------------------------------
// Crew-facing field mutations
// ---------------------------------------------------------------------------

export async function startVisit(input: unknown): Promise<Result<VisitMutationResult>> {
  const auth = await requirePermission('visit:write:field_progress')
  if (!auth.ok) return auth

  const parsed = startVisitSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const { visitId, idempotencyKey, arrivalAt } = parsed.data

  const applied = await findAppliedEvent(visitId, idempotencyKey)
  if (applied) return ok({ visitId, status: applied.toStatus, wasAlreadyApplied: true })

  const visit = await loadVisitState(visitId)
  if (!visit) return err(VISIT_NOT_FOUND)

  const rowAuth = authorizeVisitRow(auth.data, visit, parsed.data.workDate)
  if (!rowAuth.ok) return rowAuth

  // The domain layer decides. This action does not know which transitions are legal.
  const transition = transitionVisitStatus(visit.status, { to: 'in_progress' })
  if (!transition.ok) return err(transition.error)

  const result = await applyTransition({
    visitId,
    fromStatus: visit.status,
    toStatus: 'in_progress',
    actorUserId: auth.data.session.userId,
    idempotencyKey,
    update: {
      status: 'in_progress',
      arrivalAt,
      // Required by the visits_arrival_source_present check: a timestamp without its source
      // cannot be audited once geofencing writes to these same columns.
      arrivalSource: 'manual',
    },
  })

  if (result.ok) revalidateVisitSurfaces(visit.propertyId)
  return result
}

export async function completeVisit(input: unknown): Promise<Result<VisitMutationResult>> {
  const auth = await requirePermission('visit:write:field_progress')
  if (!auth.ok) return auth

  const parsed = completeVisitSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  const applied = await findAppliedEvent(data.visitId, data.idempotencyKey)
  if (applied) {
    return ok({ visitId: data.visitId, status: applied.toStatus, wasAlreadyApplied: true })
  }

  const visit = await loadVisitState(data.visitId)
  if (!visit) return err(VISIT_NOT_FOUND)

  const rowAuth = authorizeVisitRow(auth.data, visit, parsed.data.workDate)
  if (!rowAuth.ok) return rowAuth

  // Money on a visit is a job-costing write, which is a SEPARATE permission from field progress.
  // Rejected rather than silently dropped: a caller who believes they saved revenue and did not
  // is the exact failure ADR-0003 is written against.
  const wantsMoney =
    data.revenueMicros !== null ||
    data.materialsCostMicros !== null ||
    data.materialsBilledMicros !== null
  if (wantsMoney) {
    const costingAuth = await requirePermission('visit:write:job_costing')
    if (!costingAuth.ok) return costingAuth
  }

  // Accumulation is snow-only, enforced by visits_accumulation_snow_only. Checked here so the
  // caller gets a field error instead of a constraint violation.
  if (data.accumulationInches !== null && visit.serviceType !== 'snow') {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Snow accumulation only applies to a snow visit.',
      fields: { accumulationInches: 'This visit is not a snow visit.' },
    })
  }

  const transition = transitionVisitStatus(visit.status, {
    to: 'complete',
    completion: {
      assignedCrew: data.assignedCrew,
      arrivalAt: data.arrivalAt,
      departureAt: data.departureAt,
      // The domain layer checks the arithmetic (positive, finite); the string is what is stored.
      laborHours: Number(data.laborHours),
      crewSize: data.crewSize,
      revenueMicros: data.revenueMicros,
    },
  })
  if (!transition.ok) return err(transition.error)

  const completedAt = new Date()
  const result = await applyTransition({
    visitId: data.visitId,
    fromStatus: visit.status,
    toStatus: 'complete',
    actorUserId: auth.data.session.userId,
    idempotencyKey: data.idempotencyKey,
    update: {
      status: 'complete',
      assignedCrew: data.assignedCrew,
      arrivalAt: data.arrivalAt,
      arrivalSource: 'manual',
      departureAt: data.departureAt,
      departureSource: 'manual',
      // The decimal string, not a float: the column is numeric(6,2) and this is what round-trips.
      laborHours: data.laborHours,
      // The denominator labor_hours is meaningless without (TURF-020). Required at `complete` by
      // visits_complete_requires_costing, and reconciled against the timestamps by
      // visits_labor_hours_reconcile.
      crewSize: data.crewSize,
      whoWasHere: data.whoWasHere,
      equipmentUsed: data.equipmentUsed,
      crewNote: data.crewNote,
      accumulationInches: data.accumulationInches,
      materialsUsed: data.materialsUsed,
      // WHY, when a melting product went down somewhere that refused it (TURF-028 (d)). Its own
      // column rather than appended to `materials_used`, so a long quantity cannot silently truncate
      // the reason away and so the office worklist can query for its ABSENCE.
      //
      // DROPPED WHEN THE PROPERTY DOES NOT REFUSE SALT, and the server is the only party that can make
      // that call. The field control clears the reason whenever the PRESET changes
      // (`materialsAfterPresetTap`), but the conflict depends on the PROPERTY too — and a stale draft
      // in localStorage outlives an office edit that lifted the restriction. Storing the reason then
      // would leave an explanation for a conflict that does not exist, on a row the worklist filters
      // out, so nobody would ever see it. Silently dropped rather than rejected: refusing the
      // completion over it would lose the liability timestamps, which is the whole reason this field is
      // unenforced in the first place.
      noSaltExceptionReason: visit.propertyIsNoSalt ? data.noSaltExceptionReason : null,
      revenueMicros: data.revenueMicros,
      materialsCostMicros: data.materialsCostMicros,
      materialsBilledMicros: data.materialsBilledMicros,
      // Required by visits_complete_requires_costing.
      completedAt,
    },
  })

  if (result.ok) revalidateVisitSurfaces(visit.propertyId)
  return result
}

export async function skipVisit(input: unknown): Promise<Result<VisitMutationResult>> {
  const auth = await requirePermission('visit:write:field_progress')
  if (!auth.ok) return auth

  const parsed = skipVisitSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  const applied = await findAppliedEvent(data.visitId, data.idempotencyKey)
  if (applied) {
    return ok({ visitId: data.visitId, status: applied.toStatus, wasAlreadyApplied: true })
  }

  const visit = await loadVisitState(data.visitId)
  if (!visit) return err(VISIT_NOT_FOUND)

  const rowAuth = authorizeVisitRow(auth.data, visit, parsed.data.workDate)
  if (!rowAuth.ok) return rowAuth

  // The reason requirement and the billability rules live in the domain layer — including that
  // rain is never billable regardless of what the caller asked for.
  const transition = transitionVisitStatus(visit.status, {
    to: 'skipped',
    skip: { reason: data.reason, isBillable: data.isBillable, note: data.note },
  })
  if (!transition.ok) return err(transition.error)

  const result = await applyTransition({
    visitId: data.visitId,
    fromStatus: visit.status,
    toStatus: 'skipped',
    actorUserId: auth.data.session.userId,
    idempotencyKey: data.idempotencyKey,
    update: {
      status: 'skipped',
      // From the transition OUTCOME, not from the input: the domain layer forces isBillable to
      // false for rain, below-trigger snow, equipment failure and unsafe conditions, and taking
      // the raw input here would bypass that.
      skipReason: transition.data.skipReason,
      skipNote: transition.data.skipNote,
      isBillable: transition.data.isBillable,
    },
  })

  if (result.ok) revalidateVisitSurfaces(visit.propertyId)
  return result
}

/**
 * Correct arrival/departure timestamps on an ALREADY-COMPLETE visit (TURF-059).
 *
 * NOT A STATUS TRANSITION. `completeVisit` is a transition, and `LEGAL_TRANSITIONS.complete = []`
 * with `isTerminalStatus` rejecting first (src/domain/visits/status.ts:48-51), so correcting a
 * completed visit is currently unexpressible through that path. Weakening the terminal-state guard
 * for every caller would let a stale offline tablet re-close a visit and overwrite job-costing
 * numbers — the guard is load-bearing for offline correctness (TURF-059).
 *
 * THE CONTRACT REQUIRES TIMESTAMPS + LABOR HOURS + CREW SIZE TOGETHER. Timestamps alone are
 * rejected before reaching this action. The reason: `labor_hours` was validated against the OLD
 * span. Narrowing a span flips a passing row into a `visits_labor_hours_reconcile` violation —
 * an opaque 500 for a crew at end of day — while WIDENING it throws nothing and silently leaves
 * a labor figure that no longer reconciles with its own timestamps. That is exactly the
 * unauditable number TURF-020 existed to eliminate, reintroduced through the door built to fix it.
 *
 * AUDIT: `visit_status_events` cannot hold this (its `no_self_transition` CHECK forbids
 * complete→complete). Accept `updated_at` only for phase 1, and say so. Snow timestamps are
 * liability evidence, so if "what did this say before" is ever asked, that is the moment to build
 * a corrections table — and it cannot be reconstructed retroactively. A note here is enough.
 */
export async function correctVisitTimestamps(
  input: unknown,
): Promise<Result<VisitMutationResult>> {
  const auth = await requirePermission('visit:write:field_progress')
  if (!auth.ok) return auth

  const parsed = correctVisitTimestampsSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  // Idempotency: same mechanism as the field mutations, same key namespace. A correction that
  // has already been applied returns the current state with wasAlreadyApplied: true.
  const applied = await findAppliedEvent(data.visitId, data.idempotencyKey)
  if (applied) {
    return ok({ visitId: data.visitId, status: applied.toStatus, wasAlreadyApplied: true })
  }

  const visit = await loadVisitState(data.visitId)
  if (!visit) return err(VISIT_NOT_FOUND)

  const rowAuth = authorizeVisitRow(auth.data, visit, parsed.data.workDate)
  if (!rowAuth.ok) return rowAuth

  // ONLY ON A COMPLETE VISIT — that is the point. A scheduled visit has no timestamps to correct.
  if (visit.status !== 'complete') {
    return err({
      code: 'VISIT_NOT_COMPLETE',
      message: 'That visit is not complete yet. Timestamps can only be corrected after completion.',
    })
  }

  // REFUSE AN INVOICED VISIT — it is a billed record and correcting its job-costing data is an
  // invoice integrity risk. The office can still make manual adjustments if needed, but not from
  // a crew screen at 2:30pm.
  if (visit.invoiceId !== null) {
    return err({
      code: 'VISIT_ALREADY_INVOICED',
      message:
        'That visit is already on an invoice. Timestamp corrections after billing must be handled by the office.',
    })
  }

  // RE-VALIDATE THE SPAN, HOURS AND CREW SIZE TOGETHER (TURF-020). This is the trap the schema
  // comment names: correcting timestamps without re-validating labor hours would either silently
  // produce a row that no longer reconciles or produce an opaque 500. Calling validateVisitSpan
  // here is what makes it a fixable field error instead.
  const spanResult = validateVisitSpan({
    arrivalAt: data.arrivalAt,
    departureAt: data.departureAt,
    laborHours: Number(data.laborHours),
    crewSize: data.crewSize,
  })
  if (!spanResult.ok) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: spanResult.error.fields,
    })
  }

  // NOT A TRANSITION — this is a direct update. No status event is inserted, because
  // `visit_status_events.no_self_transition` forbids complete→complete. The ticket explicitly
  // accepts `updated_at` as the only audit for now, with a note that snow timestamps are
  // liability evidence and a corrections table is the thing to build if "what did this say
  // before" is ever asked.
  await db
    .update(visits)
    .set({
      arrivalAt: data.arrivalAt,
      arrivalSource: 'manual',
      departureAt: data.departureAt,
      departureSource: 'manual',
      laborHours: data.laborHours,
      crewSize: data.crewSize,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(visits.id, data.visitId),
        eq(visits.status, 'complete'),
        isNull(visits.deletedAt),
        isNull(visits.invoiceId),
      ),
    )

  revalidateVisitSurfaces(visit.propertyId)
  return ok({ visitId: data.visitId, status: 'complete', wasAlreadyApplied: false })
}

// ---------------------------------------------------------------------------
// Office scheduling mutations
// ---------------------------------------------------------------------------

export async function cancelVisit(input: unknown): Promise<Result<VisitMutationResult>> {
  const auth = await requirePermission('visit:write:schedule')
  if (!auth.ok) return auth

  const parsed = cancelVisitSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  const visit = await loadVisitState(data.visitId)
  if (!visit) return err(VISIT_NOT_FOUND)

  const rowAuth = authorizeVisitRow(auth.data, visit)
  if (!rowAuth.ok) return rowAuth

  const transition = transitionVisitStatus(visit.status, {
    to: 'canceled',
    cancel: {
      reason: data.reason,
      // The actor comes from the SESSION, never from the input. A client-supplied
      // canceledByUserId would let anyone forge the audit trail.
      canceledByUserId: auth.data.session.userId,
      note: data.note,
    },
  })
  if (!transition.ok) return err(transition.error)

  const result = await applyTransition({
    visitId: data.visitId,
    fromStatus: visit.status,
    toStatus: 'canceled',
    actorUserId: auth.data.session.userId,
    idempotencyKey: null,
    update: {
      status: 'canceled',
      cancelReason: transition.data.cancelReason,
      cancelNote: transition.data.cancelNote,
      canceledByUserId: transition.data.canceledByUserId,
      // Required by visits_canceled_requires_reason.
      canceledAt: new Date(),
    },
  })

  if (result.ok) revalidateVisitSurfaces(visit.propertyId)
  return result
}

/**
 * Reschedule = skip the original AND create its replacement, atomically, with the original
 * pointing at the replacement.
 *
 * The original is NOT edited to a new date. A rained-out Aug 5 visit that silently becomes an
 * Aug 8 visit erases the fact that a rain delay happened, and "how many mows did rain cost us in
 * July" becomes unanswerable (src/domain/visits/status.ts — terminal means immutable).
 */
export async function rescheduleVisit(input: unknown): Promise<Result<RescheduledVisit>> {
  const auth = await requirePermission('visit:write:schedule')
  if (!auth.ok) return auth

  const parsed = rescheduleVisitSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  const visit = await loadVisitState(data.visitId)
  if (!visit) return err(VISIT_NOT_FOUND)

  const rowAuth = authorizeVisitRow(auth.data, visit)
  if (!rowAuth.ok) return rowAuth

  if (data.scheduledDate === visit.scheduledDate) {
    return err({
      code: 'VISIT_RESCHEDULE_SAME_DATE',
      message: 'That is the date this visit is already scheduled for.',
      fields: { scheduledDate: 'Choose a different date.' },
    })
  }

  const transition = transitionVisitStatus(visit.status, {
    to: 'skipped',
    skip: { reason: data.reason, isBillable: data.isBillable, note: data.note },
  })
  if (!transition.ok) return err(transition.error)

  // THE REPLACEMENT'S CREW, as a pair. Reassignment is optional, so the fallback is the ORIGINAL'S
  // pair — copied together, because copying the label alone would trip
  // `visits_crew_id_and_label_together` exactly as the create path did. Both may legitimately be
  // null: rescheduling an unassigned visit leaves it unassigned rather than inventing a crew.
  let replacementCrew: { crewId: string | null; assignedCrew: string | null } = {
    crewId: visit.crewId,
    assignedCrew: visit.assignedCrew,
  }
  if (data.crewId !== null) {
    const crew = await resolveCrew(data.crewId)
    if (!crew.ok) return crew
    replacementCrew = crew.data
  }

  const actorUserId = auth.data.session.userId

  try {
    const replacementId = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(visits)
        .values({
          propertyId: visit.propertyId,
          divisionId: visit.divisionId,
          serviceType: visit.serviceType,
          scheduledDate: data.scheduledDate,
          status: 'scheduled',
          // The replacement inherits the original's crew unless the office reassigned it.
          crewId: replacementCrew.crewId,
          assignedCrew: replacementCrew.assignedCrew,
        })
        .returning({ id: visits.id })

      const replacement = inserted[0]
      if (replacement === undefined) throw new ConcurrentTransitionError()

      // The replacement's own creation event. from_status null: there is no prior state to move
      // out of, which the schema documents on visit_status_events.fromStatus.
      await tx.insert(visitStatusEvents).values({
        visitId: replacement.id,
        fromStatus: null,
        toStatus: 'scheduled',
        actorUserId,
        idempotencyKey: null,
      })

      await tx.insert(visitStatusEvents).values({
        visitId: visit.id,
        fromStatus: visit.status,
        toStatus: 'skipped',
        actorUserId,
        idempotencyKey: null,
      })

      const updated = await tx
        .update(visits)
        .set({
          status: 'skipped',
          skipReason: transition.data.skipReason,
          skipNote: transition.data.skipNote,
          isBillable: transition.data.isBillable,
          rescheduledToVisitId: replacement.id,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(visits.id, visit.id),
            eq(visits.status, visit.status),
            isNull(visits.deletedAt),
          ),
        )
        .returning({ id: visits.id })

      if (updated.length === 0) throw new ConcurrentTransitionError()
      return replacement.id
    })

    revalidateVisitSurfaces(visit.propertyId)
    return ok({
      originalVisitId: visit.id,
      replacementVisitId: replacementId,
      scheduledDate: data.scheduledDate,
    })
  } catch (cause) {
    if (cause instanceof ConcurrentTransitionError) {
      return err({
        code: 'VISIT_CHANGED_CONCURRENTLY',
        message: 'Someone else updated this visit. Reload and try again.',
      })
    }
    throw cause
  }
}

/**
 * Create a one-off job (TURF-008). Recurring agreements will generate visits automatically in a
 * later slice; `agreement_id` stays null here, which is also permanently correct for one-offs.
 *
 * Called by `submitCreateVisitForm` below, from /properties/[id]/visits/new (TURF-008). It was
 * reachable from nowhere until then, and the round trip is what found the `crew_id` defect above:
 * the unit tests covered the guard, the validation and the transition against a fake db, and every
 * real insert this action attempted would have been rejected by a check constraint.
 */
export async function createVisit(input: unknown): Promise<Result<CreatedVisit>> {
  const auth = await requirePermission('visit:write:schedule')
  if (!auth.ok) return auth

  const parsed = createVisitSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  // THE TOTAL-VISIT CEILING (TURF-051). Checked in the create path because it is the only action that
  // grows the count — a reschedule moves a visit, a cancel keeps the row, and a recurring agreement
  // generates visits through this same function.
  //
  // SOFT-DELETED ROWS ARE COUNTED **IN**, and the earlier version of this comment was wrong in a way
  // worth recording. It said "a deleted visit's photos cascade with it, so it holds no storage" — but a
  // soft delete sets `deleted_at` and LEAVES the row, so no cascade fires and no object is removed.
  // The identical false premise on the article cap produced a live, scriptable unbounded-upload loop
  // (TURF-051), and it is only harmless here because nothing currently soft-deletes a visit — a
  // coincidence, not a guarantee. Counting every row makes the cap correct the day someone adds one.
  const [visitCount] = await db.select({ total: count() }).from(visits)

  if (Number(visitCount?.total ?? 0) >= MAX_VISITS) {
    return err({
      code: 'VISIT_LIMIT_REACHED',
      message: `The schedule holds its maximum of ${MAX_VISITS.toLocaleString()} visits.`,
    })
  }

  // Revenue at creation is a job-costing write, gated separately from scheduling.
  if (data.revenueMicros !== null) {
    const costingAuth = await requirePermission('visit:write:job_costing')
    if (!costingAuth.ok) return costingAuth
  }

  // The crew id becomes the (id, name) pair the row must store. Resolved BEFORE the insert rather
  // than joined into it, so a retired or deleted crew is a field error the operator can act on
  // instead of a bare FK violation (see `resolveCrew`).
  const crew = await resolveCrew(data.crewId)
  if (!crew.ok) return crew

  // A new visit starts `scheduled` by definition, so there is no transition to evaluate — the
  // domain layer's rules govern movement OUT of a state, and this is the entry point. The
  // property and division FKs are validated by the database rather than by a pre-read: a
  // check-then-insert would race a concurrent property deletion anyway.
  try {
    const created = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(visits)
        .values({
          propertyId: data.propertyId,
          divisionId: data.divisionId,
          serviceType: data.serviceType,
          scheduledDate: data.scheduledDate,
          status: 'scheduled',
          // BOTH crew columns, from the resolved pair. Writing only the label — which this action
          // did until TURF-008 — fails the `visits_crew_id_and_label_together` check outright, so
          // every create was rejected by Postgres. Verified against the demo database: an insert
          // with `assigned_crew` alone raises that constraint by name.
          crewId: crew.data.crewId,
          assignedCrew: crew.data.assignedCrew,
          equipmentUsed: data.equipmentUsed,
          revenueMicros: data.revenueMicros,
          crewNote: data.crewNote,
        })
        .returning({ id: visits.id, propertyId: visits.propertyId })

      const row = inserted[0]
      if (row === undefined) throw new ConcurrentTransitionError()

      await tx.insert(visitStatusEvents).values({
        visitId: row.id,
        fromStatus: null,
        toStatus: 'scheduled',
        actorUserId: auth.data.session.userId,
        idempotencyKey: null,
      })

      return row
    })

    revalidateVisitSurfaces(created.propertyId)
    return ok({
      visitId: created.id,
      propertyId: created.propertyId,
      scheduledDate: data.scheduledDate,
      status: 'scheduled',
    })
  } catch (cause) {
    // A foreign-key violation means the property or division does not exist — an expected
    // outcome of a stale form, so it becomes a field error rather than an error boundary.
    if (isForeignKeyViolation(cause)) {
      return err({
        code: 'VISIT_INVALID_REFERENCE',
        message: 'That property or division no longer exists. Reload and try again.',
      })
    }
    if (cause instanceof ConcurrentTransitionError) {
      return err({
        code: 'VISIT_CREATE_FAILED',
        message: 'That job could not be created. Try again.',
      })
    }
    throw cause
  }
}

function isForeignKeyViolation(cause: unknown): boolean {
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'code' in cause &&
    (cause as { code?: unknown }).code === '23503'
  )
}

// Re-exported so a caller building a form has the reason lists without importing the domain
// module directly — the values are identical, and the domain module is the source of truth.
export type { CancelReason, SkipReason }

// ---------------------------------------------------------------------------
// Form adapters — what `useActionState` binds to
// ---------------------------------------------------------------------------
//
// The actions above take `unknown` and return `Result<T>`, which is the contract a future mobile
// client or route handler wants. A `<form action={...}>` needs a different shape: (previousState,
// FormData) => nextState. These three are that adapter and NOTHING else — they read named fields,
// delegate, and on success redirect. No authorization and no validation lives here, because a
// caller can invoke the underlying action directly and a check in the adapter would be a check the
// real boundary does not have.
//
// FormData values arrive as `string | File | null`. They are passed through UNCOERCED apart from the
// two places a form genuinely cannot express the wire type (the billability tri-state below): the
// Zod schemas already reject the wrong shape with a field error, and pre-coercing here would be a
// second, weaker parser in front of the real one.

export type VisitFormState = {
  result?: Result<unknown>
  /**
   * THE VALUES THE OPERATOR SUBMITTED, echoed back so a rejected attempt does not clear the form.
   *
   * Found by the e2e rather than by reading: `useActionState` re-renders the form with the new state,
   * and an uncontrolled input whose `defaultValue` is '' comes back EMPTY. So a reschedule rejected
   * for a missing billability answer — which is not an edge case but the guaranteed outcome for
   * `customer_request` and `gate_locked_no_access` — threw away the date and the reason the operator
   * had just chosen, and asked them to do it again with no explanation of why the boxes emptied.
   *
   * Strings, exactly as they arrived. This is form state being restored, not input being trusted: it
   * is re-parsed on the next submit like any other POST.
   */
  values?: Record<string, string>
}

/** FormData's string entries, for echoing back into the form. `File` values are dropped — none of
 *  these forms has a file input, and a File is not a form value a text input can be rehydrated with. */
function stringValues(formData: FormData): Record<string, string> {
  const values: Record<string, string> = {}
  for (const [key, value] of formData.entries()) {
    if (typeof value === 'string') values[key] = value
  }
  return values
}

const EMPTY_FORM_STATE: VisitFormState = {}

/**
 * THE BILLABILITY TRI-STATE, and it is the one field that needs its own decoder.
 *
 * `customer_request` and `gate_locked_no_access` are billable or not depending on whose fault the
 * skip was, and the domain layer REFUSES to default it (resolveSkip): defaulting to billable
 * charges a customer for our own scheduling mistake, and defaulting to not-billable forgives real
 * money on a same-day cancellation. Both are silent.
 *
 * So there are three answers a form must be able to send — yes, no, and NOT ANSWERED — and an HTML
 * checkbox has two. An unchecked checkbox is simply absent from FormData, indistinguishable from a
 * field the operator never reached. Radios with no default give the third state honestly: absent
 * means unanswered, and `undefined` is what makes the domain layer reject rather than assume.
 */
function decodeBillable(raw: FormDataEntryValue | null): boolean | undefined {
  if (raw === 'billable') return true
  if (raw === 'not_billable') return false
  // Anything else — absent, or a value we do not recognise — is "no answer given". The domain layer
  // turns that into a readable error for the reasons that need one, and ignores it for the reasons
  // where billability is not the caller's choice.
  return undefined
}

/** Create a one-off job, then land on the property record so the new visit is visible in the
 *  activity thread it just joined (TURF-008 acceptance criteria). */
export async function submitCreateVisitForm(
  _previous: VisitFormState,
  formData: FormData,
): Promise<VisitFormState> {
  const propertyId = formData.get('propertyId')

  const result = await createVisit({
    propertyId,
    divisionId: formData.get('divisionId'),
    serviceType: formData.get('serviceType'),
    scheduledDate: formData.get('scheduledDate'),
    crewId: formData.get('crewId'),
    equipmentUsed: formData.get('equipmentUsed'),
    revenueMicros: formData.get('revenueMicros'),
    crewNote: formData.get('crewNote'),
  })
  if (!result.ok) return { result, values: stringValues(formData) }

  // Outside any try/catch: `redirect` signals by throwing, and catching it would re-render the form
  // after a successful save. The id comes from the RESULT, not from the form field, so a redirect
  // cannot be pointed somewhere by a crafted POST.
  redirect(`/properties/${result.data.propertyId}`)
}

/** Cancel a scheduled visit. Stays on the property record — the operator's next action is usually
 *  to look at what else is booked that day, not to leave. */
export async function submitCancelVisitForm(
  _previous: VisitFormState,
  formData: FormData,
): Promise<VisitFormState> {
  const result = await cancelVisit({
    visitId: formData.get('visitId'),
    reason: formData.get('reason'),
    note: formData.get('note'),
  })
  if (!result.ok) return { result, values: stringValues(formData) }

  // No redirect: `cancelVisit` already revalidated /properties/[id], so the thread this form sits
  // in re-renders with the visit showing as canceled. Returning the ok Result lets the form close
  // itself and confirm, rather than a navigation that loses the operator's scroll position in a
  // long thread.
  return { result }
}

/** Move a rained-out visit to a new date. Creates a REPLACEMENT and skips the original — see
 *  `rescheduleVisit`. */
export async function submitRescheduleVisitForm(
  _previous: VisitFormState,
  formData: FormData,
): Promise<VisitFormState> {
  const result = await rescheduleVisit({
    visitId: formData.get('visitId'),
    scheduledDate: formData.get('scheduledDate'),
    reason: formData.get('reason'),
    isBillable: decodeBillable(formData.get('isBillable')),
    note: formData.get('note'),
    crewId: formData.get('crewId'),
  })
  if (!result.ok) return { result, values: stringValues(formData) }

  return { result }
}

// ---------------------------------------------------------------------------
// Cross-crew help — office-only (TURF-045)
// ---------------------------------------------------------------------------

/**
 * Record that another crew helped on this visit.
 *
 * THE DEFECT THIS CLOSES IS LIVE AND MEASURABLE. `/board` sums `visits.labor_hours` grouped by the
 * VISIT's crew (`getLaborHoursByCrew` in src/db/queries/day-board.ts), so hours worked by an
 * assisting crew are credited to nobody at all. On the seeded route for 2026-08-23 the board reads
 * Crew A 4.07 hours while Crew A also worked 1.25 assist hours on Crew B's stop — their day
 * understated by 23%, and because the hours inflate no one, the error cancels out of every total and
 * is invisible unless you go looking for it.
 *
 * CLAUDE.md names this as one of two standing rules under "Job costing is the spine": cross-crew
 * help is recorded per VISIT, not per property. The table has always been able to express it. Until
 * now nothing could write one.
 *
 * `visit:write:job_costing`, not `visit:write:schedule`. This is a costing number and it is
 * office-only — per-worker profitability is never crew-visible (CLAUDE.md), and the permission is
 * the thing that keeps it that way rather than the UI happening not to render a form.
 *
 * IDEMPOTENT BY THE UNIQUE INDEX, deliberately upserting rather than refusing a duplicate.
 * `visit_crew_assists_visit_crew_unique` allows one row per crew per visit — a second row would
 * double-count that crew's hours in every profitability figure. An operator correcting "actually it
 * was 2 hours, not 1.25" is the expected second submission, so the second write UPDATES. Refusing it
 * would mean removing the row and re-adding it to fix a typo.
 */
export async function recordVisitAssist(input: unknown): Promise<Result<{ visitId: string }>> {
  const auth = await requirePermission('visit:write:job_costing')
  if (!auth.ok) return auth

  const parsed = recordVisitAssistSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  const visit = await loadVisitState(data.visitId)
  if (!visit) return err(VISIT_NOT_FOUND)

  const rowAuth = authorizeVisitRow(auth.data, visit)
  if (!rowAuth.ok) return rowAuth

  // ONLY ON A COMPLETED VISIT. An assist is a record of work that happened, and on a scheduled stop
  // there is nothing yet to have helped with. It is also the ordering the costing needs: the visit's
  // own `labor_hours` is written at completion, so an assist recorded first would sit against a row
  // whose denominator does not exist yet — and the office would be entering a number they cannot
  // check against anything.
  if (visit.status !== 'complete') {
    return err({
      code: 'VISIT_NOT_COMPLETE',
      message: 'Record the help once this visit is completed — there are no hours to add to yet.',
    })
  }

  // THE HELPING CREW MAY NOT BE THE CREW THAT WAS ALREADY ON IT. That row would mean "Crew B helped
  // Crew B", and because `getLaborHoursByCrew` and the assist sum are separate statements, it would
  // add the same crew's hours to their own total twice. The unique index cannot catch this — it is
  // about (visit, crew) pairs, and this pair is legal as far as the index is concerned.
  if (visit.crewId !== null && visit.crewId === data.crewId) {
    return err({
      code: 'CREW_ALREADY_ON_VISIT',
      message: 'That crew was already booked on this visit. Choose the crew that came to help.',
      fields: { crewId: 'Pick a different crew.' },
    })
  }

  // Resolves the id to the (id, name) PAIR the composite FK requires, and refuses a retired crew
  // with a field error rather than letting a stale form fail on a constraint. Both columns or
  // neither — see `resolveCrew`.
  const crew = await resolveCrew(data.crewId)
  if (!crew.ok) return crew

  await db
    .insert(visitCrewAssists)
    .values({
      visitId: data.visitId,
      crewId: crew.data.crewId,
      assistingCrew: crew.data.assignedCrew,
      laborHours: data.laborHours,
      assistingCrewSize: data.assistingCrewSize,
    })
    .onConflictDoUpdate({
      target: [visitCrewAssists.visitId, visitCrewAssists.crewId],
      set: {
        laborHours: data.laborHours,
        // Set even when null: an operator correcting "3 people" to "we don't actually know" must be
        // able to clear it, and `visit_crew_assists_size_needs_hours` permits hours without a
        // headcount by design. Omitting it from the update set would make the field write-once.
        assistingCrewSize: data.assistingCrewSize,
      },
    })

  revalidateVisitSurfaces(visit.propertyId)
  // The board is where the misattributed hours show, so it has to be revalidated too — the property
  // record is not the only surface this changes.
  revalidatePath('/board')
  return ok({ visitId: data.visitId })
}

/**
 * Remove an assist that was recorded in error.
 *
 * A HARD DELETE, and it is the right call for this row specifically — unlike a visit or a photo,
 * which are soft-deleted because they are liability records. An assist is a costing annotation the
 * office added and can be wrong about; there is no external claim it evidences, and a soft-deleted
 * assist would need every costing query to remember to filter it. The row is also trivially
 * re-creatable from the same form.
 */
export async function removeVisitAssist(input: unknown): Promise<Result<{ visitId: string }>> {
  const auth = await requirePermission('visit:write:job_costing')
  if (!auth.ok) return auth

  const parsed = removeVisitAssistSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  const visit = await loadVisitState(data.visitId)
  if (!visit) return err(VISIT_NOT_FOUND)

  const rowAuth = authorizeVisitRow(auth.data, visit)
  if (!rowAuth.ok) return rowAuth

  await db
    .delete(visitCrewAssists)
    .where(
      and(eq(visitCrewAssists.visitId, data.visitId), eq(visitCrewAssists.crewId, data.crewId)),
    )

  revalidateVisitSurfaces(visit.propertyId)
  revalidatePath('/board')
  return ok({ visitId: data.visitId })
}

/** Form wrapper for the inline assist control on the property record. */
export async function submitRecordVisitAssistForm(
  _previous: VisitFormState,
  formData: FormData,
): Promise<VisitFormState> {
  const result = await recordVisitAssist({
    visitId: formData.get('visitId'),
    crewId: formData.get('crewId'),
    laborHours: formData.get('laborHours'),
    assistingCrewSize: formData.get('assistingCrewSize'),
  })
  if (!result.ok) return { result, values: stringValues(formData) }

  return { result }
}

/** Form wrapper for the per-row remove button. */
export async function submitRemoveVisitAssistForm(
  _previous: VisitFormState,
  formData: FormData,
): Promise<VisitFormState> {
  const result = await removeVisitAssist({
    visitId: formData.get('visitId'),
    crewId: formData.get('crewId'),
  })
  if (!result.ok) return { result, values: stringValues(formData) }

  return { result }
}

// ---------------------------------------------------------------------------
// Route sequencing (TURF-068)
// ---------------------------------------------------------------------------

/**
 * The gap between consecutive stops in a re-sequenced day.
 *
 * TEN, so a stop can be inserted between two others without renumbering everything after it —
 * ADR-0009:60-62 names gap-based ordering as the thing worth doing "if reordering becomes
 * frequent", and building a reorder UI is what makes it frequent.
 *
 * `display_sequence` IS NOT A POSITION. The dense 1-based number the crew reads ("stop 3 of 7") is
 * derived after the ORDER BY by `getRouteForDate`; this is a sparse sort key. Conflating them
 * reintroduces the renumber-everything problem the gaps exist to avoid.
 */
const SEQUENCE_GAP = 10

/**
 * PUT ONE CREW'S STOPS FOR TODAY IN A GIVEN ORDER.
 *
 * THE FULL ORDERED LIST IS THE INPUT, not a single move — see `reorderRouteSchema` for the three
 * reasons, of which idempotency is the one that matters most on a board that gets double-tapped.
 *
 * TODAY ONLY, and this is a real restriction rather than a guard against nothing. A past day is
 * partly a financial and liability record: the crew already drove it, `arrival_at` and
 * `departure_at` are evidence of when, and reordering it afterwards is revisionist history that no
 * legitimate dispatch decision needs. A FUTURE day is refused for a different reason — the standing
 * route order is the right answer until the day arrives, and letting the office pre-sequence
 * tomorrow invites a per-day order nobody revisits when tomorrow actually looks different.
 *
 * EVERY NAMED VISIT MUST BE ON THAT CREW'S DAY, verified against the database rather than trusted
 * from the payload. This is the row authorization: without it the `crewId` field would be a label,
 * and a caller could hand a well-formed request that reorders one crew's day by naming another's
 * visits. It is also what makes a STALE CLIENT fail loudly — if a stop was rescheduled away between
 * the render and the click, its id is no longer on the day and the whole call is rejected rather
 * than half-applied.
 */
export async function reorderRoute(
  input: unknown,
): Promise<Result<{ crewId: string; reordered: number }>> {
  // `visit:write:schedule` — the same permission that creates and reschedules a visit, because this
  // is the same kind of decision: dispatch deciding what happens when. Crew does not hold it, which
  // is deliberate beyond access control (the crew reads the route; it does not set it).
  const auth = await requirePermission('visit:write:schedule')
  if (!auth.ok) return auth

  const parsed = reorderRouteSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  // BUSINESS-LOCAL TODAY, not the server's UTC date and not a date the caller supplies as truth.
  // The office sequences the evening route at 9pm local, which is already tomorrow in UTC — a UTC
  // comparison would reject the most ordinary use of this action for four hours every night
  // (src/lib/datetime.ts).
  const today = businessLocalDate()
  if (data.scheduledDate !== today) {
    return err({
      code: 'VISIT_REORDER_NOT_TODAY',
      message:
        data.scheduledDate < today
          ? 'That day is already done. Its order is part of the record now.'
          : 'Only today can be re-sequenced. Tomorrow follows the standing route order until it arrives.',
      fields: { scheduledDate: 'Choose today.' },
    })
  }

  // THE DAY AS THE DATABASE HAS IT. Canceled and soft-deleted rows are excluded because they are not
  // stops — a canceled visit still occupies a row but nobody drives to it, and including it would
  // let a client's list disagree with the day for a reason the operator cannot see on screen.
  const dayStops = await db
    .select({ id: visits.id, propertyId: visits.propertyId })
    .from(visits)
    .where(
      and(
        eq(visits.scheduledDate, today),
        eq(visits.crewId, data.crewId),
        isNull(visits.deletedAt),
        ne(visits.status, 'canceled'),
      ),
    )

  const dayStopIds = new Set(dayStops.map((stop) => stop.id))
  const unknown = data.visitIds.filter((id) => !dayStopIds.has(id))
  if (unknown.length > 0) {
    // ONE MESSAGE FOR BOTH CAUSES — a visit that belongs to another crew, and a visit that is no
    // longer on the day at all. Deliberately not distinguished: telling an unauthorized caller
    // "that visit exists but belongs to Crew B" confirms the id, and the operator's remedy is the
    // same either way (reload and look at the real day).
    return err({
      code: 'VISIT_REORDER_STALE',
      message: 'This day changed while you were looking at it. Reload and try again.',
      fields: { visitIds: 'Reload the board.' },
    })
  }

  // EVERY STOP ON THE DAY MUST BE ACCOUNTED FOR. A partial list is refused rather than applied to
  // the named subset, because a stop left null falls back to the standing route order and would
  // sort BELOW every sequenced stop — so re-sequencing three of seven stops silently pushes the
  // other four to the end of the day. The operator sees a reorder; the crew gets a different route.
  if (data.visitIds.length !== dayStops.length) {
    return err({
      code: 'VISIT_REORDER_INCOMPLETE',
      message: 'This day changed while you were looking at it. Reload and try again.',
      fields: { visitIds: 'Reload the board.' },
    })
  }

  // ONE STATEMENT, via a CASE expression. The alternative — an UPDATE per stop in a transaction —
  // is N round trips to renumber a day that is always a handful of rows, and it leaves a window
  // where the day is half-sequenced if the connection drops mid-loop. `MAX_STOPS_PER_REORDER`
  // bounds how large this expression can be built.
  //
  // `::int` ON EACH BRANCH IS REQUIRED, not defensive. Drizzle binds an embedded JS number as a
  // parameter with no declared type, so Postgres infers the whole CASE as `text` and rejects the
  // assignment: `column "display_sequence" is of type integer but expression is of type text`
  // (SQLSTATE 42804). Found by running it — nothing in the type system catches a raw-SQL type
  // mismatch, which is the standing cost of dropping to `sql` and the reason this is a comment
  // rather than a silent cast.
  const cases = data.visitIds.map(
    (id, index) => sql`when ${visits.id} = ${id}::uuid then ${(index + 1) * SEQUENCE_GAP}::int`,
  )

  await db
    .update(visits)
    .set({ displaySequence: sql`case ${sql.join(cases, sql` `)} end` })
    .where(
      and(
        eq(visits.scheduledDate, today),
        eq(visits.crewId, data.crewId),
        isNull(visits.deletedAt),
        ne(visits.status, 'canceled'),
        inArray(visits.id, data.visitIds),
      ),
    )

  // BOTH SURFACES, and the crew screen is the one that matters. `/board` is where the office sees
  // the change it just made; `/today` is where the crew reads the route they will actually drive,
  // and a reorder nobody downstream sees is the whole feature failing quietly. The property record
  // is untouched by route order, so `revalidateVisitSurfaces` is deliberately not used here.
  revalidatePath('/board')
  revalidatePath('/today')

  return ok({ crewId: data.crewId, reordered: data.visitIds.length })
}

/**
 * RECORD WHY A MELTING PRODUCT WENT DOWN, AFTER THE FACT (TURF-028 (d)).
 *
 * THE DEFECT THIS CLOSES, found by `redline` before this shipped. `completeVisit` was the only writer
 * of `no_salt_exception_reason`, and `complete` is TERMINAL (`src/domain/visits/status.ts`), so the
 * reason was writable only in the seconds between tapping the preset and tapping Complete — by the
 * crew, on that device. The office worklist rendered "No reason recorded. Ask Crew B." and the answer
 * to that phone call had nowhere to go. Every unexplained row would have sat on `/board` permanently,
 * which is the exact "unclearable row teaches the office the screen is noise" failure
 * `no-salt-exceptions.ts` argues against in writing.
 *
 * `visit:write:job_costing` RATHER THAN `field_progress` OR `schedule`. This is an office correction to
 * the record of a finished job, which is what that permission names — the same category as revenue and
 * materials cost. `field_progress` would hand it to crew, and a crew filling in why another crew
 * salted somewhere is not a record, it is a guess. `schedule` is about what happens when.
 *
 * NO IDEMPOTENCY KEY AND NO STATUS EVENT, deliberately, and the reasoning is `correctVisitTimestamps`'s:
 * `visit_status_events.no_self_transition` forbids complete→complete, and this write is idempotent by
 * nature — submitting the same sentence twice leaves the same sentence. `updated_at` is the only audit,
 * which is the same accepted limitation recorded for timestamp corrections.
 *
 * IT REFUSES A VISIT THAT IS NOT COMPLETE. A scheduled visit has spread nothing, so there is no
 * application to explain, and accepting one would let a reason be pre-written for work not yet done —
 * which would clear the row off the worklist before the thing it describes had happened.
 */
export async function recordNoSaltReason(
  input: unknown,
): Promise<Result<{ visitId: string }>> {
  const auth = await requirePermission('visit:write:job_costing')
  if (!auth.ok) return auth

  const parsed = recordNoSaltReasonSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields and try again.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }
  const data = parsed.data

  const visit = await loadVisitState(data.visitId)
  if (!visit) return err(VISIT_NOT_FOUND)

  const rowAuth = authorizeVisitRow(auth.data, visit)
  if (!rowAuth.ok) return rowAuth

  if (visit.status !== 'complete') {
    return err({
      code: 'VISIT_NOT_COMPLETE',
      message: 'That visit is not finished yet, so there is nothing applied to explain.',
    })
  }

  await db
    .update(visits)
    .set({ noSaltExceptionReason: data.reason, updatedAt: new Date() })
    .where(
      and(eq(visits.id, data.visitId), eq(visits.status, 'complete'), isNull(visits.deletedAt)),
    )

  // '/board' is where the worklist lives and the row must leave the unexplained group the moment this
  // returns; the property record carries the visit's history, so both.
  revalidatePath('/board')
  revalidateVisitSurfaces(visit.propertyId)

  return ok({ visitId: data.visitId })
}

/**
 * Form wrapper for the board's no-salt reason field.
 *
 * A NATIVE FORM POST, so it works with JavaScript off — the whole worklist is otherwise a Server
 * Component, and this keeps the one interactive thing on it degradable (ADR-0002).
 */
export async function submitNoSaltReasonForm(
  _previous: VisitFormState,
  formData: FormData,
): Promise<VisitFormState> {
  const result = await recordNoSaltReason({
    visitId: formData.get('visitId'),
    reason: formData.get('reason'),
  })
  if (!result.ok) return { result, values: stringValues(formData) }

  return { result }
}

/**
 * Form wrapper for the board's per-row reorder buttons.
 *
 * `visitIds` ARRIVES AS ONE COMMA-SEPARATED HIDDEN FIELD, not as repeated `visitIds` entries.
 * `formData.getAll` would work for the repeated form, but a single field means one hidden input per
 * button rather than N, on a board that renders two buttons per row across every crew — and the
 * server splits and re-parses it through `reorderRouteSchema` either way, so nothing is trusted
 * that would not have been.
 *
 * A BLANK FIELD MUST NOT BECOME `['']`. `''.split(',')` yields one empty string, which would reach
 * the schema as a single malformed uuid and be reported as an invalid VISIT id — a confusing message
 * for what is really a missing field. Filtered so the schema's own `min(2)` reports it instead.
 */
export async function submitReorderRouteForm(
  _previous: VisitFormState,
  formData: FormData,
): Promise<VisitFormState> {
  const raw = formData.get('visitIds')
  const result = await reorderRoute({
    scheduledDate: formData.get('scheduledDate'),
    crewId: formData.get('crewId'),
    visitIds:
      typeof raw === 'string'
        ? raw
            .split(',')
            .map((id) => id.trim())
            .filter((id) => id.length > 0)
        : [],
  })
  if (!result.ok) return { result, values: stringValues(formData) }

  return { result }
}
