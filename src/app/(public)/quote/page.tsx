import type { Metadata } from 'next'

import { QuoteForm } from '@/components/public/quote-form'
import { DemoBanner } from '@/components/shared/demo-banner'
import { db } from '@/db/client'
import type { LeadSource } from '@/lib/leads'
import { getSettings } from '@/messaging/outbox'

// THE FORM A BUSINESS LINKS TO FROM ITS WEBSITE AND FACEBOOK PAGE (TURF-090). Named for the business,
// never for this software: the person reading it is hiring a lawn crew.

export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Ask for a quote', robots: { index: false, follow: false } }

/** The link itself says where they came from, so they aren't asked. */
const SOURCE_FROM_LINK: Readonly<Record<string, LeadSource>> = { facebook: 'social', flyer: 'flyer', truck: 'sign_or_truck' }

export default async function QuotePage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  const { from } = await searchParams
  const { name, phone } = await getSettings(db)
  return (
    <div className="scheme-office min-h-dvh bg-canvas text-ink">
      <DemoBanner />
      <main id="public-main" className="mx-auto max-w-2xl px-4 py-8">
        <h1 className="lettering text-4xl leading-none font-bold">Ask {name} for a quote</h1>
        <p className="mt-3 text-lg text-ink">
          Tell us what you need and we’ll get back to you.
          {phone ? (
            <>
              {' '}Or call{' '}
              <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="font-medium whitespace-nowrap underline underline-offset-4">{phone}</a>.
            </>
          ) : null}
        </p>
        <div className="mt-6">
          <QuoteForm source={(typeof from === 'string' ? SOURCE_FROM_LINK[from] : undefined) ?? null} />
        </div>
      </main>
    </div>
  )
}
