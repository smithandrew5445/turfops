# TURF-050: `photos` carries no width or height

Slice: cross-cutting — deferred deliberately, with the trigger written down
Status: **not doing it yet.** Filed so the decision is explicit rather than forgotten.
Size: S now, M once there are many rows

## Why it looks urgent and is not

TURF-049 added `width` and `height` to `info_article_images` because without them the renderer cannot
reserve space and every image pops the article text down as it loads — mis-taps on a screen whose brief
is gloves and sunlight. `photos` has the same missing columns, so folding it in looked obvious.

**It is not the same situation, because nothing renders a photo at its intrinsic size.** Both photo
renderers are fixed-size square thumbnails:

| Renderer | Size |
|---|---|
| `src/components/office/activity-thread.tsx` | `width={56} height={56}` |
| `src/components/field/last-visit-card.tsx` | `width={80} height={80}`, `size-20 object-cover` |

Both already pass explicit dimensions and `object-cover`, so the space is reserved before the bytes
arrive. **There is no layout shift to fix.**

And the full-resolution view is not ours to lay out. Both thumbnails are wrapped in a plain
`<a href={photo.url}>` — deliberately, and both files say so in comments: "a link, not a lightbox: the
office user wants the full-resolution liability image". The browser's own image viewer sizes that, so
no dimensions are needed there either.

## Why doing it anyway would be worse than waiting

`photos` has **14 rows** (the seeded set), unlike `info_article_images` which had zero. So `NOT NULL`
would need a real backfill, and the only honest backfill is fetching all 14 objects from R2 and decoding
each one to read its size. That is a migration that performs network I/O against a paid service to
populate columns that nothing reads.

The alternatives are both worse:

- **Nullable columns** — permanently nullable, so every future consumer needs a fallback path anyway,
  which is most of the cost of not having them.
- **`NOT NULL DEFAULT 1`** like migration 0008 — but there the default was dropped immediately because
  every real row gets true values from the transcoder at insert time. Here 14 rows would keep the lie
  permanently, and `1×1` is a plausible-looking value that a renderer would happily use to compute an
  aspect ratio.

## The trigger

Do this the moment either becomes true:

1. **A lightbox or in-app full-size photo view is built.** That is the renderer that needs intrinsic
   dimensions, and it is also the point at which `field-scout`'s rejection of lightboxes on crew
   screens (TURF-049) would have to be revisited for the office.
2. **A responsive photo layout replaces the fixed thumbnails** — a grid that sizes by aspect ratio
   rather than cropping to a square.

At that point the backfill is still 14 objects, or however many exist then, and the right shape is
probably a one-off script rather than a migration — the same split `scripts/backup.ts` uses, so a
network-touching operation is a command someone runs and watches rather than a step inside a schema
change.

**Write the upload path first.** `prepareImageForStorage` already returns `width` and `height` on every
success (the transcoder cannot decode without knowing them), so new rows can start carrying real values
before any backfill, which shrinks the backfill to the rows that predate the change.

## Notes

Filed 2026-08-24. I offered to fold this into TURF-049 on the assumption that photos had the same
layout-shift problem, then found both renderers already pass fixed dimensions. The offer was wrong and
this is the correction — the work is real but it is not needed yet, and doing it now would mean network
I/O in a migration to fill columns no code reads.

Related: TURF-049 (where the same columns were added, and needed), TURF-022 (the upload pipeline).
