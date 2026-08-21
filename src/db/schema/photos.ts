import { sql } from 'drizzle-orm'
import { check, index, integer, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { visits } from './visits'

// The column that keeps the future customer portal separable (CLAUDE.md § Known future
// direction). A crew photo is a trusted service record; a customer photo is an untrusted
// external upload and a REQUEST, with a different lifecycle and moderation needs. One enum
// now avoids a painful migration when the portal ships.
export const photoSource = pgEnum('photo_source', ['crew', 'customer'])

// Moderation applies to customer-sourced photos only; crew uploads default to approved.
export const photoModerationStatus = pgEnum('photo_moderation_status', [
  'approved',
  'pending',
  'rejected',
])

export const photos = pgTable(
  'photos',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // `restrict`: a timestamped photo of a cleared driveway is slip-and-fall evidence.
    // It outlives any convenience gained from cascading it away.
    visitId: uuid('visit_id')
      .notNull()
      .references(() => visits.id, { onDelete: 'restrict', onUpdate: 'cascade' }),

    // Explicit uploader, required. "Who took this" is the first question in a liability
    // dispute, so it is not nullable even though the users FK lands with TURF-011.
    uploaderUserId: uuid('uploader_user_id').notNull(),

    source: photoSource('source').notNull(),
    moderationStatus: photoModerationStatus('moderation_status').notNull().default('approved'),

    // S3-compatible object key only — never a full URL. The bucket and endpoint live in the
    // storage adapter, so moving R2 → MinIO in phase 2 touches one file, not every row
    // (portability budget rule 6).
    storageKey: text('storage_key').notNull(),

    // Validated server-side from file content, not the extension, and stored so we can
    // serve a correct header without re-sniffing the object.
    contentType: text('content_type').notNull(),
    byteSize: integer('byte_size').notNull(),

    caption: text('caption'),

    // When the photo was TAKEN, per the device, which is the timestamp that matters for
    // liability. Nullable and distinct from uploaded_at: phone EXIF is often stripped, and
    // an offline crew may upload hours after the work.
    takenAt: timestamp('taken_at', { withTimezone: true }),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow(),

    // Soft delete: photo evidence is a legal record.
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    // FK index. Serves: select … from photos where visit_id = $1 and deleted_at is null
    // order by uploaded_at (thumbnails in the visit activity feed, TURF-005).
    index('photos_visit_idx').on(t.visitId, t.deletedAt, t.uploadedAt),

    // FK index. Serves: … where uploader_user_id = $1 (attribution lookups).
    index('photos_uploader_idx').on(t.uploaderUserId),

    // Serves the moderation queue: … where source = 'customer' and moderation_status =
    // 'pending' order by uploaded_at. Partial, because crew photos never queue.
    index('photos_moderation_queue_idx')
      .on(t.moderationStatus, t.uploadedAt)
      .where(sql`${t.source} = 'customer'`),

    // Filenames are server-generated, so an empty key means a failed upload was recorded
    // as a successful one.
    check('photos_storage_key_not_blank', sql`length(btrim(${t.storageKey})) > 0`),

    check('photos_byte_size_positive', sql`${t.byteSize} > 0`),

    // Content type is validated from the file body before insert; this stops a non-image
    // from being recorded as one even if the adapter is bypassed.
    check('photos_content_type_is_image', sql`${t.contentType} like 'image/%'`),

    // A crew photo is a service record and is never in moderation. Only customer uploads
    // can be pending or rejected.
    check(
      'photos_only_customer_photos_moderated',
      sql`${t.source} = 'customer' or ${t.moderationStatus} = 'approved'`,
    ),
  ],
)
