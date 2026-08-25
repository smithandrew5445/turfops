import { LockKeyhole } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import { PropertyForm } from '@/components/office/property-form'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { getCustomerOptions, getPropertyForEdit } from '@/db/queries/properties'

// EDIT A PROPERTY (TURF-010). The route the property record's "Edit property" button has been
// pointing at since TURF-006 shipped — it was a 404 until now.
//
// This is where "the gate code changed", "that estimate is ten minutes light", and "they got a dog"
// happen. The single most frequent of those — the standing notes — is ALSO editable inline on the
// record itself, which is the fast path; this route is the one that changes several fields at once.
//
// There is no delete: `visits.property_id` points here and the property is the anchor for
// completed-visit and photo evidence.
//
// `params` is a PROMISE in Next 16 and must be awaited.

export const metadata: Metadata = {
  // Deliberately does not name the address: a <title> is not access-controlled by the page body, so
  // echoing a record's address into it would leak past the guard below.
  title: `Edit a property — ${brand.name}`,
}

export default async function EditPropertyPage({ params }: { params: Promise<{ id: string }> }) {
  // AUTHORIZE FIRST, on `property:write` — one crew cannot hold (module-load invariant in
  // src/lib/auth/roles.ts). The action re-authorizes; both guards exist (ADR-0002).
  const auth = await requirePermission('property:write')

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

  const { id } = await params
  const viewer = { role: auth.data.role }

  // Fetched in parallel — independent, and awaiting them in series would add a round trip to a form
  // that is otherwise one render.
  const [property, customers] = await Promise.all([
    getPropertyForEdit(viewer, id),
    getCustomerOptions(viewer),
  ])

  // 404 for absent, soft-deleted and unauthorized alike — `getPropertyForEdit` returns null for all
  // three indistinguishably, so a caller cannot enumerate property ids and learn which exist.
  if (property === null) notFound()

  return (
    <>
      <nav aria-label="Breadcrumb" className="text-sm">
        <Link
          href={`/properties/${property.id}`}
          className="text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-primary"
        >
          <span aria-hidden="true">← </span>
          {property.addressLine1}
        </Link>
      </nav>

      <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink">
        Edit this property
      </h1>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        Conditions change — a new gate code, a dog, a mow time that never was 35 minutes. Blank is a
        real answer on every field except the address and the account.
      </p>

      <PropertyForm property={property} customers={customers} />
    </>
  )
}
