import 'server-only'

import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'

import { db } from '@/db/client'
import { infoArticleImages, infoArticles, infoCategories } from '@/db/schema/info'
import { can } from '@/lib/auth'
import { formatDate } from '@/lib/datetime'

import type { Viewer } from './viewer'

/**
 * WHERE ARTICLE IMAGE BYTES ARE SERVED FROM — the one definition of this path (TURF-048).
 *
 * NO FILE EXTENSION, and that is a booby-trap defence rather than a style choice: `public/sw.js`'s
 * `isShellAsset` matches on extension and serves matches CACHE-FIRST with no viewer-role check. An
 * extension here would make "add jpe?g to that regex" the obvious wrong fix for offline images.
 *
 * Under `/today` so `route-policy.ts`'s `FIELD_PREFIXES` prefix-match already authorizes it for crew
 * and office with no edit to the authorization surface. See the route handler for the full argument.
 */
export const ARTICLE_IMAGE_PATH_PREFIX = '/today/info/img/'

// READS FOR THE INFORMATION SECTION (Slice 3).
//
// One query module serving two screens at different densities — the office binder and the crew
// binder. They differ in WHAT THEY MAY SEE, and that difference is a WHERE clause here rather than a
// filter in a component: a component that filtered would still have serialised the full row into the
// RSC payload, which is docs/standards.md § Database access verbatim.
//
// Two axes decide visibility, and they are not the same thing:
//   `status`   — draft vs published. Nobody but the office sees a draft.
//   `audience` — all / crew / office. An `office` article is where a pricing-bearing procedure goes.
//
// WHY `audience` IS NOT A PERMISSION: it varies per ROW, and a permission per row is not a permission
// model. It is a row filter, the same shape as visit scoping.

/** The office-facing badge for an article's state. Crew never sees a draft, so it has no badge. */
export type InfoArticleStatus = 'draft' | 'published'

export type InfoArticleSummary = {
  readonly slug: string
  readonly title: string
  readonly summary: string | null
  readonly status: InfoArticleStatus
  /** True when this article is saved to crew tablets — office-facing information. */
  readonly isOfflinePinned: boolean
  /** Whether the article carries any images. The crew index's offline badge narrows its claim when it
   *  does, because images are network-only for now (TURF-049). */
  readonly hasImages: boolean
  readonly audience: 'all' | 'crew' | 'office'
}

export type InfoCategoryWithArticles = {
  readonly slug: string
  readonly name: string
  readonly articles: readonly InfoArticleSummary[]
}

export type InfoArticleRecord = {
  /** The row id. Needed by the publish and edit write paths, which take ids rather than slugs. */
  readonly id: string
  readonly slug: string
  readonly title: string
  readonly summary: string | null
  /** The markdown SOURCE. Parsed by `parseInfoBody` at render time, never stored parsed. */
  readonly body: string
  readonly status: InfoArticleStatus
  readonly isOfflinePinned: boolean
  readonly audience: 'all' | 'crew' | 'office'
  readonly categoryName: string
  readonly categorySlug: string
  /** "Apr 2, 2026", or null on a draft — a draft has no publication date by construction. */
  readonly publishedLabel: string | null
  /** When the article itself last changed, always present. */
  readonly updatedLabel: string
  readonly videoProvider: 'youtube' | 'vimeo' | null
  readonly videoId: string | null
}

/**
 * WHICH ARTICLES THIS VIEWER MAY SEE, as a SQL condition.
 *
 * The office sees everything. Anyone else sees published articles whose audience includes them, and
 * `info:write` is the office marker — a viewer who may author is a viewer who may read drafts, and
 * there is no third case in a single-tenant business with one author.
 *
 * The crew branch is the DEFAULT rather than a special case, so a role added later (the customer
 * portal's, say) gets the restrictive answer until someone decides otherwise.
 */
function visibilityFor(viewer: Viewer) {
  if (can(viewer.role, 'info:write')) return undefined

  return and(
    eq(infoArticles.status, 'published'),
    inArray(infoArticles.audience, ['all', 'crew']),
  )
}

/**
 * The binder index: active categories, each with the articles this viewer may see.
 *
 * Returns categories with NO articles too, for the office (it needs to see an empty category it just
 * created) but not for the crew — an empty heading on a tablet is a dead end that reads as a missing
 * download. The office branch is the one that keeps empty ones.
 */
