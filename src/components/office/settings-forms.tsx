'use client'

import { useActionState } from 'react'

import type { FormState } from '@/actions/form-state'
import { submitBusinessForm, submitDomainForm, submitMessageForm } from '@/actions/settings'
import { Field, FormDone, FormError, Submit } from '@/components/shared/form-fields'
import { LinkButton } from '@/components/ui/button'
import type { MessageContent, MessageKind } from '@/lib/messages'

const EMPTY: FormState = {}

export type BusinessDetails = {
  name: string
  phone: string | null
  website: string | null
  mailingAddress: string | null
  email: string | null
}

export function BusinessForm({ business }: { business: BusinessDetails }) {
  const [state, action] = useActionState(submitBusinessForm, EMPTY)
  return (
    <form action={action} noValidate>
      <FormError state={state} />
      <div key={state.attempt ?? 0} className="grid gap-4 sm:grid-cols-2">
        <Field state={state} name="name" label="Business name" saved={business.name} />
        <Field state={state} name="phone" label="Phone customers should call" saved={business.phone} type="tel" />
        <Field state={state} name="website" label="Website" saved={business.website} />
        <Field state={state} name="email" label="Business email" saved={business.email} type="email" />
        <Field
          state={state}
          name="mailingAddress"
          label="Mailing address"
          hint="Shown under sales emails, because the law requires it."
          saved={business.mailingAddress}
          className="sm:col-span-2"
        />
        <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
          <Submit label="Save" />
          <FormDone state={state} />
        </div>
      </div>
    </form>
  )
}

export function DomainForm({ isStarted }: { isStarted: boolean }) {
  const [state, action] = useActionState(submitDomainForm, EMPTY)
  return (
    <form action={action} className="space-y-3">
      <FormError state={state} />
      <Submit label={isStarted ? 'Check again' : 'Connect my email'} variant={isStarted ? 'outline' : 'accent'} />
      <FormDone state={state} />
    </form>
  )
}

export function MessageForm({
  kind,
  message,
  waitUnit,
}: {
  kind: MessageKind
  message: MessageContent
  waitUnit: string | null
}) {
  const [state, action] = useActionState(submitMessageForm, EMPTY)
  const isOn = state.values ? state.values.isOn === 'on' : message.isOn
  return (
    <form action={action} noValidate>
      <FormError state={state} />
      <input type="hidden" name="kind" value={kind} />
      <div key={state.attempt ?? 0} className="space-y-4">
        <label className="flex min-h-11 items-center gap-3 text-base font-medium text-ink">
          <input type="checkbox" name="isOn" defaultChecked={isOn} className="size-5 accent-primary" />
          Send this message
        </label>
        {waitUnit === null ? null : (
          <Field
            state={state}
            name="waitDays"
            label={`How many ${waitUnit}`}
            saved={String(message.waitDays ?? '')}
            inputMode="numeric"
            className="max-w-60"
          />
        )}
        <Field state={state} name="subject" label="Subject" saved={message.subject} />
        <Field state={state} name="body" label="Message" saved={message.body} kind="textarea" rows={13} />
        <div className="flex flex-wrap gap-3">
          <Submit label="Save message" />
          <LinkButton href="/settings" variant="outline" size="lg">
            Cancel
          </LinkButton>
        </div>
      </div>
    </form>
  )
}
