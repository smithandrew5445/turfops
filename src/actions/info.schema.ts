import { z } from 'zod'

// Zod schemas for the information section's write paths (Slice 3).
//
// PARSE, DON'T TRUST. A Server Action is a public endpoint (ADR-0002), and on the public demo that is
// literal: the office credentials are printed on an indexed page. Every field below arrives from a
// hostile caller, including the ones a form would "only ever" send correctly.
//
// Exported separately from the actions so every validation failure is testable without a session, a
// database or a request — and because a `'use server'` module may only export async functions.

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

const uuidField = (label: string) => z.string().uuid(`${label} is not a valid id.`)

const requiredText = (label: string, max: number) =>
  z.string().trim().min(1, `${label} is required.`).max(max, `${label} is too long.`)

/** '' from an untouched input means "not recorded", which is a different fact from an empty string. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'That value is too long.')
    .transform((value) => (value === '' ? null : value))
    .nullish()
    .transform((value) => value ?? null)

/**
 * A checkbox. Absent from FormData means unchecked — that is how HTML works.
 *
 * Any present value counts as checked EXCEPT an explicit 'false', so the control works whether it is
 * a bare checkbox or one paired with a hidden companion input.
 */
const checkboxField = z
  .string()
  .nullish()
  .transform((value) => value !== null && value !== undefined && value !== '' && value !== 'false')

/**
 * THE SLUG, and it is generated rather than typed.
 *
 * Mirrors `info_articles_slug_format` / `info_categories_slug_format` exactly. The database constraint
 * is the guarantee; this is the readable error — and the reason the constraint exists at all is that
 * the slug is interpolated into the service worker's cacheability pattern, so a slug containing a path
 * separator would change what the worker considers cacheable.
 *
 * Bounded at 80: it appears in a URL, and a 200-character slug is a URL nobody can paste into a text
 * message, which is one of the two things slugs are for here.
 */
const slugField = z
  .string()
  .trim()
  .min(1, 'A web address is required.')
  .max(80, 'That web address is too long — keep it under 80 characters.')
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    'A web address may use lowercase letters, numbers and single hyphens only.',
  )

/**
 * Turn a title into a slug.
 *
 * Exported because the CREATE form derives the default from the title client-side and the action
 * derives it again server-side — one implementation, so the two cannot disagree about what
 * "End of day: shop lockdown!" becomes.
 *
 * Returns '' for input with no usable characters (an emoji-only title), which the schema then rejects
 * with a readable message rather than writing a row the check constraint would refuse.
 */
export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    // Strip combining marks so "Boisé" becomes "boise" rather than losing the letter entirely.
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export const INFO_AUDIENCES = ['all', 'crew', 'office'] as const
export type InfoAudience = (typeof INFO_AUDIENCES)[number]

export const INFO_AUDIENCE_LABEL: Readonly<Record<InfoAudience, string>> = {
  all: 'Everyone',
  crew: 'Crew only',
  office: 'Office only',
}

/** Office-facing help, because the consequence of `office` is not obvious from the word alone. */
export const INFO_AUDIENCE_HINT: Readonly<Record<InfoAudience, string>> = {
  all: 'Shows on the crew tablets and in the office.',
  crew: 'Crew tablets and the office. Use for things only the crews need.',
  office: 'Never reaches a crew tablet. Use this for anything with prices in it.',
}

export const INFO_VIDEO_PROVIDERS = ['youtube', 'vimeo'] as const
export type InfoVideoProvider = (typeof INFO_VIDEO_PROVIDERS)[number]

/**
 * The video id, NOT a URL.
 *
 * Storing an embed URL or an `<iframe>` would put the vendor in the rows and make it un-swappable —
 * the same failure `photos.storage_key` avoids by storing a key. The character class is deliberately
 * narrow: this value ends up inside an iframe `src`, so anything that could carry a path segment or a
 * query string is refused here rather than escaped later.
 */
