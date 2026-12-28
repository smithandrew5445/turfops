import { LockKeyhole, MapPinned } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { PropertyListFilters, PropertyListSearch } from '@/components/office/property-list-filters'
import { PropertyListTable } from '@/components/office/property-list-table'
import type { PropertyListFilters as PropertyListFiltersType } from '@/components/office/property-list-view-model'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { getPropertyList, parsePropertyListFilters } from '@/db/queries/properties-list'

// THE MASTER ADDRESS LIST (Slice 2) — the office's book of business, and the only way into the
// property record without knowing a UUID.
//
// A Server Component end to end: the search is a GET form and every filter and sort is a link to this
// same route, so a filtered view is shareable, the back button undoes a filter, and it works with JS off.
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

  // Parsed against closed sets; an unknown value falls back to its default.
  const { rows, counts, crews, filters } = await getPropertyList(
    { role: auth.data.role },
    parsePropertyListFilters(await searchParams),
  )

  // An empty book wants the action that fills it, not a search box over nothing.
  if (counts.bookTotal === 0) {
    return (
      <>
        <h1 className="lettering text-4xl leading-none font-bold text-ink">Properties</h1>
        <div className="mt-5 rounded-md border border-hairline-strong bg-surface">
          <EmptyState
            icon={<MapPinned aria-hidden="true" className="size-8" />}
            title="No properties yet"
            description="A property is an address a crew drives to. Add the first one and you can book work there."
            action={
              <LinkButton href="/properties/new" variant="accent" size="lg">
                Add property
              </LinkButton>
            }
          />
        </div>
      </>
    )
  }

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h1 className="lettering text-4xl leading-none font-bold text-ink">Properties</h1>
        <LinkButton href="/properties/new" variant="accent" size="lg">
          Add property
        </LinkButton>
      </div>

      <div className="mt-4">
        <PropertyListSearch filters={filters} />
      </div>

      <div className="mt-4">
        <PropertyListFilters filters={filters} counts={counts} crews={crews} />
      </div>

      {/* Said out loud because a search quietly leaves the tabs and looks at everything. */}
      {filters.q === null ? null : (
        <p className="mt-4 text-base text-ink">
          <span className="tabular font-semibold">{rows.length}</span> of {counts.bookTotal} properties match{' '}
          <strong className="font-semibold">“{filters.q}”</strong>
          <Link href="/properties" className="ml-4 font-medium text-primary underline underline-offset-3">
            Clear search
          </Link>
        </p>
      )}

      <div className="mt-4">
        {rows.length === 0 ? (
          <div className="rounded-md border border-hairline-strong bg-surface">
            <EmptyState
              icon={<MapPinned aria-hidden="true" className="size-8" />}
              title={emptyTitle(filters)}
              description={
                filters.q === null
                  ? 'Choose another tab, or search for an address.'
                  : 'Check the spelling, or try just the street or the customer’s last name.'
              }
              action={
                <LinkButton href="/properties" variant="outline" size="lg">
                  Show serviced properties
                </LinkButton>
              }
            />
          </div>
        ) : (
          <PropertyListTable rows={rows} filters={filters} />
        )}
      </div>
    </>
  )
}

function emptyTitle(filters: PropertyListFiltersType): string {
  if (filters.q !== null) return 'No property matches that search'
  if (filters.crew !== null) return `Nothing here for ${filters.crew}`
  if (filters.view === 'hold') return 'No accounts are on hold'
  return filters.view === 'former' ? 'No former properties' : 'No properties being serviced'
}
