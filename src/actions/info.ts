'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { and, count, eq, isNull } from 'drizzle-orm'

import { randomUUID } from 'node:crypto'

import { requirePermission } from '@/auth/guard'
import { prepareImageForStorage } from '@/adapters/storage/prepare-image'
import { BINDER_PROFILE, type ImageTranscoder } from '@/adapters/storage/transcoder'
import { buildInfoImageKey, type FileStore } from '@/adapters/storage/types'
import { db } from '@/db/client'
import {
  assertArticleWritable,
  countArticleImages,
  deleteArticleImage,
  insertArticleImage,
  type WrittenArticleImage,
} from '@/db/queries/info-images-write'
import { infoArticles, infoCategories } from '@/db/schema/info'
// The SHARED helper in src/lib, not the copy re-exported from equipment.schema. Reaching into another
// feature's schema module for a generic utility is how two features end up coupled by an import
// nobody meant.
import { fieldErrorsFrom } from '@/lib/field-errors'
import { err, ok, type Result } from '@/lib/result'

import {
  INFO_IMAGE_ERROR_CODES,
  MAX_ARTICLE_IMAGES,
  MAX_INFO_ARTICLES,
  MAX_ARTICLE_IMAGE_BYTES,
  ARTICLE_IMAGE_TOO_LARGE_MESSAGE,
  createInfoArticleSchema,
  createInfoCategorySchema,
  infoArticleIdSchema,
  infoArticleImageIdSchema,
  uploadInfoArticleImageSchema,
  slugify,
  updateInfoArticleSchema,
  updateInfoCategorySchema,
  type CreateInfoArticleInput,
  type UpdateInfoArticleInput,
} from './info.schema'

// SERVER ACTIONS FOR THE INFORMATION SECTION (Slice 3).
//
// Every action here, in this order:
//   1. `requirePermission('info:write')` as the FIRST statement. A Server Action is a public endpoint
//      (ADR-0002), and on the public demo that is literal — the office credentials are printed on an
//      indexed page. `info:write` is on CREW_FORBIDDEN_PERMISSIONS, so a crew session cannot reach any
//      of this even if a link leaked onto a tablet.
//   2. Zod-parse. Nothing unvalidated reaches the database.
//   3. Persist.
//   4. Return `Result<T>` (ADR-0003 § 1).
//
// Validating before authorizing would leak which fields exist to an unauthenticated prober, which is
// why the order is not negotiable.
//
// NO HARD DELETE. `deleteInfoArticle` sets `deleted_at`: a procedure deleted by mistake is
// recoverable, and the article's images cascade only when the row itself goes. Categories are RETIRED
// (`is_active = false`) for the same reason `divisions` are — the FK from articles is `restrict`, so a
// delete would either fail or orphan the binder.
//
// THE SLUG IS WRITTEN ONCE AND NEVER UPDATED. Both update schemas omit it, so a caller who sends one
// is ignored rather than trusted. A pinned offline article is keyed by its path, and renaming to fix a
// typo would silently orphan every cached copy on every tablet.

export type InfoArticleMutationResult = { readonly articleId: string; readonly slug: string }
export type InfoCategoryMutationResult = { readonly categoryId: string; readonly slug: string }

const ARTICLE_NOT_FOUND = {
  code: 'INFO_ARTICLE_NOT_FOUND',
  // Identical whether the article is absent or soft-deleted: a distinguishable message lets a caller
  // enumerate ids and learn which exist.
  message: 'That article could not be found.',
} as const

const CATEGORY_NOT_FOUND = {
  code: 'INFO_CATEGORY_NOT_FOUND',
  message: 'That category could not be found.',
} as const

const SLUG_TAKEN = {
  code: 'INFO_SLUG_TAKEN',
  message: 'Something else already uses that web address.',
  fields: { title: 'Another article already uses the address this title makes. Change the title.' },
} as const

const CATEGORY_NAME_TAKEN = {
  code: 'INFO_CATEGORY_NAME_TAKEN',
  message: 'A category with that name already exists.',
  fields: { name: 'A category with that name already exists.' },
} as const

