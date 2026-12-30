import Link from 'next/link'

import { LinkButton } from '@/components/ui/button'

import type { LeadRecord, QuoteRecord } from './lead-view-model'
import { CopyLink } from './quote-forms'

const LINK = 'font-medium underline decoration-hairline-strong underline-offset-4 hover:decoration-ink'

/** The price they were given and what they said to it, at the top of the lead because everything next depends on it. */
export function QuotePanel({ lead, quote, isOpen }: { lead: LeadRecord; quote: QuoteRecord | null; isOpen: boolean }) {
  if (quote === null && !isOpen) return null
  return (
    <section aria-labelledby="lead-quote" className="rounded-md border border-hairline-strong bg-surface p-4">
      <h2 id="lead-quote" className="lettering text-2xl leading-tight font-bold text-ink">
        {quote === null ? 'Quote' : `Quote ${quote.number}`}
      </h2>
      {quote === null ? (
        <>
          <p className="mt-1 mb-3 max-w-prose text-base text-ink">Write down the price and send them a link. They can say yes from their phone.</p>
          <LinkButton href={`/leads/${lead.id}/quote`} variant="accent" size="lg">Write a quote</LinkButton>
        </>
      ) : (
        <>
          <p className="mt-1 text-lg font-semibold text-ink">{quote.priceText}</p>
          <p className="text-base text-ink">{whereItStands(quote)}</p>
          {isOpen && quote.status === 'accepted' ? (
            <LinkButton href={`/leads/${lead.id}/win`} variant="accent" size="lg" className="mt-3">Set them up as a customer</LinkButton>
          ) : null}
          {isOpen && quote.status === 'open' && !quote.isExpired ? (
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
              <CopyLink url={quote.url} />
              {lead.phone ? (
                <a href={`sms:${lead.phone.replace(/[^\d+]/g, '')}?&body=${encodeURIComponent(`Here is your quote: ${quote.url}`)}`} className={LINK}>
                  Text it from this phone
                </a>
              ) : null}
            </div>
          ) : null}
          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-base text-ink">
            <a href={quote.url} target="_blank" rel="noreferrer" className={LINK}>See what they see</a>
            {isOpen ? <Link href={`/leads/${lead.id}/quote`} className={LINK}>Change the quote</Link> : null}
          </p>
        </>
      )}
    </section>
  )
}

function whereItStands(quote: QuoteRecord): string {
  if (quote.status === 'accepted') {
    return quote.answeredBy ? `${quote.answeredBy} said yes online on ${quote.answeredLabel}.` : `They said yes on ${quote.answeredLabel}.`
  }
  if (quote.status === 'declined') return `They said no on ${quote.answeredLabel}.`
  if (quote.isExpired) return `Ran out on ${quote.goodUntilLabel} with no answer. Change the quote to give them a new date.`
  return `Written ${quote.writtenLabel}. No answer yet. Good until ${quote.goodUntilLabel}.`
}
