'use client'

// 'use client' for useActionState and the pending label only. Each form posts to its Server Action
// without JavaScript; the schemas in leads.schema.ts are the authority on every value.

import { useActionState, useId } from 'react'
import { useFormStatus } from 'react-dom'

import {
  submitLeadForm,
  submitLogLeadForm,
  submitLoseLeadForm,
  submitReopenLeadForm,
  submitWinLeadForm,
  type LeadFormState,
} from '@/actions/leads'
import { PROPERTY_TYPE_LABEL, PROPERTY_TYPES } from '@/actions/properties.schema'
import { Button, LinkButton } from '@/components/ui/button'
import {
  LEAD_LOST_REASON_LABEL,
  LEAD_LOST_REASONS,
  LEAD_SOURCE_LABEL,
  LEAD_SOURCES,
  LEAD_STAGE_LABEL,
  OPEN_LEAD_STAGES,
} from '@/lib/leads'
import { cn } from '@/lib/utils'
import type { LeadRecord } from './lead-view-model'

const EMPTY: LeadFormState = {}
const CONTROL =
  'w-full rounded-sm border-2 border-hairline-strong bg-surface px-3 text-base text-ink aria-invalid:border-danger'

/** A label, its control and its error, wired together. What was typed wins over what is saved. */
function Field({
  state,
  name,
  label,
  saved,
  kind = 'text',
  options,
  hint,
  className,
  ...input
}: {
  state: LeadFormState
  name: string
  label: string
  saved?: string | null
  kind?: 'text' | 'textarea' | 'select'
  options?: readonly { value: string; label: string }[]
  hint?: string
  className?: string
} & Pick<React.ComponentProps<'input'>, 'type' | 'inputMode' | 'autoComplete' | 'required'>) {
  const id = useId()
  const error = state.error?.fields?.[name]
  const described = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ')
  const shared = {
    id,
    name,
    defaultValue: state.values?.[name] ?? saved ?? '',
    'aria-invalid': error ? true : undefined,
    'aria-describedby': described || undefined,
  } as const

  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
      {kind === 'textarea' ? (
        <textarea {...shared} rows={3} className={cn(CONTROL, 'mt-1 py-2')} />
      ) : kind === 'select' ? (
        <select {...shared} className={cn(CONTROL, 'mt-1 h-11')}>
          {options?.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <input {...shared} {...input} className={cn(CONTROL, 'mt-1 h-11')} />
      )}
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-sm font-medium text-danger-ink">
          {error}
        </p>
      ) : null}
    </div>
  )
}

const optionsFrom = <T extends string>(values: readonly T[], labels: Readonly<Record<T, string>>) =>
  values.map((value) => ({ value, label: labels[value] }))

/** Always in the page, so a screen reader hears the message when it fills. */
function FormError({ state }: { state: LeadFormState }) {
  return (
    <div role="alert">
      {state.error ? (
        <p className="rounded-sm border-2 border-danger bg-danger-soft px-3 py-2 text-base font-medium text-danger-ink">
          {state.error.message}
        </p>
      ) : null}
    </div>
  )
}

function Submit({ label, variant = 'accent' }: { label: string; variant?: 'accent' | 'outline' }) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant={variant} size="lg" disabled={pending}>
      {pending ? 'Saving…' : label}
    </Button>
  )
}

const LEGEND = 'lettering text-2xl leading-tight font-bold text-ink'

/** Add a lead, or correct one. Only a name, a way to reach them and a source are needed. */
export function LeadForm({ lead, today }: { lead: LeadRecord | null; today: string }) {
  const [state, action] = useActionState(submitLeadForm, EMPTY)
  return (
    <form action={action} noValidate className="mt-5 max-w-2xl">
      <FormError state={state} />
      {lead ? <input type="hidden" name="id" value={lead.id} /> : null}
      {/* React resets a form after its action, so the fields are rebuilt from what was submitted. */}
      <div key={state.attempt ?? 0} className="mt-3 space-y-8">
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className={LEGEND}>Who they are</legend>
          <Field state={state} name="name" label="Name" saved={lead?.name} required className="mt-3 sm:col-span-2" />
          <Field state={state} name="phone" label="Phone" saved={lead?.phone} type="tel" />
          <Field state={state} name="email" label="Email" saved={lead?.email} type="email" />
        </fieldset>

        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className={LEGEND}>What they want</legend>
          <Field
            state={state}
            name="request"
            label="What they asked for"
            saved={lead?.request}
            kind="textarea"
            className="mt-3 sm:col-span-2"
          />
          <Field
            state={state}
            name="source"
            label="How they heard about you"
            saved={lead?.source}
            kind="select"
            // No default: a guess here would quietly decide which advertising looks like it works.
            options={[{ value: '', label: 'Choose one' }, ...optionsFrom(LEAD_SOURCES, LEAD_SOURCE_LABEL)]}
          />
          <Field state={state} name="sourceDetail" label="Who or which one (optional)" saved={lead?.sourceDetail} />
          {lead ? null : (
            <Field state={state} name="followUpOn" label="Follow up on" saved={today} type="date" />
          )}
        </fieldset>

        <fieldset className="grid gap-4 sm:grid-cols-6">
          <legend className={LEGEND}>Where the work is</legend>
          <p className="text-sm text-ink-muted sm:col-span-6">Fill in what you know. You need it all once they say yes.</p>
          <AddressFields state={state} lead={lead} />
        </fieldset>

        <div className="flex flex-wrap gap-3">
          <Submit label={lead ? 'Save changes' : 'Add lead'} />
          <LinkButton href={lead ? `/leads/${lead.id}` : '/leads'} variant="outline" size="lg">
            Cancel
          </LinkButton>
        </div>
      </div>
    </form>
  )
}

