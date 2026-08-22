import { WrenchIcon } from 'lucide-react'

import { EmptyState } from '@/components/ui/empty-state'
import { LinkButton } from '@/components/ui/button'

// The fourth state's edge case: not "no history yet" but "no such machine". A machine with no
// assignment history renders the table's own empty state on the page itself and never reaches here —
// this is only a stale bookmark or a mistyped id.
//
// The wording deliberately does NOT say "it was deleted": a machine is never deleted, because the
// assignment history joins to it with `on delete restrict`. The only way a row leaves this route is a
// soft delete, which means it was a duplicate or a typo'd second copy.
export default function AssignmentHistoryNotFound() {
  return (
    <div className="py-12">
      <EmptyState
        icon={<WrenchIcon aria-hidden="true" className="size-8" />}
        title="No machine on that record"
        description="There is no equipment record here, or it was a duplicate entry that has since been cleaned up. Machines that were sold or retired still have their full assignment history — find them by filtering the fleet list by status."
        action={
          <LinkButton href="/equipment" variant="primary" size="lg">
            Back to the fleet
          </LinkButton>
        }
      />
    </div>
  )
}
