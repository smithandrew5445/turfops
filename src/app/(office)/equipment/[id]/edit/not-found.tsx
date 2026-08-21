import { WrenchIcon } from 'lucide-react'

import { EmptyState } from '@/components/ui/empty-state'
import { LinkButton } from '@/components/ui/button'

// The fourth state's edge case: not "this record is empty" but "this record does not exist".
// A stale bookmark or a mistyped id should land somewhere with a way forward, not on a bare
// framework 404 — and the recovery path is the fleet list, because that is the only way into a
// machine record without knowing a UUID.
//
// The wording deliberately does NOT say "it was deleted", because a machine is never deleted here:
// the only way a row disappears from this route is a soft delete, which means it was a duplicate or
// a typo'd second copy that got cleaned up. Sold and retired machines are still reachable.
export default function EquipmentNotFound() {
  return (
    <div className="py-12">
      <EmptyState
        icon={<WrenchIcon aria-hidden="true" className="size-8" />}
        title="No machine on that record"
        description="This equipment record doesn’t exist, or it was a duplicate entry that has since been cleaned up. Machines that were sold or retired are still on the list — filter by status to find them."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <LinkButton href="/equipment" variant="primary" size="lg">
              Back to the fleet
            </LinkButton>
            <LinkButton href="/equipment/new" variant="outline" size="lg">
              Add a machine
            </LinkButton>
          </div>
        }
      />
    </div>
  )
}
