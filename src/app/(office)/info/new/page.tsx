import { BookOpen, LockKeyhole } from 'lucide-react'
import Link from 'next/link'
import type { Metadata } from 'next'

import { requirePermission } from '@/auth/guard'
import { InfoArticleForm } from '@/components/office/info-article-form'
import { EmptyState } from '@/components/ui/empty-state'
import { LinkButton } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { getInfoCategoryOptions } from '@/db/queries/info'

// WRITE AN ARTICLE.
//
// Gated on `info:write`, not `info:read` — crew holds the latter and must not reach this. The action
// re-derives the permission regardless (ADR-0002): this guard is what stops the screen rendering, not
// what stops the write.

export const metadata: Metadata = {
  title: `Write an article — ${brand.name}`,
}

export default async function NewInfoArticlePage() {
  const auth = await requirePermission('info:write')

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

  const categories = await getInfoCategoryOptions({ role: auth.data.role })

  // AN ARTICLE NEEDS A CATEGORY, and the FK is `not null` — so a form with an empty picker would
  // collect a whole procedure and then fail on save. Saying so first costs one screen and saves the
  // owner retyping.
  if (categories.length === 0) {
    return (
      <div className="py-12">
        <EmptyState
          icon={<BookOpen aria-hidden="true" className="size-8" />}
          title="Make a category first"
          description="Every article lives in one — end of day, safety, equipment. It takes a name and nothing else."
          action={
            <LinkButton href="/info/categories" variant="primary" size="lg">
              Set up categories
            </LinkButton>
          }
        />
      </div>
    )
  }

  return (
    <>
      <Link
        href="/info"
        className="text-sm text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-ink"
      >
        <span aria-hidden="true">← </span>
        Info
      </Link>
      <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-ink">
        Write an article
      </h1>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        Saves as a draft. Nothing reaches a crew tablet until you publish it.
      </p>

      <InfoArticleForm categories={categories} />
    </>
  )
}
