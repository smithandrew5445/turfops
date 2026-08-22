import { BookOpen } from 'lucide-react'

import { EmptyState } from '@/components/ui/empty-state'

// The article that is not there — and on a crew tablet the likeliest cause is not a bad link.
//
// It is an article the office UNPUBLISHED or deleted while the crew's tablet still held the index from
// this morning. So the copy says that rather than "page not found": a crew who reads "removed" knows
// to ask the office, where "not found" reads as the app being broken and gets nobody a gate code.
//
// A plain <a>, not <Link>, matching the rest of this route — a soft navigation fetches RSC, which the
// service worker refuses to cache, so a Link here would fail exactly when the crew is offline.
export default function FieldInfoArticleNotFound() {
  return (
    <main id="field-main" className="px-4 py-8">
      <EmptyState
        icon={<BookOpen aria-hidden="true" className="size-10" />}
        title="That one’s not here"
        description="It may have been taken down or renamed since this list was saved to the tablet. The office can tell you where it went."
        action={
          // eslint-disable-next-line @next/next/no-html-link-for-pages -- see the module note.
          <a
            href="/today/info"
            className="inline-flex min-h-touch-lg items-center rounded-md bg-accent px-5 text-lg font-bold text-accent-ink"
          >
            Back to shop info
          </a>
        }
      />
    </main>
  )
}
