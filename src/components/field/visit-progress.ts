// WHAT A STOP LOOKS LIKE RIGHT NOW (TURF-013, second half).
//
// THE RULE THIS FILE EXISTS TO ENFORCE: the rendered status of a stop is the SERVER's status
// overlaid with whatever the device outbox holds for that visit. It is never held in `useState`.
//
// That is not a style preference. Before this file, all three crew components kept their
// optimistic state in `useState`, which is the precise evaporation TURF-013 was written against:
// Maria taps Complete, the button flips to done, she force-closes the app to clear a frozen map,
// and the stop is `in_progress` again with no trace that she was ever there. The outbox made the
// INTENT durable; this module makes the SCREEN read from that durable copy instead of from a
// component's memory.
//
// Pure and total on purpose. Every branch below is a thing a crew sees at 4am in a truck, and each
// one is asserted in visit-progress.test.ts without a browser, an IndexedDB, or a clock.

import {
  isVisitQueueableAction,
  type BlockedReason,
  type OutboxEntry,
  type VisitOutboxAction,
} from '@/offline/outbox-entry'
import type { VisitStatus } from '@/components/office/property-view-model'

/**
 * How a stop is marked in a list, beside its status.
 *
 * `queued` is QUIET and `blocked` is LOUD, and the asymmetry is deliberate (field-scout). A queued
 * write is the system working normally — on a rural route most writes are queued for a few minutes
 * — so shouting about it trains the crew to ignore the one marker that matters. A blocked write is
 * the only per-stop condition that needs a decision.
 */
export type StopMarker = 'none' | 'queued' | 'blocked'

export type VisitProgress = {
  /**
   * The status to RENDER. Not the server's status: a pending completion reads `complete` here,
   * because that is what the crew did and the outbox is holding the proof.
   */
  status: VisitStatus
  marker: StopMarker
  /** Set only when `marker === 'blocked'`. Drives which of three very different states renders. */
  blockedReason: BlockedReason | null
  /**
   * Which actions the action bar may offer. Empty while a write for this visit is queued — the
   * stop is closed out as far as the crew is concerned, and offering Complete again on a stop
   * whose completion is already durable is how a double-log happens.
   */
  available: readonly VisitOutboxAction[]
  /** The message from the server, for a `rejected` stop. Never shown for the other two reasons. */
  lastError: string | null
}

/** The status a queued action MOVES the stop to, optimistically. */
const OPTIMISTIC_STATUS: Record<VisitOutboxAction, VisitStatus> = {
  startVisit: 'in_progress',
  completeVisit: 'complete',
  skipVisit: 'skipped',
}

/** What the crew may do from a given server status. Mirrors the domain's transition table
 *  (src/domain/visits/status.ts) narrowed to the three actions a crew session can perform —
 *  `canceled` is office-only, so it is absent. */
const ACTIONS_FROM_STATUS: Record<VisitStatus, readonly VisitOutboxAction[]> = {
  scheduled: ['startVisit', 'skipVisit'],
  // in_progress -> skipped is legal as of 9a35d4f, and it has to be: a crew who taps Start and
  // then finds ice on the slope or a car across the drive needs a legal move at 3am.
  in_progress: ['completeVisit', 'skipVisit'],
  complete: [],
  skipped: [],
  canceled: [],
}

/**
 * The single source of a stop's rendered state.
 *
 * `entry` is `entryForVisit(visitId)` — the blocked entry if there is one, otherwise the oldest
 * unsent one.
 */
