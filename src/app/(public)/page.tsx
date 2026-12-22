import type { Metadata } from 'next'

import { DemoCredentials } from '@/components/public/demo-credentials'
import { PublicFooter } from '@/components/public/public-footer'
import { LinkButton } from '@/components/ui/button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/panel'
import { brand } from '@/config/brand'
import { publicPageMetadata } from './public-metadata'

// THE LANDING PAGE (TURF-024). It lives in (public) rather than at src/app/page.tsx so it
// inherits that group's shell: the field scheme, the skip link, and the viewport that does not
// disable pinch-zoom. `/` was the Next scaffold placeholder until now — unauthenticated,
// indexable, and the first thing a hiring manager sees, in front of a working app.
//
// WHAT THIS PAGE IS FOR, and it is only one thing: a reader who will skim for thirty seconds
// and read for three minutes if hooked. So it leads with the hardest problem, not a feature
// list, and every claim on it is one this repository can be checked against. There is no
// signup, no trial, and no pricing — CLAUDE.md rules out multi-tenancy, billing and
// white-labeling permanently, and implying otherwise would be the one lie a reader could
// immediately catch.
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
      <dt className="mt-0.5 text-sm text-ink-muted">{label}</dt>
      <dd className="font-mono text-2xl font-medium tabular text-ink">{value}</dd>
    </div>
  )
}

