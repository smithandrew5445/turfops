import { describe, expect, it } from 'vitest'

import { rateLimitKeyForRequest } from './client-ip'

// A PURE UNIT TEST BY DESIGN. This is the one piece of the rate limiter that needs no database, so
// it belongs in the fast suite — the throttling behaviour itself is covered in
// `integration/upload-rate-limiting.test.ts` against real Postgres, because a counter is not
// testable against a mock (TURF-019, and the argument in vitest.integration.config.mts).

function requestWith(headers: Record<string, string>): Request {
  return new Request('http://localhost:3000/api/photos', { method: 'POST', headers })
}

describe('rateLimitKeyForRequest', () => {
  it('keys on the left-most forwarded address, not the whole chain', () => {
    // THE PROXY-CHAIN BUG THIS PREVENTS. A chain appends, so the right-most entry is our own
    // infrastructure. Keying on it — or on the raw header — would put every caller in the world
    // into one bucket, and the limiter would look like it worked while throttling everyone
    // together the first time two people uploaded at once.
    const key = rateLimitKeyForRequest(
      requestWith({ 'x-forwarded-for': '203.0.113.7, 70.41.3.18, 150.172.238.178' }),
      'photo-upload',
    )

    expect(key).toBe('photo-upload:203.0.113.7')
  })

  it('trims whitespace so one caller cannot occupy two buckets', () => {
    // `a, b` is the conventional spacing, so an untrimmed parse yields ' 203.0.113.7' for the same
    // client that sends '203.0.113.7' elsewhere — two keys, two windows, double the real limit.
    expect(rateLimitKeyForRequest(requestWith({ 'x-forwarded-for': '  203.0.113.7  ' }), 's')).toBe(
      's:203.0.113.7',
    )
  })

  it('scopes the key so the two upload routes cannot share a counter', () => {
    // Each endpoint has its own limit (20/min for photos, 10/min for binder images). An unscoped
    // key would make a crew's photo uploads consume the office's binder allowance and vice versa.
    const request = requestWith({ 'x-forwarded-for': '203.0.113.7' })

    expect(rateLimitKeyForRequest(request, 'photo-upload')).not.toBe(
      rateLimitKeyForRequest(request, 'info-image-upload'),
    )
  })

  it('falls back to a SHARED bucket when the header is absent, never a unique one', () => {
    // THE DELIBERATE CHOICE, asserted so it cannot be "fixed" into failing open. A per-request
    // unique fallback (a random id) would give every request a fresh counter, which is not a rate
    // limit at all — it is a limiter that permits everything while looking configured. Two
    // header-less requests must produce the SAME key so they share one window.
    const first = rateLimitKeyForRequest(requestWith({}), 'photo-upload')
    const second = rateLimitKeyForRequest(requestWith({}), 'photo-upload')

    expect(first).toBe(second)
    expect(first).toBe('photo-upload:unknown')
  })

  it('treats a present-but-empty header as absent', () => {
    // A proxy configured to set the header unconditionally sends '' when it has no address. Without
    // the falsy guard this yields the key 'photo-upload:' — a valid-looking identity derived from
    // no information, and a second shared bucket alongside ':unknown'.
    expect(rateLimitKeyForRequest(requestWith({ 'x-forwarded-for': '' }), 'photo-upload')).toBe(
      'photo-upload:unknown',
    )
  })
})