export async function getInfoIndex(viewer: Viewer): Promise<readonly InfoCategoryWithArticles[]> {
  if (!can(viewer.role, 'info:read')) return []

  const isAuthor = can(viewer.role, 'info:write')

  const rows = await db
    .select({
      categorySlug: infoCategories.slug,
      categoryName: infoCategories.name,
      categorySort: infoCategories.sortOrder,
      slug: infoArticles.slug,
      title: infoArticles.title,
      summary: infoArticles.summary,
      status: infoArticles.status,
      isOfflinePinned: infoArticles.isOfflinePinned,
      audience: infoArticles.audience,
      articleSort: infoArticles.sortOrder,
      // WHETHER THIS ARTICLE CARRIES IMAGES (TURF-049), so the crew index's offline badge can narrow
      // its claim. A correlated EXISTS rather than a join or a second query: a join would multiply the
      // article rows by their images and need de-duplicating, and the badge needs a boolean rather than
      // a count.
      hasImages: sql<boolean>`exists (
        select 1 from ${infoArticleImages}
        where ${infoArticleImages.articleId} = ${infoArticles.id}
      )`,
    })
    .from(infoCategories)
    // LEFT JOIN so a category with no visible articles still comes back as a row with nulls. An inner
    // join would drop it silently, and the office would create a category and see nothing happen.
    .leftJoin(
      infoArticles,
      and(
        eq(infoArticles.categoryId, infoCategories.id),
        isNull(infoArticles.deletedAt),
        visibilityFor(viewer),
      ),
    )
    .where(eq(infoCategories.isActive, true))
    .orderBy(
      asc(infoCategories.sortOrder),
      asc(infoCategories.name),
      asc(infoArticles.sortOrder),
      asc(infoArticles.title),
    )

  // Grouped in code rather than with a lateral or an aggregate: the row count here is bounded by the
  // whole binder (tens of rows), so a second round trip or a json_agg would be complexity bought for
  // nothing.
  const byCategory = new Map<string, InfoCategoryWithArticles & { articles: InfoArticleSummary[] }>()

  for (const row of rows) {
    let category = byCategory.get(row.categorySlug)
    if (category === undefined) {
      category = { slug: row.categorySlug, name: row.categoryName, articles: [] }
      byCategory.set(row.categorySlug, category)
    }

    // The null side of the left join — a category with nothing visible in it.
    if (row.slug === null || row.title === null) continue

    category.articles.push({
      slug: row.slug,
      title: row.title,
      summary: row.summary,
      status: row.status as InfoArticleStatus,
      isOfflinePinned: row.isOfflinePinned ?? false,
      hasImages: row.hasImages ?? false,
      audience: row.audience as 'all' | 'crew' | 'office',
    })
  }

  const categories = [...byCategory.values()]

  // The crew drops empty categories; the office keeps them. See the doc comment.
  return isAuthor ? categories : categories.filter((category) => category.articles.length > 0)
}

/**
 * One article, or null.
 *
 * NULL FOR BOTH "does not exist" AND "you may not read it", deliberately indistinguishable so the
 * page renders `notFound()` either way. A crew member learning that `/info/2027-price-increase` exists
 * is a small leak, and returning null costs nothing to avoid it — the same reasoning
 * `getPropertyRecord` applies to property ids.
 */
export async function getInfoArticle(
  slug: string,
  viewer: Viewer,
): Promise<InfoArticleRecord | null> {
  if (!can(viewer.role, 'info:read')) return null

  const rows = await db
    .select({
      id: infoArticles.id,
      slug: infoArticles.slug,
      title: infoArticles.title,
      summary: infoArticles.summary,
      body: infoArticles.body,
      status: infoArticles.status,
      isOfflinePinned: infoArticles.isOfflinePinned,
      audience: infoArticles.audience,
      publishedAt: infoArticles.publishedAt,
      updatedAt: infoArticles.updatedAt,
      videoProvider: infoArticles.videoProvider,
      videoId: infoArticles.videoId,
      categoryName: infoCategories.name,
      categorySlug: infoCategories.slug,
    })
    .from(infoArticles)
    .innerJoin(infoCategories, eq(infoCategories.id, infoArticles.categoryId))
    .where(and(eq(infoArticles.slug, slug), isNull(infoArticles.deletedAt), visibilityFor(viewer)))
    .limit(1)

  const row = rows[0]
  if (row === undefined) return null

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    body: row.body,
    status: row.status as InfoArticleStatus,
    isOfflinePinned: row.isOfflinePinned,
    audience: row.audience as 'all' | 'crew' | 'office',
    categoryName: row.categoryName,
    categorySlug: row.categorySlug,
    publishedLabel: row.publishedAt === null ? null : formatDate(row.publishedAt),
    updatedLabel: formatDate(row.updatedAt),
    videoProvider: row.videoProvider as 'youtube' | 'vimeo' | null,
    videoId: row.videoId,
  }
}

