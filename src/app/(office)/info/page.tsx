import { BookOpen, LockKeyhole, Plus, WifiOff } from 'lucide-react'
import Link from 'next/link'
import type { Metadata } from 'next'

import { requirePermission } from '@/auth/guard'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/ui/empty-state'
import { LinkButton } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { getInfoIndex } from '@/db/queries/info'
import { can } from '@/lib/auth'

// THE OFFICE BINDER — the same content as the crew's, with drafts and the controls (Slice 3).
//
// A SEPARATE ROUTE TREE FROM THE CREW READER, and it has to be: two route groups cannot both own
// `/info`, so the crew reader lives at `/today/info`. The cost is two page trees over one dataset; the
// mitigation is that both read the SAME query module and the SAME body renderer, so they differ in
// chrome and density rather than in logic.
//
// `<Link>` is correct here, unlike on the crew side. The office is never offline and never has a
// service worker registered, so a soft navigation is the right default — the crew pages use plain
// anchors specifically because RSC payloads are deliberately never cached.

export const metadata: Metadata = {
  title: `Info — ${brand.name}`,
}

export default async function OfficeInfoIndexPage() {
  const auth = await requirePermission('info:read')

  if (!auth.ok) {
    return (
      <div className="py-12">
        <EmptyState
          icon={<LockKeyhole aria-hidden="true" className="size-8" />}
          title="Not available for your role"
          description={auth.error.message}
          action={
            <LinkButton href="/sign-in" variant="primary" size="lg">
              Sign in
            </LinkButton>
          }
        />
      </div>
    )
  }

  const categories = await getInfoIndex({ role: auth.data.role })
  const canWrite = can(auth.data.role, 'info:write')

  const hasAnyArticle = categories.some((category) => category.articles.length > 0)

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Info</h1>
          <p className="mt-1 max-w-prose text-sm text-ink-muted">
            Shop procedures and how-tos. Published articles show on the crew tablets; drafts stay
            here.
          </p>
        </div>

        {canWrite ? (
          <div className="flex flex-wrap gap-2">
            <LinkButton href="/info/categories" variant="outline" size="lg">
              Categories
            </LinkButton>
            {/* The one accent per screen goes on the action that creates work. */}
            <LinkButton href="/info/new" variant="accent" size="lg">
              <Plus aria-hidden="true" className="size-4" />
              Write an article
            </LinkButton>
          </div>
        ) : null}
      </div>

      {!hasAnyArticle && categories.length === 0 ? (
        <div className="mt-10">
          <EmptyState
            icon={<BookOpen aria-hidden="true" className="size-8" />}
            title="No categories yet"
            description="An article needs a category to live in — end of day, safety, equipment. Create one first."
            action={
              <LinkButton href="/info/categories" variant="primary" size="lg">
                Set up categories
              </LinkButton>
            }
          />
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          {categories.map((category) => (
            <section key={category.slug} aria-labelledby={`cat-${category.slug}`}>
              <h2
                id={`cat-${category.slug}`}
                className="font-display text-sm font-bold tracking-wide text-ink-muted uppercase"
              >
                {category.name}
              </h2>

              {category.articles.length === 0 ? (
                // KEPT VISIBLE FOR THE OFFICE, dropped for the crew. The owner who just created a
                // category needs to see that it exists and is empty; a crew member needs a heading with
                // something under it, because an empty one reads as a failed download.
                <p className="mt-1.5 text-sm text-ink-subtle">
                  Nothing in here yet.{' '}
                  {canWrite ? (
                    <Link
                      href="/info/new"
                      className="font-medium text-primary underline decoration-primary/40 underline-offset-2"
                    >
                      Write the first one
                    </Link>
                  ) : null}
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-hairline overflow-hidden rounded-md border border-hairline bg-surface">
                  {category.articles.map((article) => (
                    <li key={article.slug}>
                      <Link
                        href={`/info/${article.slug}`}
                        className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-sunken"
                      >
                        <span className="font-semibold text-ink">{article.title}</span>

                        {article.status === 'draft' ? (
                          <Badge tone="idle">Draft</Badge>
                        ) : null}

                        {/* Audience is only worth saying when it is NOT the default: "Everyone" on
                            every row is noise, and noise is how the two that matter stop being read. */}
                        {article.audience === 'office' ? (
                          <Badge tone="snow">Office only</Badge>
                        ) : null}
                        {article.audience === 'crew' ? (
                          <Badge tone="complete">Crew only</Badge>
                        ) : null}

                        {article.isOfflinePinned ? (
                          <span
                            className="inline-flex items-center gap-1 text-xs font-medium text-ink-muted"
                            // Spoken, because the icon alone says nothing to a screen reader.
                            title="Saved to crew tablets for offline reading"
                          >
                            <WifiOff aria-hidden="true" className="size-3.5" />
                            Saved offline
                          </span>
                        ) : null}

                        {article.summary === null ? null : (
                          <span className="w-full text-sm text-ink-muted">{article.summary}</span>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </>
  )
}
