import { describe, expect, it, vi } from 'vitest'

import { INFO_IMAGE_ERROR_CODES, MAX_ARTICLE_IMAGE_BYTES } from '@/actions/info.schema'
import { MULTIPART_OVERHEAD_BYTES } from '@/lib/http/read-capped'
import { POST } from './route'

// MOCK THE RATE LIMITER TO KEEP THIS A DB-FREE UNIT TEST.
//
// WHY THIS MOCK EXISTS. These tests assert the Content-Length boundary arithmetic — the TURF-052 bug
// where a file at exactly the documented cap was refused. That is a size-check correctness issue, not
// a throttling issue. Rate limiting is now tested in its own integration suite, and mocking it here
// lets these tests stay in the fast unit suite where they belong.
//
// DEFAULT: ALLOW. The mock returns `{ allowed: true, retryAfter: null }` unless overridden, which is
// the honest behaviour for tests whose subject is not rate limiting.
vi.mock('@/lib/rate-limit/consume', () => ({
  consume: vi.fn().mockResolvedValue({ allowed: true, retryAfter: null }),
}))

// BINDER IMAGE UPLOAD CONTENT-LENGTH PRE-CHECK BOUNDARY TESTS (TURF-052).
//
// THE BUG THESE WOULD HAVE CAUGHT. The pre-check compared `Content-Length` (the whole multipart
// body) directly against the FILE cap, instead of against cap + overhead. Effect: an image at
// exactly the 12MB limit returned 413, and worse, those same bytes sent chunked were ACCEPTED
// because that path skips the header check and `readCapped` gets the arithmetic right. Identical
// bytes, different answer depending on a header. These tests assert the fixed arithmetic and
// verify AC3 (a photo at the documented cap succeeds).
//
// MIRRORS `api/photos/route.test.ts` BY DESIGN. Both endpoints share the constant and must share
// the behaviour, so the test structure is deliberately identical — and both test files import from
// the same shared constants, so the two cannot drift.

