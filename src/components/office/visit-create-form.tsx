'use client'

// 'use client' IS JUSTIFIED, AND IT IS NOT WHAT MAKES THE FORM WORK.
//
// Required justification per docs/standards.md § React and Next.js. Two hooks need a client
// boundary and neither is load-bearing for submitting:
//
//   useActionState — holds the failure Result across attempts so each field error renders inline
//                    against the input that caused it, and preserves every typed value.
//   useFormStatus  — drives the disable-on-submit and the visible pending label.
//
// WITHOUT JAVASCRIPT THIS FORM STILL SUBMITS. `<form action={serverAction}>` is a native form POST
// through Next's progressive-enhancement path (ADR-0002). The hooks degrade to "no inline errors,
// no pending state" and nothing else is lost — there is deliberately no field on this form whose
// VISIBILITY depends on another field's value, so there is no hidden-required-input failure mode.
//
// EVERY CONSTRAINT HERE IS A CONVENIENCE. The authority is `createVisitSchema` and `createVisit` on
// the server, because a Server Action is a public URL and a narrowed dropdown protects nothing.

import { useActionState } from 'react'
import { useFormStatus } from 'react-dom'

import { submitCreateVisitForm, type VisitFormState } from '@/actions/visits'
import { Button, LinkButton } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { SERVICE_TYPES, SERVICE_TYPE_LABEL, type CrewOption } from './visit-form-view-model'

const ERROR_REGION_ID = 'visit-create-error'

const EMPTY: VisitFormState = {}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (message === undefined) return null
  return (
    <p id={id} className="text-sm font-medium text-danger-ink">
      {message}
    </p>
  )
}

function SelectField({
  id,
  name,
  label,
  hint,
  defaultValue,
  required,
  isInvalid,
  describedBy,
  children,
}: {
  id: string
  name: string
  label: string
  hint?: string
  defaultValue?: string
  required?: boolean
  isInvalid?: boolean
  describedBy?: string
  children: React.ReactNode
}) {
  const hintId = hint ? `${id}-hint` : undefined
  const described = [hintId, describedBy].filter(Boolean).join(' ') || undefined
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-display text-sm font-bold tracking-wide text-ink">
        {label}
      </label>
      {hint ? (
        <p id={hintId} className="text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
      <select
        id={id}
        name={name}
        required={required}
        defaultValue={defaultValue}
        aria-invalid={isInvalid || undefined}
        aria-describedby={described}
        className={`min-h-touch w-full rounded-sm border-2 bg-surface px-3 text-base text-ink ${
          isInvalid ? 'border-danger' : 'border-hairline-strong'
        }`}
      >
        {children}
      </select>
    </div>
  )
}

function SubmitButton() {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant="accent" size="lg" disabled={pending}>
      {pending ? 'Booking…' : 'Book this job'}
    </Button>
  )
}