export function deriveVisitProgress(
  serverStatus: VisitStatus,
  entry: OutboxEntry | null,
): VisitProgress {
  // A NON-VISIT ENTRY RENDERS AS NO ENTRY, and the guard is a type narrowing rather than a runtime
  // curiosity. Since TURF-060 the outbox also carries `recordEquipmentLog`, which has no visit
  // status to move — an odometer reading does not make a stop `complete`. `entryForVisit` only ever
  // returns visit-targeted entries, so this branch is unreachable in practice; it exists so that
  // remaining true is the compiler's job rather than a caller's discipline.
  if (entry === null || !isVisitQueueableAction(entry.action)) {
    return {
      status: serverStatus,
      marker: 'none',
      blockedReason: null,
      available: ACTIONS_FROM_STATUS[serverStatus],
      lastError: null,
    }
  }

  const optimistic = OPTIMISTIC_STATUS[entry.action]

  if (entry.state !== 'blocked') {
    // PENDING OPTIMISM IS CONFIDENT. No spinner, no "syncing" state, no hedged wording. A
    // retryable failure underneath changes NOTHING here except the banner's count.
    //
    // Rendering a distinct per-stop syncing state was the first design and field-scout rejected
    // it: on a marginal connection an entry cycles pending -> inflight -> pending every few
    // seconds, so the list would twitch, and a twitching list is unreadable in a moving truck.
    return {
      status: optimistic,
      marker: 'queued',
      blockedReason: null,
      available: [],
      lastError: null,
    }
  }

  // SUPERSEDED: the stop STAYS DONE. Another crew closed it out, or the office skipped it. The
  // work is recorded; this particular write lost a race. Telling the crew "didn't save" here
  // would make them re-enter a visit that is already complete — which is worse than silence,
  // because it manufactures a duplicate from a correct outcome.
  if (entry.blockedReason === 'superseded') {
    return {
      status: optimistic,
      marker: 'blocked',
      blockedReason: 'superseded',
      available: [],
      lastError: null,
    }
  }

  // REVOCATION IS ONE-WAY. `rejected` and `retries_exhausted` both roll the stop BACK to the
  // server's status and say so once. It never flips forward again on its own — the outbox will
  // not retry a blocked entry, so any re-animation would be a lie.
  //
  // `available` is deliberately NOT empty here. They are standing at stop 7; stop 3 failing must
  // not take the action bar away from them. If the blocked stop IS the current one, the crew can
  // act on it again, because the alternative is a stop nobody can close.
  return {
    status: serverStatus,
    marker: 'blocked',
    blockedReason: entry.blockedReason,
    available: ACTIONS_FROM_STATUS[serverStatus],
    lastError: entry.lastError,
  }
}

/**
 * THE END-OF-DAY WARNING: should the "you're done" state say work is still unsent?
 *
 * A crew who reads "you're done", parks the truck and closes the app on a non-empty outbox is how
 * work still gets lost, after every other part of this ticket has done its job. The banner cannot
 * cover it — it answers "how much is unsent" in a strip at the top, while this answers "do not walk
 * away yet" at the point in the flow where walking away is the obvious next move.
 *
 * A pure function rather than logic inline in the component, because the interesting cases are the
 * ones an e2e test cannot reach without completing a real route and mutating the demo database
 * (which it must not do — see `e2e/offline-queue.spec.ts`). Blocked entries COUNT here: a rejected
 * write is not "syncing", but it is absolutely still unsent, and it is the one a crew most needs to
 * hear about before they stop for the night.
 */
export function shouldWarnAboutUnsentWork(input: {
  /** False until the device queue has been read. Warning on an unread queue would be a guess. */
  isReady: boolean
  queuedCount: number
  blockedCount: number
}): boolean {
  if (!input.isReady) return false
  return input.queuedCount + input.blockedCount > 0
}

/** How many updates the end-of-day warning reports. Queued PLUS blocked — see above. */
export function unsentWorkCount(queuedCount: number, blockedCount: number): number {
  return queuedCount + blockedCount
}

/**
 * LABOR HOURS from the two timestamps, as the decimal string the column wants.
 *
 * Truncated toward zero at two decimals and NOT floored to a minimum. A salt-only de-ice pass is
 * 2-5 minutes and there may be twenty in one freezing-rain night; rounding each up to a quarter
 * hour stores 5.0 hours against 1.2 worked, divides revenue-per-worker-hour by four, and leads the
 * owner to drop the highest-margin work in the business. green-thumb was emphatic (see 9a35d4f):
 * stored labor time is a MEASUREMENT, never adjusted to make billing convenient.
 *
 * '0' is therefore a legal, expected answer.
 */
/**
 * LABOR HOURS FOR A WHOLE CREW: the elapsed span times the headcount (TURF-020).
 *
 * This is the number `visits.labor_hours` is DEFINED as — `(departure − arrival) × crew size`
 * (docs/domain-rules.md § 2) — and until this function existed the field app stored the span alone.
 * That is the unauditable number the ticket was filed about, seen from the other end: a three-person
 * hour recorded as 1.0 makes the crew look three times less productive than a one-person hour on the
 * same work, and every figure derived from it inherits the error.
 *
 * Rounded ONCE, after the multiplication, rather than multiplying a rounded span. Rounding first
 * then scaling multiplies the rounding error by the headcount — at 20 people that is up to 0.1
 * hours of pure artefact, which is more than a whole salt pass.
 *
 * Stays inside `visits_labor_hours_reconcile`, which allows up to
 * `(span + 5min) × crew_size + 0.01`. This produces exactly `span × crew_size` before rounding, so
 * the per-worker grace in the constraint is entirely headroom for the OFFICE's manual corrections
 * (breaks, a hand leaving early) rather than something the field path relies on.
 */
