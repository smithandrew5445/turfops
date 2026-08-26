import { removeInfoArticleImage, uploadInfoArticleImage } from '@/actions/info'
// The limits come from the SCHEMA module, not the action module: a `'use server'` file may export only
// async functions, so a shared constant cannot live beside the action that uses it.
import {
  ARTICLE_IMAGE_TOO_LARGE_MESSAGE,
  INFO_IMAGE_ERROR_CODES,
  MAX_ARTICLE_IMAGE_BYTES,
} from '@/actions/info.schema'
import { PREPARE_IMAGE_ERROR_CODES } from '@/adapters/storage/prepare-image'
import { db } from '@/db/client'
import { rateLimitKeyForRequest } from '@/lib/http/client-ip'
import { MULTIPART_OVERHEAD_BYTES, readCapped } from '@/lib/http/read-capped'
import { createFakeFileStore } from '@/adapters/storage/fake'
import { createS3FileStore, s3ConfigFromEnv } from '@/adapters/storage/s3'
import { createSharpTranscoder } from '@/adapters/storage/sharp-transcoder'
import type { FileStore } from '@/adapters/storage/types'
import { consume } from '@/lib/rate-limit/consume'
import type { AppError, Result } from '@/lib/result'

// THE BINDER IMAGE UPLOAD ENDPOINT (TURF-049).
//
// A ROUTE HANDLER RATHER THAN A SERVER ACTION, the same narrow exception `api/photos/route.ts` makes
// and for the identical reason: a Server Action body is capped at 1MB, and the only way to raise it is
// `serverActions.bodySizeLimit` in next.config.ts, which is GLOBAL — it would widen the ceiling for
// every other write action in the app, none of which should accept 12MB. A large body should be
// possible at exactly the URLs that want one.
//
// EVERYTHING ELSE ABOUT THE ACTION CONVENTION IS PRESERVED. This handler does no authorization, no
// validation and no storage work of its own: it parses multipart, enforces the byte ceiling while
// streaming, and calls `uploadInfoArticleImage`, which authorizes as ITS first statement. So the
// security boundary sits in one place, and this endpoint being public is not a weakening — the action
// underneath treats every caller as hostile anyway (ADR-0002).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * The store, per request. Falls back to the in-memory fake when object storage is unconfigured, which
 * is the state of local development until an R2 bucket exists — matching `api/photos/route.ts`.
 *
 * The fake forgets between requests, so the row is written and the object is not durable. The read
 * route returns 404 for a missing object, which renders as the alt text. That degradation is honest;
 * what it must never do is claim durability it does not have, which is why this logs.
 */
function resolveFileStore(): FileStore {
  try {
    return createS3FileStore(s3ConfigFromEnv())
  } catch {
    console.warn('[info-images] object storage is unconfigured; using the in-memory fake')
    return createFakeFileStore()
  }
}

function jsonResult(result: Result<unknown>, okStatus = 200): Response {
  if (result.ok) {
    return Response.json({ ok: true, data: result.data }, { status: okStatus })
  }
  return Response.json({ ok: false, error: result.error }, { status: statusFor(result.error) })
}

/**
 * HTTP status from the error code.
 *
 * 404 for a missing article deliberately collapses "does not exist" and "you may not author it", which
 * is the same choice the query layer makes — distinguishing them tells an unauthorized caller which
 * article ids are real.
 */
