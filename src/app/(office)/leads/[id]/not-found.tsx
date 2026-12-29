import { UserX } from 'lucide-react'

import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'

export default function LeadNotFound() {
  return (
    <div className="py-12">
      <EmptyState
        icon={<UserX aria-hidden="true" className="size-8" />}
        title="No lead here"
        description="This lead doesn’t exist, or it was removed. Search the list by name or phone number."
        action={
          <LinkButton href="/leads" variant="primary" size="lg">
            All leads
          </LinkButton>
        }
      />
    </div>
  )
}
