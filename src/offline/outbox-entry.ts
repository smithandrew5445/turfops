// THE OUTBOX'S PURE CORE (TURF-013).
//
// Everything in this file is data and total functions: no IndexedDB, no network, no clock of its
// own. The state machine that decides "retry, drop, or block" is the part that must be provable by
// test, so it is separated from the two things that cannot be — storage and a Server Action.
//
// ADR-0003 §3 is the governing decision: a crew mutation on a dead connection never fails, it
// queues. This file defines what "queued" means precisely enough that the crew can be told the
// truth about it.

import type { AppError } from '@/lib/result'

/**
 * The ONLY four actions the outbox will carry.
 *
 * Not a subset of the Server Actions for tidiness — a boundary. `cancelVisit`,
 * `rescheduleVisit` and `createVisit` require `visit:write:schedule`, which a crew session does
 * not hold, so queueing one would produce a FORBIDDEN at flush time: a write the crew was told
 * was saved, discovered dead an hour later. Refusing at enqueue turns that into an immediate,
 * visible programming error.
 *
 * `recordEquipmentLog` (TURF-060) is the fourth, and the first that is NOT KEYED BY A VISIT — a
 * truck's miles are not a per-stop fact. See `OutboxTarget` for what that cost.
 */
export const QUEUEABLE_ACTIONS = [
  'startVisit',
  'completeVisit',
  'skipVisit',
  'recordEquipmentLog',
] as const
export type OutboxAction = (typeof QUEUEABLE_ACTIONS)[number]

export function isQueueableAction(value: string): value is OutboxAction {
  return (QUEUEABLE_ACTIONS as readonly string[]).includes(value)
}

/**
 * THE QUEUEABLE ACTIONS THAT MOVE A VISIT'S STATUS.
 *
 * A distinct type from `OutboxAction` because `recordEquipmentLog` has no visit status to move, and
 * the visit-progress view model is a TOTAL MAP over this — `Record<VisitOutboxAction, VisitStatus>`.
 * Widening that map to all four would have forced an entry for the odometer log, and there is no
 * honest value for it: an odometer reading does not make a stop `complete`. Narrowing the type
 * instead means the compiler enforces that only visit actions reach the stop-status logic.
 */
export const VISIT_QUEUEABLE_ACTIONS = ['startVisit', 'completeVisit', 'skipVisit'] as const
export type VisitOutboxAction = (typeof VISIT_QUEUEABLE_ACTIONS)[number]

export function isVisitQueueableAction(value: string): value is VisitOutboxAction {
  return (VISIT_QUEUEABLE_ACTIONS as readonly string[]).includes(value)
}

/**
 * WHAT AN ENTRY IS ABOUT — a visit, or a machine on a date.
 *
 * WHY THIS TYPE EXISTS RATHER THAN A NULLABLE `visitId`. Before TURF-060 every entry carried a
 * `visitId: string`, and it was load-bearing in three places: the chain key in `readyChainHeads`,
 * the `by_visit` IndexedDB index, and the field `toSendRequest` merges into every payload. An
 * odometer row is keyed by `(equipment_id, log_date)` and has no visit at all.
 *
 * The tempting shortcut is `visitId: string | null` plus null checks. That is wrong here for a
 * specific reason: `readyChainHeads` groups by visit to get FIFO ordering per visit, and every
 * null-keyed entry would collapse into ONE group — so two trucks' readings would serialize behind
 * each other, and a blocked reading for Truck 1 would stall Truck 2's. A discriminated target gives
 * each machine-day its own chain, which is what the unique index already implies.
 */
export type OutboxTarget =
  | { kind: 'visit'; visitId: string }
  /** `logDate` is part of the key, not incidental: a crew closing out after midnight legitimately
   *  has two open machine-days for the same truck, and they must not share a chain. */
  | { kind: 'equipmentLog'; equipmentId: string; logDate: string }

