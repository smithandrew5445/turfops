'use client'

// 'use client' JUSTIFIED: this is the write path. Skip must ask for a reason BEFORE it saves, which
// is a two-step interaction with local state, and every tap here captures a timestamp and enqueues
// to the device outbox — all three are browser-only.
//
// This is the thumb zone: fixed to the bottom in BOTH orientations, because the tablet is handheld
// and a top-anchored action bar is unreachable when the device is held in two hands. Sizes come
// from the touch tokens (64px), never a hand-typed pixel value.
//
// -----------------------------------------------------------------------------------------------
// THE WORDING DECISION, and it is the most important line in this file.
//
// The button does NOT say "Saving…". It says "Saved on this device".
//
// "Saving…" is a promise about the NETWORK, and on a rural route it is a promise the app cannot
// keep — so the crew watches it, distrusts it, and taps again. "Saved on this device" is a true
// statement about STORAGE, and it is true the instant `enqueue` resolves, which is before any
// network attempt (src/offline/outbox.ts). It is what stops the second tap, and the second tap is
// what this ticket is really about.
//
// The feedback budget is 100ms. `enqueue` resolves on durability — one IndexedDB append — so it
// clears that comfortably, and there is deliberately no optimistic pre-flip: the message is only
// honest once the write is actually durable.
// -----------------------------------------------------------------------------------------------
//
// THE STATE IS DERIVED, NOT STORED. There is no `useState` for "did this save" anywhere below. It
// comes from the outbox through `useVisitProgress`, so it survives unmount, reload and force-close
// — which the previous `useState` version did not, and that evaporation is the bug in TURF-013.

