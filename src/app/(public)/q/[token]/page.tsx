import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

import type { QuoteRecord } from '@/components/office/lead-view-model'
import { QuoteAnswerForm } from '@/components/public/quote-answer-form'
import { DemoBanner } from '@/components/shared/demo-banner'
import { db } from '@/db/client'
import { getQuoteByToken } from '@/db/queries/quotes'
import { businessLocalDate } from '@/lib/datetime'
import { getSettings } from '@/messaging/outbox'

// WHAT A CUSTOMER SEES (TURF-093). Named for the business, never for this software, and read on a phone.

export const dynamic = 'force-dynamic'

// The address is the key, so it must not be indexed or passed on to a site they click through to.
export const metadata: Metadata = { title: 'Your quote', robots: { index: false, follow: false }, referrer: 'no-referrer' }

export default async function CustomerQuotePage({ params }: { params: Promise<{ token: string }> }) {
  const found = await getQuoteByToken((await params).token, businessLocalDate())
  if (found === null) notFound()
  const { quote, name } = found
  const business = await getSettings(db)
  const canAnswer = quote.status === 'open' && !quote.isExpired

  return (
    <div className="scheme-office min-h-dvh bg-canvas text-ink">
      <DemoBanner />
      <main id="public-main" className="mx-auto max-w-2xl px-4 py-8">
        <h1 className="lettering text-4xl leading-none font-bold">Your quote from {business.name}</h1>
        <p className="mt-3 text-lg">For {name}. Quote {quote.number}, written {quote.writtenLabel}.</p>

        {canAnswer ? null : (
          <p role="status" className="mt-5 rounded-md border-2 border-hairline-strong bg-surface p-4 text-lg font-semibold">{outcome(quote)}</p>
        )}

        <ul className="mt-5 divide-y divide-hairline rounded-md border border-hairline-strong bg-surface">
          {quote.lines.map((line, index) => (
            <li key={index} className="flex flex-wrap justify-between gap-x-6 gap-y-1 px-4 py-3 text-lg">
              <span className="min-w-0 flex-1 basis-60 break-words">{line.description}</span>
              <span className="tabular font-semibold">
                {line.priceLabel} <span className="text-base font-normal text-ink-muted">{line.unitLabel}</span>
              </span>
            </li>
          ))}
        </ul>
        {quote.note ? <p className="mt-4 max-w-prose text-base break-words whitespace-pre-line">{quote.note}</p> : null}

        {canAnswer ? (
          <>
            <p className="mt-4 text-base">This price is good until {quote.goodUntilLabel}.</p>
            <QuoteAnswerForm token={(await params).token} />
          </>
        ) : null}

        {business.phone ? (
          <p className="mt-8 text-lg">
            Questions? Call{' '}
            <a href={`tel:${business.phone.replace(/[^\d+]/g, '')}`} className="font-medium whitespace-nowrap underline underline-offset-4">{business.phone}</a>.
          </p>
        ) : null}
      </main>
    </div>
  )
}

function outcome(quote: QuoteRecord): string {
  if (quote.status === 'accepted') return 'You said yes. Thank you! We’ll be in touch to set a day.'
  if (quote.status === 'declined') return 'You said no to this quote. If you change your mind, just call us.'
  if (quote.status === 'replaced') return 'We’ve written you a newer quote. Use the latest link we sent, or call us.'
  return `This price was good until ${quote.goodUntilLabel}. Call us for a new one.`
}
