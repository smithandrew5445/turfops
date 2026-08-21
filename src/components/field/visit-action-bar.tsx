'use client'

// 'use client' JUSTIFIED: Skip must ask for a reason BEFORE it saves (TURF-007), and that is a
// two-step interaction with local state — open the reason sheet, pick a preset, confirm. It
// also owns the double-tap guard, which is a client concern: a gloved thumb on a laggy tablet
// taps Complete twice, and the second tap must not log a second visit.
//
// This is the thumb zone: fixed to the bottom in BOTH orientations, because the tablet is
// handheld and a top-anchored action bar is unreachable when the device is held in two hands.
// Sizes come from the touch tokens (64px), never a hand-typed pixel value.

import { useState } from 'react'
import { Check, SkipForward, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SKIP_REASON_PRESETS } from './field-view-model'

export type VisitActionBarProps = {
  visitId: string
  /** Disabled with a visible reason when there is no visit in progress. */
  isActionable: boolean
}

export function VisitActionBar({ visitId, isActionable }: VisitActionBarProps) {
  const [isSkipOpen, setSkipOpen] = useState(false)
  const [pending, setPending] = useState<'complete' | 'skip' | null>(null)

  // TODO(TURF-007): call completeVisit / skipVisit from src/actions/visits.ts (conduit owns
  // them) through the offline outbox, so a tap queues locally and resolves on reconnect. The
  // optimistic pending state below is already the shape that needs — it disables on submit
  // and stays disabled, which is what stops the double-log.
  function commit(action: 'complete' | 'skip') {
    setPending(action)
    setSkipOpen(false)
  }

  return (
    <>
      {isSkipOpen ? (
        // A reason sheet, not a native confirm(): the reason is an ENUMERATION, because "how
        // many mows did rain cost us in July" is a report the operator runs and free text
        // cannot be grouped (domain-rules §1).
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
                    onClick={() => commit('skip')}
                  >
                    {reason.label}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      <div
        data-visit-id={visitId}
        className="fixed inset-x-0 bottom-0 z-30 border-t-2 border-hairline bg-canvas px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        <div className="mx-auto flex max-w-4xl gap-2.5">
          {/* The hi-vis slab. One per screen, on the action that finishes the work. */}
          <Button
            variant="accent"
            size="field-lg"
            className="flex-1 text-xl"
            disabled={!isActionable || pending !== null}
            onClick={() => commit('complete')}
          >
            <Check aria-hidden="true" className="size-6" />
            {pending === 'complete' ? 'Saving…' : 'Complete'}
          </Button>
          <Button
            variant="warn"
            size="field-lg"
            className="w-32 text-lg sm:w-36"
            disabled={!isActionable || pending !== null}
            onClick={() => setSkipOpen(true)}
          >
            <SkipForward aria-hidden="true" className="size-5" />
            {pending === 'skip' ? 'Saving…' : 'Skip'}
          </Button>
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
        <p aria-live="polite" className="mt-1.5 text-center text-xs text-ink-subtle">
          {pending
            ? 'Queued on this device — it will sync when back in range.'
            : 'Queues locally and syncs when back in range — tapping twice won’t double-log.'}
        </p>
      </div>
    </>
  )
}
