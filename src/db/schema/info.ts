import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

// THE INFORMATION SECTION — shop processes and tutorials (Slice 3).
//
// End-of-day lockdown, pre-work stretching, how to string the weed eater. The office authors; the
// crew reads it on a tablet in the yard. It replaces "ask whoever has done it before", which is the
// same job standing crew notes did for the paper in the truck.
//
// DELIBERATELY NOT A WIKI. Three crews and one author means 15-40 documents ever, and at that size
// hierarchy, tags, search and revision history are all browse cost with no benefit. Flat categories
// with an explicit sort order beat every one of them here — see docs/roadmap.md § Slice 3 for the
// rejected list and the reasoning.

/**
 * A group of articles. Flat, ordered by the owner, retired rather than deleted.
 *
 * Modelled on `divisions` on purpose: same user-editable-rows premise, same case-insensitive
 * uniqueness, same retire-not-delete posture because the FK from articles is `restrict`.
 */
export const infoCategories = pgTable(
  'info_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    name: text('name').notNull(),

    /**
     * THE URL SEGMENT, AND IT IS IMMUTABLE AFTER CREATION.
     *
     * `name` is editable; this is not, and that asymmetry is load-bearing rather than lazy. A pinned
     * offline article is keyed by its path, so renaming a category to fix a typo would silently
     * orphan every cached copy on every tablet — a crew opens the binder in a dead zone and the
     * document is gone with no explanation. Enforced in the action, which never includes it in an
     * update.
     */
    slug: text('slug').notNull(),

    // The owner's order, not alphabetical: "End of day" belongs where they put it. Same reasoning as
    // `divisions.sortOrder`.
    sortOrder: integer('sort_order').notNull().default(0),

    isActive: boolean('is_active').notNull().default(true),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The URL must resolve to exactly one row.
    uniqueIndex('info_categories_slug_unique').on(t.slug),

    // Case-insensitive, for the reason `divisions_name_unique_ci` gives: "Stretching" and
    // "stretching" are one category to the owner, and two of them split the binder in half.
    uniqueIndex('info_categories_name_unique_ci').on(sql`lower(${t.name})`),

    // Serves: … where is_active order by sort_order, name (the index page, which is the only list).
    index('info_categories_active_sort_idx').on(t.isActive, t.sortOrder, t.name),

    check('info_categories_name_not_blank', sql`length(btrim(${t.name})) > 0`),

    // LOAD-BEARING, NOT TIDINESS. The slug is interpolated into a URL and — the part that matters —
    // into the service worker's cacheability predicate, whose character class is this same set. A
    // slug containing `/`, `..` or an encoded separator would let a category name change what the
    // worker considers a cacheable path. Constraining it in the database is the cheapest place to
    // make that impossible, and a regex costs no portability.
    check('info_categories_slug_format', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  ],
)

/**
 * One document.
 *
 * `body` is a constrained markdown subset stored as text and parsed by our own code
 * (`src/domain/info/parse-body.ts`) into React elements — never HTML, never
 * `dangerouslySetInnerHTML`. The XSS surface is therefore structurally absent rather than
 * sanitized, which is a stronger guarantee than any allowlist and adds no dependency.
 */
