'use client'

// THE CREW-FACING TIMESTAMP CORRECTION UI (TURF-059).
//
// 'use client' JUSTIFIED: this is a disclosure with local state (delta selection, expand/collapse,
// custom picker inputs). It provides values to the action bar's completion payload.
//
// QUICK-PICK DELTAS, NOT A DATETIME-LOCAL, and the ticket says so for a reason that is identical to
// the crew-size stepper: a crew answers "how long ago did we get here", not "what ISO timestamp was
// it". Memory works in deltas; exact timestamps are false precision. 64px targets, matching the
// stepper, because typing with wet gloves does not happen (field-scout).
//
// PLACEMENT: an inline disclosure above the Complete button. PRE-EXPANDED when `arrivalAtIso` is
// null (they never tapped Start, so correction is the only route to a real span); collapsed to an
// "Adjust times" link otherwise.
//
// IT MUST NOT BECOME A MANDATORY GATE. This is the named most-likely failure from the ticket: if
// Complete requires filling this out, crews tap the first preset at every stop to clear it and every
// arrival becomes a lie by 15 minutes. Tapping Complete with this form untouched must complete the
// visit exactly as it does today. The one-tap path is preserved. This component provides null when
// untouched, and the action bar falls back to its existing logic.
//
// THE VALUES IT PROVIDES. When the crew fills this out, the action bar uses these times instead of
// its defaults (arrival from the visit row or tap instant, departure from tap instant). Labor hours
// are recomputed here using the same `laborHoursForCrew` helper the completion path uses — which is
// what keeps `visits_labor_hours_reconcile` passing after a correction that narrows the span.

