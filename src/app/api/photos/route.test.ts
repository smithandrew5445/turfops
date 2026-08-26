import { describe, expect, it, vi } from 'vitest'

import { MAX_UPLOAD_BYTES } from '@/actions/photos.schema'
import { MULTIPART_OVERHEAD_BYTES } from '@/lib/http/read-capped'
import { POST } from './route'

// MOCK THE RATE LIMITER TO KEEP THIS A DB-FREE UNIT TEST.
//
// WHY THIS MOCK EXISTS. These tests assert the Content-Length boundary arithmetic — the TURF-052 bug
// where a file at exactly the documented cap was refused, and worse, those same bytes sent chunked
// were accepted. That is a size-check correctness issue, not a throttling issue. Rate limiting is now
// tested in its own integration suite (integration/rate-limit-consume.test.ts), and mocking it here
// lets these tests stay in the fast unit suite where they belong — they need no database to verify
// that 12MB + overhead passes and 12MB + overhead + 1 fails.
//
// DEFAULT: ALLOW. The mock returns `{ allowed: true, retryAfter: null }` for every call unless a
// test overrides it, which is the honest behaviour for tests whose subject is not rate limiting.
// A test that DOES care about the 429 path can override `mockReturnValueOnce` to inject a denial.
vi.mock('@/lib/rate-limit/consume', () => ({
  consume: vi.fn().mockResolvedValue({ allowed: true, retryAfter: null }),
}))

// PHOTO UPLOAD CONTENT-LENGTH PRE-CHECK BOUNDARY TESTS (TURF-052).
//
// THE BUG THESE WOULD HAVE CAUGHT. Both upload endpoints compared `Content-Length` (which measures
// the WHOLE multipart body) directly against the FILE cap, instead of against cap + overhead. The
// effect: a file at exactly the documented 12MB limit returned 413, and — worse — those same bytes
// sent chunked (no Content-Length header) were ACCEPTED, because that path skips the header check
// and `readCapped` gets the arithmetic right. Identical bytes, different answer depending on a
// header. AC3 requires a photo at the documented cap to succeed.
//
// WHY DIRECT HANDLER INVOCATION RATHER THAN A REAL SERVER. The route's auth and storage setup make
// a realistic end-to-end call complex, and what we are testing is the pre-check arithmetic and its
// interaction with the streaming guard — the earliest refusal path, before any dependencies run.
// A unit test on the handler with a constructed Request is honest and fast.
//
// NO REAL IMAGE NEEDED FOR A CONTENT-LENGTH CHECK. The pre-check runs on a HEADER, so a Blob of
// the right byte length is sufficient and avoids the synthetic-flat-colour trap the ticket warns
// about. The action-level tests already verify that real JPEGs work end-to-end; this is asserting
// the boundary arithmetic only.

