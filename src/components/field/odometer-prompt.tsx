'use client'

// THE END-OF-DAY ODOMETER PROMPT (TURF-060).
//
// 'use client' JUSTIFIED: it reads the DEVICE outbox (to show a queued reading and to enqueue a new
// one), and it holds form state. Neither is knowable on the server.
//
// WHAT IT IS FOR. Mileage is the IRS deduction (~$0.67/mile, $10-15k/yr on a work truck), fuel
// allocation and maintenance intervals. Current practice is a paper log or a photo of the dash;
// ~10% of operators capture nothing and guess at tax time. A typed integer is what the deduction
// reads — a photo nobody transcribes is not a tax record.
//
// IT NEVER BLOCKS ANYTHING, AND THAT IS THE LOAD-BEARING DECISION. Not a modal, not a step in the
// Complete flow, not a condition on closing out the day. A crew locked out at 6pm over a dash
// reading works on paper and enters everything badly from memory, so the failure mode of a gate is
// worse than the failure mode of a skipped reading. It is dismissible, it is skippable, and tapping
// Complete on a stop never routes through here.
//
// SHOWN AFTER ANY STOP IS CLOSED, not only after the last. See `shouldShowOdometerPrompt` for why
// both obvious alternatives are wrong.
//
// OFFLINE BY THE SAME PATH AS EVERY OTHER CREW WRITE. The submission is enqueued in the outbox
// (TURF-013) rather than awaited, so a reading entered in a dead spot at 6pm is durable before the
// radio is consulted. The unique index on `(equipment_id, log_date)` makes the replay an upsert, so
// a double tap at a spinner updates one row instead of creating two.
//
// The decisions are in `odometer-prompt-state.ts`, unit-tested without a DOM — reaching these
// states in an e2e run would mean completing a real route against the demo database.

import { useState } from 'react'
import { Gauge, ChevronDown, ChevronUp, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getOutbox } from '@/offline/use-outbox'
import { useVisitProgress } from './use-visit-progress'
import {
  canSubmitOdometer,
  dailyMilesFrom,
  odometerFormDefaults,
  shouldShowOdometerPrompt,
  startDisagreesWithPrevious,
  type PromptMachine,
} from './odometer-prompt-state'

export type OdometerPromptProps = {
  /** The machines this crew currently holds, from `getAssignedMachinesForCrew`. Never carries a
   *  price column — see `src/db/queries/crew-equipment.ts`. */
  machines: readonly PromptMachine[]
  /** How many of today's stops are closed (complete or skipped). A SKIP COUNTS: the truck drove
   *  there and back either way, and those miles are deductible. */
  closedStopCount: number
  /**
   * The crew's local business date, resolved on the SERVER and passed in.
   *
   * NOT `new Date()` in the browser. A tablet's clock can be wrong, and this date is part of the
   * row's identity — it is what `unique (equipment_id, log_date)` upserts on. Resolving it here
   * would let a device an hour fast file a reading against tomorrow.
   */
  logDate: string
}

export function OdometerPrompt({ machines, closedStopCount, logDate }: OdometerPromptProps) {
  const { isReady } = useVisitProgress()
  const [isDismissed, setDismissed] = useState(false)

  if (!shouldShowOdometerPrompt({ isReady, closedStopCount, machines, isDismissed })) return null

  return (
    // IN THE PAGE FLOW, NOT FIXED OVER IT (TURF-077). It used to float `fixed bottom-52` above the
    // action bar on the argument that the crew's attention is at the bottom of the screen. On a phone
    // that put an expanded two-field form directly over whatever stop control happened to scroll
    // beneath it — the materials capture, most often — until the crew dismissed it, which trained
    // them to dismiss it unread. A recordkeeping aid that covers the controls it is supposed to sit
    // beside is worse than one that has to be scrolled to.
    //
    // The page places it at the END of the stop's controls, the last thing above the action bar once
    // the crew has scrolled down to finish the stop — near Complete without being on top of anything.
    //
    // aria-live is deliberately ABSENT. This appears in response to the crew's own action (closing a
    // stop), so announcing it would interrupt a screen reader mid-flow to report something the user
    // just caused. It is a labelled region they can reach, not an alert.
    <section
      aria-labelledby="odometer-prompt-heading"
      className="mt-5 rounded-lg border-2 border-hairline-strong bg-surface"
    >
      <div className="flex items-start justify-between gap-3 px-4 pt-3">
        <h2
          id="odometer-prompt-heading"
          className="flex items-center gap-2 font-display text-base font-bold tracking-tight text-ink"
        >
          <Gauge aria-hidden="true" className="size-5" />
          Odometer
        </h2>

        {/* DISMISSIBLE, AND IT HAS TO BE. Without this the prompt is a permanent strip over the
            screen for the rest of the shift, which is how a control becomes something the crew works
            around rather than with. Session-only: it returns tomorrow, because tomorrow's reading is
            a different row. */}
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="-mr-1 inline-flex min-h-touch min-w-touch items-center justify-center rounded-md text-ink-muted"
        >
          <X aria-hidden="true" className="size-5" />
          <span className="sr-only">Dismiss the odometer prompt for now</span>
        </button>
      </div>

      <div className="divide-y divide-hairline">
        {machines.map((machine) => (
          <MachineRow key={machine.equipmentId} machine={machine} logDate={logDate} />
        ))}
      </div>
    </section>
  )
}

/**
 * ONE MACHINE'S ROW. Its own component because each holds independent form state — a crew with a
 * truck AND a skid steer must be able to fill in one and leave the other, and hoisting the state to
 * the parent would make that a keyed-record bug waiting to happen.
 */