/**
 * THE CHAIN KEY — what `readyChainHeads` groups by, and the ONLY thing ordering is defined within.
 *
 * Prefixed by kind so a uuid can never collide across the two spaces. Ordering matters WITHIN a key
 * and nowhere else: visit transitions are sequential (a Complete overtaking its own Start is
 * rejected as an illegal transition), while two different machine-days are genuinely independent.
 */
export function chainKeyOf(target: OutboxTarget): string {
  return target.kind === 'visit'
    ? `visit:${target.visitId}`
    : `equipmentLog:${target.equipmentId}:${target.logDate}`
}

/**
 * Money fields are refused at enqueue, not dropped at flush.
 *
 * `completeVisit` gates these behind `visit:write:job_costing`, a permission separate from field
 * progress. A queued completion carrying revenue would be rejected wholesale — losing the arrival
 * and departure times too, which are the liability record. The crew screen has no pricing on it
 * (src/app/(field)/today/page.tsx), so any money key here is a bug in a caller.
 */
export const MONEY_PAYLOAD_KEYS = [
  'revenueMicros',
  'materialsCostMicros',
  'materialsBilledMicros',
] as const

/**
 * `pending` — waiting for a flush, possibly behind a backoff delay.
 * `inflight` — a request was sent and no response was seen. NOT "probably applied": see
 *   `isResendable` for why this is re-sent rather than reconciled.
 * `blocked` — terminal for the queue. Never retried, never deleted. The payload is kept forever
 *   because it is the only surviving record of what the crew observed at that address.
 */
export type OutboxEntryState = 'pending' | 'inflight' | 'blocked'

/**
 * Why an entry is blocked. The distinction is what the crew is shown:
 *  - `rejected` — the server said no, permanently. Actionable: call the office.
 *  - `retries_exhausted` — we never got an answer. Actionable: it is still unsent.
 *  - `superseded` — someone else closed this stop. INFORMATIONAL. The work is recorded; this
 *    particular write lost a race. Showing "didn't save" here would be a lie that makes a crew
 *    re-enter a visit that is already done.
 */
export type BlockedReason = 'rejected' | 'retries_exhausted' | 'superseded'

export type OutboxEntry = {
  /** Local entry id. Distinct from `idempotencyKey`: one intent could in principle be re-queued
   *  as a new entry, and the key is what the server dedupes on, not this. */
  id: string
  /**
   * What this entry is about. Replaced the bare `visitId: string` in TURF-060, when the odometer log
   * became the first queued action with no visit.
   *
   * A `visitId` getter is deliberately NOT provided for compatibility. Every read site was updated
   * instead, because a getter returning `''` or `undefined` for an equipment entry would let a visit
   * code path silently accept one — and the failure would land at flush time, on a tablet, as a
   * write the crew was told was saved.
   */
  target: OutboxTarget
  action: OutboxAction
  /** The action's fields as the crew supplied them, MINUS visitId/idempotencyKey/workDate, which
   *  the outbox owns. Timestamps in here were captured at tap and are never rewritten. */
  payload: Readonly<Record<string, unknown>>
  /**
   * Generated ONCE, when the intent was recorded, and stored. A retry after a force-close reads
   * this same value back out of IndexedDB, which is what makes the replay safe against
   * `UNIQUE(visit_id, idempotency_key)`. Generating a fresh key per attempt is the single mistake
   * that turns this queue into a duplicate-record machine.
   */
  idempotencyKey: string
  /** When the crew TAPPED, ISO with an offset. Sent unchanged; never refreshed at flush. */
  tappedAt: string
  /**
   * `businessLocalDate()` at tap time, sent as the action's `workDate`.
   *
   * THE MIDNIGHT PROBLEM. `authorizeVisitRow` compares the visit's scheduled date to the date the
   * SERVER resolves when the request arrives. A snow push tapped at 11:52pm and flushed at 12:07am
   * would be rejected as VISIT_NOT_FOUND — the crew's own completion, discarded, on overnight work
   * that is most of December through March. Every enqueued crew write carries this.
   */
  crewLocalDate: string
  /** Completed send attempts, including the one currently inflight. */
  attempts: number
  lastError: string | null
  state: OutboxEntryState
  blockedReason: BlockedReason | null
  /** How long the entry sat queued before its most recent attempt. field-scout wants clock skew
   *  computable after the fact; deliberately NOT a database column (that is its own ticket). */
  queuedDurationMs: number | null
  /** Epoch ms before which a `pending` entry must not be re-sent. */
  nextAttemptAt: number | null
  /** Monotonic per-device, persisted. The ordering key for the per-visit chain — a timestamp is
   *  not usable here because two taps inside one millisecond are ordinary on a tablet. */
  seq: number
}