const SLUG_UNUSABLE = {
  code: 'VALIDATION_FAILED',
  message: 'That title cannot be turned into a web address.',
  fields: { title: 'Use at least one letter or number in the title.' },
} as const

/**
 * Postgres reports a unique-index violation as 23505, and the driver hangs the code off `.cause`
 * rather than the error itself.
 *
 * THE `.cause` PART IS NOT INCIDENTAL — reading `error.code` directly returns undefined here, so a
 * check written the obvious way silently never matches and the caller gets a 500 instead of a field
 * error. That exact defect shipped once already on the equipment form.
 */
function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const cause = (error as { cause?: unknown }).cause
  const code = (cause as { code?: unknown } | undefined)?.code
  return code === '23505'
}

// ---------------------------------------------------------------------------
// Articles
// ---------------------------------------------------------------------------

/** Columns both writes set. One function so create and edit cannot disagree about storage. */
function toArticleColumns(data: CreateInfoArticleInput | UpdateInfoArticleInput) {
  return {
    categoryId: data.categoryId,
    title: data.title,
    summary: data.summary,
    body: data.body,
    audience: data.audience,
    sortOrder: data.sortOrder,
    isOfflinePinned: data.isOfflinePinned,
    videoProvider: data.videoProvider,
    videoId: data.videoId,
  }
}

export async function createInfoArticle(
  input: unknown,
): Promise<Result<InfoArticleMutationResult>> {
  const auth = await requirePermission('info:write')
  if (!auth.ok) return auth

  const parsed = createInfoArticleSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'That article could not be saved.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }

  const data = parsed.data

  // Derived from the title when the form does not send one — the office should never have to think
  // about URLs. Derived AGAIN here rather than trusting the client's version, because the client's is
  // a convenience and this is the value that has to satisfy the check constraint.
  const slug = data.slug ?? slugify(data.title)
  if (slug === '') return err(SLUG_UNUSABLE)

  // THE TOTAL-ARTICLE CEILING (TURF-051). Checked here, in the create path, because this is the only
  // action that can grow the count — an edit cannot, and a delete does not shrink it (see below).
  //
  // WHY A CAP EXISTS AT ALL: each article carries up to `MAX_ARTICLE_IMAGES` images, so an uncapped
  // article count makes the object storage a caller can create unbounded. On the public demo the
  // credentials are printed on an indexed page, which makes that a stranger's script rather than a
  // hypothetical.
  //
  // SOFT-DELETED ARTICLES ARE COUNTED **IN**, AND THE FIRST VERSION OF THIS GOT IT WRONG. It filtered
  // `isNull(deletedAt)` and justified that with "a deleted article's images cascade with it, so it
  // holds no storage". THAT IS FALSE: `deleteInfoArticle` is a SOFT delete — it sets `deleted_at` and
  // leaves the row — so the `onDelete: 'cascade'` on `info_article_images.article_id` never fires and
  // no object is ever removed. Proven rather than reasoned: soft-deleting an article leaves its image
  // rows intact AND frees a slot in this count, so create → upload 4 → soft-delete → repeat was an
  // unbounded loop against a paid bucket.
  //
  // So the cap counts every article ever created, because that is what tracks stored bytes. The
  // consequence is honest and worth stating: deleting an article does NOT free a slot. At 200 articles
  // for a shop that will realistically write a few dozen, that is a limit nobody meets — and if it is
  // ever met, the fix is a real purge of soft-deleted rows and their objects, which is a feature with
  // an owner rather than a filter in a WHERE clause.
  const [articleCount] = await db.select({ total: count() }).from(infoArticles)

  if (Number(articleCount?.total ?? 0) >= MAX_INFO_ARTICLES) {
    return err({
      code: 'INFO_ARTICLE_LIMIT_REACHED',
      message: `The binder holds its maximum of ${MAX_INFO_ARTICLES} articles. Delete one to add another.`,
    })
  }

  // A new article is always a DRAFT. Publishing is its own action, so "save" can never be the thing
  // that puts an unfinished procedure onto every tablet — and `published_at` stays null, which
  // `info_articles_published_at_matches_status` requires.
  try {
    const rows = await db
      .insert(infoArticles)
      .values({
        ...toArticleColumns(data),
        slug,
        status: 'draft',
        publishedAt: null,
        authorUserId: auth.data.session.userId,
      })
      .returning({ id: infoArticles.id, slug: infoArticles.slug })

    const row = rows[0]
    if (row === undefined) throw new Error('createInfoArticle: insert returned no row.')

    revalidateInfoSurfaces()
    return ok({ articleId: row.id, slug: row.slug })
  } catch (error) {
    if (isUniqueViolation(error)) return err(SLUG_TAKEN)
    throw error
  }
}

