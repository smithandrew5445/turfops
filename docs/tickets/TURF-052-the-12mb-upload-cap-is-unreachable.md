# TURF-052: the 12MB upload cap is unreachable — Next truncates at 10MB in middleware

Slice: cross-cutting — affects BOTH upload endpoints
Status: todo — **a real phone photo can fail on both upload paths today**
Size: S

## Why

`MAX_UPLOAD_BYTES` and `MAX_ARTICLE_IMAGE_BYTES` are both `12 * 1024 * 1024`, and
`photos.schema.ts` explains that number carefully:

> 12MB rather than § 4.3's "~10MB", by one deliberate notch: a modern phone's HDR photo at full
> resolution runs 6-9MB and a 48MP burst frame can exceed 10MB. A cap that rejects a photo the device
> actually produced would be discovered by a crew in a snowstorm, and the rejection would be
> indistinguishable to them from the app being broken.

**That reasoning is silently defeated.** Next.js truncates the request body at 10MB *in middleware*,
before the route handler runs. From the dev server log, verbatim:

```
Request body exceeded 10MB for /api/info-images. Only the first 10MB will be available
unless configured. See .../middlewareClientMaxBodySize for more details.
```

This project has a proxy (`src/proxy.ts`) that matches these routes, so the limit applies. The effect:

- A body over 10MB is **truncated**, not rejected. The route then receives a partial multipart envelope
  and fails to parse it, returning **400 "That request could not be read."**
- So a genuine 11MB phone photo produces a confusing parse error rather than either succeeding (which
  the 12MB cap intends) or a clean 413.
- Our own `readCapped` ceiling of 12MB + 64KB is **unreachable** — nothing can ever reach it, so the
  code that computes it is dead in the direction that matters.

## Measured

| Body | Result |
|---|---|
| 8.8MB real JPEG | **201**, stored at 1280px — works |
| 20MB | **400** "could not be read" (truncated at 10MB, parse fails) |

Both against `/api/info-images` on a local dev server with a real office session. The 20MB case *is*
refused, so this is not a security hole — it is a **wrong error and a broken promise about what a crew
may upload**.

## The fix, and the choice in it

`middlewareClientMaxBodySize` in `next.config.ts` raises the middleware limit. Two considerations:

1. **It is a GLOBAL setting**, like `serverActions.bodySizeLimit` — the same objection that made both
   upload paths route handlers rather than Server Actions. Raising it widens the middleware ceiling for
   every route, though unlike the Server Action limit it does not by itself let any route *accept* a
   large body; the per-route `readCapped` guards still bound what is buffered.
2. **Or lower our constants to 10MB** and accept that a 48MP burst frame is refused, with a message
   that says so clearly. Cheaper, honest, and it makes the guard's own arithmetic true — but it
   re-introduces the exact "rejected a photo the device produced" failure the 12MB choice was made to
   avoid, and a crew in a snowstorm is the worst place to discover it.

**Recommendation: raise the middleware limit to ~13MB and keep 12MB as the app's cap.** The per-route
streaming guards remain the real control, and the app's stated limit becomes the one actually enforced.
Whichever is chosen, the two numbers must agree — the current state is the only genuinely wrong one,
because the documented cap and the enforced cap differ and the difference surfaces as a parse error.

## Acceptance criteria

- [ ] The documented cap and the enforced cap are the same number
- [ ] A body over the cap returns **413 with a size message**, never a 400 parse error
- [ ] A photo at the documented limit **succeeds** end to end, verified with a real file rather than a
      synthetic one that compresses unrealistically well
- [ ] Both `/api/photos` and `/api/info-images` behave identically — they currently share the constant
      and the flaw

## Notes

Found 2026-08-25 while verifying the `readCapped` fix on `/api/info-images` (TURF-051). Worth recording
how: the 20MB test returned 400 instead of 413, I assumed my check ordering was wrong, fixed the
ordering, and it still returned 400 — the answer was in the dev server log the whole time. Reading the
log rather than re-reasoning is what found it, which is the third time this session that an artifact
beat a hypothesis.

The synthetic-fixture trap is worth flagging for whoever fixes this: a flat-colour or gradient JPEG
compresses to a few KB regardless of dimensions, so it cannot test a size cap. The 8.8MB fixture above
needed deterministic per-byte noise at 4200×3200 and quality 88.

Related: TURF-022 (the photo pipeline and the 12MB reasoning), TURF-049 (the binder upload),
TURF-051 (the cap work this was found during).
