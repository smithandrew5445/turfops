# TURF-073: an oversized upload returns 413 with NO error body on Vercel

Slice: 2 — photos / uploads
Status: open — found 2026-08-31 running the e2e suite against the live deployment.
Size: S. Behaviour is safe; the failure is the crew-facing message.

## What happens

`e2e/photos.spec.ts:430` "rejects an oversized upload with 413 and stores nothing":

| | Local (`next start`) | Vercel production |
|---|---|---|
| HTTP status | **413** ✅ | **413** ✅ |
| `body.error.code` | `PHOTO_TOO_LARGE` ✅ | **`undefined`** ❌ |
| Photo stored | no ✅ | no ✅ |

**The safety property holds in both.** The request is refused and nothing reaches the bucket or the
database. What is lost on Vercel is the JSON body, so the client receives a bare 413 with no
`code` and no message naming the 12MB limit.

## Why it differs

The route's own pre-check builds the error body, but on Vercel the platform's proxy aborts the request
at its body-size ceiling **before** the handler can respond — so the response is the platform's 413,
not ours. Locally Next logs "Request body exceeded 13MB for /api/photos. Only the first 13MB will be
available unless configured" and still lets the handler reply, which is why the assertion passes there.

Related to TURF-052, which set `experimental.proxyClientMaxBodySize` so the 12MB cap was reachable at
all. That fixed the cap; this is the layer above it.

## Why it matters

The failure is a CREW-FACING MESSAGE on the worst possible connection. A phone photo over a truck
hotspot is exactly when an upload gets refused, and the crew screen currently has nothing to render but
a status code. `field-scout`'s standing rule is that a refusal must say what to do next — here that is
"this photo is too big, the limit is 12MB", which the crew cannot act on if the body never arrives.

## The fix, in preference order

1. **Handle a bodyless 413 on the CLIENT.** The upload client already branches on `error.code`; it
   should treat `status === 413` with no parseable body as `PHOTO_TOO_LARGE` and render the same copy.
   This is the honest fix: the server genuinely cannot answer once the proxy has aborted, so the client
   has to know that a bare 413 means exactly one thing on this route.
2. **Check the request's `Content-Length` before sending.** The browser knows the file size, so the
   common case never leaves the device and the crew gets an instant, specific message. Belt and braces
   with (1), which still covers a chunked or mis-declared upload.
3. **Do NOT raise the proxy ceiling to make the assertion pass.** That trades a message for real cost
   and storage risk, and the cap exists for a reason (TURF-052, and the bucket's 120-day lock rule).

## The test

`photos.spec.ts:443` should assert the SAFETY property unconditionally (413, nothing stored) and assert
the body only where a body is architecturally possible. Written as-is it encodes a local-only guarantee
as a universal one, which is why it passed for days and failed the first time it met production.
