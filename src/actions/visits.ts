'use server'

import { revalidatePath } from 'next/cache'
import { and, eq, isNull } from 'drizzle-orm'

import { requirePermission } from '@/auth/guard'
import { db } from '@/db/client'
import { visitStatusEvents, visits } from '@/db/schema/visits'
import {
  type CancelReason,
  type SkipReason,
  type VisitStatus,
  transitionVisitStatus,
} from '@/domain/visits/status'
import type { Authorized } from '@/lib/auth'
import { err, ok, type Result } from '@/lib/result'
import {
  cancelVisitSchema,
  completeVisitSchema,
  createVisitSchema,
  fieldErrorsFrom,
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
  assignedCrew: string | null
  arrivalAt: Date | null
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
      assignedCrew: visits.assignedCrew,
      arrivalAt: visits.arrivalAt,
    })
    .from(visits)
    .where(and(eq(visits.id, visitId), isNull(visits.deletedAt)))
    .limit(1)

  return rows[0] ?? null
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
      equipmentUsed: data.equipmentUsed,
      crewNote: data.crewNote,
      accumulationInches: data.accumulationInches,
      materialsUsed: data.materialsUsed,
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
          assignedCrew: data.assignedCrew ?? visit.assignedCrew,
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
 * NO CALLER YET (TURF-023). There is no visit-creation route, so this Action is reachable only by
 * its generated endpoint — which means the one thing that would actually exercise it, a form
 * posting real input, has never run. Its unit tests cover the guard, the validation and the
 * transition; they do not prove the round trip. Treat it as unproven until TURF-008 ships a route.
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

  // Revenue at creation is a job-costing write, gated separately from scheduling.
  if (data.revenueMicros !== null) {
    const costingAuth = await requirePermission('visit:write:job_costing')
    if (!costingAuth.ok) return costingAuth
  }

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
          assignedCrew: data.assignedCrew,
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
