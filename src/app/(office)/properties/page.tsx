import { LockKeyhole, MapPinned } from 'lucide-react'
import type { Metadata } from 'next'
import { PropertyListFilters } from '@/components/office/property-list-filters'
import { PropertyListSummary, PropertyListTable } from '@/components/office/property-list-table'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { getPropertyList, parsePropertyListFilters } from '@/db/queries/properties-list'

// THE MASTER ADDRESS LIST (Slice 2) — the office's book of business, and the only way into the
// property record without knowing a UUID.
//
// A Server Component end to end with no client bundle at all: every filter and every sort is a
// link to this same route with different search params. That makes a filtered view shareable,
// makes the back button undo a filter, and works with JS off. A <select onChange> would need
// 'use client' plus a router push to buy nothing.
//
// `searchParams` is a PROMISE in Next 16 and must be awaited (node_modules/next/dist/docs/
// 01-app/03-api-reference/03-file-conventions/page.md) — synchronous access is gone.

export const metadata: Metadata = {
  // Static, and deliberately says nothing about the data: a <title> is not access-controlled by
  // the page body, so counting properties in it would leak past the guard below.
  title: `Properties — ${brand.name}`,
}

export default async function PropertiesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  // AUTHORIZE FIRST, on `property:read:list` — the permission office holds and crew is
  // forbidden by a module-load invariant (src/lib/auth/roles.ts). This list is the whole book
  // of business, which is exactly what a crew tablet must never hold, and UI-level hiding
  // protects nothing (ADR-0002).
  const auth = await requirePermission('property:read:list')

  // ADR-0003: an expected denial is a Result branch, not a throw, so an enclosing try/catch
  // cannot swallow it and fall through to the data path. Better Auth is wired (TURF-011), so this
  // branch is now reached by a real denial rather than by the fail-closed default.
  if (!auth.ok) {
    return (
      <div className="py-12">
        <EmptyState
          icon={<LockKeyhole aria-hidden="true" className="size-8" />}
          title="Not available for your role"
          // Vague by design (src/lib/auth/errors.ts): a denial naming the required role tells
          // an attacker which role to go phish.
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

  // PARSE, DON'T TRUST. A search param is hostile input — hand-typed, bookmarked, or crafted.
  // Nothing from the URL reaches SQL unvalidated; the crew label is a bound parameter and every
  // other field is one of a closed set of literals.
  const filters = parsePropertyListFilters(await searchParams)

  const { rows, counts, crews, filters: applied } = await getPropertyList(
    { role: auth.data.role },
    filters,
  )

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Properties</h1>
          <p className="mt-1 max-w-prose text-sm text-ink-muted">
            Every service address, colour-coded by the crew that most recently worked it. A
            property is the place; the account it bills to is one level up.
          </p>
        </div>
        <LinkButton href="/properties/new" variant="accent" size="lg">
          Add property
        </LinkButton>
      </div>

      {/* The filter bar renders from the filters the QUERY reported, not from the raw URL, so a
          rejected param can never leave the controls disagreeing with the rows. */}
      <PropertyListFilters filters={applied} counts={counts} crews={crews} />

      {rows.length === 0 ? (
        // TWO EMPTY STATES, because they are two different situations and one message would be
        // wrong for both: a filter that matched nothing needs a way back out, and a genuinely
        // empty book needs the action that fills it. `bookTotal` ignores both filters, which is
        // the only figure that can tell them apart — a filtered count is 0 either way.
        counts.bookTotal === 0 ? (
          <div className="mt-4 rounded-md border border-hairline bg-surface">
            <EmptyState
              icon={<MapPinned aria-hidden="true" className="size-8" />}
              title="No properties yet"
              description="A property is a service address — the place a crew drives to. Add the first one and it becomes routable, quotable, and billable."
              action={
                <LinkButton href="/properties/new" variant="accent" size="lg">
                  Add the first property
                </LinkButton>
              }
            />
          </div>
        ) : (
          <div className="mt-4 rounded-md border border-hairline bg-surface">
            <EmptyState
              icon={<MapPinned aria-hidden="true" className="size-8" />}
              title="Nothing matches those filters"
              description="No property in the book of business matches this combination of account standing, service scope, and crew."
              action={
                <LinkButton href="/properties" variant="outline" size="lg">
                  Clear filters
                </LinkButton>
              }
            />
          </div>
        )
      ) : (
        <>
          <PropertyListSummary rows={rows} counts={counts} />
          <PropertyListTable rows={rows} filters={applied} />
          <p className="mt-3 max-w-prose text-xs text-ink-subtle">
            Crew colour comes from the crew on each property’s most recent visit — crew is a
            property of the work, not of the address, so a property helped by a second crew today
            still belongs to whoever is booked on it.
          </p>
        </>
      )}
    </>
  )
}
