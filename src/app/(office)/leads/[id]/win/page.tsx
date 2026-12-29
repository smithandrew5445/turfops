import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'

import { requirePermission } from '@/auth/guard'
import { WinLeadForm } from '@/components/office/lead-forms'
import { brand } from '@/config/brand'
import { getCustomerChoices, getLead } from '@/db/queries/leads'
import { businessLocalDate } from '@/lib/datetime'
import { isOpenStage } from '@/lib/leads'

import { BackLink, LeadsDenied, PAGE_TITLE } from '../../lead-page-shell'

export const metadata: Metadata = { title: `Add a customer — ${brand.name}` }

export default async function WinLeadPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePermission('lead:manage')
  if (!auth.ok) return <LeadsDenied message={auth.error.message} />

  const lead = await getLead((await params).id, { role: auth.data.role }, businessLocalDate())
  if (lead === null) notFound()
  // A second visit after they were added, usually the back button.
  if (!isOpenStage(lead.stage)) redirect(`/leads/${lead.id}`)

  return (
    <>
      <BackLink href={`/leads/${lead.id}`}>{lead.name}</BackLink>
      <h1 className={PAGE_TITLE}>Add {lead.name} as a customer</h1>
      <WinLeadForm lead={lead} customers={await getCustomerChoices({ role: auth.data.role })} />
    </>
  )
}
