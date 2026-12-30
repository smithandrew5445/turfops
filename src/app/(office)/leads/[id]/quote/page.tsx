import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'

import { addDays } from '@/actions/invoices.schema'
import { requirePermission } from '@/auth/guard'
import { QuoteForm } from '@/components/office/quote-forms'
import { brand } from '@/config/brand'
import { getLead } from '@/db/queries/leads'
import { canEmailQuote, getQuote } from '@/db/queries/quotes'
import { businessLocalDate } from '@/lib/datetime'
import { isOpenStage } from '@/lib/leads'
import { QUOTE_GOOD_FOR_DAYS } from '@/lib/quotes'

import { BackLink, LeadsDenied, PAGE_TITLE } from '../../lead-page-shell'

export const metadata: Metadata = { title: `Write a quote — ${brand.name}` }

export default async function WriteQuotePage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePermission('lead:manage')
  if (!auth.ok) return <LeadsDenied message={auth.error.message} />
  const viewer = { role: auth.data.role }
  const today = businessLocalDate()
  const lead = await getLead((await params).id, viewer, today)
  if (lead === null) notFound()
  if (!isOpenStage(lead.stage)) redirect(`/leads/${lead.id}`)
  const quote = await getQuote(lead.id, viewer, today)

  return (
    <>
      <BackLink href={`/leads/${lead.id}`}>{lead.name}</BackLink>
      <h1 className={PAGE_TITLE}>{quote === null ? 'Write a quote' : 'Change the quote'}</h1>
      {quote === null ? null : (
        <p className="mt-2 max-w-prose text-base text-ink">This makes a new quote with a new link. The old link will say it was replaced.</p>
      )}
      {lead.request ? <p className="mt-2 max-w-prose text-base text-ink-muted">They asked for: {lead.request}</p> : null}
      <QuoteForm
        lead={{ id: lead.id, email: lead.email }}
        quote={quote}
        goodUntil={addDays(today, QUOTE_GOOD_FOR_DAYS)}
        canEmail={await canEmailQuote(lead.email, viewer)}
      />
    </>
  )
}
