'use client'

// CANCEL AND RESCHEDULE, on the visit the operator is already looking at.
//
// 'use client' IS JUSTIFIED: `useActionState` keeps each form's field errors and typed values across
// a failed attempt, `useFormStatus` drives the pending label, and `useState` drives the disclosure
// plus the billability emphasis. WITHOUT JAVASCRIPT both forms still submit — they are native
// `<details>` elements wrapping native form POSTs (ADR-0002), and every field is rendered
// unconditionally, so nothing required is ever hidden. The hooks degrade to "no inline errors, no
// pending label"; the disclosure degrades to a `<details>` the browser opens by itself.
//
// ---------------------------------------------------------------------------
// JUDGEMENT CALL 2 — where these live, and how hard they are to hit by accident
// ---------------------------------------------------------------------------
//
// WHERE: inline in the activity thread, on the row for the visit itself. Cancelling and rescheduling
// take a visit as their subject, and the thread is where the operator has just identified it —
// routing to /visits/[id]/cancel would make them re-find a row they had already found, and would
// hand a URL that destroys scheduled work to anything that crawls or prefetches links.
//
// HOW HARD TO HIT: THREE deliberate steps for cancel, and no confirm() dialog anywhere.
//
//   1. The controls are behind a closed `<details>`, so neither is one tap from the thread.
//   2. Cancel requires choosing a REASON from a select that starts on no valid value. There is no
//      default, so a mis-tap that reached the button submits nothing — the enum requirement the
//      domain layer already imposes doubles as the accident guard, which is better than a dialog
//      because it produces a REPORT ("how many did we cancel for scheduling errors") rather than
//      just friction.
//   3. The submit button is `variant="danger"` and says what it does.
//
// WHAT I DID NOT DO, and why: no window.confirm, no type-the-address-to-confirm, no two-stage "are
// you sure". This is an office user at a desktop who meant to open a disclosure, pick a reason from a
// list and press a red button — the ceremony a gloved crew member needs at 4am on a tablet would
// here be three extra interactions on a routine task, and the reliable outcome of over-armouring a
// routine task is that people stop reading the confirmation. A cancel is also RECOVERABLE in the way
// that matters: the visit is not deleted, it is `canceled` with a reason and an actor, and the office
// can book a new one. Nothing is destroyed that a re-book does not restore.
//
// Reschedule gets a lighter touch — one step less emphasis, an accent rather than danger button —
// because it does not end anything. It creates.

import { useActionState, useState } from 'react'
import { useFormStatus } from 'react-dom'

import {
  submitCancelVisitForm,
  submitRescheduleVisitForm,
  type VisitFormState,
} from '@/actions/visits'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import {
  CANCEL_REASONS,
  CANCEL_REASON_LABEL,
  SKIP_REASONS,
  SKIP_REASON_LABEL,
  needsBillabilityAnswer,
  type CrewOption,
  type SkipReason,
} from './visit-form-view-model'

const EMPTY: VisitFormState = {}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (message === undefined) return null
  return (
    <p id={id} className="text-sm font-medium text-danger-ink">
      {message}
    </p>
  )
}

function SubmitButton({
  label,
  pendingLabel,
  variant,
}: {
  label: string
  pendingLabel: string
  variant: 'danger' | 'accent'
}) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant={variant} size="sm" disabled={pending}>
      {pending ? pendingLabel : label}
    </Button>
  )
}

const SELECT_CLASS =
  'min-h-touch w-full rounded-sm border-2 border-hairline-strong bg-surface px-3 text-sm text-ink'

const NOTE_CLASS =
  'w-full rounded-sm border-2 border-hairline-strong bg-surface px-3 py-2 text-sm text-ink'

