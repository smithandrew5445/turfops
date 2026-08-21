import Link from 'next/link'
import { Badge } from '@/components/ui/badge'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/panel'
import type { CustomerContact } from './property-view-model'

// Customer, not property (domain-rules §5): the billing entity lives one level up, so this
// panel links out to the customer record rather than duplicating its fields. An HOA with
// forty addresses has one contact, and editing it in forty places is the bug that separation
// exists to prevent.

export function ContactPanel({ customer }: { customer: CustomerContact }) {
  const headingId = 'contact-heading'
  return (
    <Panel aria-labelledby={headingId}>
      <PanelHeader
        title="Contact"
        titleId={headingId}
        action={
          <Link
            href={`/customers/${customer.id}`}
            className="text-xs font-medium text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary"
          >
            Customer record
          </Link>
        }
      />
      <PanelBody className="space-y-1.5 text-sm">
        <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
          {customer.name}
          {/* A suspended customer is a hard visual block, because the consequence of
              missing it is a crew doing unpaid work (domain-rules §5). */}
          {customer.status === 'suspended' ? <Badge tone="danger">Suspended</Badge> : null}
          {customer.status === 'inactive' ? <Badge tone="idle">Inactive</Badge> : null}
        </p>
        {/* tel: and mailto: — the office user calls the customer from this screen, and a
            plain string forces a copy-paste. */}
        {customer.phone ? (
          <p>
            <a
              href={`tel:${customer.phone.replace(/[^\d+]/g, '')}`}
              className="tabular text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-ink"
            >
              {customer.phone}
            </a>
          </p>
        ) : null}
        {customer.email ? (
          <p>
            <a
              href={`mailto:${customer.email}`}
              className="break-all text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-ink"
            >
              {customer.email}
            </a>
          </p>
        ) : null}
        {customer.preferencesLabel ? (
          <p className="pt-1 text-xs text-ink-subtle">{customer.preferencesLabel}</p>
        ) : null}

        {/*
          Contact details are not yet selected by the row query — TODO(TURF-009) in
          src/db/queries/properties.ts — so phone, email and preferences are all null today.
          Rather than render a name and three silent blanks, say where the details are and link
          to the record that will hold them. An unexplained gap reads as missing DATA (this
          customer has no phone number); a stated one reads as a missing FEATURE, which is what
          it actually is.
        */}
        {!customer.phone && !customer.email ? (
          <p className="pt-1 text-xs text-ink-subtle">
            Phone and email live on the{' '}
            <Link
              href={`/customers/${customer.id}`}
              className="underline decoration-ink-subtle underline-offset-2 hover:text-ink"
            >
              customer record
            </Link>
            .
          </p>
        ) : null}
      </PanelBody>
    </Panel>
  )
}
