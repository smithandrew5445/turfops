import { MapPinOff } from 'lucide-react'

import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'

// The fourth state's edge case on the write path: not "this record is empty" but "there is no record
// to edit". A stale bookmark or a mistyped id should land somewhere with a way forward.
//
// `getPropertyForEdit` returns null for absent, soft-deleted and unauthorized alike, so this one page
// covers all three and deliberately does not say which — a distinguishable message would let a
// caller enumerate property ids and learn which exist.
//
// The recovery path is the property list rather than the customer list (which the record's own
// not-found.tsx offers), because /customers does not exist yet — TURF-009. The address list is the
// only working way into a property record without a UUID.
export default function EditPropertyNotFound() {
  return (
    <div className="py-12">
      <EmptyState
        icon={<MapPinOff aria-hidden="true" className="size-8" />}
        title="No property to edit"
        description="This property record doesn’t exist, or it was a duplicate entry that has since been cleaned up. Find the address on the property list and edit it from there."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <LinkButton href="/properties" variant="primary" size="lg">
              Back to properties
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