/**
 * BACKOFF. Six attempts spanning roughly 40 minutes, then the entry is blocked and the crew is
 * told plainly it is unsent.
 *
 * Deliberately NOT aggressive and deliberately NOT unbounded. A queue that wakes every 30 seconds
 * is a phone dead at 2pm, and the crew is out until dark. Retrying forever is worse than
 * surfacing: an entry that has failed for 40 minutes needs a human, not a seventh attempt.
 */
export const RETRY_BACKOFF_MS = [2_000, 8_000, 30_000, 120_000, 600_000, 1_800_000] as const
export const MAX_ATTEMPTS = RETRY_BACKOFF_MS.length

/** How many per-visit chains flush at once. Three is a route's worth of parallelism without
 *  putting a radio under sustained load on a tablet that has to last a full shift. */
export const MAX_CONCURRENT_CHAINS = 3

export function backoffMsForAttempt(attempts: number): number {
  const index = Math.min(Math.max(attempts, 1), MAX_ATTEMPTS) - 1
  return RETRY_BACKOFF_MS[index] ?? RETRY_BACKOFF_MS[MAX_ATTEMPTS - 1] ?? 0
}

// ---------------------------------------------------------------------------
// Outcome classification — three categories, not two
// ---------------------------------------------------------------------------

/**
 * What a send can return, narrowed to the fields the outbox actually reads — it must not depend on
 * the whole action module to be testable.
 *
 * `wasAlreadyApplied` is OPTIONAL because the two families answer the replay question differently.
 * A visit transition reports it from a `(visit_id, idempotency_key)` unique index. `recordEquipmentLog`
 * has no such index: it is an UPSERT on `(equipment_id, log_date)`, so a replay legitimately updates
 * the row and reports `wasUpdate` instead — which is not the same fact and must not be read as one.
 * Either way the classifier treats a successful response as `applied`, so the outbox does not care.
 */
export type SendOutcome =
  | { ok: true; data: { wasAlreadyApplied?: boolean } & Record<string, unknown> }
  | { ok: false; error: AppError }

export type SendDecision =
  | { kind: 'applied'; wasAlreadyApplied: boolean }
  | { kind: 'retry'; message: string }
  | { kind: 'blocked'; reason: BlockedReason; message: string }

/**
 * Error codes that will never succeed on a retry.
 *
 * A permanent rejection is not a transport problem, so re-sending it burns battery and delays the
 * moment the crew learns something is wrong. Every one of these means "the world changed, or this
 * write was never legal" — the office canceled the visit, the tablet's session expired, the visit
 * had already moved on.
 */
