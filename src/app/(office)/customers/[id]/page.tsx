import { LockKeyhole, Pencil } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'

import { CustomerBillingPanel } from '@/components/office/customer-billing-panel'
import { CustomerPropertiesPanel } from '@/components/office/customer-properties-panel'
import {
  CUSTOMER_STATUS_LABEL,
  CUSTOMER_STATUS_TONE,
  CUSTOMER_TYPE_LABEL,
} from '@/components/office/customer-list-view-model'
import { Badge } from '@/components/ui/badge'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/panel'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { getCustomerRecord } from '@/db/queries/customers'
import { can } from '@/lib/auth'

// THE CUSTOMER RECORD (TURF-009) — the billing entity's own screen.
//
// A Server Component end to end. Nothing here needs client state: the property list is read-only
// links, the header actions navigate, and editing happens on its own route.
//
// `params` is a PROMISE in Next 16 and must be awaited (node_modules/next/dist/docs/01-app/
// 03-api-reference/03-file-conventions/dynamic-routes.md) — the synchronous access that worked
// pre-15 is gone.
//
// JUDGEMENT CALL 2: THERE IS NO VISIT HISTORY ON THIS SCREEN, AND THAT IS DELIBERATE.
//
// A customer's visits are reachable transitively through their properties, and /properties/[id]
// already renders the full activity thread — photos, skip reasons, the rain-delay chain, materials,
// and per-visit revenue. Duplicating that per-customer would be a second thread to keep in agreement
// with the first, and it would be the WRONG thread: an interleaved feed of three addresses' work is
// harder to read than three feeds, because the question an operator asks of a visit ("what happened
// at this property") is a property question. The address is how work is identified, which is why the
// property record leads with it.
//
// WHAT A CUSTOMER-LEVEL VIEW WOULD NEED THAT A PROPERTY-LEVEL ONE CANNOT ANSWER — stated so the next
// person can tell whether their case qualifies. Three questions, and none of them is a thread:
//
//   1. "What do we invoice them for this period?" One invoice covers every property on the account,
//      so it is a per-account per-period AGGREGATE, not a list of events. That is Slice 6's invoicing
//      work and it needs a period boundary this screen does not have.
//   2. "Is this account worth keeping?" Revenue per account per season against drive time and hours —
//      the keep/drop decision (CLAUDE.md § Job costing). Also an aggregate, also per season, and
//      explicitly not computable today: no verified period aggregate exists, and inventing one would
//      violate ADR-0014.
//   3. "Did we do what we said across all their properties this week?" A completion roll-up for a
//      commercial account that expects a weekly report. Genuinely account-level, genuinely not a
//      thread, and not asked for by this ticket.
//
// All three are aggregates over a period. None is served by concatenating three property threads,
// which is what "add visit history here" would actually build. So the property rows carry a "last
// worked" date — enough to answer "is this address live" — and the thread stays one click away where
// it belongs.

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params

  // Metadata authorizes too, and stays deliberately generic when it cannot read: a <title> is not
  // access-controlled by the page body, so leaking an account name into a browser tab or a shared
  // link preview for a signed-out viewer would sidestep the guard below.
  const auth = await requirePermission('customer:read:list')
  if (!auth.ok) return { title: brand.name }

  const record = await getCustomerRecord(id, { role: auth.data.role })
  if (record === null) return { title: `Customer not found — ${brand.name}` }

  return { title: `${record.name} — ${brand.name}` }
}

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  // AUTHORIZE FIRST. This record carries payment terms, invoice delivery and a tax-exemption
  // certificate — all three on the redaction list in src/lib/auth/roles.ts — so the read is gated on a
  // permission the crew role cannot hold.
  const auth = await requirePermission('customer:read:list')

  // ADR-0003: an expected denial is a Result branch, not a throw, so it cannot be swallowed by an
  // enclosing try/catch and fall through to the data path.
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

  // Returns null both when the customer does not exist and when this viewer may not see it — the two
  // are deliberately indistinguishable, so a 404 cannot be used to probe which customer IDs are real.
  const customer = await getCustomerRecord(id, { role: auth.data.role })

  // The EMPTY-ROUTE case, distinct from an account with no properties: a customer that does not exist
  // is a 404, not a blank record. not-found.tsx renders the recovery path.
  if (customer === null) notFound()

  // `can`, not a second session read — the guard above already resolved the role, and re-deriving it
  // here would make that guard look optional (ADR-0002). The edit action re-authorizes regardless.
  const canWrite = can(auth.data.role, 'customer:write')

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

      {/* HEADER. The account name first and largest — it is how the operator identifies the record and
          it is what appears on the invoice. */}
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
              {customer.name}
            </h1>
            {/*
              THE STANDING BADGE, and all three statuses are styled. The ticket names two ("active
              green, suspended red") and the data has three — a closed account renders neutral rather
              than as an unstyled badge or a second red. Colour is never the only carrier: the label
              says "Closed", not "Inactive", because "inactive" and "suspended" read as synonyms in
              English and are opposites here.
            */}
            <Badge tone={CUSTOMER_STATUS_TONE[customer.status]} size="lg">
              {CUSTOMER_STATUS_LABEL[customer.status]}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-ink-muted">
            {CUSTOMER_TYPE_LABEL[customer.type]}
            <span aria-hidden="true"> · </span>
            {customer.properties.length}{' '}
            {customer.properties.length === 1 ? 'property' : 'properties'}
            {customer.customerSinceLabel !== null ? (
              <>
                <span aria-hidden="true"> · </span>
                {customer.customerSinceLabel}
              </>
            ) : null}
          </p>
        </div>

        {/* One accent per screen, on the action that commits work — and on this screen that is adding
            a property, because an account with no address cannot be routed, quoted or billed. Edit is
            outline: frequent enough to be present, not the thing the screen is for. */}
        {canWrite ? (
          <div className="flex flex-wrap gap-2">
            <LinkButton href={`/customers/${id}/edit`} variant="outline" size="lg">
              <Pencil aria-hidden="true" className="size-4" />
              Edit customer
            </LinkButton>
            <LinkButton href={`/properties/new?customer=${id}`} variant="accent" size="lg">
              Add property
            </LinkButton>
          </div>
        ) : null}
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-1">
          <ContactPanel customer={customer} />
          <CustomerBillingPanel customer={customer} />
        </div>

        <div className="lg:col-span-2">
          <CustomerPropertiesPanel customerId={id} properties={customer.properties} />
          <p className="mt-3 max-w-prose text-xs text-ink-subtle">
            Visit history lives on each property record, not here — work is identified by the address
            a crew drove to. What belongs at the account level is the invoice and the season roll-up,
            both of which are per-period totals rather than a feed.
          </p>
        </div>
      </div>
    </>
  )
}

