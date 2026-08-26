import { createFakeFileStore } from '@/adapters/storage/fake'
import { createS3FileStore, s3ConfigFromEnv } from '@/adapters/storage/s3'
import { createSharpTranscoder } from '@/adapters/storage/sharp-transcoder'
import type { FileStore } from '@/adapters/storage/types'
import { uploadVisitPhoto } from '@/actions/photos'
// The limits and error codes come from the SCHEMA module, not the action module: a `'use server'`
// file may export only async functions, so a shared constant cannot live beside the action that
// uses it. See the note in photos.schema.ts.
import {
  MAX_FILES_PER_REQUEST,
  MAX_UPLOAD_BYTES,
  PHOTO_UPLOAD_ERROR_CODES,
} from '@/actions/photos.schema'
import { db } from '@/db/client'
import { rateLimitKeyForRequest } from '@/lib/http/client-ip'
import { MULTIPART_OVERHEAD_BYTES, readCapped } from '@/lib/http/read-capped'
import { consume } from '@/lib/rate-limit/consume'
import type { AppError, Result } from '@/lib/result'

// THE PHOTO UPLOAD ENDPOINT (TURF-022).
//
// WHY A ROUTE HANDLER WHEN ADR-0002 MAKES SERVER ACTIONS THE DEFAULT WRITE PATH.
// This is a deliberate, narrow exception, and it is the exception `src/actions/README.md` and
// `.claude/agents/conduit.md` both already name ("do build route handlers for: webhooks, cron
// triggers, FILE UPLOADS"). The specific reason is a body limit:
//
//   A Server Action body is capped at 1MB by default, and the only way to raise it is
//   `experimental.serverActions.bodySizeLimit` in next.config.ts. That is a GLOBAL setting: it
//   would raise the limit for all sixteen existing write actions, every one of which handles a
//   small JSON payload and none of which has any business accepting 12MB. Widening the ceiling
//   for the whole app to accommodate one endpoint is the wrong shape — a 12MB body should be
//   possible at exactly one URL. (next.config.ts is also another agent's file this round, which
//   makes it a bad dependency, but the global-setting argument stands regardless.)
//
// EVERYTHING ELSE ABOUT THE ACTION CONVENTION IS PRESERVED: the handler does no authorization,
// no validation and no storage work of its own. It parses multipart, enforces the byte ceiling,
// and calls `uploadVisitPhoto`, which authorizes as ITS first statement. So the security boundary
// is in one place and is the same whether a future mobile client or the field UI calls it — and
// this handler being public is not a weakening, because the action underneath treats every caller
// as hostile anyway (ADR-0002).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * The store, per request.
 *
 * FALLS BACK TO THE IN-MEMORY FAKE WHEN OBJECT STORAGE IS UNCONFIGURED, which is the state of
 * both local development and the phase-1 demo until an R2 bucket exists. `s3ConfigFromEnv`
 * throws on missing variables by design, and letting that throw would make this endpoint a 500
 * on a deployment that is otherwise working — the read path already degrades to "no photo URL"
 * rather than failing the page, and the write path should degrade symmetrically.
 *
 * THE FAKE IS PER-REQUEST AND THEREFORE FORGETS, and that is honest rather than convenient: the
 * row is written, the object is not durable, and the read path signs a URL that will not resolve
 * — which renders as a photo with no URL, the case `derivePhotos` already handles. What it must
 * never do is claim durability it does not have, which is why this logs loudly.
 */
function resolveFileStore(): FileStore {
  if (process.env.S3_ENDPOINT === undefined || process.env.S3_ENDPOINT === '') {
    console.warn(
      '[photos] object storage is not configured; uploads are accepted into an in-memory ' +
        'store and will NOT persist. Set S3_* in .env.',
    )
    return createFakeFileStore()
  }
  return createS3FileStore(s3ConfigFromEnv())
}


