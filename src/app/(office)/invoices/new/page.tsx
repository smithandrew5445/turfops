import type { Metadata } from 'next'

import { requirePermission } from '@/auth/guard'
import { InvoiceForm } from '@/components/office/invoice-forms'
import { brand } from '@/config/brand'
import { getInvoiceCustomers } from '@/db/queries/invoices'
import { businessLocalDate } from '@/lib/datetime'

import { BackLink, LeadsDenied, PAGE_TITLE } from '../../leads/lead-page-shell'

export const metadata: Metadata = { title: `Add an invoice — ${brand.name}` }

export default async function NewInvoicePage() {
  const auth = await requirePermission('invoice:manage')
  if (!auth.ok) return <LeadsDenied message={auth.error.message} />
  return (
    <>
      <BackLink href="/invoices">All invoices</BackLink>
      <h1 className={PAGE_TITLE}>Add an invoice</h1>
      <p className="mt-2 max-w-prose text-base text-ink-muted">
        For an invoice you’ve already sent. This doesn’t send it again.
      </p>
      <InvoiceForm customers={await getInvoiceCustomers({ role: auth.data.role })} today={businessLocalDate()} />
    </>
  )
}