/**
 * Contact details for the account.
 *
 * Its own local component rather than reusing `ContactPanel` from the property record: that one takes
 * a `CustomerContact` view model, renders a "Customer record" link OUT to this page, and carries a
 * note explaining that phone and email live here. Rendering it on this page would produce a panel
 * linking to itself and telling the operator to go where they already are.
 */
function ContactPanel({
  customer,
}: {
  customer: Awaited<ReturnType<typeof getCustomerRecord>> & object
}) {
  const headingId = 'contact-heading'
  const hasAny =
    customer.billingContactName !== null ||
    customer.billingPhone !== null ||
    customer.billingEmail !== null

  return (
    <Panel aria-labelledby={headingId}>
      <PanelHeader title="Contact" titleId={headingId} />
      <PanelBody className="space-y-1.5 text-sm">
        {customer.billingContactName !== null ? (
          <p className="font-medium text-ink">{customer.billingContactName}</p>
        ) : null}

        {/* tel: and mailto: — the office user calls the customer from this screen, and a plain string
            forces a copy-paste. The visible number keeps its punctuation; only the href is stripped. */}
        {customer.billingPhone !== null ? (
          <p>
            <a
              href={`tel:${customer.billingPhone.replace(/[^\d+]/g, '')}`}
              className="tabular text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-ink"
            >
              {customer.billingPhone}
            </a>
          </p>
        ) : null}
        {customer.billingEmail !== null ? (
          <p>
            <a
              href={`mailto:${customer.billingEmail}`}
              className="break-all text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-ink"
            >
              {customer.billingEmail}
            </a>
          </p>
        ) : null}

        {/* A stated gap reads as a missing FACT the owner can add; an unexplained one reads as a bug.
            An account can legitimately be opened with a name alone. */}
        {!hasAny ? (
          <p className="text-ink-muted">
            No contact recorded. An account can be opened with a name alone — add a phone or an email
            when you have one.
          </p>
        ) : null}
      </PanelBody>
    </Panel>
  )
}
