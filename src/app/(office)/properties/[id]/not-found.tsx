import { MapPinOff } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty-state'
import { LinkButton } from '@/components/ui/button'

// The fourth state's edge case: not "this record is empty" but "this record does not exist".
// A stale bookmark or a mistyped ID should land somewhere with a way forward, not on a bare
// framework 404 — the recovery path is the customer list, because that is where an operator
// looks up an address.
export default function PropertyNotFound() {
  return (
    <div className="py-12">
      <EmptyState
        icon={<MapPinOff aria-hidden="true" className="size-8" />}
        title="No property at that address"
        description="This property record doesn’t exist, or it was removed. If you followed a link from an old invoice or route sheet, the property may have been merged into another address."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <LinkButton href="/customers" variant="primary" size="lg">
              Search customers
            </LinkButton>
            <LinkButton href="/properties/new" variant="outline" size="lg">
              Add a property
            </LinkButton>
          </div>
        }
      />
    </div>
  )
}
