'use client'

// CROSS-CREW HELP, recorded on the visit it happened on (TURF-045).
//
// 'use client' IS JUSTIFIED for the same reasons as visit-schedule-actions.tsx: `useActionState`
// keeps field errors and typed values across a failed attempt, and `useFormStatus` drives the pending
// label. WITHOUT JAVASCRIPT it still works — a native `<details>` around native form POSTs
// (ADR-0002), with every field rendered unconditionally so nothing required is ever hidden.
//
// ---------------------------------------------------------------------------
// WHY THIS IS AN OFFICE CONTROL AND NOT A CREW ONE
// ---------------------------------------------------------------------------
// Three places could own this capture and all three are defensible. The office won for phase 1
// because it is the path that keeps working when nobody taps anything: the office reconciles the day
// regardless, whereas the crew alternatives each have a cost we are not ready to pay. "We helped
// elsewhere" on the helping crew's tablet is the most accurate at the source, but it needs a way to
// pick a visit that is NOT on their route — a search surface for gloved hands at 4am that
// `green-thumb` and `field-scout` have not designed. "Another crew helped us" folds into the Complete
// flow with no new surface, but it is the helping crew's headcount entered by someone who may not
// know it.
//
// The table takes either, so a crew path can be added later without a migration. Recorded in
// TURF-045 rather than decided by omission.
//
// ---------------------------------------------------------------------------
// WHAT THIS FIXES, because the defect is live and was measured rather than reasoned about
// ---------------------------------------------------------------------------
// `/board` sums `visits.labor_hours` grouped by the VISIT's crew, so hours worked by an assisting
// crew are credited to NOBODY. On the seeded route for 2026-08-23 the board reads Crew A 4.07 hours
// while Crew A also worked 1.25 hours on Crew B's stop at Ridgeline Commons — their day understated
// by 23%. And because those hours inflate no one, the error cancels out of every total, so nothing on
// the screen looks wrong.
//
// CLAUDE.md names this as one of two standing rules under "Job costing is the spine": cross-crew help
// is recorded per VISIT, not per property. The schema always could. Nothing could write one.

import { useActionState, useState } from 'react'
import { useFormStatus } from 'react-dom'
import { HandHelping, Trash2 } from 'lucide-react'

import {
  submitRecordVisitAssistForm,
  submitRemoveVisitAssistForm,
  type VisitFormState,
} from '@/actions/visits'
import { Button } from '@/components/ui/button'
import type { CrewOption } from './visit-form-view-model'
import type { VisitAssist } from './property-view-model'

const EMPTY: VisitFormState = {}

const SELECT_CLASS =
  'min-h-touch w-full rounded-sm border-2 border-hairline-strong bg-surface px-3 text-sm text-ink'

const INPUT_CLASS =
  'min-h-touch w-full rounded-sm border-2 border-hairline-strong bg-surface px-3 text-sm text-ink'

function FieldError({ id, message }: { id: string; message?: string }) {
  if (message === undefined) return null
  return (
    <p id={id} className="text-sm font-medium text-danger-ink">
      {message}
    </p>
  )
}

/** Always in the DOM, so its text is announced when it arrives rather than being inserted with the
 *  region and missed. Same helper shape as visit-schedule-actions.tsx. */
function ErrorRegion({ id, message }: { id: string; message?: string }) {
  return (
    <div id={id} role="alert" aria-live="assertive">
      {message ? (
        <p className="rounded-sm border-2 border-danger bg-danger-soft px-3 py-2 text-sm font-medium text-danger-ink">
          {message}
        </p>
      ) : null}
    </div>
  )
}

/**
 * Remounts the form after a rejected attempt so `defaultValue` re-reads the echoed values.
 *
 * Same mechanism and same reason as visit-schedule-actions.tsx: React will not update a
 * `defaultValue` on an already-mounted input, so without a changing key a rejected attempt would
 * leave the operator's own numbers replaced by whatever was there before.
 */
function useAttemptKey(values: Record<string, string> | undefined): number {
  const [seen, setSeen] = useState<{ values: Record<string, string> | undefined; count: number }>({
    values: undefined,
    count: 0,
  })
  if (values !== seen.values) {
    setSeen({ values, count: seen.count + 1 })
    return seen.count + 1
  }
  return seen.count
}

function SubmitButton({ label, pendingLabel }: { label: string; pendingLabel: string }) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant="accent" size="field" disabled={pending}>
      {pending ? pendingLabel : label}
    </Button>
  )
}

export type VisitAssistActionsProps = {
  visitId: string
  /** Already-recorded assists, rendered above the form so a correction is visibly a correction. */
  assists: readonly VisitAssist[]
  /**
   * Crews that may be selected. ACTIVE ONLY, from `getCrewOptions` — a retired crew keeps its
   * history but cannot be given new work, and `resolveCrew` refuses one server-side anyway.
   */
  crewOptions: readonly CrewOption[]
  /** The crew already booked on this visit, excluded from the list. See below. */
  bookedCrewName: string | null
}