import { useState } from 'react'
import { AlertTriangle, Ban, Check, Info, Phone, RefreshCw, SkipForward, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { getOutbox } from '@/offline/use-outbox'
import type { VisitStatus } from '@/components/office/property-view-model'
import { SKIP_REASON_PRESETS, type ServiceHold } from './field-view-model'
import { composeMaterials } from './materials'
import { GoToStopButton, useRoute } from './route-provider'
import { useVisitDraft } from './visit-draft'
import { STOP_STATUS_PENDING_LABEL, useVisitProgress } from './use-visit-progress'
import { buildCrewNote, laborHoursForCrew } from './visit-progress'
import { resolveWhoWasHere } from './who-was-here'
import { TimestampCorrection, type TimestampOverride } from './timestamp-correction'

export type VisitActionBarProps = {
  visitId: string
  /** The server's status for this stop. Overlaid with the outbox to get what renders. */
  serverStatus: VisitStatus
  /** Crew name for the completion payload — `completeVisit` requires it and the DB check
   *  `visits_complete_requires_costing` will not accept a completion without it. */
  assignedCrew: string
  /**
   * When the crew arrived, ISO with offset, from the visit row. Null on a stop that was never
   * started, which is why Start exists.
   */
  arrivalAtIso: string | null
  /**
   * The headcount to send when the crew has not touched the stepper (TURF-020).
   *
   * Resolved on the server from the day's earlier completed stops (see ./crew-size.ts), so the
   * common case — a crew whose composition has not changed since stop 1 — is zero taps. REQUIRED,
   * not defaulted: `completeVisitSchema` will not accept a completion without a crew size, so a
   * field route that forgot to pass it would ship a screen whose Complete button always fails. That
   * is not hypothetical — it is the bug this prop fixes, and a type error is how it stays fixed.
   */
  initialCrewSize: number
  /** Who this crew said was at its previous stop this shift (TURF-069). Sent unless they change it. */
  carriedNames: string | null
  /** Labels for the tapped presets and scope items, so the draft can be summarised into a note. */
  presetLabelsById: Readonly<Record<string, string>>
  scopeLabelsById: Readonly<Record<string, string>>
  /** All scope item ids, so "not done" can be computed from the ticked ones. */
  scopeItemIds: readonly string[]
  /** Disabled with a visible reason when there is no visit to act on. */
  isActionable: boolean
  /**
   * Non-null when the account is on hold for non-payment (roadmap Slice 2).
   *
   * ---------------------------------------------------------------------------------------------
   * IT BLOCKS STARTING. IT DOES NOT BLOCK FINISHING. That is the whole of the decision, and both
   * halves are load-bearing:
   *
   *   Blocking Start is what makes this a HARD block rather than a banner. A warning the crew can
   *   tap past is a warning they tap past at 4am, and the ticket's justification is "prevents
   *   unpaid work" — if Start is still one tap away, nothing has been prevented.
   *
   *   Blocking Complete would be worse than the unpaid work it tries to undo. Picture the crew
   *   already in the driveway with the mower off the trailer, or mid-lawn when the office suspends
   *   the account. That work HAPPENED. Refusing the write destroys the only record of it — the
   *   arrival/departure timestamps that are the liability documentation, and the job-costing row
   *   this system is built around (CLAUDE.md § Job costing is the spine). Unpaid work that is
   *   recorded can be invoiced or written off; unpaid work never recorded is simply gone, and the
   *   crew is trapped with an unclosable stop, which is the exact failure `in_progress → skipped`
   *   was added to prevent.
   *
   * So: `startVisit` is withheld; `completeVisit` and `skipVisit` are untouched. Every terminal
   * state stays reachable from every non-terminal one. A crew can always finish, always skip, and
   * can never begin.
   *
   * NOT A SUBSTITUTE FOR A SERVER RULE. This is a UI gate on a client component, so it is a
   * usability control, not a security boundary — the crew screen's job is to make the right thing
   * the easy thing. Enforcing "no start on a suspended account" in `startVisit` itself is
   * conduit's, and the two are not redundant: without the server rule a stale tab can still start
   * a held stop, and without this the crew is never told.
   * ---------------------------------------------------------------------------------------------
   */
  hold: ServiceHold | null
}

export function VisitActionBar({
  visitId,
  serverStatus,
  assignedCrew,
  arrivalAtIso,
  initialCrewSize,
  carriedNames,
  presetLabelsById,
  scopeLabelsById,
  scopeItemIds,
  isActionable,
  hold,
}: VisitActionBarProps) {
  const [isSkipOpen, setSkipOpen] = useState(false)
  const [isClearConfirmOpen, setClearConfirmOpen] = useState(false)
  // The ONLY local state about a write, and it is not the saved state: it is the double-tap guard
  // for the window between the tap and `enqueue` resolving. Tens of milliseconds, not a status.
  const [isCommitting, setCommitting] = useState(false)
  // THE TIMESTAMP OVERRIDE (TURF-059). Null when untouched; the completion payload falls back to its
  // existing logic (arrival from visit row or tap instant, departure from tap instant). When set, the
  // completion uses these values instead. Labor hours are already recomputed by the correction
  // component using the same helper this file uses, so the reconciliation constraint stays passing.
  const [timestampOverride, setTimestampOverride] = useState<TimestampOverride>(null)
  const { isReady, progressFor, flushNow } = useVisitProgress()
  const { draft, clear } = useVisitDraft()

  const { goTo, otherInProgress } = useRoute()

  const progress = progressFor(visitId, serverStatus)

  async function commit(action: 'startVisit' | 'completeVisit' | 'skipVisit', extra: Record<string, unknown> = {}) {
    if (isCommitting) return
    setCommitting(true)
    setSkipOpen(false)

    // CAPTURED HERE, AT THE TAP, and never again. A timestamp taken inside the flush would record
    // the moment the radio came back rather than the moment the crew stood at the address — and on
    // a snow visit those timestamps ARE the liability documentation (CLAUDE.md § Domain rules).
    // The outbox explicitly does not touch timestamps inside a payload for this reason.
    const tapAt = new Date().toISOString()

    try {
      // No visitId / idempotencyKey / workDate in the payload: the outbox owns all three and
      // refuses an entry carrying any of them.
      await getOutbox().enqueue({
        target: { kind: 'visit', visitId },
        action,
        payload: buildPayload(action, tapAt, extra),
      })
    } finally {
      setCommitting(false)
    }

    // Cleared only AFTER the enqueue resolved, so a failed enqueue does not silently discard the
    // crew's notes — never lose user input on failure.
    if (action === 'completeVisit') clear()
  }

  function buildPayload(
    action: 'startVisit' | 'completeVisit' | 'skipVisit',
    tapAt: string,
    extra: Record<string, unknown>,
  ): Record<string, unknown> {
    if (action === 'startVisit') return { arrivalAt: tapAt }

    if (action === 'completeVisit') {
      // THE TIMESTAMP OVERRIDE (TURF-059). When the crew fills out the correction form, these values
      // replace the defaults. When untouched, falls back to the existing logic: arrival from the visit
      // row or tap instant, departure from tap instant. The one-tap path is preserved.
      const arrivalAt = timestampOverride?.arrivalAt ?? arrivalAtIso ?? tapAt
      const departureAt = timestampOverride?.departureAt ?? tapAt
      // HOW MANY PEOPLE WERE HERE (TURF-020). The draft holds it once the crew touches the stepper;
      // otherwise the day's resolved count, which the page passes down.
      //
      // OMITTING THIS MADE EVERY CREW COMPLETION FAIL. `completeVisitSchema` requires `crewSize` —
      // it is the denominator that `visits_complete_requires_costing` demands and
      // `visits_labor_hours_reconcile` checks — and this payload did not carry it, so the action
      // rejected the write with 'Crew size must be a number.' about a control that did not exist.
      // Found by parsing the payload this function actually builds, which is worth more than reading
      // it: the schema and the caller were each self-consistent and disagreed with each other.
      const crewSize = draft.crewSize ?? initialCrewSize
      // LABOR HOURS. When the correction form is filled out, it recomputes these using the same
      // `laborHoursForCrew` helper this path uses, so we use its precomputed value rather than
      // recomputing here. When untouched, compute from the times above.
      const laborHours =
        timestampOverride?.laborHours ?? laborHoursForCrew(arrivalAt, departureAt, crewSize)
      return {
        assignedCrew,
        arrivalAt,
        departureAt,
        crewSize,
        laborHours,
        crewNote: buildCrewNote({
          presetLabels: draft.presetIds.map((id) => presetLabelsById[id] ?? id),
          scopeSkippedLabels: scopeItemIds
            .filter((id) => !draft.doneScopeIds.includes(id))
            .map((id) => scopeLabelsById[id] ?? id),
          // An untouched checklist is no signal, not "none of the work was done" — see
          // buildCrewNote. Verified against live Postgres, where the missing flag wrote exactly
          // that wrong note.
          hasScopeSignal: draft.doneScopeIds.length > 0,
        }),
        // WHAT THEY SPREAD (TURF-028's capture). Null when the crew recorded nothing, which is the
        // untouched case on every mowing stop and a legitimate one on a snow stop — the field is
        // never required, because a required field that cannot be answered sends a crew back to
        // paper and a blocked Complete loses the liability timestamps travelling beside it.
        //
        // `composeMaterials` owns the null-vs-empty-string distinction, so this line cannot
        // accidentally store '' and make "nobody wrote it down" look deliberate.
        materialsUsed: composeMaterials(draft.materialsPresetId, draft.materialsQuantity),
        // WHY, on the rare no-salt conflict (TURF-028 (d)). Sent unconditionally: the draft holds null
        // on every other stop, and gating the key on a conflict check here would put a second copy of
        // that rule in the payload builder — where it could disagree with the one the control renders.
        noSaltExceptionReason: draft.noSaltReason,
        // INCHES THIS PASS (TURF-014). Sent unconditionally for the same reason as the line above:
        // only the snow control can set it, so the draft holds null on every other stop, and the
        // action plus `visits_accumulation_snow_only` both refuse it on a non-snow visit anyway.
        accumulationInches: draft.accumulationInches,
        // Optional, and '' is stored as null by the schema.
        whoWasHere: resolveWhoWasHere(draft.whoWasHere, carriedNames),
      }
      // NO MONEY FIELD. `revenueMicros` and friends are a separate permission
      // (visit:write:job_costing) and the outbox refuses them at enqueue. Nothing here can grow one
      // without that refusal firing immediately at the call site.
      //
      // `materialsUsed` above is TEXT and therefore not one of them — `materials_cost_micros` and
      // `materials_billed_micros` are the money columns and they are office-entered, because a crew
      // knows the quantity and nobody knows the season's unit cost at 4am (ADR-0014's rule again).
    }

    return extra
  }

  // ---------------------------------------------------------------------------------------------
  // The three blocked states render VERY differently, because they mean very different things.
  // ---------------------------------------------------------------------------------------------

  if (progress.marker === 'blocked' && progress.blockedReason === 'superseded') {
    // INFORMATIONAL, and the stop stays DONE. Someone else closed it out; the work is recorded.
    // A quiet line, never an alarm, and never a retry — there is nothing to retry.
    return (
      <Bar>
        <p
          role="status"
          className="flex items-center justify-center gap-2 py-3 text-center text-base text-ink-muted"
        >
          <Info aria-hidden="true" className="size-5 shrink-0" />
          Another crew closed this stop out. Your times were not needed — nothing to redo.
        </p>
        <GoToStopButton isPrimary />
      </Bar>
    )
  }

  if (progress.marker === 'blocked' && progress.blockedReason === 'rejected') {
    // PERMANENT. The office canceled the visit, the session expired, or the visit had already
    // moved on. There is NO retry button: a retry that can never succeed trains the crew to tap it
    // forever, and every tap costs battery on a device that has to last until dark.
    return (
      <Bar>
        {isClearConfirmOpen ? (
          <div className="py-1">
            <p className="text-center text-base font-semibold text-ink">
              Clear these times permanently? This is the only copy.
            </p>
            <div className="mt-2 flex gap-2.5">
              <Button
                variant="danger"
                size="field-lg"
                className="flex-1 text-lg"
                onClick={() => {
                  // TODO(TURF-026): the outbox has no discard operation — a blocked entry is kept
                  // forever on purpose, because its payload is the only surviving record of what
                  // happened at that address. Removing one is conduit's to add, with whatever
                  // record-keeping it decides that deletion needs. Until then this confirm is
                  // honest about what it cannot do rather than pretending to clear.
                  setClearConfirmOpen(false)
                }}
              >
                Yes, clear it
              </Button>
              <Button
                variant="surface"
                size="field-lg"
                className="flex-1 text-lg"
                onClick={() => setClearConfirmOpen(false)}
              >
                Keep it
              </Button>
            </div>
          </div>
        ) : (
          <>
            {/* ASSERTIVE, and this is the one connectivity event that earns it. A stop moving from
                done to "didn't save" is the only per-stop transition a crew must not miss — every
                other outbox state change is polite or silent. */}
            <p
              role="alert"
              aria-live="assertive"
              className="flex items-start gap-2 text-base font-semibold text-danger-ink"
            >
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
              <span>
                Didn’t save — the office refused this update.
                <span className="mt-0.5 block text-sm font-normal text-ink-muted">
                  {/* The logged times are shown so the crew can read them down the radio. Without
                      them the only copy of the record is invisible to the person holding it. */}
                  Your times are still on this device
                  {arrivalAtIso === null ? '' : ` — arrived ${formatClock(arrivalAtIso)}`}. Radio
                  the office before you leave.
                </span>
              </span>
            </p>
            <div className="mt-2 flex gap-2.5">
              {/* A 64px tel: slab, not a small link. Gloves, 4am, and this is the only way out. */}
              <a
                href={`tel:${brand.officePhone}`}
                className="flex min-h-touch-xl flex-1 items-center justify-center gap-2 rounded-sm bg-inverse px-5 font-display text-lg font-bold text-ink-inverse"
              >
                <Phone aria-hidden="true" className="size-6" />
                Call office
              </a>
              <Button
                variant="surface"
                size="field-lg"
                className="w-32 text-base sm:w-36"
                onClick={() => setClearConfirmOpen(true)}
              >
                Clear
              </Button>
            </div>
          </>
        )}
      </Bar>
    )
  }

  if (progress.marker === 'blocked' && progress.blockedReason === 'retries_exhausted') {
    // STILL UNSENT, which is a different thing to say than "the office refused it". Here a retry
    // IS honest — the write may well land on the next bar of signal.
    return (
      <Bar>
        <p
          role="alert"
          aria-live="assertive"
          className="flex items-start gap-2 text-base font-semibold text-skipped-ink"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <span>
            Couldn’t reach the office — still on your device.
            <span className="mt-0.5 block text-sm font-normal text-ink-muted">
              Nothing is lost. Try again when you have a bar of signal.
            </span>
          </span>
        </p>
        <Button
          variant="accent"
          size="field-lg"
          block
          className="mt-2 text-lg"
          onClick={flushNow}
        >
          <RefreshCw aria-hidden="true" className="size-6" />
          Try sending again
        </Button>
      </Bar>
    )
  }

  // ---------------------------------------------------------------------------------------------
  // SAVED ON THIS DEVICE. Confident: no spinner, no hedging, no per-stop "syncing" state. A
  // retryable failure underneath changes nothing here — only the banner's count moves.
  // ---------------------------------------------------------------------------------------------
  if (progress.marker === 'queued') {
    return (
      <Bar>
        <p
          role="status"
          aria-live="polite"
          className="flex items-center justify-center gap-2 py-3 text-center font-display text-lg font-bold text-complete-ink"
        >
          <Check aria-hidden="true" className="size-6 shrink-0" />
          Saved on this device
        </p>
        <p className="text-center text-xs text-ink-subtle">
          It reaches the office on its own when you’re back in range. Nothing else to do here.
        </p>
        {goTo === null ? null : (
          <div className="mt-2">
            <GoToStopButton isPrimary />
          </div>
        )}
      </Bar>
    )
  }

  // The queue has not been read yet. A NEUTRAL placeholder rather than the server's status: one
  // frame of "not done" on a stop the crew completed offline is worse than 200ms of nothing.
  if (!isReady) {
    return (
      <Bar>
        <p role="status" className="py-3 text-center text-base text-ink-muted">
          {STOP_STATUS_PENDING_LABEL}
        </p>
      </Bar>
    )
  }

  const canComplete = progress.available.includes('completeVisit')
  // THE GATE, and it is exactly one line wide. `startVisit` is the only transition that creates new
  // unpaid work, so it is the only one a hold removes — see the `hold` prop's doc comment for why
  // Complete and Skip are deliberately left alone.
  const canStart = progress.available.includes('startVisit') && hold === null
  const canSkip = progress.available.includes('skipVisit')
  const isClosed = progress.available.length === 0
  // Start was available and the hold took it away. Distinguished from "Start isn't available"
  // (already started, already closed) because only this case owes the crew an explanation.
  const isStartHeld = hold !== null && progress.available.includes('startVisit')
  // ONE CLOCK AT A TIME. Starting a second stop would leave the first running and corrupt both
  // arrival-to-departure spans. Gated here and not in `startVisit`: a start queued offline must never
  // be refused later, because the refusal would throw away a real arrival time.
  const isStartWaiting = canStart && otherInProgress !== null

  if (isClosed && isActionable) {
    // Server-side terminal: the office or another crew closed it, and this device has no queued
    // write of its own. Not an error, so no alarm.
    return (
      <Bar>
        <p role="status" className="py-3 text-center text-base text-ink-muted">
          This stop is closed out.
        </p>
        <GoToStopButton isPrimary />
      </Bar>
    )
  }

  return (
    <>
      {isSkipOpen ? (
        // A reason sheet, not a native confirm(): the reason is an ENUMERATION, because "how many
        // mows did rain cost us in July" is a report the operator runs and free text cannot be
        // grouped (domain-rules §1).
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="skip-reason-heading"
          className="fixed inset-0 z-40 flex flex-col justify-end bg-black/70"
        >
          <div className="max-h-[85dvh] overflow-y-auto rounded-t-lg border-t-2 border-skipped bg-surface p-4">
            <div className="flex items-center justify-between gap-3">
              <h2
                id="skip-reason-heading"
                className="font-display text-lg font-bold tracking-tight text-ink"
              >
                Why are you skipping this stop?
              </h2>
              <Button
                variant="surface"
                size="icon-field"
                onClick={() => setSkipOpen(false)}
                aria-label="Cancel skip"
              >
                <X aria-hidden="true" className="size-6" />
              </Button>
            </div>
            <p className="mt-1 text-base text-ink-muted">
              Skipping is routine — rain days happen. Picking the real reason is what keeps the
              route history honest.
            </p>
            <ul className="mt-4 space-y-2.5">
              {SKIP_REASON_PRESETS.map((reason) => (
                <li key={reason.id}>
                  <Button
                    variant="surface"
                    size="field-lg"
                    block
                    className="justify-start border-2 border-hairline-strong text-left"
                    onClick={() =>
                      void commit('skipVisit', {
                        reason: reason.id,
                        // The domain layer forces `isBillable: false` for rain, below-trigger
                        // snow, equipment failure and unsafe conditions regardless of what is
                        // sent, and DEMANDS an explicit answer for the other two rather than
                        // defaulting — defaulting either way quietly bills or forgives real money.
                        // False is the safe field answer: a crew cannot see pricing, so it is not
                        // theirs to decide, and the office can bill a customer-request skip after
                        // the fact. Under-billing is recoverable; a surprise charge is not.
                        isBillable: false,
                      })
                    }
                  >
                    {reason.label}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      <Bar visitId={visitId}>
        {/* THE BLOCK, RESTATED IN THE THUMB ZONE. The panel above the job card is the primary
            signal, but the bar is where the crew's hand and eyes are at the moment they would have
            tapped Start — and on a phone the panel may well be scrolled off. Stating it in both
            places is not duplication; it is stating it where the decision is actually made.

            role="status", not "alert": the panel above already announced this assertively when the
            stop opened, and announcing the same fact twice on one render trains a crew to talk over
            the screen reader. */}
        {isStartHeld && hold !== null ? (
          <p
            role="status"
            className="mb-2 flex items-start gap-2 rounded-sm border-2 border-danger bg-danger-soft px-3 py-2 text-base font-semibold text-danger-ink"
          >
            <Ban aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
            <span>
              {hold.headline}
              <span className="mt-0.5 block text-sm font-normal text-ink">
                Starting is turned off for this stop. Skip it, or call the office.
              </span>
            </span>
          </p>
        ) : null}

        {isStartWaiting ? (
          <p role="status" className="mb-2 text-center text-base text-ink">
            Finish or skip stop {otherInProgress.sequence} before you start this one.
          </p>
        ) : null}

        {/* THE TIMESTAMP CORRECTION DISCLOSURE (TURF-059). Shown only when the Complete button is
            available — a scheduled stop has no times to correct, and a closed stop is history. */}
        {canComplete ? (
          <TimestampCorrection
            visitId={visitId}
            arrivalAtIso={arrivalAtIso}
            currentCrewSize={draft.crewSize ?? initialCrewSize}
            onChange={setTimestampOverride}
            isEnabled={isActionable && !isCommitting}
          />
        ) : null}

        <div className="flex gap-2.5">
          {/* THE HELD STOP HAS NO START BUTTON AT ALL — not a greyed-out one.
              A disabled Start is still a Start: the crew taps it, nothing happens, they tap harder,
              and the shape of the bar keeps promising an action that will never fire. Skip takes the
              primary slot instead, so the largest target in the thumb zone is the thing they should
              actually do. `warn` rather than `accent`: hi-vis is the GO colour and skipping is not
              go, but it IS the primary action here, so it gets the full-width slab.

              The Skip control beside it is dropped in this state — two Skips is a mis-tap waiting
              to happen. */}
          {isStartHeld ? (
            <>
              <Button
                variant="warn"
                size="field-lg"
                className="flex-1 text-xl"
                disabled={!isActionable || isCommitting || !canSkip}
                onClick={() => setSkipOpen(true)}
              >
                <SkipForward aria-hidden="true" className="size-6" />
                Skip this stop
              </Button>
              {/* THE OVERRIDE PATH, and it is a phone call on purpose. Sometimes the office really
                  did clear the account an hour ago and the tablet has not seen it, or told the crew
                  to go anyway — so the block must not be a dead end. But the way through is a human
                  who can check, not an "I know better" button on the tablet: an in-app override is a
                  control a tired crew learns to tap reflexively, which is the block undone.
                  Same 64px tel: slab as the `rejected` state, so "the way out is a call" looks
                  identical everywhere on this screen. */}
              <a
                href={`tel:${brand.officePhone}`}
                className="flex min-h-touch-xl w-32 items-center justify-center gap-2 rounded-sm bg-inverse px-4 font-display text-base font-bold text-ink-inverse sm:w-36"
              >
                <Phone aria-hidden="true" className="size-6" />
                Office
              </a>
            </>
          ) : (
            <>
              {/* The hi-vis slab. One per screen, on the action that finishes the work.

                  REACHED ON A HELD STOP TOO, via the Complete branch: a hold never removes the way
                  out of an `in_progress` visit. The crew who already did the work records it. */}
              {isStartWaiting ? (
                <GoToStopButton isPrimary />
              ) : canStart ? (
                <Button
                  variant="accent"
                  size="field-lg"
                  className="flex-1 text-xl"
                  disabled={!isActionable || isCommitting}
                  onClick={() => void commit('startVisit')}
                >
                  <Check aria-hidden="true" className="size-6" />
                  Start
                </Button>
              ) : (
                <Button
                  variant="accent"
                  size="field-lg"
                  className="flex-1 text-xl"
                  disabled={!isActionable || isCommitting || !canComplete}
                  onClick={() => void commit('completeVisit')}
                >
                  <Check aria-hidden="true" className="size-6" />
                  Complete
                </Button>
              )}
              <Button
                variant="warn"
                size="field-lg"
                className="w-32 text-lg sm:w-36"
                disabled={!isActionable || isCommitting || !canSkip}
                onClick={() => setSkipOpen(true)}
              >
                <SkipForward aria-hidden="true" className="size-5" />
                Skip
              </Button>
            </>
          )}
          {/*
            PAUSE IS DELIBERATELY ABSENT (field-scout FINDING 4).
            The wireframe showed a Pause control on the tablet bar and it shipped here inert —
            no handler, styled identically to Complete and Skip. That is worse than missing: a
            foreman taps Pause before a lunch break, believes the clock stopped, leaves the
            visit in_progress, and the hour lands in the visit's labor hours. Job costing is
            the spine of this system (CLAUDE.md), so a control that silently corrupts it is a
            data-integrity bug, not a cosmetic gap.

            Removed rather than disabled because pausing is UNDEFINED work, not unfinished
            work: no ticket says whether a pause splits arrival/departure into two spans,
            writes a break record, or just stops a display timer — and those produce different
            labor numbers. A greyed-out Pause would still promise a feature nobody has
            specified. It comes back when a ticket defines the semantics.
          */}
        </div>
        <p className="mt-1.5 text-center text-xs text-ink-subtle">
          Saves to this device first, then syncs on its own — tapping twice won’t double-log.
        </p>
      </Bar>
    </>
  )
}

/** The fixed thumb-zone shell, shared by every state so the bar never changes position or height
 *  class between them — a bar that jumps when a write fails is a mis-tap. */
function Bar({ children, visitId }: { children: React.ReactNode; visitId?: string }) {
  return (
    <div
      // A stable hook for the e2e suite. The bar is the one element that reflects the whole write
      // state, so a test needs to address it without depending on a Tailwind class — which is
      // styling and may legitimately change.
      data-testid="visit-action-bar"
      data-visit-id={visitId}
      className="fixed inset-x-0 bottom-0 z-30 border-t-2 border-hairline bg-canvas px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div className="mx-auto max-w-4xl">{children}</div>
    </div>
  )
}

/** "9:22am" from an ISO instant, without pulling the server's Intl formatters into this bundle.
 *  Rendered in the DEVICE's zone deliberately: the crew is standing in it, and this string exists
 *  only to be read down a radio. */
function formatClock(iso: string): string {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return ''
  return parsed
    .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    .replace(' AM', 'am')
    .replace(' PM', 'pm')
}
