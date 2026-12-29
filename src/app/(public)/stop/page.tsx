import type { Metadata } from 'next'

import { OptOutForm } from '@/components/public/quote-form'
import { db } from '@/db/client'
import { getSettings } from '@/messaging/outbox'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Stop emails', robots: { index: false, follow: false }, referrer: 'no-referrer' }

export default async function StopPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { email, key } = await searchParams
  const { name } = await getSettings(db)
  return (
    <main id="public-main" className="scheme-office min-h-dvh bg-canvas px-4 py-8 text-ink">
      <div className="mx-auto max-w-2xl">
        <h1 className="lettering text-4xl leading-none font-bold">Stop emails from {name}</h1>
        <p className="mt-3 mb-6 text-lg">You won’t get any more emails about quotes. Emails about invoices still come.</p>
        <OptOutForm email={typeof email === 'string' ? email : ''} optOutKey={typeof key === 'string' ? key : ''} />
      </div>
    </main>
  )
}
