import { LockKeyhole, Users } from 'lucide-react'
import type { Metadata } from 'next'

import { CustomerListFilters } from '@/components/office/customer-list-filters'
import { CustomerListSummary, CustomerListTable } from '@/components/office/customer-list-table'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { getCustomerList, parseCustomerListFilters } from '@/db/queries/customers'

// THE CUSTOMER LIST (TURF-009) — the last missing Slice 1 route, and the screen that makes the app's
// core relationship navigable.
//
// Until this route existed, a customer was reachable only by opening a property and reading the name
// on it. The billing entity — what the business actually invoices — had no screen of its own, so the
// one-customer-many-properties relationship (docs/domain-rules.md §5) was only ever visible from the
// wrong end. An HOA with three addresses looked like three unrelated rows.
//
// A Server Component end to end with no client bundle at all: every filter is a link to this same
// route with different search params, and the search is a plain GET form. That makes a filtered or
// searched view shareable, makes the back button undo a filter, and works with JS off.
//
// `searchParams` is a PROMISE in Next 16 and must be awaited (node_modules/next/dist/docs/01-app/
// 03-api-reference/03-file-conventions/page.md) — synchronous access is gone.

export const metadata: Metadata = {
  // Static, and deliberately says nothing about the data: a <title> is not access-controlled by the
  // page body, so counting accounts in it would leak past the guard below.
  title: `Customers — ${brand.name}`,
}

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  // AUTHORIZE FIRST, on `customer:read:list` — the permission office holds and crew is forbidden by a
  // module-load invariant (src/lib/auth/roles.ts § CREW_FORBIDDEN_PERMISSIONS). "Crew cannot read the
  // full customer list" is a named hard rule in docs/standards.md § Security, and UI-level hiding
  // protects nothing (ADR-0002).
  const auth = await requirePermission('customer:read:list')

  // ADR-0003: an expected denial is a Result branch, not a throw, so an enclosing try/catch cannot
  // swallow it and fall through to the data path. Better Auth is wired (TURF-011), so this branch is
  // now reached by a real denial — a crew user who navigated here, or an expired session.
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

  // PARSE, DON'T TRUST. A search param is hostile input — hand-typed, bookmarked, or crafted. The
  // status, sort and direction are each one of a closed set of literals; the search term is length-
  // capped and bound as a parameter, never interpolated into SQL.
  const filters = parseCustomerListFilters(await searchParams)

  const { rows, counts, filters: applied } = await getCustomerList(
    { role: auth.data.role },
    filters,
  )

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Customers</h1>
          <p className="mt-1 max-w-prose text-sm text-ink-muted">
            An account is who we bill, not where we work. One HOA is one customer with many
            properties, one invoice, and one contact — so the property count is the size of the
            account, not the number of accounts.
          </p>
        </div>
        <LinkButton href="/customers/new" variant="accent" size="lg">
          Add customer
        </LinkButton>
      </div>

      {/* The filter bar renders from the filters the QUERY reported, not from the raw URL, so a
          rejected param can never leave the controls disagreeing with the rows. */}
      <CustomerListFilters filters={applied} counts={counts} />

      {rows.length === 0 ? (
        // TWO EMPTY STATES, because they are two different situations and one message would be wrong
        // for both: a search or filter that matched nothing needs a way back out, and a genuinely
        // empty book needs the action that fills it. `bookTotal` ignores the status filter AND the
        // search, which is the only figure that can tell them apart — a filtered count is 0 either
        // way.
        counts.bookTotal === 0 ? (
          <div className="mt-4 rounded-md border border-hairline bg-surface">
            <EmptyState
              icon={<Users aria-hidden="true" className="size-8" />}
              title="No customers yet"
              description="A customer is the billing entity — the name on the invoice. Open the first account and its properties, quotes, and invoices hang off it."
              action={
                <LinkButton href="/customers/new" variant="accent" size="lg">
                  Add the first customer
                </LinkButton>
              }
            />
          </div>
        ) : (
          <div className="mt-4 rounded-md border border-hairline bg-surface">
            <EmptyState
              icon={<Users aria-hidden="true" className="size-8" />}
              title="No account matches"
              description={
                applied.q !== null
                  ? `Nothing on the books matches “${applied.q}” with that standing. The search looks at the account name only — an HOA is filed under its own name, not a property manager’s.`
                  : 'No account on the books has that standing.'
              }
              action={
                // "Show all accounts" rather than repeating the filter bar's "Clear filters and
                // search": two controls with identical accessible names on one screen are ambiguous
                // to a screen-reader user reading a link list, and this one says what the operator
                // GETS rather than what it undoes.
                <LinkButton href="/customers" variant="outline" size="lg">
                  Show all accounts
                </LinkButton>
              }
            />
          </div>
        )
      ) : (
        <>
          <CustomerListSummary rows={rows} counts={counts} filters={applied} />
          <CustomerListTable rows={rows} filters={applied} />
          <p className="mt-3 max-w-prose text-xs text-ink-subtle">
            Suspended means on hold for non-payment and the field screen blocks work there. Closed
            means we no longer service the account — the record stays because it anchors invoice
            history.
          </p>
        </>
      )}
    </>
  )
}