import { useState } from 'react'
import { Clock, ChevronDown, ChevronUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { laborHoursForCrew } from './visit-progress'

// THE QUICK-PICK DELTAS, stated per the ticket: 15/30/45/60/90/120 minutes. These are buttons, not a
// slider, because 15-min detents across 2 hours give ~37px each — under the 48px accessibility floor.
const DELTA_PRESETS_MINUTES = [15, 30, 45, 60, 90, 120] as const

export type TimestampOverride = {
  arrivalAt: string
  departureAt: string
  laborHours: string
} | null

export type TimestampCorrectionProps = {
  visitId: string
  /** The server's arrival timestamp, ISO with offset. Null on a stop that was never started. */
  arrivalAtIso: string | null
  /** The current crew size, either from the draft or the initial value. Needed to compute labor hours. */
  currentCrewSize: number
  /** Called whenever the correction values change, so the action bar can use them in the completion. */
  onChange: (override: TimestampOverride) => void
  /** Whether the control is interactive. Disabled on a closed or non-actionable stop. */
  isEnabled: boolean
}

export function TimestampCorrection({
  visitId,
  arrivalAtIso,
  currentCrewSize,
  onChange,
  isEnabled,
}: TimestampCorrectionProps) {
  // PRE-EXPANDED when arrival is absent, collapsed otherwise. This is the UX decision from the
  // ticket: a stop that was never started has no times to adjust from, so correction is their ONLY
  // route to a real span — hiding it behind a disclosure would force a second tap at every such stop.
  const [isExpanded, setExpanded] = useState(arrivalAtIso === null)
  const [selectedDeltaMinutes, setSelectedDeltaMinutes] = useState<number | null>(null)
  // "Other" reveals the native picker. Only shown when tapped; the presets handle the common case.
  const [isOtherPickerOpen, setOtherPickerOpen] = useState(false)
  const [customArrivalInput, setCustomArrivalInput] = useState('')
  const [customDepartureInput, setCustomDepartureInput] = useState('')

  // Departure defaults to "now" — the crew is at the truck tapping Complete when this opens.
  //
  // TAKES ITS INPUTS EXPLICITLY RATHER THAN READING STATE, and that signature is the bug fix. Every
  // caller here runs immediately after a `setState`, and React does not update the state variable
  // until the next render — so a version that read `selectedDeltaMinutes` returned the PREVIOUS value
  // and produced `null` on the first tap. The crew saw the button light up and the correction was
  // silently discarded. Passing the values in makes the stale read impossible rather than unlikely.
  function overrideFor(input: {
    deltaMinutes: number | null
    arrivalInput: string
    departureInput: string
  }): TimestampOverride {
    const now = new Date()
    const departureAt = input.departureInput
      ? new Date(input.departureInput).toISOString()
      : now.toISOString()

    // Arrival is computed from the selected delta, or from the custom picker if "Other" was used.
    let arrivalAt: string | null = null
    if (input.deltaMinutes !== null) {
      const arrivalMs = now.getTime() - input.deltaMinutes * 60_000
      arrivalAt = new Date(arrivalMs).toISOString()
    } else if (input.arrivalInput) {
      arrivalAt = new Date(input.arrivalInput).toISOString()
    }

    if (arrivalAt === null) return null

    // RECOMPUTE LABOR HOURS whenever the span changes. This is why the server contract requires all
    // four together: narrowing a span without adjusting labor hours would flip a passing row into a
    // `visits_labor_hours_reconcile` violation.
    const laborHours = laborHoursForCrew(arrivalAt, departureAt, currentCrewSize)

    return { arrivalAt, departureAt, laborHours }
  }

  function selectDelta(minutes: number) {
    setSelectedDeltaMinutes(minutes)
    setOtherPickerOpen(false)
    setCustomArrivalInput('')
    setCustomDepartureInput('')

    // COMPUTED FROM THE ARGUMENT, NOT FROM STATE, and this was a live bug rather than a style
    // preference. The first version called `computeOverride()` here, which reads
    // `selectedDeltaMinutes` — and `setSelectedDeltaMinutes` above does not update it until the NEXT
    // render, so the read returned the previous value (`null` on the first tap) and `computeOverride`
    // returned null. The override never reached the action bar, so a crew could pick "2 hr", see the
    // button light up, tap Complete, and have the tap instant stored anyway.
    //
    // FOUND BY AN E2E TEST THAT DROVE THE REAL UI INTO THE COLUMN — the unit suite passed 103/103 with
    // the override wiring deleted entirely, because the contract tests build the payload themselves
    // rather than observing what the component sends. The whole feature was silently inert.
    onChange(overrideFor({ deltaMinutes: minutes, arrivalInput: '', departureInput: '' }))
  }

  function openOtherPicker() {
    setOtherPickerOpen(!isOtherPickerOpen)
    if (!isOtherPickerOpen) {
      setSelectedDeltaMinutes(null)
      onChange(null)
    }
  }

  function updateCustomArrival(value: string) {
    setCustomArrivalInput(value)
    setSelectedDeltaMinutes(null)
    // Recompute on every keystroke so the displayed labor hours stay current. Passing `value` rather
    // than reading the state we just set, for the reason at `overrideFor`.
    onChange(
      overrideFor({
        deltaMinutes: null,
        arrivalInput: value,
        departureInput: customDepartureInput,
      }),
    )
  }

  function updateCustomDeparture(value: string) {
    setCustomDepartureInput(value)
    onChange(
      overrideFor({
        deltaMinutes: selectedDeltaMinutes,
        arrivalInput: customArrivalInput,
        departureInput: value,
      }),
    )
  }

  // FOR DISPLAY ONLY. Reading state is correct here — this runs during render, so the values ARE
  // current; it is the post-setState callers above that could not.
  const override = overrideFor({
    deltaMinutes: selectedDeltaMinutes,
    arrivalInput: customArrivalInput,
    departureInput: customDepartureInput,
  })

  if (!isExpanded) {
    return (
      <Button
        variant="surface"
        size="field"
        block
        className="mb-2 border-2 border-hairline text-base"
        onClick={() => setExpanded(true)}
        disabled={!isEnabled}
      >
        <Clock aria-hidden="true" className="size-5 shrink-0" />
        Adjust times
        <ChevronDown aria-hidden="true" className="ml-auto size-5 shrink-0" />
      </Button>
    )
  }

  return (
    <section
      aria-labelledby="timestamp-correction-heading"
      className="mb-2 rounded-lg border-2 border-hairline-strong bg-surface p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id="timestamp-correction-heading"
          className="flex items-center gap-2 font-display text-base font-bold tracking-tight text-ink"
        >
          <Clock aria-hidden="true" className="size-5 shrink-0" />
          When did you arrive?
        </h2>
        <Button
          variant="ghost"
          size="icon-field"
          onClick={() => {
            setExpanded(false)
            // Collapsing clears the override, so Complete falls back to its defaults.
            setSelectedDeltaMinutes(null)
            setOtherPickerOpen(false)
            setCustomArrivalInput('')
            setCustomDepartureInput('')
            onChange(null)
          }}
          aria-label="Collapse time adjustment"
          className="shrink-0"
        >
          <ChevronUp aria-hidden="true" className="size-5" />
        </Button>
      </div>

      <p className="mt-1 text-sm text-ink-muted">
        Pick how long ago. Departure is set to now — adjust it if you left earlier.
      </p>

      <fieldset className="mt-3">
        <legend className="sr-only">Arrival time</legend>
        <div className="grid grid-cols-3 gap-2.5">
          {DELTA_PRESETS_MINUTES.map((minutes) => {
            const isSelected = selectedDeltaMinutes === minutes
            const label = minutes < 60 ? `${minutes} min` : `${minutes / 60} hr`
            return (
              <Button
                key={minutes}
                variant={isSelected ? 'accent' : 'surface'}
                size="field"
                className={cn(
                  'h-auto min-h-touch py-2.5 text-base font-bold',
                  !isSelected && 'border-2 border-hairline',
                )}
                // aria-pressed makes the selected state audible, not only visual.
                aria-pressed={isSelected}
                onClick={() => selectDelta(minutes)}
                disabled={!isEnabled}
              >
                {label}
              </Button>
            )
          })}
        </div>

        {/* THE "OTHER" ESCAPE HATCH: reveals a native picker only when tapped. The presets handle the
            common case (crews round to the nearest 5-15 minutes anyway), so finer control is hidden
            rather than prominent. */}
        <div className="mt-2.5">
          <Button
            variant="outline"
            size="field"
            block
            className="border-2 border-dashed border-hairline-strong text-base"
            onClick={openOtherPicker}
            disabled={!isEnabled}
          >
            Other
          </Button>

          {isOtherPickerOpen ? (
            <div className="mt-2 space-y-2">
              <div>
                <label htmlFor={`arrival-picker-${visitId}`} className="block text-sm font-medium text-ink">
                  Arrival
                </label>
                <input
                  id={`arrival-picker-${visitId}`}
                  type="datetime-local"
                  className="mt-1 block w-full rounded-sm border-2 border-hairline bg-canvas px-3 py-2 text-base text-ink"
                  value={customArrivalInput}
                  onChange={(e) => updateCustomArrival(e.target.value)}
                  disabled={!isEnabled}
                />
              </div>
              <div>
                <label htmlFor={`departure-picker-${visitId}`} className="block text-sm font-medium text-ink">
                  Departure
                </label>
                <input
                  id={`departure-picker-${visitId}`}
                  type="datetime-local"
                  className="mt-1 block w-full rounded-sm border-2 border-hairline bg-canvas px-3 py-2 text-base text-ink"
                  value={customDepartureInput}
                  onChange={(e) => updateCustomDeparture(e.target.value)}
                  disabled={!isEnabled}
                />
              </div>
            </div>
          ) : null}
        </div>
      </fieldset>

      {/* SHOW THE COMPUTED SPAN so the crew knows what they're about to send. Labor hours are
          recomputed from the selected times times the crew size — which is why the server contract
          requires all four together. */}
      {override !== null ? (
        <p aria-live="polite" className="mt-2 text-sm text-ink-muted">
          {override.laborHours} labor hour{override.laborHours === '1' ? '' : 's'} for{' '}
          {currentCrewSize} person
          {currentCrewSize === 1 ? '' : 's'}
        </p>
      ) : null}

      <p className="mt-2 text-center text-xs text-ink-subtle">
        Tap Complete below to use these times instead of the tap instant.
      </p>
    </section>
  )
}