function jsonError(error: AppError, status: number): Response {
  // The SAME Result shape a Server Action returns (ADR-0003), so a client handles one contract
  // whichever write path it used. Never a stack trace, never a SQL string, never an internal id.
  return Response.json({ ok: false, error } satisfies Result<never>, { status })
}

/** HTTP status per error code. A validation failure is a 400 and an authorization failure is a
 *  403 — but both carry the deliberately vague message the guard produced (security-baseline
 *  § 2), so the status is the only thing that differs and it reveals nothing the caller did not
 *  already know from being denied. */
function statusFor(code: string): number {
  switch (code) {
    case 'UNAUTHENTICATED':
      return 401
    case 'FORBIDDEN':
      return 403
    case PHOTO_UPLOAD_ERROR_CODES.tooLarge:
      return 413
    case 'PHOTO_VISIT_NOT_FOUND':
      return 404
    case PHOTO_UPLOAD_ERROR_CODES.storageUnavailable:
    case 'PHOTO_PIPELINE_UNAVAILABLE':
      // 503, not 500: this is the code that tells a field client "our server is broken, KEEP THE
      // PHOTO and retry", as distinct from PHOTO_UNDECODABLE's "these bytes will never work".
      return 503
    case PHOTO_UPLOAD_ERROR_CODES.notAnImage:
    case PHOTO_UPLOAD_ERROR_CODES.empty:
      // 422, not 400 (TURF-055). The request is well-formed HTTP with a valid multipart envelope
      // and valid metadata — the syntax is fine and the CONTENT fails a semantic check, which is
      // exactly what 422 is for. A misreported status sends someone debugging their session instead
      // of their file. Matches `/api/info-images` for the same codes; both must agree.
      return 422
    default:
      return 400
  }
}

