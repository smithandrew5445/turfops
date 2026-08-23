'use client'

import { Minus, Plus, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CREW_SIZE_MAX, CREW_SIZE_MIN } from './crew-size'
import { useVisitDraft } from './visit-draft'

// HOW MANY PEOPLE WERE ON THIS STOP (TURF-020, criterion 5).
//
// A STEPPER, NOT A TEXT FIELD, and the ticket says so for a reason field-scout was blunt about:
// typing with wet gloves does not happen. A numeric input on a tablet also raises the OS keypad
// over the bottom half of the screen — which is where the action bar lives — so the crew would have
// to dismiss a keyboard to reach Complete. Two 64px targets and a number cost no keyboard at all.
//
// WHY IT IS NOT OPTIONAL, AND WHY IT WAS SHIPPING BROKEN. `completeVisitSchema` REQUIRES `crewSize`
// (it is the denominator `visits_complete_requires_costing` and `visits_labor_hours_reconcile` both
// depend on), and the action bar's Complete payload did not include it. So every crew completion
// failed validation with 'Crew size must be a number.' — a message about a control that did not
// exist, on the one screen with no way to fix it. Found while finishing this ticket, by parsing the
// payload the bar actually builds rather than by reading the code.
//
// WHY IT LIVES IN THE DRAFT rather than in `useState`. Same argument as the note presets and the
// scope checklist (see visit-draft.tsx): a foreman who sets the count at the address and then
// reloads to clear a stuck map must not silently lose it. It is also read by the action bar, which
// is a sibling component — the draft is already the seam those two share.
//
// WHY IT DEFAULTS TO THE CREW'S HEADCOUNT ON THE PREVIOUS COMPLETED STOP rather than to 1. A crew
// of three does not become a crew of one between stops, and a default of 1 would mean the honest
// number is a two-tap chore at all eleven stops while the WRONG number is free — which is how a
// stepper trains a crew to ignore it. Carrying the day's established count forward makes the common
// case zero taps and the exception (someone left at noon) two.

export type CrewSizeStepperProps = {
  /**
   * The count to start from when this stop has no draft yet — the crew's own headcount from
   * earlier today, resolved by the query. See `resolveInitialCrewSize`.
   */
  initialCrewSize: number
  /** Hidden once the stop is closed out: it is an input to a completion that already happened. */
  isEditable: boolean
}

export function CrewSizeStepper({ initialCrewSize, isEditable }: CrewSizeStepperProps) {
  const { draft, setCrewSize } = useVisitDraft()
  const value = draft.crewSize ?? initialCrewSize

  if (!isEditable) return null

  const atMin = value <= CREW_SIZE_MIN
  const atMax = value >= CREW_SIZE_MAX

  return (
    <section
      aria-labelledby="crew-size-heading"
      className="rounded-lg border-2 border-hairline-strong bg-surface p-4"
    >
      <h2
        id="crew-size-heading"
        className="flex items-center gap-2 font-display text-base font-bold tracking-tight text-ink"
      >
        <Users aria-hidden="true" className="size-5 shrink-0" />
        How many on this stop?
      </h2>
      {/* THE REASON, IN ONE LINE. A crew asked for a number with no stated purpose enters whatever
          clears the screen fastest. Saying what it is for — and that it is about the JOB's cost, not
          about them — is what makes the honest answer the easy one. Deliberately does NOT mention
          per-worker productivity: that analysis is office-only and never crew-visible (CLAUDE.md). */}
      <p className="mt-1 text-sm text-ink-muted">
        Counting yourself. This is how the office turns your times into the job’s real cost — three
        people for an hour is three hours of work, not one.
      </p>

      <div className="mt-3 flex items-center justify-between gap-3">
        <Button
          variant="surface"
          size="icon-field"
          className="size-touch-xl shrink-0 border-2 border-hairline-strong"
          disabled={atMin}
          // An explicit label, because the visible content is an icon. "One fewer person" rather
          // than "Decrease": the noun is what a screen-reader user needs to hear at 4am.
          aria-label="One fewer person on this stop"
          onClick={() => setCrewSize(Math.max(CREW_SIZE_MIN, value - 1))}
        >
          <Minus aria-hidden="true" className="size-7" />
        </Button>

        {/*
          `aria-live="polite"` on the NUMBER, not on the section: the count is the only thing that
          changes, and announcing the whole panel on every tap would talk over a crew stepping from
          1 to 4.

          `tabular-nums` so 1 and 4 occupy the same width — without it the digit shifts and the two
          64px buttons move under the thumb between taps, which is a mis-tap on a bumpy tablet.
        */}
        <p className="min-w-0 flex-1 text-center" aria-live="polite">
          <span className="font-display text-4xl font-bold tabular-nums text-ink">{value}</span>
          <span className="ml-2 text-lg text-ink-muted">{value === 1 ? 'person' : 'people'}</span>
        </p>

        <Button
          variant="surface"
          size="icon-field"
          className="size-touch-xl shrink-0 border-2 border-hairline-strong"
          disabled={atMax}
          aria-label="One more person on this stop"
          onClick={() => setCrewSize(Math.min(CREW_SIZE_MAX, value + 1))}
        >
          <Plus aria-hidden="true" className="size-7" />
        </Button>
      </div>

      {/* WHAT THE NUMBER MEANS WHEN SOMEONE LEFT EARLY, stated because it is the case that produces
          a wrong record. A crew of three where one left at noon is not "three" for the afternoon
          stops — and the reconciliation constraint allows labor hours BELOW the product precisely
          so this is expressible. Only shown above 1, where the ambiguity exists. */}
      {value > CREW_SIZE_MIN ? (
        <p className="mt-2 text-xs text-ink-subtle">
          If someone left early or came late, count who was actually here for this stop.
        </p>
      ) : null}
    </section>
  )
}