function AddressFields({ state, lead }: { state: LeadFormState; lead: LeadRecord | null }) {
  return (
    <>
      <Field state={state} name="addressLine1" label="Street address" saved={lead?.addressLine1} className="sm:col-span-6" />
      <Field state={state} name="city" label="City" saved={lead?.city} className="sm:col-span-3" />
      <Field state={state} name="state" label="State" saved={lead?.state} />
      <Field state={state} name="postalCode" label="ZIP" saved={lead?.postalCode} inputMode="numeric" className="sm:col-span-2" />
      <Field
        state={state}
        name="propertyType"
        label="Kind of property"
        saved={lead?.propertyType ?? 'residential'}
        kind="select"
        options={optionsFrom(PROPERTY_TYPES, PROPERTY_TYPE_LABEL)}
        className="sm:col-span-3"
      />
    </>
  )
}

/** After a call: what was said, where it stands and when to call next, in one save. */
export function LogLeadForm({ lead }: { lead: LeadRecord }) {
  const [state, action] = useActionState(submitLogLeadForm, EMPTY)
  return (
    <form action={action} noValidate>
      <FormError state={state} />
      <input type="hidden" name="id" value={lead.id} />
      {/* Also keyed by the last entry, so a saved note clears and the new stage and date show. */}
      <div key={`${state.attempt ?? 0}-${lead.history[0]?.id}-${lead.followUpOn}`} className="grid gap-4 sm:grid-cols-2">
        <Field state={state} name="note" label="What happened?" kind="textarea" className="sm:col-span-2" />
        <Field
          state={state}
          name="stage"
          label="Where it stands"
          saved={lead.stage}
          kind="select"
          options={optionsFrom(OPEN_LEAD_STAGES, LEAD_STAGE_LABEL)}
        />
        <Field state={state} name="followUpOn" label="Follow up on" saved={lead.followUpOn} type="date" />
        <div className="sm:col-span-2">
          <Submit label="Save" />
        </div>
      </div>
    </form>
  )
}

export function LoseLeadForm({ leadId }: { leadId: string }) {
  const [state, action] = useActionState(submitLoseLeadForm, EMPTY)
  return (
    <form action={action} noValidate>
      <FormError state={state} />
      <input type="hidden" name="id" value={leadId} />
      <div key={state.attempt ?? 0} className="space-y-4">
        <Field
          state={state}
          name="reason"
          label="Why didn’t it work out?"
          kind="select"
          options={[{ value: '', label: 'Choose one' }, ...optionsFrom(LEAD_LOST_REASONS, LEAD_LOST_REASON_LABEL)]}
        />
        <Field state={state} name="note" label="Anything worth remembering (optional)" kind="textarea" />
        <Submit label="Mark as lost" variant="outline" />
      </div>
    </form>
  )
}

export function ReopenLeadForm({ leadId }: { leadId: string }) {
  const [state, action] = useActionState(submitReopenLeadForm, EMPTY)
  return (
    <form action={action}>
      <FormError state={state} />
      <input type="hidden" name="id" value={leadId} />
      <Submit label="Reopen lead" variant="outline" />
    </form>
  )
}

/** They said yes: confirm who we bill and where the work is, and both records are made. */
export function WinLeadForm({
  lead,
  customers,
}: {
  lead: LeadRecord
  customers: readonly { id: string; name: string }[]
}) {
  const [state, action] = useActionState(submitWinLeadForm, EMPTY)
  return (
    <form action={action} noValidate className="mt-5 max-w-2xl">
      <FormError state={state} />
      <input type="hidden" name="id" value={lead.id} />
      <div key={state.attempt ?? 0} className="mt-3 space-y-8">
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className={LEGEND}>Who you bill</legend>
          <Field
            state={state}
            name="customerId"
            label="Account"
            kind="select"
            options={[
              { value: '', label: 'New customer' },
              ...customers.map((customer) => ({ value: customer.id, label: customer.name })),
            ]}
            className="mt-3"
          />
          <Field state={state} name="name" label="Name on a new account" saved={lead.name} className="sm:mt-3" />
        </fieldset>
        <fieldset className="grid gap-4 sm:grid-cols-6">
          <legend className={cn(LEGEND, 'mb-3')}>Where the work is</legend>
          <AddressFields state={state} lead={lead} />
        </fieldset>
        <div className="flex flex-wrap gap-3">
          <Submit label="Add customer and property" />
          <LinkButton href={`/leads/${lead.id}`} variant="outline" size="lg">
            Cancel
          </LinkButton>
        </div>
      </div>
    </form>
  )
}
