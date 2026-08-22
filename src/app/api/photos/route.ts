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

/**
 * Read a stream into a buffer, aborting past `limit`.
 *
 * THIS IS § 4.3's "enforced BEFORE the body is buffered" clause, and it is the one control that
 * cannot be implemented as a check on a completed value. `await request.formData()` buffers the
 * ENTIRE body first and then hands it over — so a 2GB upload is already resident before any code
 * of ours could measure it, and the size cap becomes a check performed after the damage. Counting
 * as the chunks arrive and cancelling the stream means an oversized upload costs `limit` bytes
 * and a closed socket.
 */
async function readCapped(
  stream: ReadableStream<Uint8Array>,
  limit: number,
): Promise<{ ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; reason: 'too_large' }> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value === undefined) continue
      total += value.byteLength
      if (total > limit) {
        // Cancel rather than break: without this the client keeps sending and the connection
        // stays open for the full upload we already decided to refuse.
        await reader.cancel()
        return { ok: false, reason: 'too_large' }
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  // Allocated over an explicit ArrayBuffer so the type is `Uint8Array<ArrayBuffer>` rather than
  // the default `ArrayBufferLike` (which admits SharedArrayBuffer and is not a valid BlobPart).
  // Same boundary problem `PutObjectInput.body` documents in adapters/storage/types.ts.
  const bytes = new Uint8Array(new ArrayBuffer(total))
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { ok: true, bytes }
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
    default:
      return 400
  }
}

export async function POST(request: Request): Promise<Response> {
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
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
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
  const MULTIPART_OVERHEAD_BYTES = 64 * 1024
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
