# TURF-052: the 12MB upload cap is unreachable — Next truncates at 10MB in middleware

Slice: cross-cutting — affects BOTH upload endpoints
Status: **DONE 2026-08-25.** All acceptance criteria met, verified against a production build with real
noise JPEGs at and beyond every boundary. See § Verified.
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

**CORRECTION:** The ticket named `middlewareClientMaxBodySize`, which is **DEPRECATED in Next 16.3.1** —
verified at `node_modules/next/dist/server/config-shared.d.ts:1130-1137`. The correct key is
**`experimental.proxyClientMaxBodySize`** (type `SizeLimit`: `number | '13mb'`), and setting both throws.

`experimental.proxyClientMaxBodySize` in `next.config.ts` raises the middleware limit. Two considerations:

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

- [x] The documented cap and the enforced cap are the same number — **12MB, derived from the constant**
- [x] A body over the cap returns **413 with a size message**, never a 400 parse error — verified at
      13.5MB and 20MB, both with and without `Content-Length`
- [x] A photo at the documented limit **succeeds** end to end, verified with a real file rather than a
      synthetic one that compresses unrealistically well — **12,582,912 bytes (exactly 12MB) returns 201
      and stores a real transcoded row**
- [x] Both `/api/photos` and `/api/info-images` behave identically for size enforcement — both return 413
      at the same boundaries, **though AC4 still has a residual 400-vs-422 divergence for non-image files;
      see TURF-055**

## Verified 2026-08-25 — production build, real measurements

Tested against **`npm run build` + `start`**, not dev server, with real office session and real noise
JPEGs — not synthetic flat-colour images, per § Notes below.

| File size | Result | Notes |
|---|---|---|
| Exactly 12,582,912 B (documented cap) | **201, stored** | Was 413 before fix |
| 12,582,812 B (cap−100), 20KB filename | **201, stored** | Was 413 due to envelope bug |
| 12,648,448 B (cap + overhead) | **201** | Boundary |
| 12,648,449 B (one byte over) | **413** with size message | Correct refusal |
| 13.5MB | **413** with size message | Both with and without `Content-Length` |
| 20MB | **413** with size message | Both with and without `Content-Length` |
| 8.8MB and 11.8MB real JPEGs | **201, stored** | Transcoded and stored correctly |

**The header-vs-chunked divergence is gone.** Before the fix, a body at the cap returned 413 when sent
with `Content-Length` and 201 when sent chunked — identical bytes, different answer. Now both paths
return identical answers at every boundary on both endpoints.

**Truncation still happens, contrary to the ticket's original wording** — see the correction below. A
13.5MB or 20MB body is still truncated at 13MB, and the server log still says `Request body exceeded
13MB`, confirmed for the 13.5MB and 20MB fixtures only. The fix does not prevent truncation; it
guarantees the truncation point sits ABOVE the ceiling the routes enforce, so `readCapped` cancels with a
clean 413 before a partial envelope reaches the parser. The invariant is the ORDERING of the two numbers.

### What shipped

1. **`next.config.ts`: `experimental.proxyClientMaxBodySize: 13 * 1024 * 1024`.** See the correction at
   § The fix for the deprecated-key trap.
2. **A bug I introduced while fixing this, and a pre-existing one, both fixed.** Both endpoints'
   `Content-Length` pre-checks compared the whole-body length against the FILE cap instead of
   `cap + MULTIPART_OVERHEAD_BYTES`. `/api/photos` already had this bug; I copied it to `/api/info-images`
   for AC4 parity and thereby propagated it. Measured effect: a file of exactly 12,582,912 bytes — the
   documented limit, i.e. acceptance criterion 3 — returned 413, and so did one 100 bytes under the cap
   once the filename was long enough. Worse, the same bytes sent chunked were ACCEPTED. Now both compare
   against cap + overhead.
3. **The refusal message is derived from the constant** — `ARTICLE_IMAGE_TOO_LARGE_MESSAGE` in
   `src/actions/info.schema.ts`, replacing the string hardcoded as "under 12MB" at four sites. AC1
   requires the documented and enforced caps to be the same number; a number written in prose is checked
   by nothing.
4. **17 new tests, where previously NOTHING failed if this feature broke.** Before this, grepping tests
   for `proxyClientMaxBodySize`, `MULTIPART_OVERHEAD_BYTES`, and the message constant returned zero hits:
   the existing assertions passed with the config key deleted, with the pre-check removed, and with the
   off-by-envelope bug present. Added `src/config/upload-config.test.ts` (asserts the config value
   strictly exceeds BOTH caps plus overhead, derived from the constants so raising a cap without raising
   the config fails — plus a meta-test defeating a vacuous pass via the `onVercel` conditional), and
   boundary tests on both routes calling the real exported `POST`, including a test that builds a **real
   multipart envelope** around an at-cap payload. I verified by breaking the production code and watching
   each fail, then restoring.

### Corrections worth recording

**The ticket's § Why claimed `readCapped`'s ceiling "is unreachable — nothing can ever reach it, so the
code that computes it is dead."** Overstated even before the fix: a chunked body with no `Content-Length`
always reached it. The actual problem was that a body OVER the cap was truncated before reaching it, which
is structurally the opposite of "unreachable".

**Its measured table implied oversized bodies failed *because of* truncation.** Truncation still happens —
now at 13MB instead of 10MB, measured. The fix does not prevent truncation; it orders the two numbers so
the route refuses before truncation can corrupt the envelope.

**My first draft of the `next.config.ts` comment claimed truncation never occurs.** That was wrong.
Corrected in the shipped code.

### Residual divergences — filed as new tickets

- **TURF-055:** `/api/photos` returns 400 for `PHOTO_NOT_AN_IMAGE` while `/api/info-images` returns 422
  for the identical code and message. Pre-existing, outside this diff, but it is literally AC4's text.
  422 is correct and photos should change, but it is a client-visible status change on the field-facing
  endpoint, so `field-scout` should confirm no crew client branches on 400 first.
- **TURF-056:** The 64KB envelope allowance is a fixed constant under a growing form. Measured: an at-cap
  file inside a >64KB envelope is still refused 413 saying "the limit is 12MB" when the file IS 12MB —
  both statements true, request refused. Reached with a contrived 100KB filename, but the realistic path
  is added form fields: `/api/photos` already takes `visitId`, `caption` (up to 500 chars), `takenAt`,
  `idempotencyKey`, and today's envelope is only ~350-460 B. Nothing asserts the relationship. Low
  severity, real trajectory.
- **TURF-057:** A lying `Content-Length` (declaring 1000 for a 20MB body) still yields 400, not 413. The
  stream is refused correctly — no security hole — but the reason given is wrong. Unreachable by an honest
  client. Low.

### Trap worth noting

**Local measurement against a real server leaves rows in the demo DB, and `e2e/photos.spec.ts:221`
asserts exactly 14 seeded photos.** Two measurement passes left 21 extra rows and that spec failed with
`Expected length: 14, Received length: 35` — which looks exactly like a code regression and is not.
`npm run db:reset-demo` purges non-seeded rows and fixed it (it reported "35 non-seeded row(s) removed").
Note also that R2 objects are NOT deleted by a raw purge, so measurement runs orphan objects in the demo
bucket — worth knowing given the 30-day lifecycle rule from TURF-051.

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
