# TURF-049: Slice 3 increment 3 — binder images, and video as a link

Slice: 3 — increment 3
Status: **partial** — NOT blocked. The increment-scale decision was made and the images shipped:
the 1280px binder profile, `MAX_ARTICLE_IMAGES = 4`, migration 0008 for dimensions, required
`altText`, two seeded rows, and the narrowed offline badge. **Outstanding:** video renders nowhere
on `/today` (it exists only in the office authoring form), and the ADR recording the video
rejection is unwritten. Status corrected 2026-08-27.
Size: M (office-only images) or L (offline images)

## Scope

**Images: build.** **Video iframe on the crew reader: reject** — render the existing
`video_provider`/`video_id` pair as a labelled external link on `/today`, and as a real embed in the
office only. One `switch`, no schema change.

### What the owner actually authors

In descending order of what gets written, for a 1–3 crew operation:

1. **A phone photo of the machine, taken in the shop, now.** "This is the lever, it goes here." Over
   80% of it. Dim, handheld, bay door blowing out the exposure, and it will not be re-shot.
2. **A photo of a page** — the trimmer-head diagram from the Stihl manual, the grease chart inside the
   deck cover. A photo *of* a diagram: small text, captured at an angle. The hardest case.
3. **A screenshot**, rarely, and almost only from the office desktop.
4. **A drawn diagram: no.** Nobody in this trade opens a diagramming tool. If a spatial relationship
   needs explaining they photograph the thing and point at it with a finger in the frame. So: **no
   annotation, no cropping, no rotation, no drawing.**

**Video is a YouTube link to a manufacturer or a repair channel, essentially always.** The tell is
already in the schema: `INFO_VIDEO_PROVIDERS` with no upload column. Increment 1 got this right.

### What a crew needs on a sunlit tablet

- **Full content width, in the reading flow. No thumbnail grid, no lightbox, no pinch-zoom.** An image
  a gloved crew must tap to open and tap to dismiss is two taps and a modal for content that should
  already be on the page. An image that must be zoomed to read is a failed image. `InfoBody` already
  takes `density` — the office copy can be smaller.
- **`alt_text` being `NOT NULL` is load-bearing beyond accessibility.** It is the sunlight fallback and
  the offline fallback both. "Grease point, left spindle, behind the pulley" is a usable instruction; a
  broken-image icon is lost content.
- **The torque-spec case is not an image problem and should stop being aimed at one.** If a number
  matters, the number goes in the *text*, in the step, in body type. A photo of a spec table is
  unreadable at any size a crew tablet will actually get. Worth one line of copy next to the authoring
  field, because the owner will try it otherwise.
- **A binder-specific byte ceiling: 1280px long edge, max 4 images per article, enforced in the
  action.** The existing pipeline is 2048px/q78 — correct for slip-and-fall evidence, oversized for an
  illustration. Six of those is ~3MB of separate requests. 1280px is ~150KB each, ~600KB an article, and
  still two to three times the crispness a tablet renders at content width.

### Why the video iframe is rejected

1. **It cannot work offline, at all, ever.** Everything else in the binder degrades to something
   usable; an iframe degrades to a grey rectangle. The crew tablet is the one place where "requires
   connection" disqualifies a *primary* content slot.
2. **It is an unbounded third-party script origin on a tablet holding addresses and gate codes.**
   `sw.js`'s whole posture is an allowlist that fails closed. Not a *budget* violation — ADR-0011 is
   scoped to paid services — but the offline rule and the security surface land on it independently.
3. **Battery and data** on a 4G tablet on a rural route. `youtube-nocookie` plus click-to-load fixes the
   tracking half and none of the rest.

The honest framing: nobody watches a 9-minute trimmer rebuild on a lawn. They watch it at the bench,
and the bench has wifi. **So the video ADR the roadmap promises is a short one whose conclusion is a
rejection** — which is a better ADR than one arguing an iframe onto a crew tablet.

## Deliberately rejected, with reasons

- **Video iframe on the crew reader** — degrades to nothing offline; unbounded third-party script on a
  device holding gate codes. A labelled link on `/today`, an embed in the office. Reversible in one
  `switch` because the columns store a provider and an opaque id.
- **Owner-hosted video upload** — a 90-second clip is ~200MB against a few-dollars-a-month budget, and
  `image-bytes.ts` already refuses video `ftyp` brands on purpose. Honor that refusal.