function statusFor(error: AppError): number {
  switch (error.code) {
    case INFO_IMAGE_ERROR_CODES.validationFailed:
    case INFO_IMAGE_ERROR_CODES.notAnImage:
    case INFO_IMAGE_ERROR_CODES.empty:
    // THE SHARED PIPELINE'S OWN CODES, which are `PHOTO_`-prefixed because
    // `prepareImageForStorage` was extracted from the photo path and deliberately kept them so an
    // existing client that already handles them needs no change. They surface here too, and without
    // these three cases they fell through to the 403 default — a disguised shell script was correctly
    // REJECTED but reported as a permission problem. Found by posting one at a running server; the
    // message was right and the status was a lie, which is the kind of thing that sends someone
    // debugging their session instead of their file.
    case PREPARE_IMAGE_ERROR_CODES.notAnImage:
    case PREPARE_IMAGE_ERROR_CODES.empty:
      return 422
    case INFO_IMAGE_ERROR_CODES.tooLarge:
    case PREPARE_IMAGE_ERROR_CODES.tooLarge:
      return 413
    case INFO_IMAGE_ERROR_CODES.tooMany:
      return 409
    case INFO_IMAGE_ERROR_CODES.articleNotFound:
      return 404
    case INFO_IMAGE_ERROR_CODES.storageUnavailable:
      return 503
    // An auth failure from `requirePermission` carries its own code. 403 rather than 401 because the
    // caller IS authenticated on this path — they simply may not author.
    default:
      return 403
  }
}

