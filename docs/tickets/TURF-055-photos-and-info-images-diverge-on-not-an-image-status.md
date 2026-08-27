# TURF-055: `/api/photos` returns 400 while `/api/info-images` returns 422 for identical "not an image" error

Slice: cross-cutting — status consistency
Status: **done** — both upload routes map `PHOTO_NOT_AN_IMAGE` to 422 and
`src/app/api/upload-status-parity.test.ts` pins the mapping structurally. Status corrected
2026-08-27. Note the e2e spec was NOT updated when this shipped, so `photos.spec.ts` asserted 400
against a 422 for four days — fixed 2026-08-27.
Size: XS

## Why

`/api/photos` returns **400** for `PHOTO_NOT_AN_IMAGE` while `/api/info-images` returns **422** for the
identical code and message (`INFO_IMAGE_NOT_AN_IMAGE`, same text). This is literally TURF-052's AC4
("both endpoints behave identically"), but the divergence is pre-existing and outside that diff.

**422 is correct and photos should change.** The request is well-formed HTTP whose CONTENT fails a
semantic check — the image is not corrupt, the multipart envelope parsed successfully, and the file is
within the size cap; it is simply a PDF or text file where the endpoint expects an image. That is the
definition of 422 Unprocessable Content.

The comment at `src/app/api/info-images/route.ts:70-76` already argues this position for the same class
of bug, and `statusFor` in that file maps `PREPARE_IMAGE_ERROR_CODES.notAnImage` to 422. `/api/photos`
falls through to `default: 400`.

## What must happen first

**Verify no crew client branches on 400.** The divergence matters because `/api/photos` is the
**field-facing** endpoint — crew tablets call it dozens of times per shift. If the offline-sync code or
the photo uploader has a `status === 400` branch treating it as a retriable network error, changing it to
422 could break retry logic or error display.

Check:
1. `src/offline/` — the outbox and sync worker
2. Crew-facing photo upload components
3. Search for `400` in field code that touches photo upload

If nothing branches on 400 specifically (only on `!response.ok` or the error code), the change is safe.

## Acceptance criteria

- [ ] Crew-facing code confirmed NOT to branch on status 400 for photo uploads
- [ ] `/api/photos` returns **422** for `PHOTO_NOT_AN_IMAGE`, matching `/api/info-images`
- [ ] Error message unchanged (it is already correct)
- [ ] Existing tests updated to expect 422, and a non-vacuous boundary test asserts both endpoints return
      the same status for non-image files

## Notes

Found 2026-08-25 during TURF-052 verification. Kept separate because it is a client-visible status change
on the field-facing endpoint, so `field-scout` should confirm the crew client does not rely on the 400
status first.

Related: TURF-052 (the fix that exposed this), TURF-022 (photo pipeline), TURF-049 (binder images).