export async function updateInfoArticle(
  input: unknown,
): Promise<Result<InfoArticleMutationResult>> {
  const auth = await requirePermission('info:write')
  if (!auth.ok) return auth

  const parsed = updateInfoArticleSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'That article could not be saved.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }

  const data = parsed.data

  const rows = await db
    .update(infoArticles)
    .set({ ...toArticleColumns(data), updatedAt: new Date() })
    .where(and(eq(infoArticles.id, data.id), isNull(infoArticles.deletedAt)))
    .returning({ id: infoArticles.id, slug: infoArticles.slug })

  const row = rows[0]
  if (row === undefined) return err(ARTICLE_NOT_FOUND)

  revalidateInfoSurfaces()
  return ok({ articleId: row.id, slug: row.slug })
}

/**
 * Publish, which is what puts an article in front of a crew.
 *
 * Sets `published_at` in the same statement as `status`, because
 * `info_articles_published_at_matches_status` requires the pair to agree and a two-step write would be
 * refused between them.
 *
 * Deliberately does NOT set `published_at` on a re-publish of something already published — the first
 * publication date is the honest one, and resetting it every time the owner fixes a typo would make
 * "what changed since the crews last read this" unanswerable.
 */
export async function publishInfoArticle(
  input: unknown,
): Promise<Result<InfoArticleMutationResult>> {
  const auth = await requirePermission('info:write')
  if (!auth.ok) return auth

  const parsed = infoArticleIdSchema.safeParse(input)
  if (!parsed.success) return err(ARTICLE_NOT_FOUND)

  const existing = await db
    .select({ publishedAt: infoArticles.publishedAt, body: infoArticles.body })
    .from(infoArticles)
    .where(and(eq(infoArticles.id, parsed.data.id), isNull(infoArticles.deletedAt)))
    .limit(1)

  const current = existing[0]
  if (current === undefined) return err(ARTICLE_NOT_FOUND)

  // `info_articles_published_has_body` would refuse this anyway; checking first turns a driver-level
  // integrity error into a sentence the operator can act on.
  if (current.body.trim() === '') {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'Write something before publishing.',
      fields: { body: 'An empty article cannot be published — a crew would see a blank screen.' },
    })
  }

  const rows = await db
    .update(infoArticles)
    .set({
      status: 'published',
      publishedAt: current.publishedAt ?? new Date(),
      updatedAt: new Date(),
    })
    .where(and(eq(infoArticles.id, parsed.data.id), isNull(infoArticles.deletedAt)))
    .returning({ id: infoArticles.id, slug: infoArticles.slug })

  const row = rows[0]
  if (row === undefined) return err(ARTICLE_NOT_FOUND)

  revalidateInfoSurfaces()
  return ok({ articleId: row.id, slug: row.slug })
}

/**
 * Back to draft.
 *
 * `published_at` MUST go null with it — the check constraint enforces the pair, and the pair is what
 * stops a draft sorting as though it were live.
 */
