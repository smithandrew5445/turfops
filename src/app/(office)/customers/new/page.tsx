import { LockKeyhole } from 'lucide-react'
import Link from 'next/link'
import type { Metadata } from 'next'

import { CustomerForm } from '@/components/office/customer-form'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'

// OPEN AN ACCOUNT (TURF-009). The route the "Add customer" button on /customers points at.
//
// THERE IS NO EMPTY STATE ON THIS FORM, unlike /properties/new. A property cannot exist without an
// account to bill, so that form has a genuine "nothing to attach it to" case; a customer is the TOP of
// the ownership chain and references nothing, so this form is always completable. That asymmetry is
// the §5 hierarchy showing up in the routes.

export const metadata: Metadata = {
  // Static and says nothing about the data: a <title> is not access-controlled by the page body.
  title: `Add a customer — ${brand.name}`,
}

export default async function NewCustomerPage() {
  // AUTHORIZE FIRST, on `customer:write` — the same permission the Server Action requires, and one
  // crew cannot hold (a module-load invariant in src/lib/auth/roles.ts enforces that). The page guard
  // is navigation; the action's own guard is the boundary (ADR-0002), and both exist.
  const auth = await requirePermission('customer:write')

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

  return (
    <>
      <nav aria-label="Breadcrumb" className="text-sm">
        <Link
          href="/customers"
          className="text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-primary"
        >
          <span aria-hidden="true">← </span>
          Customers
        </Link>
      </nav>

      <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink">
        Add a customer
      </h1>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        A customer is who we bill — one account, one invoice, one contact, however many properties.
        The name is all that is required; terms, billing address and contact details can be filled in
        when you have them, and usually are.
      </p>

      <CustomerForm customer={null} />
    </>
  )
}
