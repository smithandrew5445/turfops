'use client'

import { useActionState } from 'react'

import type { FormState } from '@/actions/form-state'
import { submitInvoiceForm, submitInvoiceRow } from '@/actions/invoices'
import { Field, FormError, Submit } from '@/components/shared/form-fields'
import { Button, LinkButton } from '@/components/ui/button'

const EMPTY: FormState = {}

export function InvoiceForm({ customers, today }: { customers: readonly { id: string; name: string }[]; today: string }) {
  const [state, action] = useActionState(submitInvoiceForm, EMPTY)
  return (
    <form action={action} noValidate className="mt-5 max-w-2xl">
      <FormError state={state} />
      <div key={state.attempt ?? 0} className="mt-3 grid gap-4 sm:grid-cols-2">
        <Field
          state={state}
          name="customerId"
          label="Customer"
          kind="select"
          options={[{ value: '', label: 'Choose one' }, ...customers.map(({ id, name }) => ({ value: id, label: name }))]}
          className="sm:col-span-2"
        />
        <Field state={state} name="number" label="Invoice number" />
        <Field state={state} name="amount" label="Amount" inputMode="decimal" />
        <Field state={state} name="sentOn" label="Sent on" saved={today} type="date" className="self-end" />
        <Field state={state} name="dueOn" label="Due on" type="date" hint="Leave blank to use the customer’s payment terms." />
        <div className="flex flex-wrap gap-3 sm:col-span-2">
          <Submit label="Add invoice" />
          <LinkButton href="/invoices" variant="outline" size="lg">
            Cancel
          </LinkButton>
        </div>
      </div>
    </form>
  )
}

/** `label` names the invoice, because "Mark paid" twenty times over tells a screen reader nothing. */
export function InvoiceRowActions({ id, label, isPaid, isPaused, isFromQuickbooks }: {
  id: string; label: string; isPaid: boolean; isPaused: boolean; isFromQuickbooks: boolean
}) {
  const [state, action, isPending] = useActionState(submitInvoiceRow, EMPTY)
  if (isPaid && isFromQuickbooks) return null
  const button = (task: string, text: string, variant: 'accent' | 'outline') => (
    <Button type="submit" name="task" value={task} variant={variant} size="lg" disabled={isPending} aria-label={`${text}, ${label}`}>
      {text}
    </Button>
  )
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <FormError state={state} />
      <div className="flex flex-wrap gap-2">
        {isPaid ? (
          button('unpaid', 'Not paid after all', 'outline')
        ) : (
          <>
            {isFromQuickbooks ? null : button('paid', 'Mark paid', 'accent')}
            {isPaused ? button('resume', 'Start reminders', 'outline') : button('pause', 'Stop reminders', 'outline')}
          </>
        )}
      </div>
    </form>
  )
}
