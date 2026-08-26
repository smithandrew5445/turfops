# TURF-063: Signed URL extraction helper

**Status:** todo  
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

- [ ] `extractSignedUrl(html)` function exists and exported
- [ ] Unescapes `&amp;` → `&`, then unescapes RSC's `&` encoding
- [ ] Validates the result has 6 `X-Amz-*` query params; throws descriptively if not
- [ ] Tested with a real signed URL embedded in HTML (e.g., copied from a property page source)
- [ ] Used in TURF-061's smoke check once that ticket is implemented

## Notes

- The double-unescape order matters: HTML entities first, then RSC payload escaping. If reversed, some `&` may be double-unescaped incorrectly.
- The validation is the feature: it catches incomplete unescape immediately, rather than diagnosing a 400 as an auth issue.
- This is NOT an upload helper or a storage abstraction — it's a test utility for extracting URLs from rendered pages.