/** A live error region that is always in the DOM, so its text is announced when it arrives rather
 *  than being inserted along with the region and missed. */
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
 * A key that changes when a NEW action response arrives, used to remount the form.
 *
 * WHY A REMOUNT IS NEEDED AT ALL: React 19 RESETS a form once its action completes — uncontrolled
 * fields included — and that reset lands after the re-render, so a `defaultValue` restored from the
 * echoed values was written and then wiped. Verified against the running app: the date came back
 * populated and the reason select came back blank. Binding `value` does not help, because the reset is
 * a DOM operation on the form element itself.
 *
 * Implemented with the sanctioned "adjusting state when a prop changes" pattern rather than a ref:
 * `react-hooks/refs` forbids reading or writing a ref during render, and it is right to — a ref
 * mutated in render does not participate in React's re-render bookkeeping. React discards the
 * in-progress render and redoes it immediately, before anything reaches the DOM.
 *
 * The counter increments per RESPONSE, not per keystroke: `state.values` is a fresh object only when
 * the server answers, so typing never remounts the form mid-edit. It counts rather than reusing the
 * object identity as a key because two identical rejected submissions are two responses that both
 * need the fields put back.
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

// ---------------------------------------------------------------------------
// Cancel
// ---------------------------------------------------------------------------

function CancelForm({ visitId }: { visitId: string }) {
  const [state, formAction] = useActionState(submitCancelVisitForm, EMPTY)

  const error = state.result && !state.result.ok ? state.result.error : undefined
  const fields = error?.fields ?? {}
  // A rejected attempt must not clear what the operator chose — see `VisitFormState.values`.
  const submitted = state.values ?? {}
  const attemptKey = useAttemptKey(state.values)

  // THERE IS DELIBERATELY NO SUCCESS MESSAGE HERE, and it took the e2e to notice why one is
  // impossible. `cancelVisit` calls `revalidatePath('/properties/[id]')`, so on success the thread
  // re-renders with the visit `canceled` — which is terminal, so `VisitScheduleActions` returns null
  // and this entire form unmounts. A success branch would be unreachable code that a reader would
  // trust. The confirmation is the ROW ITSELF changing to "canceled" with its reason, which is a
  // better confirmation than a sentence: it is the actual record state, not a claim about it.

  const reasonId = `cancel-reason-${visitId}`

  return (
    <form key={attemptKey} action={formAction} noValidate className="space-y-3">
      <ErrorRegion id={`cancel-error-${visitId}`} message={error?.message} />

      {/* Client-supplied and trusted exactly as little as a query parameter: `cancelVisitSchema`
          re-parses it as a uuid and `cancelVisit` re-authorizes at the row level. */}
      <input type="hidden" name="visitId" value={visitId} />

      <div className="space-y-1.5">
        <label htmlFor={reasonId} className="block text-sm font-bold text-ink">
          Why is it canceled?
        </label>
        <p id={`${reasonId}-hint`} className="text-sm text-ink-muted">
          A list, not a note — “how many did we cancel because we booked them wrong” is a question
          the owner asks, and free text cannot be grouped.
        </p>
        <select
          id={reasonId}
          name="reason"
          required
          // NO DEFAULT, and this is the accident guard rather than a dialog: a mis-tap that reaches
          // the button submits an empty value and is rejected, so cancelling is always a choice
          // somebody made. On a REJECTED attempt the chosen reason is restored, which is not the same
          // as defaulting one: it echoes a choice already made rather than making it for them.
          defaultValue={submitted.reason ?? ''}
          aria-invalid={fields.reason !== undefined || undefined}
          aria-describedby={`${reasonId}-hint`}
          className={SELECT_CLASS}
        >
          <option value="" disabled>
            Choose a reason…
          </option>
          {CANCEL_REASONS.map((reason) => (
            <option key={reason} value={reason}>
              {CANCEL_REASON_LABEL[reason]}
            </option>
          ))}
        </select>
      </div>
      <FieldError id={`cancel-reason-error-${visitId}`} message={fields.reason} />

      <div className="space-y-1.5">
        <label htmlFor={`cancel-note-${visitId}`} className="block text-sm font-bold text-ink">
          Note (optional)
        </label>
        <textarea
          id={`cancel-note-${visitId}`}
          name="note"
          rows={2}
          maxLength={2000}
          defaultValue={submitted.note ?? ''}
          className={NOTE_CLASS}
        />
        <FieldError id={`cancel-note-error-${visitId}`} message={fields.note} />
      </div>

      <SubmitButton label="Cancel this visit" pendingLabel="Cancelling…" variant="danger" />
    </form>
  )
}

