'use client'

import { useActionState } from 'react'
import { useFormStatus } from 'react-dom'

import { submitNoSaltReasonForm } from '@/actions/visits'
import { Button } from '@/components/ui/button'

// WHERE THE ANSWER TO THE PHONE CALL GOES (TURF-028 (d)).
//
// WHY THIS EXISTS. The worklist without it said "Ask Crew B" and had nowhere to put the reply, so every
// unexplained row was permanently unclearable — the failure `no-salt-exceptions.ts` argues in writing
// teaches the office that the whole screen is noise. `completeVisit` was the only writer of the column
// and `complete` is a terminal status, so the crew's 30-second window at 4am was the only chance
// anybody ever had to record it.
//
// 'use client' IS JUSTIFIED NARROWLY, the same way the reorder controls are: `useActionState` surfaces
// a rejection inline instead of navigating away from a worklist the operator is working down, and
// `useFormStatus` disables the control while one is in flight. WITHOUT JAVASCRIPT it is still a native
// form POSTing to a Server Action, and the degraded path is a full page reload with the reason saved.
//
// COLLAPSED BEHIND A DISCLOSURE, and that is not decoration. This panel can carry a season of rows; a
// textarea open on every one of them would push the list past a screen and bury the count that tells
// the owner whether to chase anyone. `<details>` rather than state, so the closed case is zero
// JavaScript and the open/close itself works before hydration.

export function NoSaltReasonForm({ visitId, crewName }: { visitId: string; crewName: string | null }) {
  const [state, formAction] = useActionState(submitNoSaltReasonForm, {})

  const error = state.result !== undefined && !state.result.ok ? state.result.error : null
  const fieldId = `no-salt-reason-${visitId}`

  return (
    <details className="mt-1.5">
      <summary className="inline-flex cursor-pointer list-none items-center text-xs font-semibold text-ink-muted underline decoration-dotted hover:text-ink">
        {/* NAMES THE ACT, not the widget. "Record what they said" is what the office is doing after
            hanging up the phone; "Add reason" describes a form. */}
        Record what they said
      </summary>

      <form action={formAction} className="mt-1.5">
        <input type="hidden" name="visitId" value={visitId} />

        <label htmlFor={fieldId} className="block text-xs text-ink-muted">
          {crewName === null
            ? 'What was applied and why. In their words.'
            : `What ${crewName} said, in their words.`}
        </label>

        <textarea
          id={fieldId}
          name="reason"
          rows={2}
          maxLength={300}
          required
          // The value is preserved across a rejection: `stringValues(formData)` rides back on the form
          // state, so a validation error does not make an office user retype a sentence they just read
          // off a phone call.
          defaultValue={typeof state.values?.reason === 'string' ? state.values.reason : ''}
          aria-describedby={`${fieldId}-hint`}
          className="mt-1 w-full resize-none rounded border border-hairline bg-canvas p-2 text-sm text-ink"
          placeholder="Freezing rain, sand did nothing on glaze ice."
        />

        {/* THE WORDING RULE, ON THE SCREEN. A crew member cannot bind a customer to accepting damage to
            their own beds (ADR-0016), so this field is a record of conditions and actions — never
            "customer agreed" and never an override. Said plainly here because the office is the party
            most tempted to write the defensive version. */}
        <p id={`${fieldId}-hint`} className="mt-1 text-xs text-ink-subtle">
          What the conditions were and what was done — not what anyone agreed to.
        </p>

        <SubmitButton />

        {error === null ? null : (
          // `role="status"`, not `alert`: this is the outcome of an action just taken, and an assertive
          // interruption on a routine save is noise. It also avoids colliding with Next's own route
          // announcer, which `getByRole('alert')` picks up (see equipment.spec.ts).
          <p role="status" className="mt-1 text-xs text-danger-ink">
            {error.message}
          </p>
        )}
      </form>
    </details>
  )
}

/** Split out because `useFormStatus` reads the enclosing form and must live inside it. */
function SubmitButton() {
  const { pending } = useFormStatus()

  return (
    <Button type="submit" variant="surface" size="sm" disabled={pending} className="mt-1.5">
      {pending ? 'Saving…' : 'Save the reason'}
    </Button>
  )
}