export function VisitAssistActions({
  visitId,
  assists,
  crewOptions,
  bookedCrewName,
}: VisitAssistActionsProps) {
  // THE CREW ALREADY ON THE VISIT IS NOT OFFERED. "Crew B helped Crew B" would add that crew's hours
  // to their own total twice, via two separate statements that cannot see each other, and the unique
  // index cannot catch it — the (visit, crew) pair is perfectly legal as far as the index is
  // concerned. `recordVisitAssist` refuses it server-side; removing it from the list is so the
  // operator never reaches a refusal they could not have predicted.
  //
  // Matched on the NAME because that is what the board and the thread display, and the composite FK
  // `visit_crew_assists_crew_fk` pins name to id so the two cannot disagree (TURF-031).
  const selectable = crewOptions.filter((crew) => crew.name !== bookedCrewName)

  // Nothing to offer and nothing recorded: render nothing rather than an empty disclosure. A crew of
  // one has no other crew to be helped by.
  if (selectable.length === 0 && assists.length === 0) return null

  return (
    <details className="mt-1">
      {/* BEHIND A DISCLOSURE, like cancel and reschedule. This is a per-visit annotation an operator
          reaches for occasionally; open by default it would add a form to all 25 rows of a season's
          thread and bury the record itself. `<summary>` keeps it keyboard-operable and working with
          no JavaScript. */}
      <summary className="inline-flex min-h-6 cursor-pointer items-center gap-1.5 text-sm text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-primary">
        <HandHelping aria-hidden="true" className="size-4 shrink-0" />
        {assists.length === 0
          ? 'Record help from another crew'
          : /* The count is stated on the closed summary so an operator scanning the thread can see
               that a visit carries an assist without opening every row. */
            `Helped by ${assists.map((assist) => assist.crewName).join(', ')}`}
      </summary>

      <div className="mt-2 max-w-md rounded-sm border border-hairline-strong bg-sunken p-3">
        {assists.length > 0 ? (
          <ul className="mb-3 space-y-1.5">
            {assists.map((assist) => (
              <li
                key={assist.crewId}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink"
              >
                <span className="font-semibold">{assist.crewName}</span>
                {/* STATED AS UNKNOWN RATHER THAN OMITTED. `visit_crew_assists_size_needs_hours`
                    allows hours without a headcount on purpose — the office often knows a crew came
                    for the afternoon without knowing whether two or three of them did. Rendering
                    nothing would make partial knowledge indistinguishable from a complete record. */}
                <span className="tabular text-ink-muted">
                  {assist.hoursLabel ?? 'hours not recorded'}
                </span>
                <span className="text-ink-muted">{assist.peopleLabel ?? 'headcount unknown'}</span>
                <RemoveAssistForm visitId={visitId} crewId={assist.crewId} crewName={assist.crewName} />
              </li>
            ))}
          </ul>
        ) : null}

        {selectable.length > 0 ? (
          <RecordAssistForm visitId={visitId} crewOptions={selectable} assists={assists} />
        ) : null}
      </div>
    </details>
  )
}

