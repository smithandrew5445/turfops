# TURF-005: Photo uploads with metadata

Slice: 1 — Property record + visit tracking
Status: partial — table, metadata and the presigned READ path ship; no upload pipeline (TURF-022)
Size: M

## Why
Photos document completed work, flag issues for the office, and provide liability records for snow events. Uploader and source metadata now keep the customer-facing portal (future) separable without a schema change later.

## Acceptance criteria
- [ ] `photos` table with visit_id FK, uploader_id (user FK), source enum (`crew` | `customer`), uploaded_at, storage_key
- [ ] S3-compatible upload to R2 (or other S3-compatible per adapter interface)
- [ ] Resize and compress on upload: 4MB phone photo → target ~300KB
- [ ] Server-generated filenames only (no client-supplied names for security)
- [ ] File content-type validation (not just extension check)
- [ ] Photos display in visit activity feed (wireframes/property.html shows thumbnails)
- [ ] Customer source is for future portal; crew is the only writer in Slice 1

## Notes
Photo adapter interface must be swappable (portability budget rule 5, CLAUDE.md). Future customer uploads are untrusted and need moderation; crew uploads are trusted service records. One column (`source`) keeps these separable.