export async function POST(request: Request): Promise<Response> {
  // RATE LIMIT BY IP ADDRESS (TURF-019). Checked FIRST, before body parsing, auth, or storage.
  // This route is deliberately public (ADR-0002), with authorization inside `uploadInfoArticleImage`
  // below, so the rate limit prevents abuse before the request reaches the action.
  //
  // KEYED BY CALLER, NOT SESSION, because there is no session yet — this runs before auth. Shared
  // derivation with `/api/photos` via `rateLimitKeyForRequest`, which documents its trust limits.
  //
  // LIMIT: 10 uploads per 60 seconds. Lower than the photo route's 20/60s because binder images are
  // office-facing, not field-facing — an office user creating or editing an article is not uploading
  // under field constraints (gloves, sun, truck), and a realistic edit flow adds one or two images.
  // 10 per minute is generous headroom above that. A hostile actor cycling through article creation
  // to upload 10/min is still throttled well below what would stress storage or compute.
  const rateLimitResult = await consume(db, rateLimitKeyForRequest(request, 'info-image-upload'), { window: 60, max: 10 })
  if (!rateLimitResult.allowed) {
    return Response.json(
      {
        ok: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many uploads. Please wait a moment and try again.',
        },
      } satisfies Result<never>,
      {
        status: 429,
        headers: { 'retry-after': rateLimitResult.retryAfter?.toString() ?? '60' },
      },
    )
  }

  if (request.body === null) {
    return Response.json(
      { ok: false, error: { code: INFO_IMAGE_ERROR_CODES.empty, message: 'That request carried no body.' } },
      { status: 400 },
    )
  }

  // CHECKED BEFORE THE BODY IS READ, because it is a header and costs nothing — and because running it
  // AFTER `readCapped` misreported an oversized upload. Measured: a 20MB body returned 400 "could not
  // be read" instead of 413 "too large", since the cancelled stream also failed the multipart parse.
  // The refusal was correct and the reason was a lie, which sends the author looking at their file
  // instead of its size.
  const contentType = request.headers.get('content-type')
  if (contentType === null || !contentType.includes('multipart/form-data')) {
    return Response.json(
      { ok: false, error: { code: INFO_IMAGE_ERROR_CODES.validationFailed, message: 'That request could not be read.' } },
      { status: 400 },
    )
  }

  // THE CHEAPEST REJECTION FIRST, matching `/api/photos` (TURF-052: the two endpoints share the
  // constant and must share the behaviour). `Content-Length` is a claim and not a control — a chunked
  // request omits it and a hostile one can lie — but when it is present and over the cap we refuse
  // without reading a byte instead of buffering 12MB to reach the same answer. The streaming guard
  // below stays authoritative.
  //
  // COMPARED AGAINST THE CAP PLUS THE ENVELOPE, not the cap — same bound as `readCapped` below, and
  // the reason is written out at the matching check in `api/photos/route.ts`. In short:
  // `Content-Length` measures the whole multipart body while the cap governs the file, so comparing
  // them directly refuses an image at the documented limit and, worse, accepts those same bytes when
  // they arrive chunked.
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > MAX_ARTICLE_IMAGE_BYTES + MULTIPART_OVERHEAD_BYTES) {
    return Response.json(
      { ok: false, error: { code: INFO_IMAGE_ERROR_CODES.tooLarge, message: ARTICLE_IMAGE_TOO_LARGE_MESSAGE } },
      { status: 413 },
    )
  }

  // THE CEILING IS ENFORCED WHILE THE BYTES ARRIVE, not on a completed value (§ 4.3).
  //
  // This route originally called `await request.formData()` and only then checked `file.size` — which
  // is a check performed after the damage, because `formData()` buffers the ENTIRE body first. A demo
  // login could post an arbitrarily large body and burn memory and invocation time before rejection.
  // `/api/photos` already had this guard with a comment explaining exactly why; this endpoint was
  // written without reading it, which is precisely why `readCapped` now lives in one shared module
  // instead of being private to the route that happened to get it right first.
  const capped = await readCapped(request.body, MAX_ARTICLE_IMAGE_BYTES + MULTIPART_OVERHEAD_BYTES)
  if (!capped.ok) {
    return Response.json(
      {
        ok: false,
        error: {
          code: INFO_IMAGE_ERROR_CODES.tooLarge,
          message: ARTICLE_IMAGE_TOO_LARGE_MESSAGE,
        },
      },
      { status: 413 },
    )
  }

  let form: FormData
  try {
    // Parsed out of the BOUNDED buffer. A Blob rather than the raw Uint8Array for the reason
    // `/api/photos` records: @types/node's `BodyInit` rejects a Uint8Array whose buffer widens to
    // ArrayBufferLike, and a Blob wraps the same bytes with no assertion.
    form = await new Response(new Blob([capped.bytes]), {
      headers: { 'content-type': contentType },
    }).formData()
  } catch {
    return Response.json(
      { ok: false, error: { code: INFO_IMAGE_ERROR_CODES.validationFailed, message: 'That request could not be read.' } },
      { status: 400 },
    )
  }

  const file = form.get('file')
  if (!(file instanceof File)) {
    return Response.json(
      { ok: false, error: { code: INFO_IMAGE_ERROR_CODES.empty, message: 'Choose an image to upload.' } },
      { status: 422 },
    )
  }

  // THE CEILING IS CHECKED ON `file.size` BEFORE THE BUFFER IS TAKEN, so an oversized upload is
  // rejected without committing its bytes to memory. The action checks the real buffer length again —
  // a size a client reports is a claim, and this one comes from the multipart parser rather than a
  // header, which is better but still not ours.
  if (file.size > MAX_ARTICLE_IMAGE_BYTES) {
    return Response.json(
      {
        ok: false,
        error: {
          code: INFO_IMAGE_ERROR_CODES.tooLarge,
          message: ARTICLE_IMAGE_TOO_LARGE_MESSAGE,
        },
      },
      { status: 413 },
    )
  }

  const bytes = new Uint8Array(await file.arrayBuffer())

  const result = await uploadInfoArticleImage(
    { articleId: form.get('articleId'), altText: form.get('altText') },
    { bytes, declaredByteSize: file.size },
    { fileStore: resolveFileStore(), transcoder: createSharpTranscoder() },
  )

  return jsonResult(result, 201)
}

export async function DELETE(request: Request): Promise<Response> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json(
      { ok: false, error: { code: INFO_IMAGE_ERROR_CODES.validationFailed, message: 'That request could not be read.' } },
      { status: 400 },
    )
  }

  const id = typeof body === 'object' && body !== null ? (body as { id?: unknown }).id : undefined

  const result = await removeInfoArticleImage({ id }, { fileStore: resolveFileStore() })
  return jsonResult(result)
}