export const infoArticles = pgTable(
  'info_articles',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // `restrict`: an article with no category is unreachable from the index, which is the only way
    // in. Categories are retired instead.
    categoryId: uuid('category_id')
      .notNull()
      .references(() => infoCategories.id, { onDelete: 'restrict', onUpdate: 'cascade' }),

    /**
     * GLOBALLY unique, not unique-per-category, and immutable like the category's.
     *
     * Per-category uniqueness would force the category into the reader URL, which means re-filing an
     * article changes its URL — orphaning cached copies again, and breaking any link the owner
     * pasted into a text message. Category is navigation; the slug is identity.
     */
    slug: text('slug').notNull(),

    title: text('title').notNull(),

    // One line under the title in the index. Nullable because forcing it produces "End of day shop
    // lockdown procedure" as the summary of "End of day shop lockdown".
    summary: text('summary'),

    // The markdown source the author typed. Not `jsonb`: a document AST is a schema we would then
    // own and migrate, and the source text is what the author can edit back.
    body: text('body').notNull(),

    /**
     * Who this is for: `all` | `crew` | `office`.
     *
     * NOT a permission — it is a row filter in the query, the same way visit scoping is. A
     * permission per row is not a permission model.
     *
     * It exists because `body` is free text a crew can read, and `assertNoRestrictedFields` matches
     * on FIELD NAMES (src/lib/auth/roles.ts), so it cannot see a price typed into a paragraph.
     * ADR-0013's guarantees stop at the field boundary. `office` is where a pricing-bearing article
     * goes, and that is a policy control — stated as one rather than dressed up as enforcement.
     */
    audience: text('audience').notNull().default('all'),

    status: text('status').notNull().default('draft'),

    // Order within the category. A lockdown procedure has an order; alphabetical is wrong.
    sortOrder: integer('sort_order').notNull().default(0),

    /**
     * Saved to crew tablets for offline reading.
     *
     * An editorial decision by the person who knows which procedures matter at 4am, not an LRU over
     * "articles the crew opened" — which is unbounded in device storage and non-deterministic in the
     * dimension the office actually cares about ("did the lockdown procedure reach the tablet?").
     */
    isOfflinePinned: boolean('is_offline_pinned').notNull().default(false),

    /**
     * The video vendor lives in TWO COLUMNS, never in the content.
     *
     * Storing an embed URL or an `<iframe>` in `body` would put the vendor in the rows and make it
     * un-swappable — the exact failure `photos.storage_key` avoids by storing a key rather than a
     * URL. A provider plus an opaque id means swapping YouTube -> Vimeo -> self-hosted is one
     * `switch` in one component.
     *
     * A third-party embed is permitted under the portability budget: rule 5 is scoped to PAID
     * external services, and these are free and keyless. It is not offline-capable, though, which is
     * why every article's text must be complete without it — a procedure whose only instruction is
     * "watch the video" does not exist at 4am in a dead zone.
     */
    videoProvider: text('video_provider'),
    videoId: text('video_id'),

    // No FK yet, same as `photos.uploaderUserId`: the users table shape belongs to Better Auth and
    // lands with TURF-011/ADR-0012.
    authorUserId: uuid('author_user_id').notNull(),

    publishedAt: timestamp('published_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),

    // Soft delete, so deleting a procedure by accident is recoverable and the images it references
    // are not taken with it by a cascade.
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('info_articles_slug_unique').on(t.slug),

    // Same set, same service-worker reason as the category's.
    check('info_articles_slug_format', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),

    check('info_articles_title_not_blank', sql`length(btrim(${t.title})) > 0`),

    // A draft may be empty; a PUBLISHED procedure that renders blank is worse than a missing one,
    // because a crew concludes the app is broken rather than that the article is unwritten.
    check(
      'info_articles_published_has_body',
      sql`${t.status} = 'draft' or length(btrim(${t.body})) > 0`,
    ),

    // TWO COLUMNS ENCODING ONE FACT MUST NOT DRIFT — the bug class ADR-0014 and migration 0004 are
    // both about. Both directions are wrong: a published article with no date sorts unpredictably,
    // and a draft carrying a date reads as live to any query that filters on the date.
    check(
      'info_articles_published_at_matches_status',
      sql`(${t.status} = 'published') = (${t.publishedAt} is not null)`,
    ),

    // Half a video is an empty iframe.
    check(
      'info_articles_video_pair',
      sql`(${t.videoProvider} is null) = (${t.videoId} is null)`,
    ),

    check('info_articles_audience_valid', sql`${t.audience} in ('all', 'crew', 'office')`),
    check('info_articles_status_valid', sql`${t.status} in ('draft', 'published')`),
    check(
      'info_articles_video_provider_valid',
      sql`${t.videoProvider} is null or ${t.videoProvider} in ('youtube', 'vimeo')`,
    ),

    // The FK index and the category page's list query in one.
    index('info_articles_category_idx').on(t.categoryId, t.status, t.sortOrder, t.title),

    // Partial, mirroring `photos_moderation_queue_idx`. This is the query the field reader runs on
    // every load to build the pin list: small, hot, and index-only over a handful of rows.
    index('info_articles_offline_pinned_idx')
      .on(t.sortOrder)
      .where(sql`${t.isOfflinePinned} and ${t.status} = 'published' and ${t.deletedAt} is null`),
  ],
)

