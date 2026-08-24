import { LockKeyhole } from 'lucide-react'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'

import { requirePermission } from '@/auth/guard'
import { ArticleImage } from '@/components/shared/article-image'
import { InfoBody } from '@/components/shared/info-body'
import { EmptyState } from '@/components/ui/empty-state'
import { LinkButton } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { getArticleImages, getInfoArticle } from '@/db/queries/info'

// ONE ARTICLE, ON THE TABLET (Slice 3).
//
// `params` is a PROMISE in Next 16 and must be awaited — the synchronous access that worked pre-15 is
// gone (node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/dynamic-routes.md).
//
// Server Component, and deliberately so: an article is text. The whole screen is a parse and a render,
// which means it works from the service worker's cache with no JavaScript at all — the property that
// makes offline reading real rather than nominal.

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params

  // Metadata authorizes too. A <title> is not access-controlled by the page body, so leaking an
  // office-only article's title into a browser tab or a link preview would sidestep the guard below.
  const auth = await requirePermission('info:read')
  if (!auth.ok) return { title: brand.name }

  const article = await getInfoArticle(slug, { role: auth.data.role })
  if (article === null) return { title: `Not found — ${brand.name}` }

  return { title: `${article.title} — ${brand.name}` }
}

export default async function FieldInfoArticlePage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params

  const auth = await requirePermission('info:read')
  if (!auth.ok) {
    return (
      <main id="field-main" className="px-4 py-6">
        <EmptyState
          icon={<LockKeyhole aria-hidden="true" className="size-10" />}
          title="You’re signed out"
          description={auth.error.message}
          action={
            <LinkButton href="/sign-in" variant="primary" size="lg">
              Sign in
            </LinkButton>
          }
        />
      </main>
    )
  }

  // Null for BOTH "no such article" and "not for you" — deliberately indistinguishable, so a crew
  // member cannot learn that `/today/info/2027-price-increase` exists by probing.
  const article = await getInfoArticle(slug, { role: auth.data.role })
  if (article === null) notFound()

  // The images, keyed by the `sort_order` an `[image:N]` reference names. Read AFTER the article rather
  // than in parallel because it needs the id — and a crew who cannot see the article must not cause a
  // second query about its contents.
  const images = await getArticleImages(article.id, { role: auth.data.role })
  const imageBySortOrder = new Map(images.map((image) => [image.sortOrder, image]))

  return (
    <main id="field-main" className="px-4 py-5">
      {/* Plain anchor, for the reason the index documents: a soft navigation fetches RSC, which the
          service worker refuses to cache, so a Link here would break the offline path. The lint rule is
          right in general and wrong here, so it is disabled with the reason rather than worked around. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a
        href="/today/info"
        className="min-h-touch inline-flex items-center text-base text-ink-muted underline decoration-hairline-strong underline-offset-2"
      >
        <span aria-hidden="true">← </span>
        {article.categoryName}
      </a>

      <h1 className="mt-1 font-display text-2xl font-bold leading-tight tracking-tight text-ink">
        {article.title}
      </h1>

      {article.summary === null ? null : (
        <p className="mt-1.5 text-base text-ink-muted">{article.summary}</p>
      )}

      {/* `field` density: type scaled up for arm's length in sunlight, and step spacing opened up —
          the failure mode on a tablet is a step read twice or skipped entirely. */}
      <InfoBody
        body={article.body}
        density="field"
        className="mt-4"
        // IMAGES ARE NETWORK-ONLY ON THIS SCREEN for now (TURF-049 ships as option B): the service
        // worker caches the article DOCUMENT, and an image is a separate request it has not been told
        // about. So in a dead zone this renders the `alt` text, which is why that column is required
        // and not-blank. TURF-048 keeps the upgrade to cached images a worker change, not a rewrite.
        imageFor={(sortOrder) => {
          const image = imageBySortOrder.get(sortOrder)
          if (image === undefined) return null
          return (
            <ArticleImage
              src={image.src}
              altText={image.altText}
              width={image.width}
              height={image.height}
              density="field"
            />
          )
        }}
      />

      {/* THE ARTICLE'S OWN DATE, for the same reason the standing-notes panel carries one: a procedure
          is far less time-sensitive than a route, so this is quiet and informational rather than the
          escalating notice TURF-027 uses for route staleness. A crew asking "is this the current
          lockdown list" has a date to check. */}
      <p className="mt-8 border-t border-hairline pt-3 text-sm text-ink-subtle">
        Last updated {article.updatedLabel}. The office keeps these — tell them if something here is
        wrong.
      </p>
    </main>
  )
}
