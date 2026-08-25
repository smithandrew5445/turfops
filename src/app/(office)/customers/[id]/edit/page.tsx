import { LockKeyhole } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'

import { CustomerForm } from '@/components/office/customer-form'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { getCustomerForEdit } from '@/db/queries/customers'

// EDIT AN ACCOUNT (TURF-009). Same form as create, pre-populated.
//
// THE HIGHEST-VALUE WRITE ON THIS ROUTE IS THE STANDING, not the contact details: suspending for
// non-payment is what stops a crew doing unpaid work (docs/domain-rules.md §5, and the field screen's
// hard block). Before this route that column was reachable only by hand-typed SQL.
//
// `params` is a PROMISE in Next 16 and must be awaited.

export const metadata: Metadata = {
  // Static and deliberately generic: a <title> is not access-controlled by the page body, so naming the
  // account here would leak it to a signed-out viewer past the guard below.
  title: `Edit customer — ${brand.name}`,
}

export default async function EditCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  // AUTHORIZE FIRST, on `customer:write` — the same permission the Server Action requires. The page
  // guard is navigation; the action's own guard is the boundary (ADR-0002), and both exist.
  const auth = await requirePermission('customer:write')

  if (!auth.ok) {
    return (
      <div className="py-12">
        <EmptyState
          icon={<LockKeyhole aria-hidden="true" className="size-8" />}
          title="Not available for your role"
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

  // Returns null both when the account does not exist and when this viewer may not write it — the two
  // are deliberately indistinguishable, so a 404 cannot be used to probe which customer IDs are real.
  const customer = await getCustomerForEdit(id, { role: auth.data.role })
  if (customer === null) notFound()

  return (
    <>
      <nav aria-label="Breadcrumb" className="text-sm">
        <Link
          href={`/customers/${id}`}
          className="text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-primary"
        >
          <span aria-hidden="true">← </span>
          {customer.name}
        </Link>
      </nav>

      <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink">
        Edit {customer.name}
      </h1>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        Everything the account carries except its properties, which are added and edited on their own
        records. Changing the standing here is what puts an account on hold or reinstates it.
      </p>

      <CustomerForm customer={customer} />
    </>
  )
}
