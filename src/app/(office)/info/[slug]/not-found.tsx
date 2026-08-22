import { BookOpen } from 'lucide-react'

import { EmptyState } from '@/components/ui/empty-state'
import { LinkButton } from '@/components/ui/button'

// The article that is not there. In the office the likeliest cause is a stale bookmark or a slug typed
// by hand — and, because the slug never changes once written, NOT a rename.
export default function OfficeInfoArticleNotFound() {
  return (
    <div className="py-12">
      <EmptyState
        icon={<BookOpen aria-hidden="true" className="size-8" />}
        title="No article at that address"
        description="It was deleted, or the address is wrong. Article addresses never change once written, so an old link should still work — if it does not, the article is gone."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <LinkButton href="/info" variant="primary" size="lg">
              All articles
            </LinkButton>
            <LinkButton href="/info/new" variant="outline" size="lg">
              Write a new one
            </LinkButton>
          </div>
        }
      />
    </div>
  )
}