describe('photo upload Content-Length pre-check', () => {
  /**
   * Construct a minimal multipart/form-data request with a given Content-Length.
   *
   * The body content does not matter for these tests — the pre-check runs on the header before any
   * parsing, so a realistic multipart envelope would add complexity for no stronger assertion. A
   * Blob of the claimed size is sufficient.
   */
  function requestWithContentLength(bytes: number): Request {
    const body = new Blob([new Uint8Array(bytes)])
    return new Request('http://localhost:3000/api/photos', {
      method: 'POST',
      headers: {
        'content-type': 'multipart/form-data; boundary=----test',
        'content-length': bytes.toString(),
      },
      body,
    })
  }

  it('accepts a body at exactly the cap plus overhead', async () => {
    // THE CRITICAL ACCEPTANCE BOUNDARY, and the case that was broken. A multipart body whose
    // Content-Length is exactly MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES must NOT be rejected by
    // the pre-check — it describes a 12MB file inside a realistic envelope, which is the documented
    // limit. Refusing this is refusing a photo the app promises to accept.
    //
    // This will still fail downstream (no valid multipart envelope, no auth session), but it must
    // NOT fail with a 413 from the Content-Length guard — that is the assertion. If the pre-check
    // arithmetic is wrong, this returns 413; if it is right, it returns something else (400, 401,
    // whatever runs next).
    const atBoundary = MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES
    const response = await POST(requestWithContentLength(atBoundary))

    expect(response.status).not.toBe(413)

    // AND IT MUST FAIL FOR THE *EXPECTED* DOWNSTREAM REASON. `not.toBe(413)` alone is a weak
    // assertion: it passes on 401, 415, or a 500 from a refactor that crashes before the pre-check
    // ever runs — leaving this green while AC3 is broken. Pinning the downstream failure means the
    // test proves the request reached the multipart parser and was refused for its envelope, which
    // is the only thing wrong with it here.
    expect(await response.json()).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    })
  })

  it('accepts a file at exactly the documented cap inside a REAL multipart envelope (AC3)', async () => {
    // THE ACCEPTANCE CRITERION ITSELF, and the hole the other tests in this file cannot see.
    //
    // Every other case here sends a bodiless Blob of a claimed length, which is honest for a HEADER
    // check but has a file length of zero — so it cannot detect a wrong relationship between the
    // body length and the FILE length, which is this whole bug class. A `redline` measurement pass
    // found exactly that: with a real envelope, a file at the documented cap was refused, and no
    // test in the suite could see it because no test built an envelope.
    //
    // So this builds a genuine multipart body around a payload of exactly MAX_UPLOAD_BYTES. Not a
    // real JPEG — it will be refused downstream as not-an-image, and that is fine and asserted. What
    // matters is that it is refused for its CONTENT and never for its SIZE: the size gates
    // (Content-Length pre-check, readCapped, and the `file.size` check after parsing) must all let a
    // file at the documented limit through. If MULTIPART_OVERHEAD_BYTES is ever reduced, or the form
    // grows enough fields to outgrow the envelope allowance, this fails — which is the point.
    const boundary = '----turf052'
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="at-cap.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`
    const tail = `\r\n--${boundary}--\r\n`
    const body = new Blob([head, new Uint8Array(MAX_UPLOAD_BYTES), tail])

    // The envelope is real, so Content-Length is the true whole-body length rather than a claim —
    // which is exactly the number the pre-check compares and previously got wrong.
    expect(body.size).toBeGreaterThan(MAX_UPLOAD_BYTES)
    expect(body.size).toBeLessThanOrEqual(MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES)

    const response = await POST(
      new Request('http://localhost:3000/api/photos', {
        method: 'POST',
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
          'content-length': body.size.toString(),
        },
        body,
      }),
    )

    expect(response.status).not.toBe(413)
    const payload = await response.json()
    expect(payload.error?.code).not.toBe('PHOTO_TOO_LARGE')
  })

  it('rejects a body one byte over the cap plus overhead', async () => {
    // THE REFUSAL BOUNDARY. One byte over must yield 413 with the size message, proving the guard
    // is active and set to the right threshold.
    const overBoundary = MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES + 1
    const response = await POST(requestWithContentLength(overBoundary))

    expect(response.status).toBe(413)

    const body = await response.json()
    expect(body).toMatchObject({
      ok: false,
      error: {
        code: 'PHOTO_TOO_LARGE',
        message: expect.stringContaining('12MB'),
      },
    })
  })

  it('accepts a body with no Content-Length header', async () => {
    // A CHUNKED REQUEST OR ONE FROM A CLIENT THAT OMITS THE HEADER. The pre-check must not refuse
    // it — the streaming guard in `readCapped` is the authoritative ceiling for this case. If the
    // pre-check wrongly rejects a missing header, this returns 413; if it correctly skips it, the
    // request proceeds to the next check (which will fail for other reasons, but not 413).
    const body = new Blob([new Uint8Array(1024)])
    const request = new Request('http://localhost:3000/api/photos', {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data; boundary=----test' },
      // No content-length header
      body,
    })

    const response = await POST(request)
    expect(response.status).not.toBe(413)
  })

  it('the message includes the megabyte figure so a field device knows what to do', async () => {
    // A VAGUE "too large" without a number leads to repeated attempts with the same photo. The
    // message must state the cap in a form a crew member can act on.
    const overBoundary = MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES + 1
    const response = await POST(requestWithContentLength(overBoundary))
    const body = await response.json()

    expect(body.error.message).toMatch(/12\s*MB/i)
  })

  it('the message is derived from the constant, not hardcoded (TURF-052 AC1)', async () => {
    // THE BUG THIS GUARDS. Hardcoded messages at four sites meant the documented cap could differ
    // from the enforced cap. AC1 requires "the documented cap and the enforced cap are the same
    // number", so changing MAX_UPLOAD_BYTES must change what callers are told.
    //
    // ASSERTS THE MESSAGE CONTAINS THE FIGURE COMPUTED FROM THE CONSTANT. If this hardcodes '12MB',
    // it passes with the constant at any value. Instead, derive the expected figure, so raising the
    // cap without updating the message FAILS this test.
    const expectedMB = Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))
    const overBoundary = MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES + 1
    const response = await POST(requestWithContentLength(overBoundary))
    const body = await response.json()

    expect(body.error.message).toContain(`${expectedMB}MB`)
  })
})
