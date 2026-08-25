// READ A REQUEST BODY UNDER A HARD CEILING, cancelling the stream the moment it is exceeded.
//
// WHY THIS IS A SHARED MODULE RATHER THAN A HELPER IN ONE ROUTE. It was private to
// `src/app/api/photos/route.ts`, and when the binder-image endpoint arrived it reached for
// `request.formData()` instead — which buffers the ENTIRE body before any code of ours can measure it.
// `sentinel` caught that: the second upload endpoint silently reintroduced the exact unbounded-memory
// path the first one had a documented guard against.
//
// Two copies of a security control drift, and the copy that drifts is the newer one written by whoever
// did not read the older one's comment. So there is one implementation, in a place a route can import
// from — and a Next route module should only export handlers anyway, which is why this could not simply
// be exported from where it was.
//
// WHY A DECLARED SIZE IS NOT ENOUGH. `Content-Length` is a claim; a chunked request may carry none at
// all; and `File.size` from a parsed multipart envelope is only known AFTER the envelope is in memory,
// which is the cost being avoided. The only honest ceiling is one enforced while the bytes arrive.

export type CappedRead =
  | { readonly ok: true; readonly bytes: Uint8Array<ArrayBuffer> }
  | { readonly ok: false; readonly reason: 'too_large' }

/**
 * Read a stream into a buffer, aborting past `limit`.
 *
 * THIS IS § 4.3's "enforced BEFORE the body is buffered" clause, and it is the one control that cannot
 * be implemented as a check on a completed value. `await request.formData()` buffers the ENTIRE body
 * first and then hands it over — so a 2GB upload is already resident before any code of ours could
 * measure it, and the size cap becomes a check performed after the damage. Counting as the chunks
 * arrive and cancelling the stream means an oversized upload costs `limit` bytes and a closed socket.
 *
 * CANCELS RATHER THAN BREAKS. Without the cancel the client keeps sending and the connection stays
 * open for the full upload we have already decided to refuse, so the request we rejected still costs
 * us its whole transfer.
 */
export async function readCapped(
  stream: ReadableStream<Uint8Array>,
  limit: number,
): Promise<CappedRead> {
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
        await reader.cancel()
        return { ok: false, reason: 'too_large' }
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  // Allocated over an explicit ArrayBuffer so the type is `Uint8Array<ArrayBuffer>` rather than the
  // default `ArrayBufferLike` (which admits SharedArrayBuffer and is not a valid BlobPart). Same
  // boundary problem `PutObjectInput.body` documents in adapters/storage/types.ts.
  const bytes = new Uint8Array(new ArrayBuffer(total))
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { ok: true, bytes }
}

/**
 * Slack over the payload ceiling to cover multipart boundaries and part headers.
 *
 * They are part of the body but not part of the file, so a request carrying exactly the maximum
 * permitted image would otherwise be refused for the envelope wrapped around it.
 */
export const MULTIPART_OVERHEAD_BYTES = 64 * 1024
