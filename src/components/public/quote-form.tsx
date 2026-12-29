'use client'

import { useActionState } from 'react'

import type { FormState } from '@/actions/form-state'
import { submitOptOut, submitQuoteRequest } from '@/actions/quote-request'
import { Field, FormDone, FormError, optionsFrom, Submit } from '@/components/shared/form-fields'
import { LEAD_SOURCES, type LeadSource } from '@/lib/leads'

const EMPTY: FormState = {}

const HEARD_FROM: Readonly<Record<LeadSource, string>> = {
  referral: 'A friend or neighbor',
  web_search: 'Searching online',
  social: 'Facebook or social media',
  flyer: 'A flyer or mailer',
  sign_or_truck: 'Saw your sign or truck',
  repeat: 'I’ve used you before',
  other: 'Something else',
}

export function QuoteForm({ source }: { source: LeadSource | null }) {
  const [state, action] = useActionState(submitQuoteRequest, EMPTY)
  if (state.done) {
    return <p role="status" className="text-xl font-medium text-ink">{state.done}</p>
  }
  return (
    <form action={action} noValidate>
      <FormError state={state} />
      <div key={state.attempt ?? 0} className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field state={state} name="name" label="Your name" autoComplete="name" className="sm:col-span-2" />
        <Field state={state} name="phone" label="Phone" type="tel" autoComplete="tel" />
        <Field state={state} name="email" label="Email" type="email" autoComplete="email" />
        <Field state={state} name="request" label="What do you need done?" kind="textarea" rows={4} className="sm:col-span-2" />
        <Field state={state} name="addressLine1" label="Street address (optional)" autoComplete="address-line1" />
        <Field state={state} name="city" label="City (optional)" autoComplete="address-level2" />
        {source === null ? (
          <Field
            state={state}
            name="source"
            label="How did you hear about us?"
            kind="select"
            options={[{ value: '', label: 'Choose one' }, ...optionsFrom(LEAD_SOURCES, HEARD_FROM)]}
            className="sm:col-span-2"
          />
        ) : (
          <input type="hidden" name="source" value={source} />
        )}
        {/* The trap: off screen and skipped by keyboards and screen readers, so only a script fills it. */}
        <div aria-hidden="true" className="absolute -left-[9999px]">
          <label>
            Company
            <input name="company" tabIndex={-1} autoComplete="off" />
          </label>
        </div>
        <div className="sm:col-span-2">
          <Submit label="Ask for a quote" />
        </div>
      </div>
    </form>
  )
}

/** A button and not just a link, because mail scanners open every link in an email. */
export function OptOutForm({ email, optOutKey }: { email: string; optOutKey: string }) {
  const [state, action] = useActionState(submitOptOut, EMPTY)
  if (state.done) return <FormDone state={state} />
  return (
    <form action={action} className="space-y-4">
      <FormError state={state} />
      <input type="hidden" name="email" value={email} />
      <input type="hidden" name="key" value={optOutKey} />
      <Submit label="Stop these emails" />
    </form>
  )
}
