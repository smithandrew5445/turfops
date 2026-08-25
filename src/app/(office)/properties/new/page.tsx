import { LockKeyhole } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'

import { PropertyForm } from '@/components/office/property-form'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { getCustomerOptions } from '@/db/queries/properties'

// ADD A PROPERTY (TURF-010). The route the "Add property" button on /properties has been pointing
// at since Slice 2 shipped — it was a 404 until now, which is the gap TURF-023 names.
//
// JUDGEMENT CALL 2: REACHED FROM /properties, NOT FROM A CUSTOMER SCREEN.
//
// TURF-010's criterion is "'Add property' button on customer detail screen", and that screen does
// not exist (TURF-009, unbuilt and out of scope here). Three candidate homes, and the property list
// wins:
//
//  1. THE ENTRY POINT ALREADY EXISTS AND ALREADY POINTS HERE. `/properties` renders an accent "Add
//     property" button and both of its empty states offer the same action. Every one of those was
//     already a dead link. Building the route they point at fixes three broken affordances and adds
//     no new navigation to reason about.
//  2. THE PROPERTY LIST IS THE ONLY WAY INTO A PROPERTY WITHOUT A UUID, so it is where an operator
//     already goes to ask a property question. "The list of things, with a button to add one" is
//     the shape the equipment list uses and the shape the operator has already learned.
//  3. A CUSTOMER SCREEN IS NOT REQUIRED FOR THE CUSTOMER TO BE CORRECT. The account is a real
//     picker on the form, defaulting to a `?customer=` preset when one is passed. That keeps the FK
//     satisfiable today and makes the auto-selected case a one-line change later.
//
// WHAT SHOULD CHANGE WHEN TURF-009 LANDS: the customer detail screen grows its own "Add property"
// button linking to `/properties/new?customer=<id>`, which this page already honours — the account
// picker then opens preselected. The picker stays visible rather than becoming hidden, because a
// property filed against the wrong account bills the wrong person, and it remains the entry point
// for the case with no account in context. The `/properties` button also stays: an operator who is
// looking at the address list should not have to go find an account first.

export const metadata: Metadata = {
  // Static and says nothing about the data: a <title> is not access-controlled by the page body.
  title: `Add a property — ${brand.name}`,
}

export default async function NewPropertyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  // AUTHORIZE FIRST, on `property:write` — the same permission the Server Action requires, and one
  // crew cannot hold (a module-load invariant in src/lib/auth/roles.ts enforces that). The page
  // guard is navigation; the action's own guard is the boundary (ADR-0002), and both exist.
  const auth = await requirePermission('property:write')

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

  const customers = await getCustomerOptions({ role: auth.data.role })

  // PARSE, DON'T TRUST — a search param is hostile input. Nothing is done with this beyond matching
  // it against a customer id already in the fetched list, so an unknown or crafted value simply
  // preselects nothing rather than reaching SQL or the form's hidden state.
  const raw = (await searchParams).customer
  const requested = typeof raw === 'string' ? raw : undefined
  const presetCustomerId = customers.some((customer) => customer.id === requested)
    ? requested
    : undefined

  // THE EMPTY STATE, and it is a real one rather than an oversight: a property cannot exist without
  // an account to bill, so with no customers on the books this form cannot be completed. Saying so
  // beats rendering a form whose first field has one option reading "Choose an account…".
  if (customers.length === 0) {
    return (
      <>
        <Breadcrumb />
        <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink">
          Add a property
        </h1>
        <div className="mt-6 rounded-md border border-hairline bg-surface">
          <EmptyState
            title="No accounts to attach it to"
            description="A property is a service address and it has to bill to somebody. There are no customer accounts on the books yet — the account comes first, then its properties."
            action={
              <LinkButton href="/properties" variant="outline" size="lg">
                Back to properties
              </LinkButton>
            }
          />
        </div>
      </>
    )
  }

  return (
    <>
      <Breadcrumb />

      <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink">
        Add a property
      </h1>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        A property is the place a crew drives to — the account it bills to is one level up. The
        address and the account are all that is required; everything else can be filled in after the
        first visit, and most of it is.
      </p>

      <PropertyForm property={null} customers={customers} presetCustomerId={presetCustomerId} />
    </>
  )
}

function Breadcrumb() {
  return (
    <nav aria-label="Breadcrumb" className="text-sm">
      <Link
        href="/properties"
        className="text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-primary"
      >
        Properties
      </Link>
    </nav>
  )
}
