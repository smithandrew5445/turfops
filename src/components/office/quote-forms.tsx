'use client'

import { useActionState, useState } from 'react'
import { useFormStatus } from 'react-dom'

import type { FormState } from '@/actions/form-state'
import { submitQuoteForm } from '@/actions/quotes'
import { MOST_LINES } from '@/actions/quotes.schema'
import { Field, FormError, LEGEND, optionsFrom } from '@/components/shared/form-fields'
import { Button, LinkButton } from '@/components/ui/button'
import { needsTimes, QUOTE_UNIT_LABEL, QUOTE_UNITS, type QuoteUnit } from '@/lib/quotes'

import type { QuoteRecord } from './lead-view-model'

const EMPTY: FormState = {}

type SavedLine = QuoteRecord['lines'][number]

export function QuoteForm({ lead, quote, goodUntil, canEmail }: {
  lead: { id: string; email: string | null }
  quote: QuoteRecord | null
  goodUntil: string
  canEmail: boolean
}) {
  const [state, action] = useActionState(submitQuoteForm, EMPTY)
  return (
    <form action={action} noValidate className="mt-5 max-w-3xl">
      <FormError state={state} />
      <input type="hidden" name="leadId" value={lead.id} />
      <div key={state.attempt ?? 0} className="mt-3 space-y-8">
        <Lines state={state} saved={quote?.lines ?? []} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            state={state} name="note" label="Anything else they should know (optional)" saved={quote?.note} kind="textarea" className="sm:col-span-2"
          />
          <Field state={state} name="goodUntil" label="Good until" saved={goodUntil} type="date" />
        </div>
        <Send canEmail={canEmail} email={lead.email} cancelTo={`/leads/${lead.id}`} />
      </div>
    </form>
  )
}

function Lines({ state, saved }: { state: FormState; saved: readonly SavedLine[] }) {
  const typed = Array.from({ length: MOST_LINES }, (_, row) => row).filter((row) => state.values?.[`description-${row}`] !== undefined).length
  const [count, setCount] = useState(Math.max(1, state.values ? typed : saved.length))
  return (
    <fieldset>
      <legend className={LEGEND}>The work and the price</legend>
      <ol className="mt-3 space-y-4">
        {Array.from({ length: count }, (_, row) => <Line key={row} row={row} state={state} saved={saved[row]} />)}
      </ol>
      {count < MOST_LINES ? (
        <Button variant="outline" size="lg" className="mt-3" onClick={() => setCount(count + 1)}>Add another line</Button>
      ) : null}
    </fieldset>
  )
}

function Line({ row, state, saved }: { row: number; state: FormState; saved: SavedLine | undefined }) {
  const [unit, setUnit] = useState((state.values?.[`unit-${row}`] ?? saved?.unit ?? 'visit') as QuoteUnit)
  return (
    // The group's name tells a screen reader which line "Price" belongs to.
    <li>
      <div
        role="group"
        aria-label={`Line ${row + 1}`}
        className="grid gap-4 rounded-md border border-hairline-strong bg-surface p-4 sm:grid-cols-6"
        onChange={(event) => {
          const target = event.target as unknown as HTMLSelectElement
          if (target.name === `unit-${row}`) setUnit(target.value as QuoteUnit)
        }}
      >
        <Field state={state} name={`description-${row}`} label="What you’ll do" saved={saved?.description} className="sm:col-span-6" />
        <Field state={state} name={`price-${row}`} label="Price" saved={saved?.price} inputMode="decimal" className="self-end sm:col-span-2" />
        <Field
          state={state} name={`unit-${row}`} label="Charged" saved={saved?.unit ?? 'visit'} kind="select"
          options={optionsFrom(QUOTE_UNITS, QUOTE_UNIT_LABEL)} className="self-end sm:col-span-2"
        />
        {needsTimes(unit) ? (
          <Field
            state={state} name={`times-${row}`} label={unit === 'visit' ? 'Visits a year, roughly' : 'Months a year'}
            hint="They don’t see this." saved={saved && needsTimes(saved.unit) ? String(saved.timesPerYear) : ''} inputMode="numeric" className="self-end sm:col-span-2"
          />
        ) : null}
      </div>
    </li>
  )
}

function Send({ canEmail, email, cancelTo }: { canEmail: boolean; email: string | null; cancelTo: string }) {
  const { pending } = useFormStatus()
  return (
    <div>
      <div className="flex flex-wrap gap-3">
        {canEmail ? (
          <Button type="submit" name="send" value="email" variant="accent" size="lg" disabled={pending}>
            {pending ? 'Saving…' : 'Save and email it'}
          </Button>
        ) : null}
        <Button type="submit" name="send" value="link" variant={canEmail ? 'outline' : 'accent'} size="lg" disabled={pending}>
          {pending ? 'Saving…' : 'Save and get a link'}
        </Button>
        <LinkButton href={cancelTo} variant="outline" size="lg">Cancel</LinkButton>
      </div>
      <p className="mt-3 max-w-prose text-base text-ink-muted">
        {canEmail ? `It goes to ${email}. Or get a link you can text them.` : 'You’ll get a link to text them or paste into a message.'}
      </p>
    </div>
  )
}

export function CopyLink({ url }: { url: string }) {
  const [isCopied, setIsCopied] = useState(false)
  return (
    <>
      <Button
        variant="accent"
        size="lg"
        onClick={() => {
          // Refused without https or permission. The link is still there to open and copy by hand.
          navigator.clipboard?.writeText(url).then(() => setIsCopied(true), () => setIsCopied(false))
        }}
      >
        Copy the link
      </Button>
      <span role="status" className="text-base text-ink">{isCopied ? 'Copied. Paste it into a text or a message.' : ''}</span>
    </>
  )
}