export async function unpublishInfoArticle(
  input: unknown,
): Promise<Result<InfoArticleMutationResult>> {
  const auth = await requirePermission('info:write')
  if (!auth.ok) return auth

  const parsed = infoArticleIdSchema.safeParse(input)
  if (!parsed.success) return err(ARTICLE_NOT_FOUND)

  const rows = await db
    .update(infoArticles)
    .set({
      status: 'draft',
      publishedAt: null,
      // Unpublishing also unpins: leaving it pinned would have the service worker holding a document
      // the crew is no longer meant to be reading, and the pin list only filters on `published`.
      isOfflinePinned: false,
      updatedAt: new Date(),
    })
    .where(and(eq(infoArticles.id, parsed.data.id), isNull(infoArticles.deletedAt)))
    .returning({ id: infoArticles.id, slug: infoArticles.slug })

  const row = rows[0]
  if (row === undefined) return err(ARTICLE_NOT_FOUND)

  revalidateInfoSurfaces()
  return ok({ articleId: row.id, slug: row.slug })
}

/** Soft delete. See the module note on why there is no hard delete. */
export async function deleteInfoArticle(
  input: unknown,
): Promise<Result<InfoArticleMutationResult>> {
  const auth = await requirePermission('info:write')
  if (!auth.ok) return auth

  const parsed = infoArticleIdSchema.safeParse(input)
  if (!parsed.success) return err(ARTICLE_NOT_FOUND)

  const rows = await db
    .update(infoArticles)
    .set({ deletedAt: new Date(), isOfflinePinned: false, updatedAt: new Date() })
    .where(and(eq(infoArticles.id, parsed.data.id), isNull(infoArticles.deletedAt)))
    .returning({ id: infoArticles.id, slug: infoArticles.slug })

  const row = rows[0]
  if (row === undefined) return err(ARTICLE_NOT_FOUND)

  revalidateInfoSurfaces()
  return ok({ articleId: row.id, slug: row.slug })
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

export async function createInfoCategory(
  input: unknown,
): Promise<Result<InfoCategoryMutationResult>> {
  const auth = await requirePermission('info:write')
  if (!auth.ok) return auth

  const parsed = createInfoCategorySchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'That category could not be saved.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }

  const slug = parsed.data.slug ?? slugify(parsed.data.name)
  if (slug === '') {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'That name cannot be turned into a web address.',
      fields: { name: 'Use at least one letter or number in the name.' },
    })
  }

  try {
    const rows = await db
      .insert(infoCategories)
      .values({ name: parsed.data.name, slug, sortOrder: parsed.data.sortOrder })
      .returning({ id: infoCategories.id, slug: infoCategories.slug })

    const row = rows[0]
    if (row === undefined) throw new Error('createInfoCategory: insert returned no row.')

    revalidateInfoSurfaces()
    return ok({ categoryId: row.id, slug: row.slug })
  } catch (error) {
    // Two unique indexes can fire here — the slug and the case-insensitive name. The name is the one
    // the operator typed, so it gets the message; the slug is derived from it and a collision there
    // means the same thing to them.
    if (isUniqueViolation(error)) return err(CATEGORY_NAME_TAKEN)
    throw error
  }
}

export async function updateInfoCategory(
  input: unknown,
): Promise<Result<InfoCategoryMutationResult>> {
  const auth = await requirePermission('info:write')
  if (!auth.ok) return auth

  const parsed = updateInfoCategorySchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: 'VALIDATION_FAILED',
      message: 'That category could not be saved.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }

  const data = parsed.data

  try {
    const rows = await db
      .update(infoCategories)
      // No `slug` — see the module note. Renaming is safe; re-slugging is not.
      .set({
        name: data.name,
        sortOrder: data.sortOrder,
        isActive: data.isActive,
        updatedAt: new Date(),
      })
      .where(eq(infoCategories.id, data.id))
      .returning({ id: infoCategories.id, slug: infoCategories.slug })

    const row = rows[0]
    if (row === undefined) return err(CATEGORY_NOT_FOUND)

    revalidateInfoSurfaces()
    return ok({ categoryId: row.id, slug: row.slug })
  } catch (error) {
    if (isUniqueViolation(error)) return err(CATEGORY_NAME_TAKEN)
    throw error
  }
}

