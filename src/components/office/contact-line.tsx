import Link from 'next/link'
import { Badge } from '@/components/ui/badge'
import type { CustomerContact } from './property-view-model'

const LINK = 'underline decoration-hairline-strong underline-offset-4 hover:decoration-ink'

/**
 * Who to call about this address, directly under it.
 *
 * `tel:` and `mailto:` because the office calls the customer from this screen, and plain text would
 * mean copying a number by hand.
 */
export function ContactLine({ customer }: { customer: CustomerContact }) {
  return (
    <div className="mt-3 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-base text-ink">
      <span className="flex items-baseline gap-2">
        <Link href={`/customers/${customer.id}`} className={`font-semibold ${LINK}`}>
          {customer.name}
        </Link>
        {customer.status === 'inactive' ? <Badge tone="idle">Inactive</Badge> : null}
      </span>
      {customer.phone ? (
        <a href={`tel:${customer.phone.replace(/[^\d+]/g, '')}`} className={`tabular ${LINK}`}>
          {customer.phone}
        </a>
      ) : null}
      {customer.email ? (
        <a href={`mailto:${customer.email}`} className={`break-all ${LINK}`}>
          {customer.email}
        </a>
      ) : null}
      {customer.preferencesLabel ? (
        <span className="text-sm text-ink-muted">{customer.preferencesLabel}</span>
      ) : null}
    </div>
  )
}
