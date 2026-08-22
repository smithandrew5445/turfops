'use client'

// 'use client' IS JUSTIFIED, AND IT IS NOT WHAT MAKES THESE FORMS SUBMIT.
//
// Required justification per docs/standards.md § React and Next.js. Two hooks need a client
// boundary and neither is load-bearing for submitting:
//
//   useActionState — holds the failure Result across attempts so each field error renders inline
//                    against the input that caused it, and preserves what was typed.
//   useFormStatus  — the disable-on-submit and the visible pending label, so a foreman on a slow
//                    shop connection does not click Record twice and try to write two spans.
//
// WITHOUT JAVASCRIPT BOTH FORMS STILL SUBMIT. `<form action={serverAction}>` is a native form POST
// through Next's progressive-enhancement path (ADR-0002); the hooks degrade to "no inline errors, no
// pending label". The destination picker is a native <select> whose empty option means "nobody", so
// the release/reassign branch is decided by the SERVER from the submitted value and not by client
// code that may never have loaded.
//
// EVERY VALIDATION HERE IS A CONVENIENCE. The authority is `assignEquipmentSchema` /
// `releaseEquipmentSchema` / `reassignEquipmentSchema` plus the overlap and open-row checks in the
// action, because a Server Action is a public URL and a narrowed dropdown protects nothing.

import { useActionState } from 'react'
import { useFormStatus } from 'react-dom'

import {
  submitAssignEquipmentForm,
  submitMoveEquipmentForm,
  type AssignmentFormState,
} from '@/actions/crew-assignments'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import type { CrewOption } from './visit-form-view-model'

const EMPTY: AssignmentFormState = {}

/** A field-level error beside its input, pointed at by aria-describedby so it is announced when the
 *  control is reached rather than only visible. */
function FieldError({ id, message }: { id: string; message?: string }) {
  if (message === undefined) return null
  return (
    <p id={id} className="text-sm font-medium text-danger-ink">
      {message}
    </p>
  )
}

/**
 * THE ERROR REGION IS ALWAYS IN THE DOM. A live region inserted at the same moment its text appears
 * is frequently not announced at all — the screen reader has nothing to observe changing. An empty
 * container that later fills is announced reliably.
 */
function ErrorRegion({ id, message }: { id: string; message?: string }) {
  return (
    <div id={id} role="alert" aria-live="assertive">
      {message === undefined ? null : (
        <p className="rounded-sm border-2 border-danger bg-danger-soft px-3.5 py-3 text-base font-medium text-danger-ink">
          {message}
        </p>
      )}
    </div>
  )
}

function SubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant="accent" size="lg" disabled={pending}>
      {pending ? 'Recording…' : label}
    </Button>
  )
}

function CrewSelect({
  id,
  crews,
  label,
  hint,
  includeNobody,
  isInvalid,
  describedBy,
}: {
  id: string
  crews: readonly CrewOption[]
  label: string
  hint: string
  /** The release half of the move form — see the note on `submitMoveEquipmentForm`. */
  includeNobody: boolean
  isInvalid: boolean
  describedBy?: string
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-display text-sm font-bold tracking-wide text-ink">
        {label}
      </label>
      <p id={`${id}-hint`} className="text-sm text-ink-muted">
        {hint}
      </p>
      <select
        id={id}
        name="crewId"
        required={!includeNobody}
        defaultValue=""
        aria-invalid={isInvalid || undefined}
        aria-describedby={[`${id}-hint`, describedBy].filter(Boolean).join(' ')}
        className={`min-h-touch w-full rounded-sm border-2 bg-surface px-3 text-base text-ink ${
          isInvalid ? 'border-danger' : 'border-hairline-strong'
        }`}
      >
        {includeNobody ? (
          // FIRST AND DEFAULT, because it is the commonest single answer over a year: the blade comes
          // off in April and goes on a stand. Selecting it makes this a RELEASE.
          <option value="">Nobody — it came off</option>
        ) : (
          <option value="">Choose a crew…</option>
        )}
        {crews.map((crew) => (
          <option key={crew.id} value={crew.id}>
            {crew.name}
          </option>
        ))}
      </select>
    </div>
  )
}

/**
 * ASSIGN A MACHINE THAT NOBODY CURRENTLY HAS.
 *
 * Rendered only when there is no open span — the one-open-assignment invariant made visible as an
 * absent control rather than as an error message. The action re-checks it and names the holding crew
 * anyway, because a screen that renders no button protects nothing.
 */
