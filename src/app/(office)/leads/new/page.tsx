import type { Metadata } from 'next'

import { requirePermission } from '@/auth/guard'
import { LeadForm } from '@/components/office/lead-forms'
import { brand } from '@/config/brand'
import { businessLocalDate } from '@/lib/datetime'

import { BackLink, LeadsDenied, PAGE_TITLE } from '../lead-page-shell'

export const metadata: Metadata = { title: `Add a lead — ${brand.name}` }

export default async function NewLeadPage() {
  const auth = await requirePermission('lead:manage')
  if (!auth.ok) return <LeadsDenied message={auth.error.message} />

  return (
    <>
      <BackLink href="/leads">All leads</BackLink>
      <h1 className={PAGE_TITLE}>Add a lead</h1>
      <LeadForm lead={null} today={businessLocalDate()} />
    </>
  )
}
