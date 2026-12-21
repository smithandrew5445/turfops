# TURF-063: Signed URL extraction helper

**Status:** done — 2026-12-21 (the last criterion waits on TURF-061)  
**Size:** S  
**Filed:** 2026-08-26  
**Depends on:** None  
**Related:** TURF-061 (post-deploy smoke check will use this)  

## Problem

Extracting signed URLs from HTML requires unescaping BOTH `&amp;` (HTML entity encoding) AND `&` (RSC payload JSON escaping). Naive extraction yields a URL with 1 query param instead of 6, which returns `400 InvalidArgument` — indistinguishable from a credential failure.

This trap was documented in `docs/session-handoff.md` trap #11, and **it caught the author after being warned about it.** A trap that recurs despite being documented is a fix that was never made. The fix is a helper function with the unescape logic and a validation check.

## What to do

Create `src/lib/testing/extract-signed-url.ts` (or similar name) with:

```typescript
/**
 * Extract and unescape a signed S3 URL from HTML/RSC payload.
 * 
 * Handles both HTML entity encoding (&amp;) and RSC JSON escaping (&).
 * Validates the result has 6 X-Amz-* query params before returning.
 * 
 * @throws if the URL has <6 X-Amz-* params (incomplete unescape or malformed URL)
 */
export function extractSignedUrl(html: string): string {
  // Implementation: unescape both layers, extract URL, validate param count
}
```

**Validation rule:** a valid signed URL has exactly 6 `X-Amz-*` query parameters (`X-Amz-Algorithm`, `X-Amz-Credential`, `X-Amz-Date`, `X-Amz-Expires`, `X-Amz-SignedHeaders`, `X-Amz-Signature`). If fewer than 6 are present, the unescape is incomplete or the URL is malformed. Throw a descriptive error naming the count found, so a 400 isn't mistaken for a credential issue.

## Where it's used

1. **TURF-061's post-deploy smoke check** (when filed) will use this to extract a signed URL from the deployed property page and assert `200 image/jpeg`.

2. **Any future manual or scripted verification** that fetches signed URLs from HTML will benefit from the helper and validation.

The helper itself does not perform the HTTP check — it only extracts and validates the URL structure. The caller fetches it.

## Acceptance criteria

- [x] `extractSignedUrl(html)` function exists and exported
- [x] Unescapes `&amp;` → `&`, then unescapes RSC's `&` encoding
- [x] Validates the result has 6 `X-Amz-*` query params; throws descriptively if not
- [x] Tested with a real signed URL embedded in HTML (e.g., copied from a property page source)
- [ ] Used in TURF-061's smoke check once that ticket is implemented

## Notes

- The double-unescape order matters: HTML entities first, then RSC payload escaping. If reversed, some `&` may be double-unescaped incorrectly.
- The validation is the feature: it catches incomplete unescape immediately, rather than diagnosing a 400 as an auth issue.
- This is NOT an upload helper or a storage abstraction — it's a test utility for extracting URLs from rendered pages.

## Resolution — 2026-12-21

`src/adapters/storage/extract-signed-url.ts`, not `src/lib/testing/`. `src/lib` is a leaf that imports
nothing from other layers (ADR-0001, enforced by lint), and the helper's test signs a real URL with
the adapter's own `createS3FileStore`. It belongs beside the signer whose output it parses.

- `extractSignedUrl(html, keyFragment?)` returns the first URL, or the first whose object key contains
  the fragment. `extractSignedUrls(html)` returns all of them, de-duplicated, because each one appears
  in both the DOM and the flight payload
- Unescapes `&amp;`, `&#38;`, `&#x26;`, then `\u0026` at both depths the RSC payload uses (`\u0026`
  and `\\u0026`), then `\/`
- Throws naming the count and the missing parameter names, e.g. "5 of 6 X-Amz-* parameters (missing
  X-Amz-Credential) … NOT a credential problem"
- The fixture URL comes from the app's signer with fake credentials, not hand-typed, so the test
  agrees with what `presignGet` actually writes. Signing is local, with no network call
- Confirmed red with the `\u0026` step removed

**Not handled:** a URL inside Next's `/_next/image?url=` is percent-encoded. That is a third layer,
and a smoke check that wants the optimiser path should request that path rather than extract from it
(the handoff's "test the path, not a layer").