// ---------------------------------------------------------------------------
// Reschedule
// ---------------------------------------------------------------------------

/**
 * JUDGEMENT CALL 3 — the original visit's skip reason, and its billability.
 *
 * ASKED IN THIS FORM, NOT INFERRED. The domain layer requires a skip reason for the original visit
 * because the reschedule is a SKIP plus a new visit, and "how many mows did rain cost us in July" is
 * a report that reads exactly this column. There is no context here to infer it from: the office
 * moves a visit for rain, for a locked gate, and because a customer asked, and those are different
 * facts with different billing consequences. Guessing "rain" because it is the common one would
 * quietly file every customer-requested move as weather.
 *
 * AND THE BILLABILITY QUESTION IS ASKED EXPLICITLY, WITH NO DEFAULT SELECTED. `customer_request` and
 * `gate_locked_no_access` are billable or not depending on whose fault it was, and the domain layer
 * REFUSES to default it (resolveSkip). It is right to refuse: defaulting to billable charges a
 * customer for our own scheduling mistake, and defaulting to not-billable forgives a real
 * same-day-cancellation fee. Both are silent money.
 *
 * So the radios are rendered with NEITHER checked — absent from FormData means "not answered", which
 * is what makes the server reject rather than assume (`decodeBillable` in src/actions/visits.ts).
 * They are rendered UNCONDITIONALLY, because without JS this component cannot know which reason is
 * selected, and a hidden required input is unfillable while a visible irrelevant one is merely
 * ignored — the domain layer discards the answer for rain, equipment failure and unsafe conditions,
 * where billability is not the caller's choice at all. With JS the group gains a "Required for this
 * reason" emphasis when the chosen reason needs it, which is polish on top of a correct default.
 */
