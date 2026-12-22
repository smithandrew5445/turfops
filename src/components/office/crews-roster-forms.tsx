'use client'

// A client component for two hooks: useActionState keeps each error beside its field, and
// useFormStatus disables the button while a submit is in flight. Without JavaScript the forms still
// post. The Server Actions are the authority on every rule here.

import { useActionState, useState } from 'react'
import { useFormStatus } from 'react-dom'

import {
  submitAddCrewPersonForm,
  submitConfirmCrewRosterForm,
  submitEndCrewPersonForm,
  submitMoveCrewPersonForm,
  submitRenameCrewPersonForm,
  type RosterFormState,
} from '@/actions/crew-people'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { cn } from '@/lib/utils'
import {
  EMPLOYMENT_TYPE_LABELS,
  EMPLOYMENT_TYPES,
  SIMILAR_NAME_CODE,
  type ReturningPerson,
} from './crews-roster-view-model'
import type { CrewOption } from './visit-form-view-model'

const EMPTY: RosterFormState = {}

function errorsFrom(state: RosterFormState) {
  const error = state.result && !state.result.ok ? state.result.error : undefined
  return {
    code: error?.code,
    message: error?.message,
    fields: error?.fields ?? {},
    values: state.values ?? {},
  }
}

/** Always in the DOM, because a live region inserted along with its text is often not announced. */
function ErrorRegion({ id, message }: { id: string; message?: string }) {
  return (
    <div id={id} role="alert">
      {message === undefined ? null : (
        <p className="rounded-sm border-2 border-danger bg-danger-soft px-3.5 py-3 text-base font-medium text-danger-ink">
          {message}
        </p>
      )}
    </div>
  )
}

function SubmitButton({
  label,
  describes,
  variant,
}: {
  label: string
  /** What the button is about, for a screen reader when several on the page read the same. */
  describes?: string
  variant: 'accent' | 'outline'
}) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant={variant} size="lg" disabled={pending}>
      {pending ? 'Saving…' : label}
      {describes === undefined ? null : <span className="sr-only">: {describes}</span>}
    </Button>
  )
}

function InputField({
  error,
  ...props
}: React.ComponentProps<typeof TextField> & { error?: string }) {
  const errorId = `${props.id}-error`
  return (
    <div className="space-y-1.5">
      <TextField
        {...props}
        required
        isInvalid={error !== undefined}
        describedBy={error === undefined ? undefined : errorId}
      />
      {error === undefined ? null : (
        <p id={errorId} className="text-sm font-medium text-danger-ink">
          {error}
        </p>
      )}
    </div>
  )
}

function SelectField({
  id,
  name,
  label,
  placeholder,
  options,
  defaultValue = '',
  isRequired = true,
  onChange,
  error,
}: {
  id: string
  name: string
  label: string
  placeholder: string
  options: readonly { value: string; label: string }[]
  defaultValue?: string
  isRequired?: boolean
  onChange?: (value: string) => void
  error?: string
}) {
  const errorId = `${id}-error`
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-display text-sm font-bold tracking-wide text-ink">
        {label}
      </label>
      <select
        // Remounted when the echoed value changes: a form reset puts a select back to the default it
        // first rendered with, not the current one.
        key={defaultValue}
        id={id}
        name={name}
        required={isRequired}
        defaultValue={defaultValue}
        onChange={onChange && ((event) => onChange(event.target.value))}
        aria-invalid={error !== undefined || undefined}
        aria-describedby={error === undefined ? undefined : errorId}
        className={cn(
          'min-h-touch w-full rounded-sm border-2 bg-surface px-3 text-base text-ink',
          error === undefined ? 'border-hairline-strong' : 'border-danger',
        )}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error === undefined ? null : (
        <p id={errorId} className="text-sm font-medium text-danger-ink">
          {error}
        </p>
      )}
    </div>
  )
}

const crewChoices = (crews: readonly CrewOption[]) =>
  crews.map((crew) => ({ value: crew.id, label: crew.name }))

export function AddPersonForm({
  crews,
  returning,
}: {
  crews: readonly CrewOption[]
  returning: readonly ReturningPerson[]
}) {
  const [state, formAction] = useActionState(submitAddCrewPersonForm, EMPTY)
  const { message } = errorsFrom(state)

  return (
    <form action={formAction} noValidate className="max-w-2xl space-y-4">
      <ErrorRegion id="add-person-error" message={message} />
      {/* Keyed by attempt so the fields, and the choice of who, restart from what was submitted. */}
      <AddPersonFields key={state.attempt ?? 0} state={state} crews={crews} returning={returning} />
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton label="Add to crew" variant="accent" />
        <p role="status" className="text-sm text-ink-muted">
          {state.result?.ok
            ? `Added ${state.result.data.personName} to ${state.result.data.crewName}.`
            : ''}
        </p>
      </div>
    </form>
  )
}