// ---------------------------------------------------------------------------
// Form entry points
// ---------------------------------------------------------------------------

export type InfoArticleFormState = { readonly result?: Result<InfoArticleMutationResult> }

/**
 * `useActionState` entry point for the article form.
 *
 * The `redirect` is OUTSIDE any try/catch: `redirect` signals by throwing, and catching it would
 * re-render the form on a successful save.
 */
export async function submitInfoArticleForm(
  _state: InfoArticleFormState,
  formData: FormData,
): Promise<InfoArticleFormState> {
  const rawId = formData.get('id')
  const isEdit = typeof rawId === 'string' && rawId !== ''

  const input = {
    ...(isEdit ? { id: rawId } : {}),
    categoryId: formData.get('categoryId'),
    title: formData.get('title'),
    summary: formData.get('summary'),
    body: formData.get('body'),
    audience: formData.get('audience'),
    sortOrder: formData.get('sortOrder'),
    isOfflinePinned: formData.get('isOfflinePinned'),
    videoProvider: formData.get('videoProvider'),
    videoId: formData.get('videoId'),
  }

  const result = isEdit ? await updateInfoArticle(input) : await createInfoArticle(input)
  if (!result.ok) return { result }

  redirect(`/info/${result.data.slug}`)
}

/**
 * The publish / unpublish button's entry point.
 *
 * A bare `<form action={...}>` (no `useActionState`) posts FormData and expects `Promise<void>`, so this
 * adapts the FormData into the id-shaped input the two actions take.
 *
 * THE DIRECTION ARRIVES AS AN EXPLICIT `intent`, not inferred from the row's current status. A server
 * that re-read the status and toggled it would race a second tab: two taps a second apart would publish
 * and then immediately unpublish, and the owner would watch it flick back with no explanation. An
 * explicit intent makes a duplicate submit idempotent.
 *
 * Failures are swallowed here rather than surfaced, and that is the honest trade for a control with no
 * `useActionState`: the only reachable failures are "not found" (the article was deleted in another tab)
 * and "empty body" (already prevented by the edit form's own validation). The page re-renders either
 * way, so a failed publish shows the article still marked Draft — which is the truth. If a third
 * failure mode appears, this needs a state hook.
 */
export async function submitInfoPublishForm(formData: FormData): Promise<void> {
  const input = { id: formData.get('id') }

  if (formData.get('intent') === 'unpublish') {
    await unpublishInfoArticle(input)
  } else {
    await publishInfoArticle(input)
  }
}

export type InfoCategoryFormState = { readonly result?: Result<InfoCategoryMutationResult> }

export async function submitInfoCategoryForm(
  _state: InfoCategoryFormState,
  formData: FormData,
): Promise<InfoCategoryFormState> {
  const rawId = formData.get('id')
  const isEdit = typeof rawId === 'string' && rawId !== ''

  const input = {
    ...(isEdit ? { id: rawId } : {}),
    name: formData.get('name'),
    sortOrder: formData.get('sortOrder'),
    isActive: formData.get('isActive'),
  }

  const result = isEdit ? await updateInfoCategory(input) : await createInfoCategory(input)
  if (!result.ok) return { result }

  redirect('/info/categories')
}

/**
 * The per-row category edit, for a bare `<form action={...}>` with no `useActionState`.
 *
 * A separate entry point rather than reusing `submitInfoCategoryForm`, because that one has the
 * two-argument state signature and a bare form passes only FormData.
 *
 * FAILURES ARE NOT SURFACED HERE, and that is a stated limit rather than an oversight: the reachable
 * failures are a duplicate name and a blank one, and the row re-renders with the stored value either
 * way — so a rejected rename visibly snaps back. The ADD form keeps its `useActionState` precisely
 * because the duplicate-name case is the one an owner hits, and there they need the message and their
 * typed value. If per-row errors turn out to matter, each row needs its own state hook, which is why
 * they are separate forms already.
 */
