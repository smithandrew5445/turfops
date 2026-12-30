'use client'

import { useActionState } from 'react'

import type { FormState } from '@/actions/form-state'
import { submitQuoteAnswer } from '@/actions/quotes'
import { QUOTE_NO_REASONS } from '@/actions/quotes.schema'
import { Field, FormError, Submit } from '@/components/shared/form-fields'

const EMPTY: FormState = {}

/** Two forms, so pressing Enter in one can never send the other's answer. */
export function QuoteAnswerForm({ token }: { token: string }) {
  const [yes, sayYes] = useActionState(submitQuoteAnswer, EMPTY)
  const [no, sayNo] = useActionState(submitQuoteAnswer, EMPTY)
  return (
    <>
      <form action={sayYes} noValidate className="mt-6 space-y-4 rounded-md border border-hairline-strong bg-surface p-4">
        <FormError state={yes} />
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="answer" value="yes" />
        <Field key={yes.attempt ?? 0} state={yes} name="name" label="Type your name to say yes" autoComplete="name" />
        <Submit label="Yes, let’s do it" />
      </form>
      <details className="mt-4">
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-base font-medium underline underline-offset-4">No thanks</summary>
        <form action={sayNo} className="mt-2 space-y-4 rounded-md border border-hairline-strong bg-surface p-4">
          <FormError state={no} />
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="answer" value="no" />
          <Field
            state={no} name="reason" label="What was the reason?" kind="select" saved="price"
            options={Object.entries(QUOTE_NO_REASONS).map(([value, label]) => ({ value, label }))}
          />
          <Field state={no} name="note" label="Anything you want to tell us (optional)" kind="textarea" />
          <Submit label="Send my answer" variant="outline" />
        </form>
      </details>
    </>
  )
}
