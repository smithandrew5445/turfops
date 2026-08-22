import { UserX } from 'lucide-react'

import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'

// The edit route's 404, distinct from the record's: an operator who arrived here was trying to CHANGE
// something, so the way forward is the list they can search rather than a record that does not exist.
//
// Reached both when the account is missing and when this viewer may not write it — `getCustomerForEdit`
// returns null for both, deliberately indistinguishable so a 404 cannot be used to probe ids.
export default function EditCustomerNotFound() {
  return (
    <div className="py-12">
      <EmptyState
        icon={<UserX aria-hidden="true" className="size-8" />}
        title="Nothing here to edit"
        description="That customer record doesn’t exist, or it was removed. Nothing has been changed — find the account by name and edit it from its record."
        action={
          <LinkButton href="/customers" variant="primary" size="lg">
            Search customers
          </LinkButton>
        }
      />
    </div>
  )
}
