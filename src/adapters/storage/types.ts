import type { Result } from '@/lib/result'

// The object-storage contract WE own. S3-compatible only (portability budget rule 6), so
// Cloudflare R2 in phase 1 and MinIO on a VPS in phase 2 are the same interface and the same
// stored `storage_key` values. A framework storage helper (Vercel Blob, an ORM file field)
// is explicitly rejected: it would make the phase-2 move a data migration.
//
// Note what is NOT here: no bucket name, no endpoint, no region, no credentials. Those are
// implementation configuration. A caller that could name a bucket would be a caller that has
// to change when the bucket changes.

export type StoredObject = {
  /** The key as persisted on `photos.storage_key`. Server-generated, never client-supplied
   *  — a client-chosen key is a path-traversal and overwrite vector. */
  key: string
  contentType: string
  byteSize: number
}

export type PutObjectInput = {
  key: string
  /**
   * The bytes to store. `Uint8Array<ArrayBuffer>` rather than a bare `Uint8Array`: the default
   * type parameter is `ArrayBufferLike`, which includes `SharedArrayBuffer` and is therefore not
   * assignable to a fetch body or a Blob. Pinning it here fixes the type at the boundary instead
   * of forcing an assertion in every implementation.
   */
  body: Uint8Array<ArrayBuffer>
  contentType: string
  /** Cache-Control for the stored object. Photos are immutable once written, so the caller
   *  can ask for a long-lived header and avoid re-fetching a 300KB image per page view. */
  cacheControl?: string
}

export type SignedUrl = {
  url: string
  expiresAt: Date
}

export const STORAGE_ERROR_CODES = {
  /** Bad key, oversized body, or a content type we refuse to store. */
  invalidObject: 'STORAGE_INVALID_OBJECT',
  notFound: 'STORAGE_OBJECT_NOT_FOUND',
  /** Network failure, 5xx, or a rejected signature. Retryable. */
  unavailable: 'STORAGE_UNAVAILABLE',
} as const

/**
 * Object storage. Every method returns `Result`: an upload failing on a crew tablet with one
 * bar of signal is an expected outcome that the field UI queues and retries (ADR-0003 §3),
 * not an exception.
 *
 * `getSignedUrl` rather than a public bucket URL, because photo evidence attaches to a
 * customer's property and must not be world-readable by anyone who guesses a key.
 */
export type FileStore = {
  put(input: PutObjectInput): Promise<Result<StoredObject>>
  get(key: string): Promise<Result<{ body: Uint8Array; contentType: string }>>
  /** Read URL for a private object, valid for `expiresInSeconds`. */
  getSignedUrl(key: string, expiresInSeconds: number): Promise<Result<SignedUrl>>
  delete(key: string): Promise<Result<{ key: string }>>
  exists(key: string): Promise<Result<boolean>>
}

/** One object as a listing reports it. */
export type ListedObject = {
  key: string
  lastModified: Date
}

/**
 * Lists the objects under a key prefix, every page of them.
 *
 * Kept off `FileStore` on purpose. Only the demo reset's orphaned-object sweep needs it (TURF-081),
 * and adding it there would put a list operation in every test fake for no reason.
 */
export type ObjectLister = {
  list(prefix: string): Promise<Result<ListedObject[]>>
}

// ---------------------------------------------------------------------------
// Key generation
// ---------------------------------------------------------------------------

// Keys are generated here, in the interface module, rather than in the vendor file: the key
// LAYOUT is our decision and must survive a vendor swap unchanged, since it is already
// persisted in `photos.storage_key`.
//
// Date-prefixed so a bucket listing is chronological and a season's photos can be
// lifecycle-expired as one prefix. The random component prevents two crews uploading in the
// same second from colliding.
const SAFE_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
}

export function isStorableImageType(contentType: string): boolean {
  return Object.hasOwn(SAFE_EXTENSIONS, contentType)
}

/**
 * Build a server-generated object key for a visit photo. The uploaded filename is discarded
 * entirely (docs/standards.md § Security: server-generated filenames only) — it is attacker
 * -controlled text and carries nothing we need.
 *
 * `randomId` is injected so key generation is deterministic in a test.
 */
export function buildVisitPhotoKey(input: {
  visitId: string
  contentType: string
  takenAt: Date
  randomId: string
}): Result<string> {
  const extension = SAFE_EXTENSIONS[input.contentType]
  if (extension === undefined) {
    return {
      ok: false,
      error: {
        code: STORAGE_ERROR_CODES.invalidObject,
        message: 'That file type is not a supported image.',
      },
    }
  }

  // en-CA gives ISO ordering. UTC here on purpose: this is a storage prefix, not a
  // user-facing date, and a stable partition matters more than the local calendar day.
  const day = input.takenAt.toISOString().slice(0, 10)
  return { ok: true, data: `visits/${day}/${input.visitId}/${input.randomId}.${extension}` }
}

/**
 * Build a server-generated object key for a binder article image (TURF-049).
 *
 * A SIBLING RATHER THAN A PARAMETER ON `buildVisitPhotoKey`, because the two layouts differ on
 * purpose and the difference is the interesting part:
 *
 * **No date prefix.** A visit photo is keyed `visits/<day>/...` specifically so a season's photos can
 * be lifecycle-expired as one prefix. An article image has no season — it lives exactly as long as the
 * article does, and `info_article_images.article_id` cascades on delete, so the row and the object share
 * a lifetime already. A date here would imply a retention story that does not exist and would scatter
 * one article's images across as many prefixes as the days someone happened to edit it.
 *
 * **Keyed by article**, so every image for one procedure sits under one prefix. That is what makes
 * cleanup on article delete a prefix operation rather than a row-by-row walk.
 *
 * The uploaded filename is discarded entirely, same rule as the photo path (docs/standards.md
 * § Security: server-generated filenames only) — it is attacker-controlled text carrying nothing we
 * need. `randomId` is injected so key generation is deterministic in a test.
 */
export function buildInfoImageKey(input: {
  articleId: string
  contentType: string
  randomId: string
}): Result<string> {
  const extension = SAFE_EXTENSIONS[input.contentType]
  if (extension === undefined) {
    return {
      ok: false,
      error: {
        code: STORAGE_ERROR_CODES.invalidObject,
        message: 'That file type is not a supported image.',
      },
    }
  }

  return { ok: true, data: `info/${input.articleId}/${input.randomId}.${extension}` }
}