function AddPersonFields({
  state,
  crews,
  returning,
}: {
  state: RosterFormState
  crews: readonly CrewOption[]
  returning: readonly ReturningPerson[]
}) {
  const { code, fields, values } = errorsFrom(state)
  const [returningId, setReturningId] = useState(values.returningId ?? '')
  const chosen = returning.find((person) => person.id === returningId)

  return (
    <>
      {returning.length === 0 ? null : (
        <SelectField
          id="add-person-who"
          name="returningId"
          label="Who"
          placeholder="Somebody new"
          isRequired={false}
          options={returning.map((person) => ({ value: person.id, label: person.name }))}
          defaultValue={values.returningId}
          onChange={setReturningId}
          error={fields.returningId}
        />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {chosen === undefined ? (
          <>
            <InputField
              id="add-person-first"
              name="firstName"
              label="First name"
              autoComplete="off"
              maxLength={80}
              defaultValue={values.firstName}
              error={fields.firstName}
            />
            <InputField
              id="add-person-last"
              name="lastName"
              label="Last name"
              autoComplete="off"
              maxLength={80}
              defaultValue={values.lastName}
              error={fields.lastName}
            />
          </>
        ) : null}
        <SelectField
          id="add-person-type"
          name="employmentType"
          label="How they work for you"
          placeholder="Choose one…"
          options={EMPLOYMENT_TYPES.map((type) => ({
            value: type,
            label: EMPLOYMENT_TYPE_LABELS[type],
          }))}
          defaultValue={values.employmentType ?? chosen?.employmentType}
          error={fields.employmentType}
        />
        <SelectField
          id="add-person-crew"
          name="crewId"
          label="Crew"
          placeholder="Choose a crew…"
          options={crewChoices(crews)}
          defaultValue={values.crewId}
          error={fields.crewId}
        />
      </div>
      <InputField
        id="add-person-start"
        name="assignedOn"
        type="date"
        label="First day on this crew"
        hint="The day they actually started, even if that was weeks ago."
        className="sm:max-w-xs"
        defaultValue={values.assignedOn}
        error={fields.assignedOn}
      />
      {code === SIMILAR_NAME_CODE ? (
        <label className="flex min-h-touch items-center gap-3 text-base text-ink">
          <input type="checkbox" name="isDifferentPerson" className="size-6" />
          This is a different person
        </label>
      ) : null}
    </>
  )
}

/** Corrects the spelling everywhere this person appears. */
export function FixNameForm({
  assignmentId,
  firstName,
  lastName,
}: {
  assignmentId: string
  firstName: string
  lastName: string
}) {
  const [state, formAction] = useActionState(submitRenameCrewPersonForm, EMPTY)
  const { message, fields, values } = errorsFrom(state)
  const id = `name-${assignmentId}`

  return (
    <form action={formAction} noValidate className="space-y-3">
      <h3 className="font-display text-base font-bold text-ink">Fix the name</h3>
      <p className="text-sm text-ink-muted">
        Corrects it everywhere they appear, including the past list.
      </p>
      <ErrorRegion id={`${id}-error`} message={message} />
      <input type="hidden" name="assignmentId" value={assignmentId} />
      <InputField
        id={`${id}-first`}
        name="firstName"
        label="Correct first name"
        autoComplete="off"
        maxLength={80}
        defaultValue={values.firstName ?? firstName}
        error={fields.firstName}
      />
      <InputField
        id={`${id}-last`}
        name="lastName"
        label="Correct last name"
        autoComplete="off"
        maxLength={80}
        defaultValue={values.lastName ?? lastName}
        error={fields.lastName}
      />
      <SubmitButton label="Save the name" variant="outline" />
    </form>
  )
}

export function ConfirmRosterForm({ crewId, crewName }: { crewId: string; crewName: string }) {
  return (
    <form action={submitConfirmCrewRosterForm} className="mt-2">
      <input type="hidden" name="crewId" value={crewId} />
      <SubmitButton label="Yes, still right" describes={crewName} variant="outline" />
    </form>
  )
}

/** `crews` leaves out the crew they are already on. */
export function MovePersonForm({
  assignmentId,
  crews,
}: {
  assignmentId: string
  crews: readonly CrewOption[]
}) {
  const [state, formAction] = useActionState(submitMoveCrewPersonForm, EMPTY)
  const { message, fields, values } = errorsFrom(state)
  const id = `move-${assignmentId}`

  return (
    <form action={formAction} noValidate className="space-y-3">
      <h3 className="font-display text-base font-bold text-ink">Move to another crew</h3>
      <ErrorRegion id={`${id}-error`} message={message} />
      <input type="hidden" name="assignmentId" value={assignmentId} />
      <SelectField
        id={`${id}-crew`}
        name="crewId"
        label="New crew"
        placeholder="Choose a crew…"
        options={crewChoices(crews)}
        defaultValue={values.crewId}
        error={fields.crewId}
      />
      <InputField
        id={`${id}-start`}
        name="startsOn"
        type="date"
        label="First day there"
        defaultValue={values.startsOn}
        error={fields.startsOn}
      />
      <SubmitButton label="Move them" variant="outline" />
    </form>
  )
}

export function EndPersonForm({ assignmentId }: { assignmentId: string }) {
  const [state, formAction] = useActionState(submitEndCrewPersonForm, EMPTY)
  const { message, fields, values } = errorsFrom(state)
  const id = `end-${assignmentId}`

  return (
    <form action={formAction} noValidate className="space-y-3">
      <h3 className="font-display text-base font-bold text-ink">They left the crew</h3>
      <ErrorRegion id={`${id}-error`} message={message} />
      <input type="hidden" name="assignmentId" value={assignmentId} />
      <InputField
        id={`${id}-last`}
        name="releasedOn"
        type="date"
        label="Last day"
        hint="Their name stays in the past list. Nothing is deleted."
        defaultValue={values.releasedOn}
        error={fields.releasedOn}
      />
      <SubmitButton label="End their time on this crew" variant="outline" />
    </form>
  )
}
