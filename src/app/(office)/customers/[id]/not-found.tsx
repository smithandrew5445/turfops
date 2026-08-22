import { UserX } from 'lucide-react'

import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'

// The fourth state's edge case: not "this account has no properties" but "this account does not
// exist". A stale bookmark or a mistyped ID should land somewhere with a way forward, not on a bare
// framework 404 — the recovery path is the customer list, because that is where an operator looks an
// account up, and it now has a search box.
//
// SAYS NOTHING ABOUT WHY. `getCustomerRecord` returns null both for a missing row and for a viewer
// who may not read it, so this page cannot distinguish them and must not appear to: a message that
// said "no such account" for one and "not permitted" for the other would let a caller enumerate
// customer ids.
export default function CustomerNotFound() {
  return (
    <div className="py-12">
      <EmptyState
        icon={<UserX aria-hidden="true" className="size-8" />}
        title="No account here"
        description="This customer record doesn’t exist, or it was removed. If you followed a link from an old invoice, the account may have been merged into another — search the list by name."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <LinkButton href="/customers" variant="primary" size="lg">
              Search customers
            </LinkButton>
            <LinkButton href="/customers/new" variant="outline" size="lg">
              Add a customer
            </LinkButton>
          </div>
        }
      />
    </div>
  )
}
