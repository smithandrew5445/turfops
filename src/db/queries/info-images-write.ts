import 'server-only'

import { and, asc, count, eq, isNull } from 'drizzle-orm'

import { db } from '@/db/client'
import { infoArticleImages, infoArticles } from '@/db/schema/info'
import { err, ok, type Result } from '@/lib/result'
import { can } from '@/lib/auth'
import type { Viewer } from './viewer'

// THE WRITE SIDE OF `info_article_images` (TURF-049).
//
// A SEPARATE MODULE FROM `info.ts`, which holds the reads, matching how `photos-write.ts` sits beside
// `properties.ts`. The split is not cosmetic: the read module is imported by every screen that renders
// the binder, and a write helper reachable from a read path is one refactor away from being called
// there.
//
// A PLAIN `Viewer`, NOT A `ScopedViewer`, and this is the one place the binder genuinely differs from
// every other write in the app. `photos-write.ts` takes a `ScopedViewer` because a photo attaches to a
// VISIT, and which visits a crew may touch is row-scoped. An article image attaches to shop content
// that belongs to the shop — there is no customer, no crew and no property to scope it by. So the
// authorization question is only "may this viewer author binder content", which is `info:write`, which
// is office-only. Passing a scope here would imply a row filter that does not exist.

/** What a successful upload returns. Not the row: `storage_key` is an internal identifier and has no
 *  reason to reach a client, which reads images through our own route by id. */
export type WrittenArticleImage = {
  id: string
  articleId: string
  altText: string
  byteSize: number
  width: number
  height: number
  sortOrder: number
}

export const INFO_IMAGE_WRITE_ERROR_CODES = {
  /** The article does not exist, is soft-deleted, or this viewer may not author. All three return one
   *  code with one message — see `assertArticleWritable`. */
  articleNotFound: 'INFO_ARTICLE_NOT_FOUND',
  tooMany: 'INFO_IMAGE_TOO_MANY',
  insertFailed: 'INFO_IMAGE_INSERT_FAILED',
  imageNotFound: 'INFO_IMAGE_NOT_FOUND',
} as const

const ARTICLE_NOT_FOUND = {
  code: INFO_IMAGE_WRITE_ERROR_CODES.articleNotFound,
  // ONE MESSAGE FOR THREE DISTINCT CAUSES, matching `VISIT_NOT_FOUND` in photos-write.ts and
  // `MACHINE_NOT_FOUND` in crew-assignments.ts. Distinguishing "does not exist" from "you may not
  // author" tells an unauthorized caller which article ids are real, and the author of a binder
  // article has no use for that distinction that outweighs it.
  message: 'That article could not be found.',
} as const

/**
 * May this viewer attach an image to this article?
 *
 * Called BEFORE any byte work — no buffering measured, no image pipeline invoked, no storage call —
 * so an unauthorized request costs nothing but a single indexed lookup. Same ordering argument as
 * `assertVisitWritable`.
 */
export async function assertArticleWritable(
  articleId: string,
  viewer: Viewer,
): Promise<Result<{ articleId: string }>> {
  if (!can(viewer.role, 'info:write')) return err(ARTICLE_NOT_FOUND)

  const rows = await db
    .select({ id: infoArticles.id })
    .from(infoArticles)
    // A SOFT-DELETED ARTICLE IS NOT WRITABLE. Without this, an image could be attached to an article
    // nobody can reach, which is storage paid for forever and invisible in every screen — and if the
    // article were ever restored it would come back carrying an image added after its deletion.
    .where(and(eq(infoArticles.id, articleId), isNull(infoArticles.deletedAt)))
    .limit(1)

  if (rows.length === 0 || rows[0] === undefined) return err(ARTICLE_NOT_FOUND)
  return ok({ articleId: rows[0].id })
}

/**
 * How many images this article already has.
 *
 * A COUNT RATHER THAN A FETCH, because the caller only needs to compare against the cap and pulling
 * four rows to measure their length is a query that grows for no reason.
 */
export async function countArticleImages(articleId: string): Promise<number> {
  const rows = await db
    .select({ total: count() })
    .from(infoArticleImages)
    .where(eq(infoArticleImages.articleId, articleId))

  return Number(rows[0]?.total ?? 0)
}

/**
 * Insert one image row.
 *
 * RE-CHECKS AUTHORIZATION AND THE CAP AT INSERT TIME, inside the same statement path as the write.
 * The caller already checked both, and that check is not redundant — it is what makes the expensive
 * byte work conditional. This one closes the TOCTOU window: between the caller's check and this
 * insert, the article could have been deleted, or a concurrent upload could have taken the fourth
 * slot. Doing the transcode twice is wasted CPU; storing a fifth image or one on a deleted article is
 * a wrong row.
 *
 * `sortOrder` IS DERIVED HERE, NOT SUPPLIED. It is `max(existing) + 1` within the transaction, so two
 * concurrent uploads cannot land on the same position — and the author never types a number that has
 * to agree with something else.
 */