describe('binder image upload Content-Length pre-check', () => {
  /**
   * Construct a minimal multipart/form-data request with a given Content-Length.
   *
   * Body content does not matter — the pre-check runs on the header, so a Blob of the claimed size
   * is sufficient. No real image needed for a size check.
   */
  function requestWithContentLength(bytes: number): Request {
    const body = new Blob([new Uint8Array(bytes)])
    return new Request('http://localhost:3000/api/info-images', {
      method: 'POST',
      headers: {
        'content-type': 'multipart/form-data; boundary=----test',
        'content-length': bytes.toString(),
      },
      body,
    })
  }

  it('accepts a body at exactly the cap plus overhead', async () => {
    // THE CRITICAL ACCEPTANCE BOUNDARY. A body whose Content-Length is exactly
    // MAX_ARTICLE_IMAGE_BYTES + MULTIPART_OVERHEAD_BYTES describes a 12MB image inside a realistic
    // envelope, which is the documented limit. Refusing this is refusing a photo the app promises
    // to accept, and that is the case that was broken.
    //
    // Will fail downstream (no session, no valid multipart), but must NOT fail with 413 from the
    // Content-Length guard. If the pre-check arithmetic is wrong, this returns 413; if right, it
    // returns something else (400, 401, 403, whatever runs next).
    const atBoundary = MAX_ARTICLE_IMAGE_BYTES + MULTIPART_OVERHEAD_BYTES
    const response = await POST(requestWithContentLength(atBoundary))

    expect(response.status).not.toBe(413)

    // AND FOR THE EXPECTED REASON. `not.toBe(413)` alone passes on a 500 from a refactor that dies
    // before the pre-check runs, which would leave this green while the criterion was broken.
    expect((await response.json()).error?.code).not.toBe(INFO_IMAGE_ERROR_CODES.tooLarge)
  })

  it('accepts a file at exactly the documented cap inside a REAL multipart envelope (AC3)', async () => {
    // THE ACCEPTANCE CRITERION, and the hole the header-only cases above cannot see: a bodiless Blob
    // has a FILE length of zero, so it cannot detect a wrong relationship between body length and
    // file length — which is this entire bug class. Mirrors the identical test on `/api/photos`,
    // because TURF-052 AC4 requires the two endpoints to behave the same and they share the flaw.
    //
    // Refused downstream as not-an-image (and for want of a session), which is asserted. What must
    // never happen is a refusal for SIZE: a file at the documented cap has to clear every size gate.
    const boundary = '----turf052'
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="at-cap.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`
    const tail = `\r\n--${boundary}--\r\n`
    const body = new Blob([head, new Uint8Array(MAX_ARTICLE_IMAGE_BYTES), tail])

    expect(body.size).toBeGreaterThan(MAX_ARTICLE_IMAGE_BYTES)
    expect(body.size).toBeLessThanOrEqual(MAX_ARTICLE_IMAGE_BYTES + MULTIPART_OVERHEAD_BYTES)

    const response = await POST(
      new Request('http://localhost:3000/api/info-images', {
        method: 'POST',
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
          'content-length': body.size.toString(),
        },
        body,
      }),
    )

    expect(response.status).not.toBe(413)
    expect((await response.json()).error?.code).not.toBe(INFO_IMAGE_ERROR_CODES.tooLarge)
  })

  it('rejects a body one byte over the cap plus overhead', async () => {
    // THE REFUSAL BOUNDARY. One byte over must yield 413 with the size message.
    const overBoundary = MAX_ARTICLE_IMAGE_BYTES + MULTIPART_OVERHEAD_BYTES + 1
    const response = await POST(requestWithContentLength(overBoundary))

    expect(response.status).toBe(413)

    const body = await response.json()
    expect(body).toMatchObject({
      ok: false,
      error: {
        code: 'INFO_IMAGE_TOO_LARGE',
        message: expect.stringContaining('12MB'),
      },
    })
  })

  it('accepts a body with no Content-Length header', async () => {
    // A chunked request or one from a client that omits the header. The pre-check must not refuse
    // it — `readCapped` is the authoritative ceiling for this case. If the pre-check wrongly
    // rejects a missing header, this returns 413; if it correctly skips it, the request proceeds.
    const body = new Blob([new Uint8Array(1024)])
    const request = new Request('http://localhost:3000/api/info-images', {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data; boundary=----test' },
      // No content-length header
      body,
    })

    const response = await POST(request)
    expect(response.status).not.toBe(413)
  })

  it('the message states the cap so an author knows what to do', async () => {
    // A vague "too large" leads to confusion. The message must state the cap in actionable form.
    const overBoundary = MAX_ARTICLE_IMAGE_BYTES + MULTIPART_OVERHEAD_BYTES + 1
    const response = await POST(requestWithContentLength(overBoundary))
    const body = await response.json()

    expect(body.error.message).toMatch(/12\s*MB/i)
  })

  it('the message is derived from the constant, not hardcoded (TURF-052 AC1)', async () => {
    // THE BUG THIS GUARDS. Hardcoded "under 12MB" at three sites meant the documented cap could
    // differ from the enforced cap. AC1 requires "the documented cap and the enforced cap are the
    // same number", so changing MAX_ARTICLE_IMAGE_BYTES must change what callers are told.
    //
    // ASSERTS THE MESSAGE CONTAINS THE FIGURE COMPUTED FROM THE CONSTANT. If this hardcodes '12MB',
    // it passes with the constant at any value. Derive the expected figure, so raising the cap
    // without updating the message FAILS this test.
    const expectedMB = Math.round(MAX_ARTICLE_IMAGE_BYTES / (1024 * 1024))
    const overBoundary = MAX_ARTICLE_IMAGE_BYTES + MULTIPART_OVERHEAD_BYTES + 1
    const response = await POST(requestWithContentLength(overBoundary))
    const body = await response.json()

    expect(body.error.message).toContain(`${expectedMB}MB`)
  })
})