export function laborHoursForCrew(
  arrivalAtIso: string,
  departureAtIso: string,
  crewSize: number,
): string {
  const ms = Date.parse(departureAtIso) - Date.parse(arrivalAtIso)
  if (!Number.isFinite(ms) || ms <= 0) return '0'
  // Guarded rather than trusted: a non-finite or absent headcount here would silently store NaN,
  // and the column would reject it with a constraint error the crew cannot act on. One person is the
  // honest floor — somebody was at the address.
  const people = Number.isInteger(crewSize) && crewSize >= 1 ? crewSize : 1
  const hours = Math.round((ms / 3_600_000) * people * 100) / 100
  return String(hours)
}

/**
 * The ELAPSED SPAN in hours, for ONE person.
 *
 * KEPT, BUT NO LONGER THE COMPLETION PAYLOAD'S NUMBER, and the distinction is the ticket. This is
 * the wall-clock length of the visit; `labor_hours` is that times the headcount. They coincide only
 * for a crew of one, which is why storing this in the column went unnoticed — the seed's single-hand
 * treatment visits reconciled perfectly and the three-person snow pushes did not.
 *
 * It stays exported because `laborHoursForCrew` is defined as this times the crew size, and a test
 * that asserts the relationship needs both halves independently readable — which is criterion 7 of
 * TURF-020, stated as "the two remain independently readable".
 */
export function laborHoursBetween(arrivalAtIso: string, departureAtIso: string): string {
  return laborHoursForCrew(arrivalAtIso, departureAtIso, 1)
}

/**
 * The `crewNote` a completion carries, assembled from the two controls that had no home.
 *
 * WHY THESE FOLD INTO `completeVisit` RATHER THAN A FOURTH ACTION. The TODOs in note-presets.tsx
 * and scope-checklist.tsx pointed at `addVisitNote`, which does not exist and is not one of the
 * outbox's three queueable actions. Inventing it is conduit's call, not this component's, and
 * queueing an action the sender cannot dispatch would be worse than the inert buttons — it would
 * accept a tap and then fail at flush.
 *
 * So the notes and the checklist become part of the completion payload. That is a real
 * improvement on inert: a preset tapped at the address now reaches the office. It is also
 * honestly LOSSY, and the loss is stated on screen — the note lands only when the stop is closed
 * out, and a preset is stored as text rather than as a queryable code. "How often do we flag
 * irrigation problems" therefore still is not answerable, which is the whole reason presets exist.
 * That is TURF-025, filed, not hidden.
 */
export function buildCrewNote(input: {
  presetLabels: readonly string[]
  scopeSkippedLabels: readonly string[]
  /**
   * Whether the crew touched the checklist at all.
   *
   * THIS FLAG IS NOT DEFENSIVE PADDING — it fixes a wrong record I saw in live Postgres. The first
   * version omitted it, and completing a stop without ticking anything wrote
   * "Scope not done: Mow; Trim & edge walks; Blow hardscape" — i.e. the office reads that the crew
   * completed the visit having done NONE of the work. Crews frequently do not tick a checklist,
   * because the checklist is a memory aid and the job is the job, so that wrong note would have
   * been the common case rather than the edge one.
   *
   * An untouched checklist is therefore NO SIGNAL, not a negative one. Only once the crew has ticked
   * something does the un-ticked remainder mean "deliberately not done".
   */
  hasScopeSignal: boolean
}): string | null {
  const parts: string[] = []
  if (input.presetLabels.length > 0) parts.push(input.presetLabels.join('; '))
  // Only the NOT-done items are recorded. "Everything on the scope was done" is what a completed
  // visit already means, so listing the done ones is noise in a text column the office reads.
  if (input.hasScopeSignal && input.scopeSkippedLabels.length > 0) {
    parts.push(`Scope not done: ${input.scopeSkippedLabels.join('; ')}`)
  }
  return parts.length === 0 ? null : parts.join(' · ')
}
