# TURF-002: Standing crew notes per property

Slice: 1 — Property record + visit tracking
Status: **done** — columns, flags, the read path, AND office editing. The inline editor on the property record (`property-crew-notes-editor.tsx`) is the fast path for the one-line 4pm edit; the full form writes the same column so "change the address and the notes" is one save. Newlines are preserved verbatim in both directions — the criterion a form can silently break, since a note that arrives collapsed looks like the operator typed a paragraph rather than a bug.
Size: S

## Why
Gate codes, dog warnings, and "don't blow clippings toward the pool" currently live on paper in the truck. Digitizing this eliminates the info-loss when paper gets soaked or a crew member is out.

## Acceptance criteria
- [ ] `crew_notes` text column on `properties` table
- [ ] Notes support multi-line text (newlines preserved)
- [ ] Notes display prominently in field view (see wireframes/field.html)
- [ ] Notes shown on every visit to that property
- [ ] Office users can edit notes; crew can only read

## Notes
Wireframe shows this in an amber-bordered box labeled "Standing notes — read every visit". The field screen emphasizes it more than the office screen does.