function RecordAssistForm({
  visitId,
  crewOptions,
  assists,
}: {
  visitId: string
  crewOptions: readonly CrewOption[]
  assists: readonly VisitAssist[]
}) {
  const [state, formAction] = useActionState(submitRecordVisitAssistForm, EMPTY)

  const error = state.result && !state.result.ok ? state.result.error : undefined
  const fields = error?.fields ?? {}
  const submitted = state.values ?? {}
  const attemptKey = useAttemptKey(state.values)

  const crewId = `assist-crew-${visitId}`
  const hoursId = `assist-hours-${visitId}`
  const sizeId = `assist-size-${visitId}`

  // NO SUCCESS MESSAGE, for the same structural reason the cancel form documents: `recordVisitAssist`
  // revalidates this path, so on success the list above re-renders carrying the new row. The
  // confirmation is the record itself changing, which is a stronger claim than a sentence saying it
  // did.

  return (
    <form key={attemptKey} action={formAction} noValidate className="space-y-3">
      <ErrorRegion id={`assist-error-${visitId}`} message={error?.message} />

      {/* Trusted exactly as little as a query parameter: the schema re-parses it as a uuid and the
          action re-authorizes at the row level (ADR-0002). */}
      <input type="hidden" name="visitId" value={visitId} />

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <label htmlFor={crewId} className="block text-sm font-bold text-ink">
            Which crew helped?
          </label>
          <select
            id={crewId}
            name="crewId"
            required
            // No default. A mis-tap that reaches the button submits an empty value and is rejected,
            // so recording help is always a choice somebody made.
            defaultValue={submitted.crewId ?? ''}
            aria-invalid={fields.crewId !== undefined || undefined}
            className={SELECT_CLASS}
          >
            <option value="" disabled>
              Choose a crew…
            </option>
            {crewOptions.map((crew) => (
              <option key={crew.id} value={crew.id}>
                {/* A crew already recorded stays in the list — re-selecting it UPDATES its row
                    (`onConflictDoUpdate`), which is how an operator fixes "actually it was 2 hours".
                    Labelled so that is predictable rather than surprising. */}
                {crew.name}
                {assists.some((assist) => assist.crewId === crew.id) ? ' (update)' : ''}
              </option>
            ))}
          </select>
          <FieldError id={`${crewId}-error`} message={fields.crewId} />
        </div>

        <div className="space-y-1.5">
          <label htmlFor={hoursId} className="block text-sm font-bold text-ink">
            Hours they worked
          </label>
          <input
            id={hoursId}
            name="laborHours"
            type="text"
            inputMode="decimal"
            required
            placeholder="1.25"
            defaultValue={submitted.laborHours ?? ''}
            aria-invalid={fields.laborHours !== undefined || undefined}
            aria-describedby={`${hoursId}-hint`}
            className={INPUT_CLASS}
          />
          {/* THE DEFINITION, stated, because it is the one field an operator can be wrong about
              without noticing. Hours here mean the same as `visits.labor_hours`: summed across their
              people, so two people for an hour is 2.00, not 1.00. Getting this wrong moves the number
              in both directions at once — it flatters the crew that was helped and penalises the crew
              that helped. */}
          <p id={`${hoursId}-hint`} className="text-xs text-ink-muted">
            All of their people added up — two of them for an hour is 2.00.
          </p>
          <FieldError id={`${hoursId}-error`} message={fields.laborHours} />
        </div>

        <div className="space-y-1.5">
          <label htmlFor={sizeId} className="block text-sm font-bold text-ink">
            How many came
          </label>
          <input
            id={sizeId}
            name="assistingCrewSize"
            type="number"
            inputMode="numeric"
            min={1}
            max={20}
            placeholder="Optional"
            defaultValue={submitted.assistingCrewSize ?? ''}
            aria-invalid={fields.assistingCrewSize !== undefined || undefined}
            aria-describedby={`${sizeId}-hint`}
            className={INPUT_CLASS}
          />
          {/* OPTIONAL, AND THE ASYMMETRY IS THE SCHEMA'S. `visit_crew_assists_size_needs_hours`
              permits hours without a headcount and refuses a headcount without hours: 3 people for an
              unknown duration cannot be added to anyone's worker-hours, while hours alone still move
              the total. So the form may be submitted without this, and says so. */}
          <p id={`${sizeId}-hint`} className="text-xs text-ink-muted">
            Leave blank if you don’t know.
          </p>
          <FieldError id={`${sizeId}-error`} message={fields.assistingCrewSize} />
        </div>
      </div>

      <SubmitButton label="Record help" pendingLabel="Recording…" />
    </form>
  )
}

/**
 * Remove an assist recorded in error.
 *
 * A HARD DELETE server-side, and that is correct for this row specifically. A visit and a photo are
 * soft-deleted because they are liability records that outlive convenience; an assist is a costing
 * annotation the office added and can simply be wrong about. There is no external claim it
 * evidences, a soft-deleted one would need every costing query to remember to filter it, and the row
 * is trivially re-creatable from the form directly above.
 *
 * NO CONFIRMATION DIALOG, deliberately. The ceremony a destructive control earns is proportional to
 * what is lost, and what is lost here is one number an operator can retype in ten seconds — the same
 * argument visit-schedule-actions.tsx makes for cancel, which is a far heavier action and still has
 * no `confirm()`. Over-armouring a routine correction reliably teaches people to click through
 * confirmations.
 */
function RemoveAssistForm({
  visitId,
  crewId,
  crewName,
}: {
  visitId: string
  crewId: string
  crewName: string
}) {
  const [state, formAction] = useActionState(submitRemoveVisitAssistForm, EMPTY)
  const error = state.result && !state.result.ok ? state.result.error : undefined

  return (
    <form action={formAction} className="contents">
      <input type="hidden" name="visitId" value={visitId} />
      <input type="hidden" name="crewId" value={crewId} />
      <Button
        type="submit"
        variant="surface"
        size="sm"
        // Named, not just "Remove": a thread row can carry several assists, and three identical
        // "Remove" buttons is a screen-reader user guessing which is which.
        aria-label={`Remove ${crewName}'s help from this visit`}
      >
        <Trash2 aria-hidden="true" className="size-3.5" />
        Remove
      </Button>
      {/* Inline rather than in a shared region: the failure belongs to this row's button, and the
          list may hold several. */}
      {error ? <span className="text-sm font-medium text-danger-ink">{error.message}</span> : null}
    </form>
  )
}
