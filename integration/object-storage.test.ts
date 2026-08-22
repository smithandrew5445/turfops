import { describe, expect, it } from 'vitest'

import { createS3FileStore, s3ConfigFromEnv } from '@/adapters/storage/s3'

// DOES THE CONFIGURED BUCKET ACTUALLY WORK? (TURF-041)
//
// A real round-trip against whatever `S3_*` points at: write an object, sign a URL, fetch it over
// HTTP, compare the bytes, delete it. Nothing is mocked — that is the entire point.
//
// WHY THIS IS WORTH A TEST RATHER THAN A GLANCE AT THE CREDENTIALS: every failure mode here is
// SILENT in the running app. `/api/photos` falls back to a per-request in-memory store when
// `S3_ENDPOINT` is empty, and the property page drops photo URLs it cannot sign rather than 500ing.
// Both degradations are deliberate and both are correct — but they mean a wrong secret, a token
// scoped to the wrong bucket, or a typo'd endpoint all present identically as "photos never appear",
// discovered long after upload, against a liability record where a missing photo reads as lost
// evidence rather than as a misconfiguration.
//
// SKIPPED WHEN UNCONFIGURED rather than failed: storage-less is a supported state (see the S3_*
// comments in .env.example), and `npm run test:db` must stay runnable by someone who has not been
// given bucket credentials.
const configured = process.env.S3_ENDPOINT !== undefined && process.env.S3_ENDPOINT !== ''

describe.skipIf(!configured)('the configured object storage bucket', () => {
  it('accepts a write, signs a readable URL, returns the same bytes, and deletes', async () => {
    const store = createS3FileStore(s3ConfigFromEnv())
    // `_healthcheck/` prefix and a timestamped key: never collides with a real photo, and an
    // abandoned object from a killed run is obvious rather than mysterious.
    const key = `_healthcheck/turfops-${Date.now()}.txt`
    const expected = 'turfops object storage round-trip'

    const put = await store.put({
      key,
      body: new Uint8Array(Buffer.from(expected)),
      contentType: 'text/plain',
    })
    expect(put.ok, `put failed: ${JSON.stringify(put.ok ? null : put.error)}`).toBe(true)

    const signed = await store.getSignedUrl(key, 60)
    expect(signed.ok, `signing failed: ${JSON.stringify(signed.ok ? null : signed.error)}`).toBe(true)
    if (!signed.ok) return

    // THE STEP THAT MATTERS: a signature can be perfectly well-formed and still be rejected by the
    // service. Only a real fetch tells us, and this is the exact path a crew photo takes to a
    // browser — a presigned GET, not an SDK call.
    const response = await fetch(signed.data.url)
    expect(response.status, 'the signed URL did not resolve').toBe(200)
    expect(await response.text()).toBe(expected)

    const removed = await store.delete(key)
    expect(removed.ok, `delete failed: ${JSON.stringify(removed.ok ? null : removed.error)}`).toBe(true)
  })
})
