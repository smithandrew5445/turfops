# TURF-070: a quantity typed with no product is invisible to the no-salt report

Slice: 1 — Property record + visit tracking
Status: open — found by `redline` reviewing TURF-028 (d) on 2026-08-30, before (d) shipped.
Size: S (one column, one write, one query predicate) — but see "why it is not urgent".

## The defect

`composeMaterials` deliberately accepts a quantity with **no preset**, and says so in writing:
"QUANTITY WITHOUT A PRODUCT IS STILL RECORDED. A crew who types '2 bags' and taps Complete without
touching a preset has told us something true, and refusing it to keep the format tidy is how a field
stops being used." That is the right call and it is not what this ticket wants changed.

The consequence is that a crew at a no-salt property who types `350 lb bulk salt` into the quantity
box and never taps a product:

1. **Sees no warning and no reason field.** `conflictsWithNoSalt` answers from the PRESET, and the
   preset is null. Correct by its own reasoning — it refuses to keyword-match, because "no salt used,
   sanded only" contains the word "salt" and means the opposite — but the effect is that the crew is
   never told.
2. **Is invisible to the office worklist.** `getNoSaltExceptions` matches `like 'Bulk salt%'` against
   the product slot. `350 lb bulk salt` has no such prefix, so the row never appears.

So the single most plausible way a hurried crew records salt is invisible to **both halves** of
TURF-028 (d). Documented honestly in `src/db/queries/no-salt-exceptions.ts` rather than left for
someone to discover.

## Why the obvious fix is wrong

**Flagging every unrecognised materials string** was the first idea and it fails on real seeded data:
the Jan 14 row on that very property reads `Sand on the front walk only — NO SALT property.` —
compliant, office-worded, matching no preset label. Flagging it would put a permanently unclearable
false positive on the worklist, and one of those is enough to teach the office the whole screen is
noise. That is the failure the query module exists to avoid, so the cure would be worse.

## The fix

**Store the preset id alongside the text** — `visits.materials_preset_id`, nullable, written by the
field UI when a preset was tapped. Then:

- the office report matches on a **closed vocabulary** instead of a string prefix, so it is exact;
- a row with a null preset id is honestly "unstructured", which is a *different* state from "no
  melting product" and can be surfaced as such without pretending to know what it was;
- the free text keeps carrying the quantity, which is the half nobody should structure (ADR-0014).

This is the same argument TURF-029 already makes for its own reasons. **Do them together.**

## Why it is not urgent

The report misses nothing in the current seed — every free-form materials row belongs to a property
that is not `is_no_salt`. The gap is reachable only by a crew typing a product name into the quantity
box on the one no-salt property, and the reason field they skipped was never enforced anyway. The
office worklist still catches every preset-tapped application, which is what the shipped UI produces
on the compliant path.

## Also worth doing at the same time

A **second nudge in the quantity field's placeholder** on a no-salt property — "amount only, tap the
product above" — which costs nothing and closes most of the human half without another column. Not
enough on its own, which is why it is a note here rather than the fix.
