import { LockKeyhole } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'

import { requirePermission } from '@/auth/guard'
import { InfoArticleForm } from '@/components/office/info-article-form'
import { EmptyState } from '@/components/ui/empty-state'
import { LinkButton } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { getInfoArticleFormValues, getInfoCategoryOptions } from '@/db/queries/info'

export const metadata: Metadata = {
  // Deliberately generic: the article's own title would leak an office-only article's subject into a
  // browser tab, and this route is reachable by URL.
  title: `Edit an article — ${brand.name}`,
}

export default async function EditInfoArticlePage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params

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

  // Two reads rather than one join: the picker needs every ACTIVE category, and the form needs this
  // article's current values including a category that may since have been retired. A single query
  // would have to choose, and choosing wrong means the edit form silently re-files the article.
  const [article, categories] = await Promise.all([
    getInfoArticleFormValues(slug, { role: auth.data.role }),
    getInfoCategoryOptions({ role: auth.data.role }),
  ])

  if (article === null) notFound()

  return (
    <>
      <Link
        href={`/info/${slug}`}
        className="text-sm text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-ink"
      >
        <span aria-hidden="true">← </span>
        {article.title}
      </Link>
      <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-ink">
        Edit article
      </h1>

      <InfoArticleForm article={article} categories={categories} />
    </>
  )
}
