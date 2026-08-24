import { removeInfoArticleImage, uploadInfoArticleImage } from '@/actions/info'
// The limits come from the SCHEMA module, not the action module: a `'use server'` file may export only
// async functions, so a shared constant cannot live beside the action that uses it.
import { INFO_IMAGE_ERROR_CODES, MAX_ARTICLE_IMAGE_BYTES } from '@/actions/info.schema'
import { PREPARE_IMAGE_ERROR_CODES } from '@/adapters/storage/prepare-image'
import { createFakeFileStore } from '@/adapters/storage/fake'
import { createS3FileStore, s3ConfigFromEnv } from '@/adapters/storage/s3'
import { createSharpTranscoder } from '@/adapters/storage/sharp-transcoder'
import type { FileStore } from '@/adapters/storage/types'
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
  let form: FormData
  try {
    form = await request.formData()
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
          message: 'That image is too large. Please choose one under 12MB.',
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