export function AssignmentAssignForm({
  equipmentId,
  crews,
}: {
  equipmentId: string
  crews: readonly CrewOption[]
}) {
  const [state, formAction] = useActionState(submitAssignEquipmentForm, EMPTY)
  const error = state.result && !state.result.ok ? state.result.error : undefined
  const fields = error?.fields ?? {}

  return (
    <form action={formAction} noValidate className="max-w-xl space-y-4">
      <ErrorRegion id="assignment-assign-error" message={error?.message} />

      {/* Client-supplied and trusted exactly as little as a query parameter — the schema re-parses
          it as a uuid and the action re-authorizes. */}
      <input type="hidden" name="equipmentId" value={equipmentId} />

      <CrewSelect
        id="assignment-crew"
        crews={crews}
        label="Which crew is taking it"
        hint="Only active crews. A retired crew keeps the spans it already held."
        includeNobody={false}
        isInvalid={fields.crewId !== undefined}
        describedBy={fields.crewId ? 'assignment-crew-error' : undefined}
      />
      <FieldError id="assignment-crew-error" message={fields.crewId} />

      <TextField
        id="assignment-assigned-on"
        name="assignedOn"
        label="The day it changed hands"
        // BACKDATING IS THE NORMAL CASE and the hint says so, because a foreman who thinks the field
        // means "today" will record Wednesday's date for Monday's move and shift two days of work
        // onto the wrong machine in the right-sizing comparison.
        hint="Backdate it freely — the day the machine actually moved, not the day you are typing this."
        type="date"
        required
        describedBy={fields.assignedOn ? 'assignment-assigned-on-error' : undefined}
        isInvalid={fields.assignedOn !== undefined}
      />
      <FieldError id="assignment-assigned-on-error" message={fields.assignedOn} />

      <div className="space-y-1.5">
        <label
          htmlFor="assignment-reason"
          className="block font-display text-sm font-bold tracking-wide text-ink"
        >
          Why (optional)
        </label>
        <p id="assignment-reason-hint" className="text-sm text-ink-muted">
          “Season start — Crew A on the 36″ for the tight Cedar Ridge lots.” Optional here; required
          when it moves on, because that boundary is what gets read a year later.
        </p>
        <textarea
          id="assignment-reason"
          name="reason"
          rows={2}
          maxLength={2000}
          aria-describedby="assignment-reason-hint"
          aria-invalid={fields.reason !== undefined || undefined}
          className="w-full rounded-sm border-2 border-hairline-strong bg-surface px-3.5 py-2 text-base text-ink"
        />
        <FieldError id="assignment-reason-error" message={fields.reason} />
      </div>

      <SubmitButton label="Assign it" />
    </form>
  )
}

/**
 * MOVE OR RELEASE THE MACHINE — one form, judgement call 2.
 *
 * The foreman's sentence is "the stander went to Crew B on Monday", which is ONE fact, so this is
 * one form with one date. The destination picker's first option is "Nobody — it came off", which
 * makes a release the same interaction as a move.
 *
 * THE APPEND-ONLY NATURE IS STATED, not merely implemented. The note under the button says exactly
 * what will happen to the rows, because the risk this ticket is guarding against is a UI that reads
 * like an editable dropdown: an operator who believes they are changing a field will not think twice
 * about "correcting" the crew on a span from June, and the boundary the comparison rests on would be
 * gone. Telling them "this closes Crew A's span and opens Crew B's" is what makes the history legible
 * as history.
 *
 * THERE IS NO CONTROL ANYWHERE THAT EDITS AN OPEN SPAN'S CREW, and no action behind one. That is the
 * ticket's explicit prohibition and it is enforced by the absence of a schema for it, not by the
 * absence of a button.
 */
export function AssignmentMoveForm({
  assignmentId,
  currentCrewName,
  crews,
}: {
  assignmentId: string
  currentCrewName: string
  /** Already excludes nothing — the action rejects a move to the crew that already has it, with a
   *  message telling the operator to release it instead. Kept in the list deliberately: silently
   *  omitting the current crew makes the picker look wrong to someone checking their own work. */
  crews: readonly CrewOption[]
}) {
  const [state, formAction] = useActionState(submitMoveEquipmentForm, EMPTY)
  const error = state.result && !state.result.ok ? state.result.error : undefined
  const fields = error?.fields ?? {}

  // The overlap and range errors name whichever date field the action was parsing, so the inline
  // message is looked up under any of the three keys.
  const dateError = fields.movedOn ?? fields.handoverOn ?? fields.releasedOn ?? fields.assignedOn

  return (
    <form action={formAction} noValidate className="max-w-xl space-y-4">
      <ErrorRegion id="assignment-move-error" message={error?.message} />

      <input type="hidden" name="assignmentId" value={assignmentId} />

      <CrewSelect
        id="assignment-move-crew"
        crews={crews}
        label="Where it went"
        hint={`${currentCrewName} has it now. Choose the crew it moved to, or “Nobody” if it came off and went on a stand.`}
        includeNobody
        isInvalid={fields.crewId !== undefined}
        describedBy={fields.crewId ? 'assignment-move-crew-error' : undefined}
      />
      <FieldError id="assignment-move-crew-error" message={fields.crewId} />

      <TextField
        id="assignment-moved-on"
        name="movedOn"
        label="The day it moved"
        hint="Backdate it freely — Monday’s move recorded on Wednesday still belongs on Monday."
        type="date"
        required
        describedBy={dateError ? 'assignment-moved-on-error' : undefined}
        isInvalid={dateError !== undefined}
      />
      <FieldError id="assignment-moved-on-error" message={dateError} />

      <div className="space-y-1.5">
        <label
          htmlFor="assignment-move-reason"
          className="block font-display text-sm font-bold tracking-wide text-ink"
        >
          Why it moved
        </label>
        <p id="assignment-move-reason-hint" className="text-sm text-ink-muted">
          Required. This is the note the right-sizing comparison is read against a year later — it is
          what says whether a before/after was a deliberate trial or just the 61″ being in the shop.
        </p>
        <textarea
          id="assignment-move-reason"
          name="reason"
          rows={2}
          required
          maxLength={2000}
          aria-describedby="assignment-move-reason-hint"
          aria-invalid={fields.reason !== undefined || undefined}
          className="w-full rounded-sm border-2 border-hairline-strong bg-surface px-3.5 py-2 text-base text-ink"
        />
        <FieldError id="assignment-move-reason-error" message={fields.reason} />
      </div>

      <div className="space-y-2">
        <SubmitButton label="Record the move" />
        <p className="text-xs text-ink-subtle">
          Nothing is overwritten. {currentCrewName}’s span is closed on the day before, and a new span
          opens for whoever took it — so the boundary stays in the record and the equipment comparison
          can still see it.
        </p>
      </div>
    </form>
  )
}
