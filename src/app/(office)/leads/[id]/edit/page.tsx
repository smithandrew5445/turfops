import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

import { requirePermission } from '@/auth/guard'
import { LeadForm } from '@/components/office/lead-forms'
import { brand } from '@/config/brand'
import { getLead } from '@/db/queries/leads'
import { businessLocalDate } from '@/lib/datetime'

import { BackLink, LeadsDenied, PAGE_TITLE } from '../../lead-page-shell'

export const metadata: Metadata = { title: `Edit lead — ${brand.name}` }

export default async function EditLeadPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePermission('lead:manage')
  if (!auth.ok) return <LeadsDenied message={auth.error.message} />

  const lead = await getLead((await params).id, { role: auth.data.role }, businessLocalDate())
  if (lead === null) notFound()
  return (
    <>
      <BackLink href={`/leads/${lead.id}`}>{lead.name}</BackLink>
      <h1 className={PAGE_TITLE}>Edit lead</h1>
      <LeadForm lead={lead} today={businessLocalDate()} />
    </>
  )
}