export default function LandingPage() {
  return (
    // max-w-2xl, single column at every width. The same reason the sign-in page is one column:
    // a marketing panel beside the content is a layout that only works on the machine it was
    // designed on, and this will be opened on a phone.
    <main id="public-main" className="mx-auto max-w-2xl px-5 py-12 sm:py-16">
      <header>
        {/* The wordmark, not a logo image — there is no logo, and confident type beats a
            placeholder graphic. Archivo at its heaviest, as on sign-in. */}
        <p className="font-display text-3xl font-bold tracking-tight text-ink">{brand.name}</p>
        <p className="mt-1 text-sm text-ink-subtle">
          Field-service software for a lawncare, landscaping and snow-removal operation.
        </p>

        <h1 className="mt-8 font-display text-3xl leading-tight font-bold tracking-tight text-ink sm:text-4xl">
          The same job’s information lives in three places that don’t talk.
        </h1>
        <p className="mt-4 text-lg text-ink-muted">
          Scope of work in a Word document. Money in QuickBooks. Property details on paper, in
          the truck. The gate code is in the cab, the price is on an invoice nobody in the field
          can see, and what was agreed to is in a file written weeks ago and never reopened.
          Every stage retypes the last one, so every stage can disagree with it.
        </p>
        <p className="mt-4 text-lg text-ink">
          The fix isn’t an integration between three systems. It’s{' '}
          <strong className="font-semibold">one durable record per property</strong> — quote →
          scheduled work → completed work → invoice — where each stage inherits from the last
          instead of being retyped.
        </p>
      </header>

      {/* THE DEMO SITS HIGH, above the technical detail. A reader who only skims should still
          leave having seen the app, and the credentials are the whole point of the section —
          nobody reads a README first. */}
      <section aria-labelledby="try-it" className="mt-12">
        <h2
          id="try-it"
          className="font-display text-xl font-bold tracking-tight text-ink uppercase"
        >
          Try it
        </h2>
        <p className="mt-2 text-base text-ink-muted">
          Two roles, one sign-in. The interesting difference is that the crew screen cannot show
          money — the redaction is enforced in the data layer, not by omitting a column from a
          template (ADR-0013).
        </p>

        <div className="mt-5">
          <DemoCredentials />
        </div>

        {/* 64px, the same weight "Sign in" and "Complete" carry elsewhere — this is the one
            action on the page, so Office gets the single hi-vis slab per palette's one-accent
            rule and Crew the field secondary beside it.

            ONE TAP TO A FILLED FORM (TURF-074). Each button opens /sign-in with that role's
            shared login pre-filled, instead of asking a phone user to copy two strings each.
            Office leads because /board is the portfolio piece (TURF-041's review). */}
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <LinkButton href="/sign-in?demo=office" variant="accent" size="field-lg" block className="text-xl">
            Sign in as Office
          </LinkButton>
          <LinkButton href="/sign-in?demo=crew" variant="surface" size="field-lg" block className="text-xl">
            Sign in as Crew
          </LinkButton>
        </div>
      </section>

      <section aria-labelledby="build" className="mt-14">
        <h2
          id="build"
          className="font-display text-xl font-bold tracking-tight text-ink uppercase"
        >
          Three decisions worth reading about
        </h2>

        <div className="mt-5 space-y-5">
          <Panel>
            <PanelHeader as="h3" title="Seven requested features were one record" />
            <PanelBody className="space-y-3 py-4 text-base text-ink-muted">
              <p>
                Equipment right-sizing, arrival times, revenue per worker-hour, drive-time
                analysis, dual-service bundling, account keep/drop decisions, crew colour-coding.
                Read as a list, that’s seven screens and a year of work. Read carefully, it’s one
                record:{' '}
                <strong className="font-semibold text-ink">
                  who did what job, on what equipment, from when to when, for how much revenue.
                </strong>
              </p>
              <p>
                Capture it well and all seven are queries over one dataset. Capture it badly and
                they’re seven half-features that don’t reconcile — the three-systems problem
                again, rebuilt inside one app. So the build order inverts the request: the data
                lands first, the dashboards last.
              </p>
            </PanelBody>
          </Panel>

          <Panel>
            <PanelHeader as="h3" title="A portability budget with a dollar figure" />
            <PanelBody className="space-y-3 py-4 text-base text-ink-muted">
              <p>
                Vercel’s Hobby tier forbids commercial use and free Postgres tiers pause on
                inactivity. Phase 2 is a real business, so the move off the free tier isn’t
                aspirational — it’s dated. The only open question is whether it’s a config change
                or a rewrite.
              </p>
              <p>
                Naming it up front, with numbers attached:{' '}
                <strong className="font-semibold text-ink">~$0/mo in phase 1</strong>, and{' '}
                <strong className="font-semibold text-ink">
                  ~$8/mo self-hosted in phase 2
                </strong>{' '}
                (~$95/yr on a small VPS running the Docker image). What that buys: plain Postgres,
                standard Node runtime, a Dockerfile maintained from day one, free-and-commercially-
                usable geocoding and weather, and every paid vendor behind an interface we own. Plus
                the rule that makes the other six real —{' '}
                <em>reject any dependency that can’t be swapped without touching business logic.</em>{' '}
                (ADR-0011.)
              </p>
            </PanelBody>
          </Panel>

          <Panel>
            <PanelHeader as="h3" title="The review loop found bugs in its own fixes. Twice." />
            <PanelBody className="space-y-3 py-4 text-base text-ink-muted">
              <p>
                An adversarial review pass — read-only, and not allowed to fix what it finds — ran
                three times over the same code. Pass 1 found 4 severe bugs. Pass 2 found 5 defects
                introduced by pass 1’s fixes. Pass 3 found 3 more, in pass 2’s.
              </p>
              <p>
                One of them: a green unit test suite certifying a 10,000x under-bill, because the
                test encoded the wrong money unit as the specification. Another: three successive
                attempts to decide by name whether a field means dollars, each of which broke a
                number the crew needs mid-storm. The fix was to stop guessing.
              </p>
              <p>
                <strong className="font-semibold text-ink">
                  A fix deserves more suspicion than the original.
                </strong>{' '}
                It was written by someone who had just convinced themselves they understood the
                problem.
              </p>
            </PanelBody>
          </Panel>
        </div>
      </section>

      {/* HONEST STATUS. This section is the reason the rest of the page is credible, and
          overstating it here would undo the whole argument. Figures are from the test run and
          the route list, not from memory. */}
      <section aria-labelledby="status" className="mt-14">
        <h2
          id="status"
          className="font-display text-xl font-bold tracking-tight text-ink uppercase"
        >
          Where it stands
        </h2>
        <p className="mt-2 text-lg text-ink">
          Slice 1’s spine is sound and demoable. Slice 1 is not done, and parts of the app are
          deliberately unbuilt.
        </p>

        <dl className="mt-5 grid grid-cols-2 gap-5 sm:grid-cols-4">
          <Stat value="2006" label="unit tests, 89 files" />
          <Stat value="16" label="architecture decision records" />
          <Stat value="18" label="migrations, no schema drift" />
          <Stat value="74" label="seeded visits, idempotent" />
        </dl>

        <div className="mt-5 space-y-3 text-base text-ink-muted">
          <p>
            <strong className="font-semibold text-ink">Working:</strong> real sign-in on Better
            Auth, customer and property records with full create/edit screens, the office day board,
            equipment tracking, the crew route screen with offline support, photo uploads that
            resize and compress on the way in, and a durable offline write queue — a crew taps
            Complete in a dead zone and the write survives a reload. Crews log arrival and departure
            times — the liability record on a snow push — and can correct them after the fact, plus
            daily odometer readings per truck, which is the mileage deduction. Crews record the materials
            they spread on a snow push or a treatment, the office orders each day’s stops by hand,
            and a first job-costing screen reads revenue per worker-hour back out of the record.
          </p>
          <p>
            <strong className="font-semibold text-ink">Not built:</strong> no recurring agreements
            yet (the schema carries nullable <code className="text-ink">agreement_id</code>, not
            the UI), no invoicing or quotes, and only that first costing screen — the rest of the
            profitability analysis needs a season of data to be anything but noise.
          </p>
          <p>
            Not for sale, and not becoming a product: no multi-tenancy, no billing, no
            white-labeling, ever. It is one operation’s software that happens to be built well
            enough to show someone. {brand.name} is a placeholder name; it lives in exactly one
            file.
          </p>
        </div>
      </section>

      {/* The ADRs are the highest-signal thing in the repository, so they get a named exit
          rather than a footer link — code shows what was built, an ADR shows what was declined. */}
      <section aria-labelledby="read" className="mt-14">
        <h2
          id="read"
          className="font-display text-xl font-bold tracking-tight text-ink uppercase"
        >
          Read next
        </h2>
        {/*
          PATHS, NOT HYPERLINKS, and the absence of an href is deliberate rather than an
          oversight. The repository is not published yet, so a GitHub URL typed here would be a
          404 on the one screen whose entire job is being trustworthy — and a dead link to the
          documentation is worse than a path a reader can find in the clone they already have.
          When the repo goes public these two become anchors and nothing else changes.
        */}
        <dl className="mt-4 space-y-4">
          <div>
            <dt className="font-mono text-base font-normal text-ink-muted">docs/case-study.md</dt>
            <dd className="mt-1 text-base text-ink-muted">
              The long version of this page: both bugs in full, the money representation, and what
              I’d do differently.
            </dd>
          </div>
          <div>
            <dt className="font-mono text-base font-normal text-ink-muted">docs/decisions/</dt>
            <dd className="mt-1 text-base text-ink-muted">
              Sixteen ADRs, each with a Rejected section — the highest-signal thing in the
              repository, because code shows what was built and an ADR shows what was declined.
              Start with ADR-0011 (the portability budget) or ADR-0013 (why a name-based money
              filter can’t work).
            </dd>
          </div>
        </dl>
      </section>

      <PublicFooter />
    </main>
  )
}