function MachineRow({ machine, logDate }: { machine: PromptMachine; logDate: string }) {
  const defaults = odometerFormDefaults(machine)
  const [startMiles, setStartMiles] = useState(defaults.startMiles)
  const [endMiles, setEndMiles] = useState(defaults.endMiles)
  // PRE-EXPANDED WHEN NOTHING HAS BEEN RECORDED TODAY, which is the ticket's rule and the same one
  // `timestamp-correction.tsx` follows: if this is the crew's only route to a record, hiding it
  // behind a disclosure costs a tap at every stop. Collapsed once today's row exists — that is a
  // correction, which is rare and should not be the loud state.
  const [isExpanded, setExpanded] = useState(machine.today === null)
  const [isSaved, setSaved] = useState(false)

  const dailyMiles = dailyMilesFrom({ startMiles, endMiles })
  const disagrees = startDisagreesWithPrevious({
    startMiles,
    previousEndMiles: machine.previous?.endMiles ?? null,
  })

  async function submit() {
    // ENQUEUED, NOT AWAITED AGAINST THE NETWORK. `enqueue` resolves on DURABILITY, so this returns
    // as soon as the reading is safe on the device — which is the whole offline contract (ADR-0003
    // §3). The outbox flushes it whenever there is signal.
    await getOutbox().enqueue({
      target: { kind: 'equipmentLog', equipmentId: machine.equipmentId, logDate },
      action: 'recordEquipmentLog',
      // No equipmentId / logDate / idempotencyKey here: the outbox owns all three and refuses an
      // entry carrying any of them, because a payload copy could disagree with the target.
      payload: {
        startMiles: startMiles.trim(),
        endMiles: endMiles.trim(),
      },
    })

    setSaved(true)
    setExpanded(false)
  }

  return (
    <div className="px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-sm font-semibold text-ink">
          {machine.label}
          {isSaved ? (
            <span className="ml-2 text-sm font-normal text-complete-ink">Saved on this device</span>
          ) : null}
        </p>

        {!isExpanded ? (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="inline-flex min-h-touch shrink-0 items-center gap-1 rounded-md px-2 text-sm font-semibold text-ink"
          >
            {defaults.isCorrection || isSaved ? 'Change' : 'Add reading'}
            <ChevronDown aria-hidden="true" className="size-4" />
          </button>
        ) : null}
      </div>

      {isExpanded ? (
        <div className="mt-3">
          <div className="grid grid-cols-2 gap-3">
            {/* `inputMode="numeric"` rather than `type="number"`: a number input on a tablet shows
                spinners nobody can hit with gloves, and its silent coercion of a stray character
                loses the whole field. The Zod schema is what validates. */}
            <ReadingField
              id={`odometer-start-${machine.equipmentId}`}
              label="Start of day"
              value={startMiles}
              onChange={setStartMiles}
            />
            <ReadingField
              id={`odometer-end-${machine.equipmentId}`}
              label="End of day"
              value={endMiles}
              onChange={setEndMiles}
            />
          </div>

          {/* THE PREFILL EXPLAINED. Without this line a prefilled six-digit number looks like
              something the crew already typed, and they leave a stale value in place. */}
          {defaults.prefilledFrom !== null && !defaults.isCorrection ? (
            <p className="mt-2 text-xs text-ink-subtle">
              Start is filled in from this truck’s last reading. Change it if the dash says
              something else.
            </p>
          ) : null}

          {/* THE DAY, AS CONFIRMATION. Not stored — `miles_driven` is deliberately not a column
              (ADR-0014) — but shown, because "58 miles" looks right and "58,000 miles" does not, so
              a transposed digit is caught by the person who can still fix it. */}
          {dailyMiles !== null ? (
            <p className="mt-2 text-sm text-ink-muted">
              <span className="tabular font-semibold text-ink">{dailyMiles.toLocaleString()}</span>
              {dailyMiles === 1 ? ' mile today' : ' miles today'}
            </p>
          ) : null}

          {/* A WARNING, NEVER A REFUSAL. An odometer does not run backwards, so this start is
              probably a typo — but a transposed digit at 8pm must not block a foreman closing out
              the day, and the office gap report catches it either way. */}
          {disagrees ? (
            <p className="mt-2 text-sm text-skipped-ink">
              That’s lower than this truck’s last reading. Worth a second look — you can still save
              it.
            </p>
          ) : null}

          <div className="mt-3 flex items-center gap-3">
            <Button
              type="button"
              size="field"
              variant="accent"
              disabled={!canSubmitOdometer({ startMiles, endMiles })}
              onClick={() => void submit()}
            >
              {defaults.isCorrection ? 'Update reading' : 'Save reading'}
            </Button>

            {/* NOT "CANCEL". Collapsing is not discarding — the numbers stay in the fields, because a
                foreman who taps away to read the dash and comes back to an emptied form has been
                punished for looking. */}
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="inline-flex min-h-touch items-center gap-1 rounded-md px-2 text-sm font-semibold text-ink-muted"
            >
              Not now
              <ChevronUp aria-hidden="true" className="size-4" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function ReadingField({
  id,
  label,
  value,
  onChange,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold text-ink-muted uppercase">
        {label}
      </label>
      <input
        id={id}
        // `inputMode="numeric"` raises the digit keypad without the coercion and spinners of
        // `type="number"`. `autoComplete="off"`: a browser offering last week's mileage as a
        // suggestion is offering a wrong tax record.
        inputMode="numeric"
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="—"
        className="tabular mt-1 min-h-touch-xl w-full rounded-md border-2 border-hairline-strong bg-sunken px-3 text-lg font-semibold text-ink"
      />
    </div>
  )
}