function RescheduleForm({
  visitId,
  crews,
}: {
  visitId: string
  crews: readonly CrewOption[]
}) {
  const [state, formAction] = useActionState(submitRescheduleVisitForm, EMPTY)
  // WHICH REASON IS SELECTED, for the "Required for this reason" emphasis only — the select itself is
  // uncontrolled, and the server is the authority either way.
  //
  // Held as "the operator's choice, or else what they last submitted". NOT seeded through
  // `useState`'s initial value: this component does not remount between attempts, so an initial value
  // is read once and would never pick up the rejected submission — which is the one case that matters,
  // because a missing billability answer is precisely what sends you back here and the emphasis
  // explaining why must survive the round trip. `null` means "not touched since the last response",
  // which is what lets the echoed value win without freezing the operator out of changing it.
  const [chosenReason, setChosenReason] = useState<SkipReason | '' | null>(null)
  const echoedReason = state.values?.reason
  const reason: SkipReason | '' =
    chosenReason ??
    (echoedReason !== undefined && (SKIP_REASONS as readonly string[]).includes(echoedReason)
      ? (echoedReason as SkipReason)
      : '')

  const error = state.result && !state.result.ok ? state.result.error : undefined
  const fields = error?.fields ?? {}
  const submitted = state.values ?? {}
  const attemptKey = useAttemptKey(state.values)

  // No success branch, for the same reason as `CancelForm`: a successful reschedule leaves the
  // original `skipped`, which is terminal, so this form unmounts. The confirmation is the row turning
  // into "skipped — rain. Not billed. Rescheduled to <date>" with a link to the replacement, which is
  // the rain-delay chain the thread already knows how to render.

  const billabilityIsRequired = reason !== '' && needsBillabilityAnswer(reason)
  const reasonId = `reschedule-reason-${visitId}`
  const billableGroupId = `reschedule-billable-${visitId}`

  return (
    <form
      key={attemptKey}
      action={formAction}
      noValidate
      className="space-y-3"
    >
      <ErrorRegion id={`reschedule-error-${visitId}`} message={error?.message} />

      <input type="hidden" name="visitId" value={visitId} />

      {/*
        THE SHAPE OF THIS OPERATION, SAID OUT LOUD, because the form must not read like an edit.

        A reschedule does not move this visit. It SKIPS this one with a reason and creates a NEW
        visit on the new date, with the original pointing at the replacement. That is what keeps a
        rain delay visible as a rain delay instead of erasing it into a visit that was always on
        Thursday (src/domain/visits/status.ts — terminal means immutable).
      */}
      <p className="rounded-sm border border-hairline bg-sunken px-3 py-2 text-sm text-ink-muted">
        This books a <span className="font-medium text-ink">new visit</span> on the new date and marks
        this one skipped, linked to it. The original stays on the record — that is how a rain delay
        stays visible in the season’s numbers.
      </p>

      <TextField
        id={`reschedule-date-${visitId}`}
        name="scheduledDate"
        label="New date"
        // No default on a FIRST render: the new date is the decision being made, and pre-filling
        // tomorrow would make the commonest wrong answer the easiest one. Restored after a rejection,
        // because the billability error below is a GUARANTEED second pass for two of the six reasons
        // and retyping the date each time is the friction that makes people stop using the form.
        type="date"
        required
        defaultValue={submitted.scheduledDate ?? ''}
        describedBy={fields.scheduledDate ? `reschedule-date-error-${visitId}` : undefined}
        isInvalid={fields.scheduledDate !== undefined}
      />
      <FieldError id={`reschedule-date-error-${visitId}`} message={fields.scheduledDate} />

      <div className="space-y-1.5">
        <label htmlFor={reasonId} className="block text-sm font-bold text-ink">
          Why is it moving?
        </label>
        <p id={`${reasonId}-hint`} className="text-sm text-ink-muted">
          Recorded against the original visit. This is the column the rain-day report reads.
        </p>
        <select
          id={reasonId}
          name="reason"
          required
          defaultValue={submitted.reason ?? ''}
          onChange={(event) => {
            const next = event.target.value
            // Narrowed against the domain enum rather than cast: an unrecognised value leaves the
            // state as '' and the emphasis off, and the server re-parses regardless.
            setChosenReason(
              (SKIP_REASONS as readonly string[]).includes(next) ? (next as SkipReason) : '',
            )
          }}
          aria-invalid={fields.reason !== undefined || undefined}
          aria-describedby={`${reasonId}-hint`}
          className={SELECT_CLASS}
        >
          <option value="" disabled>
            Choose a reason…
          </option>
          {SKIP_REASONS.map((skipReason) => (
            <option key={skipReason} value={skipReason}>
              {SKIP_REASON_LABEL[skipReason]}
            </option>
          ))}
        </select>
      </div>
      <FieldError id={`reschedule-reason-error-${visitId}`} message={fields.reason} />

      <fieldset
        className="space-y-2 rounded-sm border border-hairline px-3 py-2"
        aria-describedby={`${billableGroupId}-hint`}
      >
        <legend className="px-1 text-sm font-bold text-ink">
          Is the original still billable?
          {billabilityIsRequired ? (
            <span className="ml-1.5 font-medium text-danger-ink">Required for this reason</span>
          ) : null}
        </legend>
        <p id={`${billableGroupId}-hint`} className="text-sm text-ink-muted">
          Only asked when it genuinely depends — a customer request or a locked gate is billable if it
          was their error, not if it was ours. Rain, equipment failure and unsafe conditions are never
          billable and this answer is ignored for them.
        </p>
        {/* Neither is checked. Absent means "not answered", which the server turns into an error for
            the two reasons that need one — see the note above this component. */}
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="radio" name="isBillable" value="billable" className="size-4" />
            Bill it
          </label>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="radio" name="isBillable" value="not_billable" className="size-4" />
            Don’t bill it
          </label>
        </div>
        <FieldError id={`reschedule-billable-error-${visitId}`} message={fields.isBillable} />
      </fieldset>

      {/*
        CREW REASSIGNMENT, OPTIONAL. A rained-out Tuesday route often comes back on a day another
        crew is closer to, so the replacement does not have to inherit the original's crew — but
        "same crew" is the common answer and therefore the default.

        The VALUE is the crew's uuid; the label is resolved server-side, because `visits` stores both
        `crew_id` and `assigned_crew` bound by a composite FK and the pair cannot be allowed to
        disagree (src/actions/visits.ts § resolveCrew).
      */}
      <div className="space-y-1.5">
        <label
          htmlFor={`reschedule-crew-${visitId}`}
          className="block text-sm font-bold text-ink"
        >
          Crew for the new visit
        </label>
        <select
          id={`reschedule-crew-${visitId}`}
          name="crewId"
          defaultValue={submitted.crewId ?? ''}
          aria-invalid={fields.crewId !== undefined || undefined}
          className={SELECT_CLASS}
        >
          <option value="">Same crew as this visit</option>
          {crews.map((crew) => (
            <option key={crew.id} value={crew.id}>
              {crew.name}
            </option>
          ))}
        </select>
        <FieldError id={`reschedule-crew-error-${visitId}`} message={fields.crewId} />
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor={`reschedule-note-${visitId}`}
          className="block text-sm font-bold text-ink"
        >
          Note (optional)
        </label>
        <textarea
          id={`reschedule-note-${visitId}`}
          name="note"
          rows={2}
          maxLength={2000}
          defaultValue={submitted.note ?? ''}
          className={NOTE_CLASS}
        />
        <FieldError id={`reschedule-note-error-${visitId}`} message={fields.note} />
      </div>

      <SubmitButton label="Move to the new date" pendingLabel="Moving…" variant="accent" />
    </form>
  )
}