/**
 * An image inside an article.
 *
 * A SEPARATE TABLE FROM `photos`, and the FK posture is the clearest argument for it: `photos` is
 * `restrict` because a timestamped driveway photo is slip-and-fall evidence that outlives
 * convenience. A diagram of a trimmer head is not evidence, so this cascades.
 *
 * The alternative — nullable `photos.visit_id` plus an `article_id` and a XOR check — is one fewer
 * table and was rejected: it merges records with different delete posture, different alt-text
 * nullability, different retention and different read filters, and every existing query over
 * `photos` would need a predicate it does not have today. That is how a CMS image ends up in a
 * liability thread.
 *
 * The UPLOAD PIPELINE is shared, though. Nothing here re-implements the byte handling in
 * `src/actions/photos.ts` — magic-byte sniffing, the size cap enforced twice, mandatory re-encode,
 * EXIF GPS stripping verified on the output.
 */
export const infoArticleImages = pgTable(
  'info_article_images',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // `cascade`, deliberately unlike `photos`. See the module note above.
    articleId: uuid('article_id')
      .notNull()
      .references(() => infoArticles.id, { onDelete: 'cascade', onUpdate: 'cascade' }),

    // The S3-compatible KEY, never a URL (portability budget rule 6). URLs are signed at render
    // time; a stored URL would bake the vendor into the rows.
    storageKey: text('storage_key').notNull(),

    contentType: text('content_type').notNull(),
    byteSize: integer('byte_size').notNull(),

    /**
     * INTRINSIC PIXEL DIMENSIONS, and they are not decoration (TURF-049).
     *
     * Without them the renderer cannot reserve space, so every image pops the text down as it arrives.
     * On a truck's connection that means a crew reading step 2 has it yanked out from under their thumb
     * when the step-1 diagram loads — mis-taps on a screen whose whole design brief is gloves and
     * sunlight. `next/image` and a bare `<img width height>` both need these to avoid it.
     *
     * NOT NULLABLE, because the transcoder already returns them on every successful upload — there is
     * no path that legitimately produces an image without knowing its size, so a nullable column would
     * only ever hold a bug. `photos` lacks these and should probably grow them too; out of scope here.
     */
    width: integer('width').notNull(),
    height: integer('height').notNull(),

    /**
     * NOT NULLABLE, unlike `photos.caption`.
     *
     * An instructional diagram is the one case where the image IS the content, so a missing
     * description is missing content — docs/standards.md § Accessibility is binding here. A
     * decorative blank-alt image has no place in a procedure.
     */
    altText: text('alt_text').notNull(),

    sortOrder: integer('sort_order').notNull().default(0),

    uploaderUserId: uuid('uploader_user_id').notNull(),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('info_article_images_article_idx').on(t.articleId, t.sortOrder),

    // These three are lifted from `photos.ts` and should be: they encode the same pipeline
    // invariants, and a divergence would mean one path accepts bytes the other rejects.
    check('info_article_images_storage_key_not_blank', sql`length(btrim(${t.storageKey})) > 0`),
    check('info_article_images_byte_size_positive', sql`${t.byteSize} > 0`),
    // A zero or negative dimension is not a small image, it is a failed decode that got stored.
    check('info_article_images_width_positive', sql`${t.width} > 0`),
    check('info_article_images_height_positive', sql`${t.height} > 0`),
    check('info_article_images_content_type_is_image', sql`${t.contentType} like 'image/%'`),

    // `not null` alone permits '', which is exactly what a form posts when the author skips the
    // field — so the constraint that matters is the blankness one, not the nullability.
    check('info_article_images_alt_text_not_blank', sql`length(btrim(${t.altText})) > 0`),
  ],
)

// No `source` or `moderation_status` here, unlike `photos`. Those exist to keep the future
// customer-portal upload path separable (CLAUDE.md). An article image has exactly one possible
// author — someone holding `info:write`, which is office-only — so a moderation column would have
// one legal value forever.
