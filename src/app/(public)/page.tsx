import type { Metadata } from 'next'

import { ShiftTimeline } from '@/components/office/shift-timeline'
import { DEMO_ACCOUNTS } from '@/components/public/demo-credentials'
import { PublicFooter } from '@/components/public/public-footer'
import { SAMPLE_SHIFT } from '@/components/public/sample-shift'
import { LinkButton } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { publicPageMetadata } from './public-metadata'

// THE LANDING PAGE (TURF-024). It lives in (public) rather than at src/app/page.tsx so it
// inherits that group's shell: the field scheme, the skip link, and the viewport that does not
// disable pinch-zoom. `/` was the Next scaffold placeholder until now — unauthenticated,
// indexable, and the first thing a hiring manager sees, in front of a working app.
//
// WHAT THIS PAGE IS FOR: getting a reader who will skim for thirty seconds into the working app. So
// it opens with one sentence, the two ways in, and the board itself; the argument for how it was
// built comes after. Every claim is one this repository can be checked against. No signup, trial or
// pricing: CLAUDE.md rules out multi-tenancy, billing and white-labeling permanently.
//
// A Server Component with no client boundary. Nothing here has state.

// TURF-074: built by publicPageMetadata so the canonical URL, link-preview tags and the explicit
// `index` (overriding the (public) layout's noindex — this page is the front door and is meant to
// be found) come as one set rather than four things to remember.
export const metadata: Metadata = publicPageMetadata({
  // ADR-0004: never a hardcoded literal.
  title: `${brand.name} — field-service software for lawncare, landscaping and snow`,
  description:
    'A portfolio piece and working software: one durable record per property carrying scope, access details, service history and money. Next.js 16, TypeScript, Postgres, Drizzle. Demo logins on the page.',
  path: '/',
})

/** A labelled figure. Prose carries the argument; these carry the numbers it rests on. */
function Stat({ value, label }: { value: string; label: string }) {
  return (
    // A <dl> may only hold dt/dd groups, so the label is the term and the number its description.
    // dt comes first in the markup as the spec requires; flex-col-reverse keeps the number on top,
    // and justify-end (the top, in a reversed column) keeps numbers aligned when labels wrap.
    <div className="flex flex-col-reverse justify-end">
      <dt className="mt-1 text-sm text-ink-muted">{label}</dt>
      <dd className="lettering tabular text-4xl leading-none font-bold text-ink">{value}</dd>
    </div>
  )
}

const REPO = 'https://github.com/smithandrew5445/turfops/blob/main'

/** One engineering decision: a claim, then why. Plain text, because it is reading, not a widget. */
function Decision({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <article className="border-t border-hairline-strong pt-4">
      <h3 className="font-display text-lg leading-snug font-bold tracking-tight text-ink">{title}</h3>
      <div className="mt-2 space-y-3 text-base text-ink-muted">{children}</div>
    </article>
  )
}