// ---------------------------------------------------------------------------
// The disclosure pair
// ---------------------------------------------------------------------------

function Disclosure({
  summary,
  children,
}: {
  summary: string
  children: React.ReactNode
}) {
  return (
    // A native <details>. It is keyboard operable, announced as a disclosure, and open/closed
    // without JavaScript — the three things a div-plus-onClick would have to rebuild with ARIA
    // (docs/standards.md § Accessibility: semantic HTML first).
    <details className="group">
      <summary className="inline-flex min-h-touch cursor-pointer items-center text-sm font-medium text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-primary">
        {summary}
      </summary>
      <div className="mt-3 max-w-md">{children}</div>
    </details>
  )
}

/**
 * The scheduling controls for ONE visit in the activity thread.
 *
 * Renders nothing for a terminal visit. A complete, skipped or canceled visit cannot be cancelled or
 * moved — the domain layer would reject it (`isTerminalStatus`) — so offering the control would be
 * an affordance whose only outcome is an error message. This is UI agreement with the rule, not
 * enforcement of it: the action re-checks, because the row can reach a terminal state between this
 * render and the POST.
 */
export function VisitScheduleActions({
  visitId,
  status,
  crews,
}: {
  visitId: string
  status: 'scheduled' | 'in_progress' | 'complete' | 'skipped' | 'canceled'
  crews: readonly CrewOption[]
}) {
  if (status !== 'scheduled' && status !== 'in_progress') return null

  return (
    <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
      <Disclosure summary="Move to another day">
        <RescheduleForm visitId={visitId} crews={crews} />
      </Disclosure>
      <Disclosure summary="Cancel this visit">
        <CancelForm visitId={visitId} />
      </Disclosure>
    </div>
  )
}