export async function submitInfoCategoryRow(formData: FormData): Promise<void> {
  await updateInfoCategory({
    id: formData.get('id'),
    name: formData.get('name'),
    sortOrder: formData.get('sortOrder'),
    isActive: formData.get('isActive'),
  })
}

/**
 * BOTH SURFACES, and forgetting the second is the failure mode of a two-route design: the office
 * publishes, the crew's cached index keeps serving the old list, and it reads as the app not working.
 */
function revalidateInfoSurfaces(): void {
  revalidatePath('/info')
  revalidatePath('/today/info')
}

// ---------------------------------------------------------------------------
// Article images (TURF-049)
// ---------------------------------------------------------------------------

export type UploadInfoArticleImageDeps = {
  fileStore: FileStore
  transcoder: ImageTranscoder
  /** Injected so a test can pin the storage key. Production passes nothing and gets a UUID. */
  randomId?: () => string
}

/**
 * Attach one image to a binder article.
 *
 * THE STEP ORDER IS THE SECURITY DESIGN, same as `uploadVisitPhoto`, and the shared steps are the
 * shared function rather than a second copy (`prepareImageForStorage`):
 *
 *   1. AUTHORIZE (`info:write`) — first statement, before anything is read (ADR-0002).
 *   2. VALIDATE the metadata with Zod. `altText` is required and not-blank here, matching the check
 *      constraint, because an instructional image with no description is missing content.
 *   3. AUTHORIZE THE ARTICLE and check the cap — before any byte work, so a rejected request costs
 *      one indexed lookup rather than a transcode.
 *   4. THE SHARED BYTE PIPELINE: real length, magic-byte sniff, mandatory re-encode at
 *      `BINDER_PROFILE`, GPS re-assert on the output.
 *   5. SERVER-GENERATE the key from the OUTPUT content type.
 *   6. PUT the object, then INSERT the row; delete the object if the insert fails.
 *
 * NO IDEMPOTENCY KEY, unlike the photo path, and that is a considered difference rather than an
 * omission. The photo path needs retry-dedup because a crew taps Upload on one bar of signal and the
 * request may complete invisibly; a duplicate then costs a duplicated liability record. This is an
 * office desktop on shop wifi, the cap is four, and a duplicate is visible immediately and removable
 * in one click. Adding a dedup window here would be machinery guarding a case that resolves itself.
 *
 * THE EXIF TIMESTAMP IS DELIBERATELY DISCARDED. `prepareImageForStorage` returns it because the photo
 * path needs it, and a binder image has no meaningful capture time — a diagram photographed today
 * documents a procedure that has no date. Storing it would invite a screen to display it as though it
 * meant something.
 */