/**
 * The categories an article can be filed under, for the form's picker.
 *
 * Active only: a retired category must not be offered as a destination, or the owner files an article
 * into a section that does not render.
 */
export async function getInfoCategoryOptions(
  viewer: Viewer,
): Promise<readonly { id: string; name: string }[]> {
  if (!can(viewer.role, 'info:write')) return []

  return db
    .select({ id: infoCategories.id, name: infoCategories.name })
    .from(infoCategories)
    .where(eq(infoCategories.isActive, true))
    .orderBy(asc(infoCategories.sortOrder), asc(infoCategories.name))
}

/** Every category, including retired ones, for the management screen. */
export async function getAllInfoCategories(viewer: Viewer): Promise<
  readonly {
    id: string
    name: string
    slug: string
    sortOrder: number
    isActive: boolean
    articleCount: number
  }[]
> {
  if (!can(viewer.role, 'info:write')) return []

  const rows = await db
    .select({
      id: infoCategories.id,
      name: infoCategories.name,
      slug: infoCategories.slug,
      sortOrder: infoCategories.sortOrder,
      isActive: infoCategories.isActive,
      // The count is what makes "retire" an informed decision: retiring a category with eight articles
      // in it hides all eight, and the FK is `restrict` so it cannot be deleted at all.
      articleCount: sql<number>`count(${infoArticles.id})::int`,
    })
    .from(infoCategories)
    .leftJoin(
      infoArticles,
      and(eq(infoArticles.categoryId, infoCategories.id), isNull(infoArticles.deletedAt)),
    )
    .groupBy(
      infoCategories.id,
      infoCategories.name,
      infoCategories.slug,
      infoCategories.sortOrder,
      infoCategories.isActive,
    )
    .orderBy(asc(infoCategories.sortOrder), asc(infoCategories.name))

  return rows
}

/**
 * An article's current values, for the edit form.
 *
 * Separate from `getInfoArticle` because a form needs the raw column values (a `sortOrder` as a string
 * for a number input, the category ID rather than its name) where the reader needs rendered labels.
 * One query serving both would have the form parsing display strings back into values — the class of
 * bug that a thousands separator in a number input causes.
 */
export async function getInfoArticleFormValues(
  slug: string,
  viewer: Viewer,
): Promise<{
  id: string
  categoryId: string
  title: string
  summary: string
  body: string
  audience: 'all' | 'crew' | 'office'
  sortOrder: string
  isOfflinePinned: boolean
  videoProvider: 'youtube' | 'vimeo' | ''
  videoId: string
} | null> {
  if (!can(viewer.role, 'info:write')) return null

  const rows = await db
    .select({
      id: infoArticles.id,
      categoryId: infoArticles.categoryId,
      title: infoArticles.title,
      summary: infoArticles.summary,
      body: infoArticles.body,
      audience: infoArticles.audience,
      sortOrder: infoArticles.sortOrder,
      isOfflinePinned: infoArticles.isOfflinePinned,
      videoProvider: infoArticles.videoProvider,
      videoId: infoArticles.videoId,
    })
    .from(infoArticles)
    .where(and(eq(infoArticles.slug, slug), isNull(infoArticles.deletedAt)))
    .limit(1)

  const row = rows[0]
  if (row === undefined) return null

  return {
    id: row.id,
    categoryId: row.categoryId,
    title: row.title,
    summary: row.summary ?? '',
    // NOT trimmed and NOT reflowed: the textarea gets the column verbatim so the newlines the author
    // typed are the newlines they come back to. Same rule as crew notes (TURF-002).
    body: row.body,
    audience: row.audience as 'all' | 'crew' | 'office',
    // Plain digits for a number input. `toLocaleString` here would send "1,000" and be rejected on the
    // next save.
    sortOrder: String(row.sortOrder),
    isOfflinePinned: row.isOfflinePinned,
    videoProvider: (row.videoProvider ?? '') as 'youtube' | 'vimeo' | '',
    videoId: row.videoId ?? '',
  }
}

/**
 * The paths the crew's device should hold for offline reading.
 *
 * Hits `info_articles_offline_pinned_idx` — partial, so this is an index-only scan over a handful of
 * rows even though it runs on every field page load.
 *
 * Returns PATHS rather than slugs because the consumer is the service worker, which caches by URL. The
 * worker validates every path against its own pattern regardless: a page is not trusted to name a
 * cacheable path, the worker owns that policy.
 */