const videoIdField = z
  .string()
  .trim()
  .max(64, 'That video id is too long.')
  .regex(/^[A-Za-z0-9_-]*$/, 'Paste just the video id, not the whole address.')
  .transform((value) => (value === '' ? null : value))
  .nullish()
  .transform((value) => value ?? null)

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

const categoryFields = {
  name: requiredText('A name', 80),
  // Whole numbers only, and bounded: this is a display order, not an identifier.
  sortOrder: z.coerce
    .number()
    .int('Use a whole number for the order.')
    .min(0, 'The order cannot be negative.')
    .max(9_999, 'That order is too large.')
    .nullish()
    .transform((value) => value ?? 0),
}

export const createInfoCategorySchema = z.object({
  ...categoryFields,
  // Derived from the name when the form omits it, so the office never has to think about URLs.
  slug: slugField.nullish(),
})

/**
 * THE SLUG IS ABSENT FROM THE UPDATE SCHEMA ON PURPOSE.
 *
 * `name` is editable; the slug is not. A pinned offline article is keyed by its path, so renaming a
 * category to fix a typo would silently orphan every cached copy on every tablet — the crew opens the
 * binder in a dead zone and the document is gone with no explanation. Leaving the field out of the
 * schema means a caller who sends one is ignored rather than trusted.
 */
export const updateInfoCategorySchema = z.object({
  id: uuidField('The category'),
  ...categoryFields,
  isActive: checkboxField,
})

// ---------------------------------------------------------------------------
// Articles
// ---------------------------------------------------------------------------

const articleFields = {
  categoryId: uuidField('The category'),
  title: requiredText('A title', 160),
  summary: optionalText(240),
  // 40k characters is a long procedure and a short book. The cap exists so a paste accident is a
  // readable error rather than a row that makes every index query slow.
  body: z.string().max(40_000, 'That is too long for one article — split it in two.').default(''),
  audience: z
    .enum(INFO_AUDIENCES, { message: 'Choose who this is for.' })
    .nullish()
    .transform((value) => value ?? 'all'),
  sortOrder: categoryFields.sortOrder,
  isOfflinePinned: checkboxField,
  videoProvider: z
    .enum(INFO_VIDEO_PROVIDERS, { message: 'Choose where the video is hosted.' })
    .nullish()
    .transform((value) => value ?? null),
  videoId: videoIdField,
}

/**
 * Both video columns move together, mirroring `info_articles_video_pair`.
 *
 * Checked here as well as in Postgres so half a video is a correctable field error rather than
 * ADR-0003's "something went wrong" — a driver-level integrity error for a mistake with an obvious
 * fix is the failure the customers/no-salt refinements already exist to avoid.
 */
function refineVideo(
  data: { videoProvider: InfoVideoProvider | null; videoId: string | null },
  ctx: z.RefinementCtx,
): void {
  if (data.videoProvider !== null && data.videoId === null) {
    ctx.addIssue({
      code: 'custom',
      path: ['videoId'],
      message: 'Paste the video id, or clear the host to remove the video.',
    })
  }
  if (data.videoProvider === null && data.videoId !== null) {
    ctx.addIssue({
      code: 'custom',
      path: ['videoProvider'],
      message: 'Choose where this video is hosted.',
    })
  }
}

export const createInfoArticleSchema = z
  .object({
    ...articleFields,
    slug: slugField.nullish(),
  })
  .superRefine(refineVideo)

export const updateInfoArticleSchema = z
  .object({
    id: uuidField('The article'),
    ...articleFields,
  })
  .superRefine(refineVideo)

/** Publish and unpublish are their own narrow schemas: one id, no chance of editing content. */
export const infoArticleIdSchema = z.object({ id: uuidField('The article') })

export type CreateInfoArticleInput = z.output<typeof createInfoArticleSchema>
export type UpdateInfoArticleInput = z.output<typeof updateInfoArticleSchema>
export type CreateInfoCategoryInput = z.output<typeof createInfoCategorySchema>
export type UpdateInfoCategoryInput = z.output<typeof updateInfoCategorySchema>