export async function uploadInfoArticleImage(
  input: unknown,
  file: { bytes: Uint8Array; declaredByteSize: number },
  deps: UploadInfoArticleImageDeps,
): Promise<Result<WrittenArticleImage>> {
  // 1. AUTHORIZE. First statement.
  const auth = await requirePermission('info:write')
  if (!auth.ok) return auth

  // 2. SIZE CAP on what the request CLAIMS, checked before memory is committed. The buffer is checked
  //    again authoritatively inside the shared pipeline — a `Content-Length` is a claim.
  if (file.declaredByteSize > MAX_ARTICLE_IMAGE_BYTES) {
    return err({
      code: INFO_IMAGE_ERROR_CODES.tooLarge,
      message: ARTICLE_IMAGE_TOO_LARGE_MESSAGE,
    })
  }

  // 3. VALIDATE.
  const parsed = uploadInfoArticleImageSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: INFO_IMAGE_ERROR_CODES.validationFailed,
      message: 'That image could not be saved. Check the highlighted fields.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }

  const { articleId, altText } = parsed.data
  const viewer = { role: auth.data.role }

  // 4. AUTHORIZE THE ARTICLE AND CHECK THE CAP BEFORE ANY WORK ON THE BYTES. `insertArticleImage`
  //    re-runs both inside its transaction, which is what closes the TOCTOU window; this check is what
  //    makes the transcode conditional.
  const writable = await assertArticleWritable(articleId, viewer)
  if (!writable.ok) return writable

  const existingCount = await countArticleImages(articleId)
  if (existingCount >= MAX_ARTICLE_IMAGES) {
    return err({
      code: INFO_IMAGE_ERROR_CODES.tooMany,
      message: `An article may carry ${MAX_ARTICLE_IMAGES} images. Remove one before adding another.`,
    })
  }

  // 5. THE SHARED BYTE PIPELINE, at the BINDER profile — 1280px rather than the evidence 2048.
  const prepared = await prepareImageForStorage(
    { bytes: file.bytes, maxBytes: MAX_ARTICLE_IMAGE_BYTES, profile: BINDER_PROFILE },
    deps.transcoder,
  )
  if (!prepared.ok) return prepared

  const image = prepared.data.image

  // 6. THE KEY IS SERVER-GENERATED from the OUTPUT content type. The uploaded filename is never read,
  //    never joined into a path, never logged — there is no variable in this function holding it.
  const keyResult = buildInfoImageKey({
    articleId,
    contentType: image.contentType,
    randomId: (deps.randomId ?? randomUUID)(),
  })
  if (!keyResult.ok) return keyResult

  // 7. OBJECT FIRST, THEN ROW. An orphaned object is an invisible ~150KB; an orphaned row is a broken
  //    image in a procedure a crew is trying to follow. So the row is only written once the bytes are
  //    durable, and the object is removed if the row fails.
  const put = await deps.fileStore.put({
    key: keyResult.data,
    body: image.bytes,
    contentType: image.contentType,
    cacheControl: 'private, max-age=31536000, immutable',
  })
  if (!put.ok) {
    return err({
      code: INFO_IMAGE_ERROR_CODES.storageUnavailable,
      message: 'Image storage is unavailable right now. The image was not saved.',
    })
  }

  const written = await insertArticleImage(
    {
      articleId,
      storageKey: keyResult.data,
      contentType: image.contentType,
      byteSize: image.bytes.byteLength,
      width: image.width,
      height: image.height,
      altText,
      uploaderUserId: auth.data.session.userId,
    },
    viewer,
    MAX_ARTICLE_IMAGES,
  )

  if (!written.ok) {
    // Best effort: the row is the source of truth, so an object with no row must not linger. A failed
    // delete here leaves an unreferenced object, which is why it is logged rather than swallowed.
    const cleanup = await deps.fileStore.delete(keyResult.data)
    if (!cleanup.ok) {
      console.error('[info-images] orphaned object after failed insert:', keyResult.data)
    }
    return written
  }

  revalidateInfoSurfaces()
  return written
}

/**
 * Remove one image from an article.
 *
 * ROW FIRST, THEN OBJECT — the opposite order from the upload, and for the same underlying reason. If
 * the object delete fails the article is still correct and the cost is one unreferenced object; the
 * reverse would leave a row pointing at bytes that are gone.
 */
export async function removeInfoArticleImage(
  input: unknown,
  deps: { fileStore: FileStore },
): Promise<Result<{ id: string }>> {
  const auth = await requirePermission('info:write')
  if (!auth.ok) return auth

  const parsed = infoArticleImageIdSchema.safeParse(input)
  if (!parsed.success) {
    return err({
      code: INFO_IMAGE_ERROR_CODES.validationFailed,
      message: 'That image could not be removed.',
      fields: fieldErrorsFrom(parsed.error),
    })
  }

  const deleted = await deleteArticleImage(parsed.data.id, { role: auth.data.role })
  if (!deleted.ok) return deleted

  const removed = await deps.fileStore.delete(deleted.data.storageKey)
  if (!removed.ok) {
    console.error('[info-images] row deleted but object remains:', deleted.data.storageKey)
  }

  revalidateInfoSurfaces()
  return ok({ id: parsed.data.id })
}