const PERMANENT_ERROR_CODES = new Set([
  'VISIT_NOT_FOUND',
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'VISIT_ILLEGAL_TRANSITION',
  'VISIT_TERMINAL_STATE',
  'VISIT_TRANSITION_NO_OP',
  'VISIT_COMPLETION_INCOMPLETE',
  'VISIT_SKIP_REASON_REQUIRED',
  'VISIT_SKIP_NOT_BILLABLE',
  'VISIT_SKIP_BILLABILITY_REQUIRED',
  'VISIT_INVALID_REFERENCE',
  // TURF-060, the odometer log. All three mean "this write was never legal", so a retry burns
  // battery and delays the moment the crew learns something is wrong:
  //   EQUIPMENT_NOT_FOUND      — absent, soft-deleted, or not this crew's machine.
  //   EQUIPMENT_HAS_NO_ODOMETER — a category the CHECK constraint refuses.
  //   EQUIPMENT_NOT_IN_SERVICE  — sold or retired; nobody drove it.
  'EQUIPMENT_NOT_FOUND',
  'EQUIPMENT_HAS_NO_ODOMETER',
  'EQUIPMENT_NOT_IN_SERVICE',
])

/**
 * `VISIT_CHANGED_CONCURRENTLY` — two crews, one shared visit. Not an error to alarm anyone with.
 *
 * The action returns this when the status guard in its UPDATE matched zero rows, which means the
 * visit left the state this write expected. For a crew write there are only a few ways that
 * happens, and all of them mean SOMEONE CLOSED THE STOP: the other crew completed it, or the
 * office skipped it. The work is recorded either way.
 *
 * We do NOT read the visit back to confirm. There is no crew-reachable read for a single visit's
 * status, and adding one would be exactly the "reconcile against server state" path this design
 * rejects — it is a second source of truth that can itself fail offline. The transition rules
 * already tell us what we need: a completion can only be refused this way if the visit is no
 * longer `in_progress`, and there is no legal path back INTO `in_progress`. So the stop stays done
 * on screen and the losing payload is preserved as `superseded`, informational.
 */
const SUPERSEDED_ERROR_CODE = 'VISIT_CHANGED_CONCURRENTLY'

export function classifySendOutcome(outcome: SendOutcome): SendDecision {
  if (outcome.ok) {
    // `wasAlreadyApplied` is a SUCCESS, not a warning. It is the idempotency key doing its job
    // after a force-close or a lost response, and it must be removed silently — a crew shown
    // "already saved" reads it as an error and taps again.
    return { kind: 'applied', wasAlreadyApplied: outcome.data.wasAlreadyApplied ?? false }
  }

  const { code, message } = outcome.error

  if (code === SUPERSEDED_ERROR_CODE) {
    return { kind: 'blocked', reason: 'superseded', message }
  }

  if (PERMANENT_ERROR_CODES.has(code)) {
    return { kind: 'blocked', reason: 'rejected', message: `${code}: ${message}` }
  }

  // An unrecognised code is treated as RETRYABLE on purpose. The two ways to be wrong here are
  // not symmetric: retrying something permanent wastes six attempts, while blocking something
  // transient throws away a liability record. Unknown gets the benefit of the doubt.
  return { kind: 'retry', message: `${code}: ${message}` }
}

/** A throw — dead radio, DNS failure, a 5xx that Next surfaced as an exception — is always
 *  retryable. It carries no information about whether the server committed, which is precisely
 *  what the idempotency key exists to make irrelevant. */
export function describeThrown(cause: unknown): string {
  if (cause instanceof Error) return `${cause.name}: ${cause.message}`
  return 'Network request failed.'
}

// ---------------------------------------------------------------------------
// Chain selection — per-visit FIFO, independent visits independent
// ---------------------------------------------------------------------------

/**
 * A `pending` entry is resendable once its backoff has elapsed. An `inflight` one ALWAYS is.
 *
 * BATTERY DIED MID-FLUSH: the request went out, the server committed, the response never
 * arrived, and the process was killed before anything could be written back. On the next start
 * that entry is `inflight` and we cannot know which side of the commit it died on. We re-send.
 * The idempotency key makes the replay safe and the server answers `wasAlreadyApplied: true`,
 * which the classifier treats as success. This is why there is no reconciliation path: the
 * unique index already reconciled it.
 */
