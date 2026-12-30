import { PhoneIncoming } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'

import { requirePermission } from '@/auth/guard'
import { LeadGroups, LeadListControls } from '@/components/office/lead-list'
import type { LeadListFilters } from '@/components/office/lead-view-model'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { getLeadList, parseLeadListFilters } from '@/db/queries/leads'
import { businessLocalDate } from '@/lib/datetime'

import { LeadsDenied, PAGE_TITLE } from './lead-page-shell'

export const metadata: Metadata = { title: `Leads — ${brand.name}` }

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const auth = await requirePermission('lead:manage')
  if (!auth.ok) return <LeadsDenied message={auth.error.message} />

  const list = await getLeadList(
    { role: auth.data.role },
    parseLeadListFilters(await searchParams),
    businessLocalDate(),
  )
  const { filters, counts } = list

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h1 className={PAGE_TITLE}>Leads</h1>
        <div className="flex flex-wrap gap-2">
          <LinkButton href="/leads/results" variant="outline" size="lg">
            How sales are going
          </LinkButton>
          <LinkButton href="/leads/new" variant="accent" size="lg">
            Add lead
          </LinkButton>
        </div>
      </div>

      {counts.all === 0 ? null : <LeadListControls list={list} />}

      {filters.q === null ? null : (
        <p className="mt-4 text-base text-ink">
          <span className="tabular font-semibold">{list.total}</span> of {counts.all} leads match{' '}
          <strong className="font-semibold">“{filters.q}”</strong>
          <Link href="/leads" className="ml-4 font-medium text-primary underline underline-offset-3">
            Clear search
          </Link>
        </p>
      )}

      {list.total === 0 ? (
        <div className="mt-5 rounded-md border border-hairline-strong bg-surface">
          <EmptyState
            icon={<PhoneIncoming aria-hidden="true" className="size-8" />}
            {...emptyCopy(filters, counts.all)}
            action={
              filters.q === null && filters.view === 'open' ? (
                <LinkButton href="/leads/new" variant="accent" size="lg">
                  Add lead
                </LinkButton>
              ) : (
                <LinkButton href="/leads" variant="outline" size="lg">
                  Show open leads
                </LinkButton>
              )
            }
          />
        </div>
      ) : (
        <LeadGroups list={list} />
      )}
    </>
  )
}

function emptyCopy(filters: LeadListFilters, all: number): { title: string; description: string } {
  if (all === 0) {
    return {
      title: 'No leads yet',
      description: 'When someone asks about work, add them here and you will be reminded to call them back.',
    }
  }
  if (filters.q !== null) {
    return { title: 'No lead matches that search', description: 'Try just the last name, or part of the phone number.' }
  }
  if (filters.view === 'won') {
    return { title: 'None won yet', description: 'A lead moves here when you add them as a customer.' }
  }
  if (filters.view === 'lost') {
    return { title: 'None lost', description: 'A lead moves here when it does not work out, with the reason.' }
  }
  return { title: 'No open leads', description: 'Everyone who asked about work has an answer.' }
}