export async function POST(request: Request): Promise<Response> {
  // RATE LIMIT BY IP ADDRESS (TURF-019). Checked FIRST, before any expensive operation — body
  // parsing, auth, storage. This route is deliberately public (ADR-0002), with authorization
  // happening inside `uploadVisitPhoto` below, so the rate limit sits at the boundary to prevent
  // abuse before the request reaches the action.
  //
  // KEYED BY CALLER, NOT SESSION, because there is no session yet — this runs before auth.
  // `rateLimitKeyForRequest` owns that derivation and documents both of its honest limits: the
  // header is spoofable where no proxy strips it, and an absent header collapses every caller into
  // one shared bucket. Read it before trusting this limit for more than stopping a loop.
  //
  // LIMIT: 20 uploads per 60 seconds. Chosen to allow a crew closing out a stop to upload several
  // photos in quick succession — a typical stop generates 3-5 photos, and a complex job (before/
  // after, multiple zones) might legitimately reach 8-10 within a minute. 20 is headroom above
  // that without being so high that it fails to throttle abuse. A too-tight limit is a
  // field-usability failure, which is exactly the "deny-everything is worse than no limiter"
  // hazard docs/standards.md and src/auth/rate-limit-storage.ts both warn about.
  const rateLimitResult = await consume(db, rateLimitKeyForRequest(request, 'photo-upload'), { window: 60, max: 20 })
  if (!rateLimitResult.allowed) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many uploads. Please wait a moment and try again.',
        },
      } satisfies Result<never>),
      {
        status: 429,
        headers: {
          'content-type': 'application/json',
          'retry-after': rateLimitResult.retryAfter?.toString() ?? '60',
        },
      },
    )
  }

  const contentType = request.headers.get('content-type') ?? ''
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
    return jsonError(
      { code: PHOTO_UPLOAD_ERROR_CODES.validationFailed, message: 'Expected a file upload.' },
      415,
    )
  }

  // THE CHEAPEST REJECTION FIRST. `Content-Length` is a claim and not a control — a chunked
  // request omits it and a hostile one can lie — but when it is present and over the cap we can
  // refuse without reading a byte. The authoritative check is the streaming one below.
  //
  // COMPARED AGAINST THE CAP PLUS THE ENVELOPE, not the cap (TURF-052). `Content-Length` measures
  // the WHOLE multipart body; MAX_UPLOAD_BYTES caps the FILE. Comparing them directly created a
  // dead band just under the cap where a photo the app promises to accept was refused: a 12,582,912
  // byte file — exactly the documented limit — returned 413, and so did one 100 bytes under it once
  // the filename was long enough. Measured, and worse than it sounds: the same bytes sent chunked
  // were ACCEPTED, because that path skips this check and `readCapped` gets the arithmetic right.
  // Identical bytes, different answer depending on a header. This must stay in step with the
  // ceiling passed to `readCapped` below — they are the same bound, checked twice.
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES) {
    return jsonError(
      {
        code: PHOTO_UPLOAD_ERROR_CODES.tooLarge,
        message: `That photo is too large. The limit is ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))}MB.`,
      },
      413,
    )
  }

  if (request.body === null) {
    return jsonError(
      { code: PHOTO_UPLOAD_ERROR_CODES.empty, message: 'That upload contained no file.' },
      400,
    )
  }

  // Read the whole request body under the ceiling, then let the platform parse the multipart
  // envelope out of the bounded buffer. A slack allowance over MAX_UPLOAD_BYTES covers the
  // multipart boundaries and headers, which are part of the body but not part of the photo.
  const capped = await readCapped(request.body, MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES)
  if (!capped.ok) {
    return jsonError(
      {
        code: PHOTO_UPLOAD_ERROR_CODES.tooLarge,
        message: `That photo is too large. The limit is ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))}MB.`,
      },
      413,
    )
  }

  let form: FormData
  try {
    // A Blob rather than the raw Uint8Array: @types/node's `BodyInit` does not accept a
    // Uint8Array whose buffer widens to ArrayBufferLike, and a Blob wraps the same bytes with no
    // assertion — the same reasoning as the `put` body in s3.ts.
    form = await new Response(new Blob([capped.bytes]), {
      headers: { 'content-type': contentType },
    }).formData()
  } catch {
    // A malformed multipart envelope. Not logged with its content — the body is untrusted and
    // possibly large.
    return jsonError(
      { code: PHOTO_UPLOAD_ERROR_CODES.validationFailed, message: 'That upload could not be read.' },
      400,
    )
  }

  const files = form.getAll('file').filter((entry): entry is File => entry instanceof File)
  if (files.length === 0) {
    return jsonError(
      { code: PHOTO_UPLOAD_ERROR_CODES.empty, message: 'That upload contained no file.' },
      400,
    )
  }
  // § 4.3's per-request file count cap. One today: a batch would need partial-success semantics
  // (three uploaded, one rejected) that nothing consumes, and the field UI uploads per-photo so
  // one failure loses one photo.
  if (files.length > MAX_FILES_PER_REQUEST) {
    return jsonError(
      {
        code: PHOTO_UPLOAD_ERROR_CODES.validationFailed,
        message: 'Please upload one photo at a time.',
      },
      400,
    )
  }

  const file = files[0]
  if (file === undefined) {
    return jsonError(
      { code: PHOTO_UPLOAD_ERROR_CODES.empty, message: 'That upload contained no file.' },
      400,
    )
  }

  // NOTE WHAT IS NOT READ FROM `file`: `file.name` and `file.type`. Both are client-supplied
  // strings (§ 4.1, § 4.2) and neither is passed on, logged, or used to build a key. The action
  // below has no parameter that could carry them.
  const bytes = new Uint8Array(await file.arrayBuffer())

  const result = await uploadVisitPhoto(
    {
      visitId: form.get('visitId'),
      caption: form.get('caption'),
      takenAt: form.get('takenAt'),
      idempotencyKey: form.get('idempotencyKey'),
    },
    { bytes, declaredByteSize: bytes.byteLength },
    { fileStore: resolveFileStore(), transcoder: createSharpTranscoder() },
  )

  if (!result.ok) return jsonError(result.error, statusFor(result.error.code))

  return Response.json(result, { status: 201 })
}