export function isResendable(entry: OutboxEntry, now: number): boolean {
  if (entry.state === 'blocked') return false
  if (entry.state === 'inflight') return true
  return entry.nextAttemptAt === null || entry.nextAttemptAt <= now
}

/**
 * The head of each visit's chain, in the order the crew tapped.
 *
 * WHY PER-VISIT AND NOT GLOBAL. The ticket says "writes flush in order", and read as GLOBAL
 * ordering that is wrong in a way that loses work: one entry stuck on stop 3 would hold stop 4's
 * completion behind it until the retries ran out, and a permanently blocked entry would hold it
 * forever. Ordering only actually MATTERS within a visit, because the transitions are sequential —
 * `startVisit` requires `scheduled` and `completeVisit` requires `in_progress`, so a Complete that
 * overtakes its own Start is rejected as an illegal transition and permanently lost. Between two
 * different addresses there is no such dependency.
 *
 * A blocked entry is skipped rather than treated as a wall. If a Start was permanently rejected,
 * its Complete will be rejected too, on its own merits, with its own message — which is more
 * informative to the crew than a silent stall, and costs one request.
 */
export function readyChainHeads(entries: readonly OutboxEntry[], now: number): OutboxEntry[] {
  const byChain = new Map<string, OutboxEntry>()

  for (const entry of entries) {
    if (!isResendable(entry, now)) continue
    const key = chainKeyOf(entry.target)
    const current = byChain.get(key)
    if (current === undefined || entry.seq < current.seq) byChain.set(key, entry)
  }

  // Oldest tap first across chains, so a stop the crew left twenty minutes ago is not starved by
  // one they just finished.
  return [...byChain.values()].sort((a, b) => a.seq - b.seq)
}

/**
 * The soonest moment any entry becomes resendable, or null if nothing is waiting on a clock.
 * Drives ONE timer for the whole queue rather than a timer per entry — the point of the backoff
 * schedule is fewer radio wake-ups, and N timers defeats it.
 */
export function nextWakeAt(entries: readonly OutboxEntry[]): number | null {
  let soonest: number | null = null
  for (const entry of entries) {
    if (entry.state !== 'pending' || entry.nextAttemptAt === null) continue
    if (soonest === null || entry.nextAttemptAt < soonest) soonest = entry.nextAttemptAt
  }
  return soonest
}

/** What the flusher hands the sender. The target's own fields, `idempotencyKey` and the date are
 *  merged over the stored payload here — one place, so no call site can forget them. */
export type SendRequest = {
  action: OutboxAction
  input: Record<string, unknown>
}

/**
 * THE TWO ACTION FAMILIES TAKE DIFFERENT DATE FIELDS, and conflating them was the trap here.
 *
 * A visit action takes `workDate` — the crew's local date at TAP time, which `authorizeVisitRow`
 * uses to solve the midnight problem (a snow push tapped at 11:52pm and flushed at 12:07am).
 *
 * `recordEquipmentLog` takes `logDate`, which is the WORK DAY THE READING BELONGS TO and part of
 * the row's identity — it is what `unique (equipment_id, log_date)` dedupes on. It is read from the
 * TARGET, not from `crewLocalDate`, and the difference is load-bearing: a reading for yesterday
 * entered this morning must upsert yesterday's row, and taking the tap date would file it today.
 */
export function toSendRequest(entry: OutboxEntry): SendRequest {
  if (entry.target.kind === 'visit') {
    return {
      action: entry.action,
      input: {
        ...entry.payload,
        visitId: entry.target.visitId,
        idempotencyKey: entry.idempotencyKey,
        workDate: entry.crewLocalDate,
      },
    }
  }

  return {
    action: entry.action,
    input: {
      ...entry.payload,
      equipmentId: entry.target.equipmentId,
      logDate: entry.target.logDate,
      idempotencyKey: entry.idempotencyKey,
    },
  }
}