- **Lightbox / pinch-zoom / thumbnail grid** — see above; two taps and a modal, in gloves.
- **Annotation, cropping, rotation, drawing, and a caption separate from alt text** — collapsing caption
  and alt into one required field is right *here* precisely because the image is the content.
- **Drag-to-reorder** — `sort_order` follows the `[image:N]` reference in the body, which is where the
  author is already looking. Drag is rejected outright as a sole path for crew, and a number in the text
  is simply better on an office screen.
- **Customer-submitted images into the binder** — the binder is shop procedure. A customer upload is a
  *request* with a moderation lifecycle and belongs to `photos`. Do not let a `source` column pull the
  binder into that path.
- **A shared media library / reusing an image across articles** — `info_article_images` is
  `article_id`-owned with `cascade` on purpose. A library means orphan tracking and a "used in 3 places"
  UI for a corpus of maybe forty images.
- **Signed-URL delivery on the crew reader** — see TURF-048. The one technical rather than product
  rejection, and the reason this increment has a shape at all.

Not re-litigated: search, tags, hierarchy, revision history, comments, read receipts, scheduled
publishing, WYSIWYG, PDF attachments.

**Cut for now, with triggers:** unpinned-article images are network-only (revisit if the owner reports
opening an unpinned article in a dead zone — they won't, they pin what matters). No per-article byte
readout in the office (revisit if R2 storage crosses a dollar). No WebP/AVIF negotiation, JPEG only,
matching the existing pipeline (revisit never, at this volume).

**Demo value 4, business value 3, and they diverge on purpose.** A hiring manager scrolling a real shop
procedure with real photos at phone width is the most legible artifact in Slice 3, and the honest
offline badge beside it *is* the story. The business value is real but smaller — the owner has explained
the trimmer head verbally for years and will keep doing so for the crew who won't read.

## The fork — this needs a decision before any code

TURF-048 establishes that images must be served same-origin from a stable unsigned path. Given that,
two honest increments:

**(A) Offline images — L.** Worker gets a fourth cacheable category, gated by the same two conditions as
an article: viewer is crew, and the image's owning slug is on the announced pinned list. So the
announcement must carry image paths per pinned slug, `pruneUnpinned` must drop images when an article is
unpinned (a superseded lockout *diagram* is as retracted as its text), and the badge may not say
"Saved on this device" until the document **and** its announced images are present. Delivers the
flagship demo moment: a photo-led procedure fully readable with the radio off.

**(B) Office-only images — M, ~half a day.** Images render on `/today` too but are network-only, and the
badge copy narrows to **"Text saved on this device"**. Honest, keeps the invariant that matters, and
reversible into (A) later *provided the serving path is same-origin from the start*. Costs the flagship
demo moment for one increment.

**Recommendation: (B), then (A) as increment 4.** The badge staying truthful is the invariant; the
demo moment is worth having but not worth a two-day worker change bolted onto an increment whose product
scope was only just settled. (B) is also what keeps TURF-048's serving decision cheap.

**What must NOT happen is the third option, which is the one that happens by accident:** signed R2 URLs
in the article body, images that silently never cache, and a green badge. That ships a regression of
TURF-047 the same week it closed, and it gets found by a crew in a dead zone in front of a machine they
cannot identify.

## Acceptance criteria

- [ ] Images upload through the existing byte pipeline (sniff → EXIF → mandatory transcode → GPS
      re-assert) with a **binder profile**: 1280px long edge, max 4 per article, enforced in the action
- [ ] Images render full content width in the reading flow on the crew reader, `alt_text` required
- [ ] Video renders as a labelled external link on `/today` and may embed in the office only
- [ ] Whichever fork is chosen, **the badge's claim is true of what it claims** — including the
      partial case (document cached, two of three images missing), which is common and must not round up
- [ ] TURF-048's constraints hold: same-origin, unsigned, stable path; `isShellAsset` untouched
- [ ] An ADR records the video rejection

## Notes

Scoped 2026-08-24 by a combined scope/domain/field panel, before any code. Two independent
investigations — this one and `blueprint`'s survey — converged on the same latent defect from opposite
directions, which is why TURF-048 exists as its own ticket rather than a line item here.

Verified while reviewing: `INFO_VIDEO_PROVIDERS` exists with no upload column, and `isShellAsset` is an
extension regex with no viewer check (TURF-048 § the trap next door).

Related: TURF-048 (the serving constraint — read it first), TURF-047 (the badge), TURF-027 (the worker).
