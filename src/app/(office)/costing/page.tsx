import { LockKeyhole } from 'lucide-react'
import type { Metadata } from 'next'

import { JobCostingPanel } from '@/components/office/job-costing-panel'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { getJobCostingReport } from '@/db/queries/job-costing'

// THE JOB-COSTING SCREEN (Slice 6, increment 1).
//
// CLAUDE.md § "Job costing is the spine": equipment right-sizing, revenue per worker-hour, drive-time
// analysis and four other features "are all the same feature: one record of who did what job, on what
// equipment, from when to when, for how much revenue. Capture it well and they're queries." Four slices
// captured that record and nothing read it back. This route is the first query.
//
// A SEPARATE ROUTE rather than a panel on /board, and the reason is the audience. The board answers
// "what is happening today"; this answers "was the bigger deck worth it", which is a question asked
// once a season with time to think. Mixing a standing analysis into an operational screen makes the
// operational screen slower to read every single day for a benefit taken four times a year.

export const metadata: Metadata = {
  // Static, and it names no figure. A <title> is not access-controlled by the page body, so putting a
  // revenue-per-hour number in it would leak past the guard below.
  title: `Job costing — ${brand.name}`,
}

export default async function CostingPage() {
  // AUTHORIZE FIRST, on `financials:read` — which is on `CREW_FORBIDDEN_PERMISSIONS` by a module-load
  // invariant (src/lib/auth/roles.ts). Not a UI preference: CLAUDE.md and roadmap.md § "Two cautions"
  // both state that per-worker profitability is office-only, because the crew figure measures job mix
  // as much as pace and showing it to crews is corrosive rather than motivating. UI-level hiding
  // protects nothing (ADR-0002).
  const auth = await requirePermission('financials:read')

  // ADR-0003: an expected denial is a Result branch, not a throw, so an enclosing try/catch cannot
  // swallow it and fall through to the data path.
  if (!auth.ok) {
    return (
      <div className="py-12">
        <EmptyState
          icon={<LockKeyhole aria-hidden="true" className="size-8" />}
          title="Not available for your role"
          // Vague by design (src/lib/auth/errors.ts): a denial naming the required role tells an
          // attacker which role to go phish.
          description={auth.error.message}
          action={
            <LinkButton href="/sign-in" variant="primary" size="lg">
              Sign in
            </LinkButton>
          }
        />
      </div>
    )
  }

  const report = await getJobCostingReport({ role: auth.data.role })

  return (
    <>
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Job costing</h1>
        <p className="mt-1 max-w-prose text-sm text-ink-muted">
          What the record of completed work says about the fleet and the routes. Every figure here
          carries the number of visits behind it, and any figure without enough visits behind it is not
          shown at all.
        </p>
      </div>

      <div className="mt-6">
        <JobCostingPanel report={report} />
      </div>
    </>
  )
}
