# TURF-057: a lying `Content-Length` (declaring 1000 for a 20MB body) yields 400, not 413

Slice: cross-cutting — error accuracy
Status: todo
Size: XS

## Why

When a request declares `Content-Length: 1000` but sends a 20MB body, both upload endpoints return **400
"That request could not be read"** instead of **413** with a size message. The stream is refused correctly
— no security hole, the oversized body is not buffered — but the reason given is wrong.

**This is unreachable by an honest client.** A legitimate upload sets `Content-Length` to the actual body
size or omits it for chunked transfer. A lying header comes from a hostile client or a broken
intermediary, and in both cases the request is already malformed.

The cause: the `Content-Length` pre-check at both endpoints passes (1000 < 12MB), so the request proceeds
to `readCapped`, which sees 20MB arrive and cancels the stream. The parser then receives an incomplete
body and returns "could not be read", which is true but not the most useful message.

## Options

**1. Accept the behaviour.** A lying `Content-Length` is already a protocol violation, and the request is
   refused. The cost of making the error message perfect for a hostile or broken client is probably not
   worth the code.

**2. Stream-cancel with a 413.** When `readCapped` cancels due to exceeding the limit, return 413
   instead of letting the parse error surface as 400. Requires threading the cancellation reason back
   through the multipart parser or catching the parse failure and inspecting the cause.

**3. Read past the declared length and compare.** Before buffering, read the first N bytes from the
   stream (where N = declared + 1), and if N bytes are available, refuse with 413. Adds a read pass and
   complicates the streaming guard.

## Recommendation

**Option 1, accept it.** A hostile client that lies about `Content-Length` to probe the server's handling
does not deserve a perfect error message, and a broken intermediary rewriting headers is so rare that
optimizing for it is not worth the complexity. The request is refused, no damage occurs, and the 400 is
not WRONG — the body could not be read, which is true.

If this ever surfaces in production logs with a legitimate explanation (a CDN or proxy mangling headers),
revisit. Until then, the return on fixing it is near zero.

## Acceptance criteria

- [ ] Acknowledged as "will not fix" with the rationale recorded, OR
- [ ] Changed to return 413 for stream cancellations due to size, with a test proving a lying
      `Content-Length` yields 413

## Notes

Found 2026-08-25 during TURF-052 verification, while testing boundary conditions with real and fabricated
headers. Classified as low severity because it is unreachable by an honest client and the actual failure
mode (refusal) is correct.

Related: TURF-052 (the streaming guard and the pre-check that lets this through).