export default function LandingPage() {
  return (
    <main id="public-main">
      <header className="mx-auto max-w-6xl px-5 pt-8 pb-10 sm:pt-10">
        <p className="lettering text-2xl leading-none font-bold text-ink">{brand.name}</p>

        <h1 className="lettering mt-12 max-w-3xl text-5xl leading-[0.98] font-bold text-balance text-ink sm:text-7xl">
          Know where every crew is, and what’s left to do.
        </h1>
        <p className="mt-5 max-w-xl text-lg text-ink-muted">
          Scheduling, crew routes and job records for a small lawn care, landscaping and snow removal
          business.
        </p>

        {/* ONE TAP TO A FILLED FORM (TURF-074): each button opens /sign-in with that role's shared
            login already in it. Each says what is behind it, because "Office" and "Crew" mean
            nothing to a visitor yet. Office leads: the board is the portfolio piece (TURF-041). */}
        <section aria-labelledby="try-it" className="mt-8">
          <h2 id="try-it" className="text-base font-semibold text-ink">
            Try the live demo. The login is filled in for you.
          </h2>
          <ul className="mt-3 grid max-w-3xl gap-x-6 gap-y-5 sm:grid-cols-2">
            {DEMO_ACCOUNTS.map((account) => (
              <li key={account.key}>
                <LinkButton
                  href={`/sign-in?demo=${account.key}`}
                  variant={account.key === 'office' ? 'accent' : 'outline'}
                  size="field-lg"
                  block
                  className="text-xl"
                >
                  Sign in as {account.role}
                </LinkButton>
                <p className="mt-2 text-base text-ink-muted">{account.sees}</p>
              </li>
            ))}
          </ul>
        </section>
      </header>

      {/* THE PRODUCT, IN ITS OWN SCHEME. The real board component on made-up stops, so this picture
          cannot fall behind the app it advertises. The caption carries it for a screen reader. */}
      <div className="scheme-office bg-canvas text-ink">
        <figure className="mx-auto max-w-6xl px-5 py-10">
          <figcaption className="mb-4 max-w-2xl text-base text-ink-muted">
            <span className="font-semibold text-ink">A snow night on the board.</span> Each block is
            a stop, drawn from the times the crew recorded. The numbers on the right are what each
            crew still has to do.
          </figcaption>
          <ShiftTimeline crews={SAMPLE_SHIFT} />
        </figure>

        <div className="mx-auto max-w-6xl px-5 pb-4">
          <section aria-labelledby="problem" className="grid gap-x-12 gap-y-3 py-10 lg:grid-cols-[1fr_2fr]">
            <h2 id="problem" className="lettering text-3xl leading-tight font-bold text-ink">
              One record per property
            </h2>
            <div className="max-w-prose space-y-4 text-lg text-ink-muted">
              <p>
                In a business like this the scope of work sits in a Word document, the money in
                QuickBooks, and the gate code on paper in the truck. Every stage retypes the last
                one, so every stage can disagree with it.
              </p>
              <p className="text-ink">
                Here each address has one record. The gate code, what the crew did, when they were
                there and what it earned are all on it, for the office and the crew alike. The crew
                never sees the money.
              </p>
            </div>
          </section>

          <section aria-labelledby="build" className="py-10">
            <h2 id="build" className="lettering text-3xl leading-tight font-bold text-ink">
              Three decisions worth reading about
            </h2>
            <div className="mt-5 grid gap-x-10 gap-y-8 lg:grid-cols-3">
              <Decision title="Seven requested features were one record">
                <p>
                  Equipment sizing, arrival times, revenue per worker-hour, drive time, bundling,
                  which accounts to keep, crew colours. As a list, that is seven screens and a year
                  of work. Read carefully, it is one record: who did what job, on what equipment,
                  from when to when, for how much.
                </p>
                <p>
                  Capture that well and all seven are queries. So the data came first and the
                  dashboards come last.
                </p>
              </Decision>
              <Decision title="Moving hosts is a config change, not a rewrite">
                <p>
                  The free hosting tier forbids commercial use, so running a real business on this
                  means moving. The plan has numbers: about $0 a month now, about $8 a month
                  self-hosted later.
                </p>
                <p>
                  That buys plain Postgres, a standard Node runtime, a Dockerfile kept working from
                  day one, and one rule: reject any dependency that can’t be swapped without
                  touching business logic (ADR-0011).
                </p>
              </Decision>
              <Decision title="The review found bugs in its own fixes. Twice.">
                <p>
                  A read-only review ran three times over the same code. The first pass found 4
                  severe bugs, the second found 5 that the fixes had introduced, and the third found
                  3 more in those.
                </p>
                <p>
                  One was a passing test suite certifying a 10,000x under-bill, because the test had
                  the wrong money unit written into it. A fix deserves more suspicion than the
                  original.
                </p>
              </Decision>
            </div>
          </section>

          {/* HONEST STATUS. This section is why the rest of the page is credible, so overstating it
              would undo the argument. page-stats.test.ts holds the figures to account. */}
          <section aria-labelledby="status" className="py-10">
            <h2 id="status" className="lettering text-3xl leading-tight font-bold text-ink">
              Where it stands
            </h2>
            <dl className="mt-5 grid grid-cols-2 gap-6 sm:grid-cols-4">
              <Stat value="2143" label="unit tests, 101 files" />
              <Stat value="16" label="architecture decision records" />
              <Stat value="22" label="migrations, no schema drift" />
              <Stat value="74" label="seeded visits, idempotent" />
            </dl>
            <div className="mt-8 grid gap-x-12 gap-y-6 text-base text-ink-muted md:grid-cols-2">
              <div>
                <h3 className="font-display text-lg font-bold tracking-tight text-ink">Working</h3>
                <ul className="mt-2 list-disc space-y-1.5 pl-5">
                  <li>The day board, with stops the office can reorder, move or cancel</li>
                  <li>Customer, property and equipment records, with full editing</li>
                  <li>
                    The crew’s route on a phone. A stop completed with no signal survives a reload
                    and sends itself later
                  </li>
                  <li>Arrival and departure times, crew size, materials spread and truck mileage</li>
                  <li>A first job-costing screen that reads revenue per worker-hour</li>
                </ul>
              </div>
              <div>
                <h3 className="font-display text-lg font-bold tracking-tight text-ink">Not built</h3>
                <ul className="mt-2 list-disc space-y-1.5 pl-5">
                  <li>Recurring agreements, quotes and invoicing</li>
                  <li>
                    The rest of the profitability analysis, which needs a season of data to mean
                    anything
                  </li>
                </ul>
                <p className="mt-4">
                  Not for sale, and not becoming a product: no multi-tenancy, no billing, no
                  white-labeling, ever. {brand.name} is a placeholder name.
                </p>
              </div>
            </div>
          </section>

          <section aria-labelledby="read" className="py-10">
            <h2 id="read" className="lettering text-3xl leading-tight font-bold text-ink">
              Read next
            </h2>
            <ul className="mt-4 grid gap-x-12 gap-y-5 text-base text-ink-muted md:grid-cols-2">
              <li>
                <a
                  href={`${REPO}/docs/case-study.md`}
                  className="text-lg font-semibold text-ink underline underline-offset-4"
                >
                  The case study
                </a>
                <p className="mt-1">
                  The long version of this page: both bugs in full, how money is stored, and what I
                  would do differently.
                </p>
              </li>
              <li>
                <a
                  href={`${REPO}/docs/decisions`}
                  className="text-lg font-semibold text-ink underline underline-offset-4"
                >
                  The decision records
                </a>
                <p className="mt-1">
                  Sixteen of them, each saying what was turned down and why. Start with ADR-0011 on
                  hosting or ADR-0013 on keeping money off the crew’s screen.
                </p>
              </li>
            </ul>
          </section>

          <PublicFooter />
        </div>
      </div>
    </main>
  )
}
