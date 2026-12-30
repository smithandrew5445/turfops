import type { Metadata } from 'next'
import Link from 'next/link'

import { addDays } from '@/actions/invoices.schema'
import { requirePermission } from '@/auth/guard'
import { brand } from '@/config/brand'
import { getSalesResults } from '@/db/queries/quotes'
import { businessLocalDate } from '@/lib/datetime'
import type { SalesResults } from '@/lib/sales'
import { cn } from '@/lib/utils'

import { BackLink, LeadsDenied, PAGE_TITLE } from '../lead-page-shell'

export const metadata: Metadata = { title: `How sales are going — ${brand.name}` }

const H2 = 'lettering text-2xl leading-tight font-bold text-ink'
const BOX = 'mt-2 rounded-md border border-hairline-strong bg-surface'
const PERIODS = [{ key: 'year', label: 'Last 12 months', days: 365 }, { key: 'quarter', label: 'Last 90 days', days: 90 }] as const

export default async function ResultsPage({ searchParams }: { searchParams: Promise<{ over?: string | string[] }> }) {
  const auth = await requirePermission('lead:manage')
  if (!auth.ok) return <LeadsDenied message={auth.error.message} />
  const { over } = await searchParams
  const period = PERIODS.find(({ key }) => key === over) ?? PERIODS[0]
  const today = businessLocalDate()
  const results = await getSalesResults({ role: auth.data.role }, addDays(today, -period.days), today)
  if (results === null) return null
  const answered = results.won + results.lost

  return (
    <div className="max-w-4xl">
      <BackLink href="/leads">All leads</BackLink>
      <h1 className={PAGE_TITLE}>How sales are going</h1>

      <section aria-labelledby="open-quotes" className="mt-6">
        <h2 id="open-quotes" className={H2}>Quotes still open</h2>
        {results.waiting.length === 0 ? (
          <p className="mt-2 text-base text-ink">None right now. Write one from a lead’s page.</p>
        ) : (
          <>
            <p className="mt-1 text-lg text-ink">
              Worth about <strong className="font-semibold">{results.waitingLabel}</strong> a year if they all say yes.
            </p>
            <ul className={cn(BOX, 'divide-y divide-hairline')}>
              {results.waiting.map((quote) => (
                <li key={quote.id} className="grid gap-x-6 px-4 py-3 text-base text-ink sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                  <div>
                    <Link href={`/leads/${quote.id}`} className="lettering text-xl font-semibold hover:underline">{quote.name}</Link>
                    <p className={quote.isAccepted ? 'font-semibold' : 'text-ink-muted'}>
                      {quote.isAccepted ? 'Said yes. Set them up as a customer.' : quote.isExpired ? 'Ran out with no answer' : `Written ${quote.writtenLabel}`}
                    </p>
                  </div>
                  <p>{quote.priceText}</p>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <nav aria-label="How far back" className="mt-8 flex flex-wrap gap-x-6 border-b border-hairline-strong">
        {PERIODS.map(({ key, label }) => (
          <Link
            key={key}
            href={key === 'year' ? '/leads/results' : `/leads/results?over=${key}`}
            aria-current={key === period.key ? 'page' : undefined}
            className={cn(
              'inline-flex min-h-11 items-center border-b-3 text-base',
              key === period.key ? 'border-primary font-semibold text-ink' : 'border-transparent text-ink-muted hover:border-hairline-strong hover:text-ink',
            )}
          >
            {label}
          </Link>
        ))}
      </nav>

      <section aria-labelledby="won" className="mt-6">
        <h2 id="won" className={H2}>What you won</h2>
        {answered === 0 ? (
          <p className="mt-2 text-base text-ink">Nobody has given a final answer in this time.</p>
        ) : (
          <div className="mt-1 max-w-prose text-lg text-ink">
            <p>
              You won <strong className="font-semibold">{results.won} of {answered}</strong>, worth about{' '}
              <strong className="font-semibold">{results.wonLabel}</strong> a year.
            </p>
            {results.wonWithoutQuote > 0 ? (
              <p className="text-base text-ink-muted">
                {results.wonWithoutQuote} of those had no quote written here, so {results.wonWithoutQuote === 1 ? 'it isn’t' : 'they aren’t'} in the dollar amount.
              </p>
            ) : null}
          </div>
        )}
      </section>

      {results.reasons.length > 0 ? (
        <section aria-labelledby="lost" className="mt-8">
          <h2 id="lost" className={H2}>Why you lost the rest</h2>
          <ul className={cn(BOX, 'divide-y divide-hairline')}>
            {results.reasons.map(({ label, count }) => (
              <li key={label} className="flex justify-between gap-4 px-4 py-3 text-base text-ink">
                <span>{label}</span>
                <span className="tabular font-semibold">{count}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Sources sources={results.sources} />
    </div>
  )
}

function Sources({ sources }: { sources: SalesResults['sources'] }) {
  if (sources.length === 0) return null
  const cell = 'px-4 py-3 text-right tabular'
  return (
    <section aria-labelledby="sources" className="mt-8">
      <h2 id="sources" className={H2}>Where the work comes from</h2>
      <p className="mt-1 text-base text-ink-muted">Everyone who got in touch in this time.</p>
      <div className={BOX}>
        <table className="w-full text-base text-ink">
          <thead className="border-b border-hairline-strong text-sm text-ink-muted">
            <tr>
              <th scope="col" className="px-4 py-2 text-left font-medium">How they heard</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Asked</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">Won</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">A year</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {sources.map((source) => (
              <tr key={source.label}>
                <th scope="row" className="px-4 py-3 text-left font-normal">{source.label}</th>
                <td className={cell}>{source.leads}</td>
                <td className={cell}>{source.won}</td>
                <td className={cell}>{source.wonLabel}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