export async function getPinnedInfoPaths(viewer: Viewer): Promise<readonly string[]> {
  if (!can(viewer.role, 'info:read')) return []

  const rows = await db
    .select({ slug: infoArticles.slug })
    .from(infoArticles)
    .where(
      and(
        eq(infoArticles.isOfflinePinned, true),
        eq(infoArticles.status, 'published'),
        isNull(infoArticles.deletedAt),
        // Pinning is for the crew's tablet, so an `office`-audience article is never pinned even if
        // someone ticks the box — which they can, because the flag and the audience are independent
        // columns. Filtering here rather than trusting the author is the cheap half of that.
        inArray(infoArticles.audience, ['all', 'crew']),
      ),
    )
    .orderBy(asc(infoArticles.sortOrder), asc(infoArticles.title))

  return rows.map((row) => `/today/info/${row.slug}`)
}

/**
 * Whether the binder has anything in it at all, for deciding if the crew screen shows its link.
 *
 * A link to an empty binder is worse than no link: a crew taps it once, finds nothing, and does not
 * tap it again the week the lockdown procedure is finally written.
 */
export async function hasVisibleInfoArticles(viewer: Viewer): Promise<boolean> {
  if (!can(viewer.role, 'info:read')) return false

  const rows = await db
    .select({ present: sql<number>`1` })
    .from(infoArticles)
    .where(and(isNull(infoArticles.deletedAt), visibilityFor(viewer)))
    .limit(1)

  return rows.length > 0
}

/**
 * One article image, for the byte-serving route (TURF-048).
 *
 * THE AUDIENCE FILTER IS THE ACCESS CONTROL, not the id's randomness. Joined to the article and passed
 * through the SAME `visibilityFor` predicate the binder index and article reader use — so a crew cannot
 * fetch the image attached to an `audience: 'office'` draft about pricing by guessing its id. A uuid is
 * unguessable in practice and "unguessable" is not an access control; if the id ever leaks, or a future
 * screen renders one for the wrong viewer, this predicate is what still holds.
 *
 * Reusing `visibilityFor` rather than restating the rule is the point. Two copies would drift, and the
 * copy that drifted would be this one — the byte path, which no human looks at while clicking around.
 *
 * Returns null for every failure mode — no such image, deleted article, wrong audience, unpublished
 * draft, no `info:read` — because the caller turns all of them into the same 404. Distinguishing them
 * would tell an unauthorized caller which ids are real.
 */
export async function getArticleImageForRead(
  imageId: string,
  viewer: Viewer,
): Promise<{ storageKey: string; contentType: string } | null> {
  if (!can(viewer.role, 'info:read')) return null

  const rows = await db
    .select({
      storageKey: infoArticleImages.storageKey,
      contentType: infoArticleImages.contentType,
    })
    .from(infoArticleImages)
    .innerJoin(infoArticles, eq(infoArticles.id, infoArticleImages.articleId))
    .where(
      and(
        eq(infoArticleImages.id, imageId),
        isNull(infoArticles.deletedAt),
        visibilityFor(viewer),
      ),
    )
    .limit(1)

  return rows[0] ?? null
}

/**
 * The images attached to one article, in author order, for rendering.
 *
 * Returns the ROUTE PATH rather than a storage key or a signed URL. The key is an internal identifier
 * with no reason to reach a component, and a signed URL is the thing TURF-048 exists to avoid — so the
 * only thing a renderer ever sees is a path on our own origin.
 */
export async function getArticleImages(
  articleId: string,
  viewer: Viewer,
): Promise<
  readonly {
    id: string
    src: string
    altText: string
    width: number
    height: number
    /** The number an `[image:N]` reference in the body names. See `insertArticleImage` for why it is
     *  one-based. */
    sortOrder: number
  }[]
> {
  if (!can(viewer.role, 'info:read')) return []

  const rows = await db
    .select({
      id: infoArticleImages.id,
      altText: infoArticleImages.altText,
      width: infoArticleImages.width,
      height: infoArticleImages.height,
      sortOrder: infoArticleImages.sortOrder,
    })
    .from(infoArticleImages)
    .innerJoin(infoArticles, eq(infoArticles.id, infoArticleImages.articleId))
    .where(
      and(
        eq(infoArticleImages.articleId, articleId),
        isNull(infoArticles.deletedAt),
        visibilityFor(viewer),
      ),
    )
    .orderBy(asc(infoArticleImages.sortOrder))

  return rows.map((row) => ({
    id: row.id,
    // BUILT HERE, IN ONE PLACE. The route owns this shape; a component interpolating it would be a
    // second definition of the same path, and the extension-less form is a deliberate defence against
    // `isShellAsset` in public/sw.js (see the route's own note).
    src: `${ARTICLE_IMAGE_PATH_PREFIX}${row.id}`,
    altText: row.altText,
    width: row.width,
    height: row.height,
    sortOrder: row.sortOrder,
  }))
}