export function VisitCreateForm({
  propertyId,
  divisions,
  crews,
  defaultDate,
}: {
  propertyId: string
  divisions: readonly { id: string; name: string }[]
  /** Active crews in dispatch order (src/db/queries/crews.ts). NOT a hardcoded list, and not
   *  `select distinct assigned_crew` — see that file for why both were wrong. */
  crews: readonly CrewOption[]
  /** Today in the business timezone, so the commonest answer needs no typing. */
  defaultDate: string
}) {
  const [state, formAction] = useActionState(submitCreateVisitForm, EMPTY)

  const error = state.result && !state.result.ok ? state.result.error : undefined
  const fields = error?.fields ?? {}
  // A rejected attempt must not empty the form. `useActionState` re-renders these uncontrolled inputs,
  // so a `defaultValue` of '' would discard seven fields over one bad revenue string — and revenue is
  // exactly the field an operator fat-fingers ("1,200"). See `VisitFormState.values`.
  const submitted = state.values ?? {}

  return (
    <form action={formAction} noValidate className="mt-6 max-w-2xl space-y-6">
      {/* The error region is always in the DOM. A live region inserted at the same moment its text
          appears is frequently not announced — the screen reader has nothing to observe changing. */}
      <div id={ERROR_REGION_ID} role="alert" aria-live="assertive">
        {error ? (
          <p className="rounded-sm border-2 border-danger bg-danger-soft px-3.5 py-3 text-base font-medium text-danger-ink">
            {error.message}
          </p>
        ) : null}
      </div>

      {/* The property rides as a hidden field rather than being closed over, so the action receives
          it through the same FormData whether the bundle has loaded or not. It is client-supplied
          input trusted exactly as little as a query parameter: `createVisitSchema` re-parses it as a
          uuid and `createVisit` re-authorizes. */}
      <input type="hidden" name="propertyId" value={propertyId} />

      <SelectField
        id="visit-division"
        name="divisionId"
        label="Division"
        // Required, unlike on equipment where a truck belongs to no division. Every visit is
        // performed BY a division — that is what makes seasonal revenue splittable at all.
        hint="Which side of the business is doing this work."
        required
        defaultValue={submitted.divisionId}
        isInvalid={fields.divisionId !== undefined}
        describedBy={fields.divisionId ? 'visit-division-error' : undefined}
      >
        {divisions.map((division) => (
          <option key={division.id} value={division.id}>
            {division.name}
          </option>
        ))}
      </SelectField>
      <FieldError id="visit-division-error" message={fields.divisionId} />

      <SelectField
        id="visit-service-type"
        name="serviceType"
        label="Service"
        hint="What the crew is actually doing. Snow pushes carry accumulation and materials; a mow does not."
        required
        defaultValue={submitted.serviceType}
        isInvalid={fields.serviceType !== undefined}
        describedBy={fields.serviceType ? 'visit-service-type-error' : undefined}
      >
        {SERVICE_TYPES.map((serviceType) => (
          <option key={serviceType} value={serviceType}>
            {SERVICE_TYPE_LABEL[serviceType]}
          </option>
        ))}
      </SelectField>
      <FieldError id="visit-service-type-error" message={fields.serviceType} />

      <TextField
        id="visit-scheduled-date"
        name="scheduledDate"
        label="Scheduled date"
        // A calendar date, never an instant. A visit scheduled for "Tuesday" that became a
        // timestamp would land on Monday for anyone west of UTC (src/actions/visits.schema.ts).
        hint="The day, not a time — crews sequence their own route within it."
        type="date"
        required
        defaultValue={submitted.scheduledDate ?? defaultDate}
        describedBy={fields.scheduledDate ? 'visit-scheduled-date-error' : undefined}
        isInvalid={fields.scheduledDate !== undefined}
      />
      <FieldError id="visit-scheduled-date-error" message={fields.scheduledDate} />

      {/*
        THE CREW, AS AN ID.

        The option VALUE is the crew's uuid and the visible text is its name. The name is never
        submitted: `visits` stores both `crew_id` and the denormalised `assigned_crew` bound by a
        composite FK, and the server resolves the label from the id so the pair cannot disagree
        (src/actions/visits.ts § resolveCrew).

        NO "UNASSIGNED" OPTION, though the column is nullable and the board has an Unassigned
        column. TURF-008 requires a crew on create, and this screen is the office deliberately
        booking a one-off: the person who knows a branch fell also knows who is going to get it.
        Bulk dispatch of unassigned work is the board's job, not this form's.
      */}
      <SelectField
        id="visit-crew"
        name="crewId"
        label="Crew"
        hint="Who is taking it. Retired crews are not offered — they keep their history but no new work."
        required
        defaultValue={submitted.crewId}
        isInvalid={fields.crewId !== undefined}
        describedBy={fields.crewId ? 'visit-crew-error' : undefined}
      >
        {crews.map((crew) => (
          <option key={crew.id} value={crew.id}>
            {crew.name}
          </option>
        ))}
      </SelectField>
      <FieldError id="visit-crew-error" message={fields.crewId} />

      <TextField
        id="visit-equipment"
        name="equipmentUsed"
        label="Equipment"
        // Free text, and deliberately not a picker into `equipment`. At booking time this is an
        // INTENTION ("bring the 52 stander"), while `equipment_used` on a completed visit is a
        // record of what actually went out. Wiring a real fleet picker here is TURF-033's job, and
        // a dropdown that looked authoritative would make a guess read as a fact (ADR-0014).
        hint="Optional — what to bring. “Take the trailer and the 52.”"
        maxLength={500}
        defaultValue={submitted.equipmentUsed ?? ''}
        describedBy={fields.equipmentUsed ? 'visit-equipment-error' : undefined}
        isInvalid={fields.equipmentUsed !== undefined}
      />
      <FieldError id="visit-equipment-error" message={fields.equipmentUsed} />

      {/*
        REVENUE IS OPTIONAL, AND BLANK IS A REAL ANSWER.

        A one-off is routinely booked before it is priced — the customer calls about a fallen
        branch, it goes on the schedule, and somebody looks at it before quoting. Blank means "not
        priced yet", which is a different fact from $0.00 (a seasonal-flat snow push that bills the
        season, not the visit). Nothing here nags about it.

        `type="text"` with a decimal inputMode, not `type="number"`: a number input's value is a
        float in the browser's model and the parse expects an exact decimal string (ADR-0005).
      */}
      <TextField
        id="visit-revenue"
        name="revenueMicros"
        label="Revenue"
        hint="Leave blank if it isn’t priced yet. Blank means “not priced”, which is not the same as zero."
        type="text"
        inputMode="decimal"
        defaultValue={submitted.revenueMicros ?? ''}
        describedBy={fields.revenueMicros ? 'visit-revenue-error' : undefined}
        isInvalid={fields.revenueMicros !== undefined}
      />
      <FieldError id="visit-revenue-error" message={fields.revenueMicros} />

      <div className="space-y-1.5">
        <label
          htmlFor="visit-crew-note"
          className="block font-display text-sm font-bold tracking-wide text-ink"
        >
          Note for the crew
        </label>
        <p id="visit-crew-note-hint" className="text-sm text-ink-muted">
          Shown on this visit only. Anything permanent about the property — a gate code, a dog —
          belongs in its standing notes instead.
        </p>
        <textarea
          id="visit-crew-note"
          name="crewNote"
          rows={3}
          maxLength={2000}
          defaultValue={submitted.crewNote ?? ''}
          aria-describedby="visit-crew-note-hint"
          aria-invalid={fields.crewNote !== undefined || undefined}
          className="w-full rounded-sm border-2 border-hairline-strong bg-surface px-3.5 py-2 text-base text-ink"
        />
        <FieldError id="visit-crew-note-error" message={fields.crewNote} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {/* A real <button type="submit"> inside a <form>, so Enter submits from any field with no
            keydown handler. */}
        <SubmitButton />
        <LinkButton href={`/properties/${propertyId}`} variant="outline" size="lg">
          Cancel
        </LinkButton>
      </div>
    </form>
  )
}
