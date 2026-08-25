import { LockKeyhole, Pencil, WifiOff } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'

import { requirePermission } from '@/auth/guard'
import { ArticleImagesEditor } from '@/components/office/article-images-editor'
import { ArticleImage } from '@/components/shared/article-image'
import { InfoBody } from '@/components/shared/info-body'
import { InfoPublishControls } from '@/components/office/info-publish-controls'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/ui/empty-state'
import { LinkButton } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { getArticleImages, getInfoArticle } from '@/db/queries/info'
import { can } from '@/lib/auth'
import { INFO_AUDIENCE_LABEL } from '@/actions/info.schema'

// ONE ARTICLE, IN THE OFFICE — the read view, with the publish controls.
//
// This is the screen that shows the owner exactly what a crew will see, at office density, before they
// publish it. That preview is the reason this route exists rather than sending the office straight to
// the edit form: a procedure reads differently as rendered steps than as markdown source, and the
// mistakes worth catching (a numbered list that came out as prose) are only visible rendered.

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params

  const auth = await requirePermission('info:read')
  if (!auth.ok) return { title: brand.name }

  const article = await getInfoArticle(slug, { role: auth.data.role })
  if (article === null) return { title: `Not found — ${brand.name}` }

  return { title: `${article.title} — ${brand.name}` }
}

export default async function OfficeInfoArticlePage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params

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

  const article = await getInfoArticle(slug, { role: auth.data.role })
  if (article === null) notFound()

  // Keyed by the `sort_order` an `[image:N]` reference names. Read after the article because it needs
  // the id, and a viewer who cannot see the article must not cause a second query about its contents.
  const images = await getArticleImages(article.id, { role: auth.data.role })
  const imageBySortOrder = new Map(images.map((image) => [image.sortOrder, image]))

  const canWrite = can(auth.data.role, 'info:write')

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link
            href="/info"
            className="text-sm text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-ink"
          >
            <span aria-hidden="true">← </span>
            {article.categoryName}
          </Link>

          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-ink">
            {article.title}
          </h1>

          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            {article.status === 'draft' ? (
              <Badge tone="idle">Draft</Badge>
            ) : (
              <Badge tone="complete">Published</Badge>
            )}
            <span>{INFO_AUDIENCE_LABEL[article.audience]}</span>
            {article.isOfflinePinned ? (
              <span className="inline-flex items-center gap-1">
                <WifiOff aria-hidden="true" className="size-3.5" />
                Saved to crew tablets
              </span>
            ) : null}
            <span aria-hidden="true">·</span>
            <span>
              {article.publishedLabel === null
                ? `Updated ${article.updatedLabel}`
                : `Published ${article.publishedLabel}`}
            </span>
          </p>
        </div>

        {canWrite ? (
          <div className="flex flex-wrap gap-2">
            <LinkButton href={`/info/${article.slug}/edit`} variant="outline" size="lg">
              <Pencil aria-hidden="true" className="size-4" />
              Edit
            </LinkButton>
            {/* A client island, because publish/unpublish is a write and needs pending state. Its own
                component so this page stays a Server Component end to end. */}
            <InfoPublishControls articleId={article.id} status={article.status} />
          </div>
        ) : null}
      </div>

      {article.summary === null ? null : (
        <p className="mt-4 max-w-prose text-base text-ink-muted">{article.summary}</p>
      )}

      {/* Office density. The SAME renderer the crew tablet uses, so a procedure cannot read one way
          here and another way in the truck — the argument StandingNotesPanel already won. */}
      <InfoBody
        body={article.body}
        density="office"
        className="mt-2"
        imageFor={(sortOrder) => {
          const image = imageBySortOrder.get(sortOrder)
          if (image === undefined) return null
          return (
            <ArticleImage
              src={image.src}
              altText={image.altText}
              width={image.width}
              height={image.height}
              density="office"
            />
          )
        }}
      />

      {/* AUTHORING, BEHIND `info:write` (TURF-049). Only the author sees the editor; a read-only office
          viewer sees the images in the body above and no controls. A client island because it reads a
          `File` off a file input, which has no server equivalent. */}
      {canWrite ? <ArticleImagesEditor articleId={article.id} images={images} /> : null}

      {article.status === 'draft' ? (
        <p className="mt-8 max-w-prose rounded-md border border-hairline bg-sunken px-4 py-3 text-sm text-ink-muted">
          This is a draft. No crew can see it until it is published.
        </p>
      ) : null}
    </>
  )
}