export async function insertArticleImage(
  input: {
    articleId: string
    storageKey: string
    contentType: string
    byteSize: number
    width: number
    height: number
    altText: string
    uploaderUserId: string
  },
  viewer: Viewer,
  maxImages: number,
): Promise<Result<WrittenArticleImage>> {
  if (!can(viewer.role, 'info:write')) return err(ARTICLE_NOT_FOUND)

  return db.transaction(async (tx) => {
    // The article must still exist, un-deleted, INSIDE the transaction.
    const article = await tx
      .select({ id: infoArticles.id })
      .from(infoArticles)
      .where(and(eq(infoArticles.id, input.articleId), isNull(infoArticles.deletedAt)))
      .limit(1)

    if (article.length === 0) return err(ARTICLE_NOT_FOUND)

    const existing = await tx
      .select({ sortOrder: infoArticleImages.sortOrder })
      .from(infoArticleImages)
      .where(eq(infoArticleImages.articleId, input.articleId))
      .orderBy(asc(infoArticleImages.sortOrder))

    if (existing.length >= maxImages) {
      return err({
        code: INFO_IMAGE_WRITE_ERROR_CODES.tooMany,
        message: `An article may carry ${maxImages} images. Remove one before adding another.`,
      })
    }

    // ONE-BASED, NOT ZERO-BASED, and this is a real bug avoided rather than a preference. The author
    // references an image from the body as `[image:N]`, and `parse-body.ts` resolves N against
    // `sort_order` directly — so a first image at 0 would mean the natural `[image:1]` silently
    // rendered the SECOND image, and `[image:1]` on a single-image article rendered nothing at all.
    // The parser's own tests use `[image:1]` and `[image:2]` as the obvious examples, which is the
    // convention this has to agree with.
    const nextSortOrder =
      existing.length === 0 ? 1 : Math.max(...existing.map((row) => row.sortOrder)) + 1

    const inserted = await tx
      .insert(infoArticleImages)
      .values({
        articleId: input.articleId,
        storageKey: input.storageKey,
        contentType: input.contentType,
        byteSize: input.byteSize,
        width: input.width,
        height: input.height,
        altText: input.altText,
        sortOrder: nextSortOrder,
        uploaderUserId: input.uploaderUserId,
      })
      .returning({
        id: infoArticleImages.id,
        articleId: infoArticleImages.articleId,
        altText: infoArticleImages.altText,
        byteSize: infoArticleImages.byteSize,
        width: infoArticleImages.width,
        height: infoArticleImages.height,
        sortOrder: infoArticleImages.sortOrder,
      })

    const row = inserted[0]
    if (row === undefined) {
      return err({
        code: INFO_IMAGE_WRITE_ERROR_CODES.insertFailed,
        message: 'That image could not be saved. Please try again.',
      })
    }

    return ok(row)
  })
}

/**
 * Delete one image row and return its storage key so the caller can delete the object.
 *
 * THE ROW GOES FIRST AND THE OBJECT SECOND, which is the opposite order from the upload path and
 * deliberately so. On upload the object is written first because an orphaned object is an invisible
 * 300KB while an orphaned row is a broken image in a procedure. On delete the row goes first for the
 * same reason: if the object delete then fails, the article is correct and the cost is one unreferenced
 * object. The reverse would leave a row pointing at nothing.
 */
export async function deleteArticleImage(
  imageId: string,
  viewer: Viewer,
): Promise<Result<{ storageKey: string; articleId: string }>> {
  if (!can(viewer.role, 'info:write')) {
    return err({
      code: INFO_IMAGE_WRITE_ERROR_CODES.imageNotFound,
      message: 'That image could not be found.',
    })
  }

  const deleted = await db
    .delete(infoArticleImages)
    .where(eq(infoArticleImages.id, imageId))
    .returning({
      storageKey: infoArticleImages.storageKey,
      articleId: infoArticleImages.articleId,
    })

  const row = deleted[0]
  if (row === undefined) {
    return err({
      code: INFO_IMAGE_WRITE_ERROR_CODES.imageNotFound,
      message: 'That image could not be found.',
    })
  }

  // A HARD DELETE, unlike an article's soft delete. An article carries authored prose worth recovering
  // and its slug must stay reserved; an image is bytes plus one alt string, and a soft-deleted image
  // would still occupy one of the four slots while being invisible — a cap the author cannot explain.
  return ok(row)
}
