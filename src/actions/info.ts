'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { and, eq, isNull } from 'drizzle-orm'

import { requirePermission } from '@/auth/guard'
import { db } from '@/db/client'
import { infoArticles, infoCategories } from '@/db/schema/info'
// The SHARED helper in src/lib, not the copy re-exported from equipment.schema. Reaching into another
// feature's schema module for a generic utility is how two features end up coupled by an import
// nobody meant.
import { fieldErrorsFrom } from '@/lib/field-errors'
import { err, ok, type Result } from '@/lib/result'

import {
  createInfoArticleSchema,
  createInfoCategorySchema,
  infoArticleIdSchema,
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
