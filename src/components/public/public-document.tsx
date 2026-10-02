import Link from 'next/link'

import { brand } from '@/config/brand'
import { PublicFooter } from './public-footer'

// THE SHELL FOR A READ-ONLY PUBLIC PAGE — FAQ, privacy, terms (TURF-074). Same single column and
// type scale as the landing page, so moving between them reads as one site rather than a template
// bolted on. `id="public-main"` is the (public) layout's skip-link target.
export function PublicDocument({
  title,
  lede,
  lastUpdated,
  children,
}: {
  title: string
  lede: string
  /** ISO date. Legal pages show it; the FAQ does not need to. */
  lastUpdated?: string
  children: React.ReactNode
}) {
  return (
    <main id="public-main" className="mx-auto max-w-2xl px-5 py-12 sm:py-16">
      <header>
        {/* The wordmark links home: these pages are reached from a footer or a search result, and
            the reader's next move is usually back to the thing the page is about. */}
        <Link
          href="/"
          className="font-display text-2xl font-bold tracking-tight text-ink hover:underline"
        >
          {brand.name}
        </Link>
        <h1 className="mt-8 font-display text-3xl leading-tight font-bold tracking-tight text-ink sm:text-4xl">
          {title}
        </h1>
        <p className="mt-4 text-lg text-ink-muted">{lede}</p>
        {lastUpdated === undefined ? null : (
          <p className="mt-3 text-sm text-ink-subtle">
            Last updated <time dateTime={lastUpdated}>{lastUpdated}</time>
          </p>
        )}
      </header>

      <div className="mt-10 space-y-10">{children}</div>

      <PublicFooter />
    </main>
  )
}

/** One titled block of a public document. `id` makes each section linkable from elsewhere. */
export function DocumentSection({
  id,
  title,
  children,
}: {
  id: string
  title: string
  children: React.ReactNode
}) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="font-display text-xl font-bold tracking-tight text-ink">
        {title}
      </h2>
      <div className="mt-3 space-y-3 text-base text-ink-muted [&_strong]:font-semibold [&_strong]:text-ink [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
        {children}
      </div>
    </section>
  )
}
