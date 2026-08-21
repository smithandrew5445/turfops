import { Pencil } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { ActivityThread } from '@/components/office/activity-thread'
import { ContactPanel } from '@/components/office/contact-panel'
import { PropertyDetailsPanel } from '@/components/office/property-details-panel'
import type { AgreementSummary, Division } from '@/components/office/property-view-model'
import { StandingNotesPanel } from '@/components/shared/standing-notes-panel'
import { Badge } from '@/components/ui/badge'
import { Button, LinkButton } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { placeholderPropertyRecord } from './placeholder-data'

// THE PROPERTY RECORD — the office centrepiece (TURF-006).
//
// A Server Component end to end. Nothing on this screen needs client state: the activity
// thread is read-only, the header actions navigate, and editing happens on its own route.
// The one interaction that will need a client boundary later is the inline crew-note editor,
// and it will be a small island rather than this whole tree.
//
// `params` is a PROMISE in Next 16 and must be awaited (node_modules/next/dist/docs/01-app/
// 03-api-reference/03-file-conventions/dynamic-routes.md) — the synchronous access that
// worked pre-15 is gone.

const DIVISION_TONE: Record<Division, 'complete' | 'snow' | 'landscape' | 'idle'> = {
  lawncare: 'complete',
  snow: 'snow',
  landscape: 'landscape',
  treatment: 'landscape',
}

const DIVISION_LABEL: Record<Division, string> = {
  lawncare: 'Lawncare',
  snow: 'Snow',
  landscape: 'Landscape',
  treatment: 'Treatment',
}

function AgreementBadges({ agreements }: { agreements: readonly AgreementSummary[] }) {
  if (agreements.length === 0) {
    return (
      <p className="mt-2 text-sm text-ink-muted">
        No agreement on this property — visits here are one-offs.{' '}
        <Link
          href="/agreements/new"
          className="font-medium text-primary underline decoration-primary/40 underline-offset-2"
        >
          Set up recurring service
        </Link>
      </p>
    )
  }
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5">
      {agreements.map((agreement) => (
        <li key={agreement.id}>
          <Badge tone={DIVISION_TONE[agreement.division]}>
            {DIVISION_LABEL[agreement.division]} — {agreement.cadenceLabel}
          </Badge>
        </li>
      ))}
    </ul>
  )
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params
  // TODO(TURF-006): read the address from conduit's query rather than the placeholder.
  const record = placeholderPropertyRecord(id)
  return { title: `${record.property.addressLine1} — ${brand.name}` }
}

export default async function PropertyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  // TODO(TURF-006): const record = await getPropertyRecord(id) — src/db/queries/properties.ts,
  // owned by conduit. That read authorizes first (requirePermission('property:read:list'))
  // and returns Result, so the failure branch below becomes `if (!result.ok) …` and an
  // unexpected throw falls through to error.tsx (ADR-0003).
  const record = placeholderPropertyRecord(id)

  // The EMPTY-ROUTE case, distinct from an empty activity feed: a property that does not
  // exist is a 404, not a blank record. not-found.tsx renders the recovery path.
  if (!record.property.addressLine1) notFound()

  const { property, customer, agreements, crewNotes, activity } = record
  const addVisitHref = `/properties/${id}/visits/new`

  return (
    <>
      {/* HEADER. Address first and largest — it is how the operator identifies the record,
          not the customer name and not an ID. */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link
            href={`/customers/${customer.id}`}
            className="text-sm text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-ink"
          >
            <span aria-hidden="true">← </span>
            {customer.name}
          </Link>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-ink">
            {property.addressLine1}
            {property.addressLine2 ? `, ${property.addressLine2}` : ''}
          </h1>
          <p className="text-sm text-ink-muted">
            <span className="tabular">
              {property.city}, {property.state} {property.postalCode}
            </span>
            <span aria-hidden="true"> · </span>
            <span className="capitalize">{property.propertyType}</span>
            {customer.customerSinceLabel ? (
              <>
                <span aria-hidden="true"> · </span>
                {customer.customerSinceLabel}
              </>
            ) : null}
          </p>
          <AgreementBadges agreements={agreements} />
        </div>

        {/* Action order is deliberate: the destructive-adjacent and low-frequency controls are
            outline, and the ONE action that creates work carries the hi-vis accent. Spending
            the accent on more than one control per screen is what makes it stop meaning
            anything. */}
        <div className="flex flex-wrap gap-2">
          <LinkButton href={`/properties/${id}/edit`} variant="outline" size="lg">
            <Pencil aria-hidden="true" className="size-4" />
            Edit property
          </LinkButton>
          <LinkButton href={`/properties/${id}/quotes/new`} variant="outline" size="lg">
            New quote
          </LinkButton>
          <LinkButton href={addVisitHref} variant="accent" size="lg">
            Add visit
          </LinkButton>
        </div>
      </div>

      {/* Dense two-thirds layout: the record is reference material, and a single wide column
          would put the activity thread below the fold on every screen. Single column below
          `lg` so the record is still usable on a laptop in the truck. */}
      <div className="mt-6 grid gap-5 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-1">
          <PropertyDetailsPanel property={property} />

          {/* THE PAPER IN THE TRUCK — the same component the crew screen renders, so a gate
              code edited here cannot drift from what the crew sees. */}
          <StandingNotesPanel
            notes={crewNotes}
            density="office"
            footnote="Shown to crew on every visit to this property."
            action={
              // TODO(TURF-002): opens the crew-note editor. A form POSTing to a Server Action
              // rather than a modal, so it works without JS. Office can edit; crew can only
              // add (domain-rules §6).
              <Button variant="ghost" size="sm" disabled aria-describedby="notes-edit-pending">
                Edit
              </Button>
            }
          />
          <p id="notes-edit-pending" className="sr-only">
            Editing standing notes is not available yet.
          </p>

          <ContactPanel customer={customer} />
        </div>

        <div className="lg:col-span-2">
          <ActivityThread
            activity={activity}
            hasEarlierActivity={record.hasEarlierActivity}
            earlierActivityRangeLabel={record.earlierActivityRangeLabel}
            addVisitHref={addVisitHref}
          />
          <p className="mt-3 max-w-prose text-xs text-ink-subtle">
            Every stage inherits from the one before it: last year’s quote becomes this year’s
            estimate, and a completed visit becomes an invoice line. Nothing is retyped.
          </p>
        </div>
      </div>
    </>
  )
}
