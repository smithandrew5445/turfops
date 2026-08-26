import Image from 'next/image'

// ONE BINDER ARTICLE IMAGE, IN THE READING FLOW (TURF-049).
//
// Server Component — nothing here is interactive, deliberately. `field-scout` rejected the lightbox,
// the thumbnail grid and pinch-zoom outright: an image a gloved crew must tap to open and tap to
// dismiss is two taps and a modal for content that should already be on the page, and an image that
// must be zoomed to read is a failed image whose fix is better authoring rather than more pixels.
//
// SO THE IMAGE IS SIMPLY THERE, at full content width, between the steps it belongs to.
//
// WHY `next/image` AND NOT A BARE `<img>`. Not for the optimisation — ADR-0011 already lists
// platform-tied image optimisation as accepted unavailability, and these are pre-sized by our own
// transcoder at 1280px, so there is nothing left to optimise. It is for `width`/`height` becoming an
// intrinsic aspect ratio plus lazy loading, both of which we would otherwise hand-roll. On a standard
// Node runtime with no optimiser configured it serves our bytes through as-is, which is what we want.

export type ArticleImageProps = {
  /** The route path on our own origin. Never a signed URL — see TURF-048 and the route's own note. */
  src: string
  /** Required, and load-bearing beyond accessibility. See the note below. */
  altText: string
  width: number
  height: number
  /** `field` widens and loosens spacing for a tablet held at arm's length. */
  density: 'office' | 'field'
}

export function ArticleImage({ src, altText, width, height, density }: ArticleImageProps) {
  const isField = density === 'field'

  return (
    <figure className={isField ? 'my-5' : 'my-4'}>
      <Image
        src={src}
        // ALT TEXT IS THE SUNLIGHT FALLBACK AND THE OFFLINE FALLBACK, not just the screen-reader text.
        // Increment 3 ships with images network-only on the crew reader (TURF-049 option B), so a crew
        // in a dead zone gets exactly this string where the picture would be. "Grease point, left
        // spindle, behind the pulley" is a usable instruction; a broken-image icon is lost content.
        // That is why the column is NOT NULL with a not-blank check rather than optional.
        alt={altText}
        width={width}
        height={height}
        // FULL CONTENT WIDTH, intrinsic aspect ratio preserved. `h-auto` with `w-full` is what stops a
        // fixed height from squashing a diagram — a squashed diagram is a wrong diagram.
        className="h-auto w-full rounded-md border border-hairline bg-surface"
        // LAZY, EXCEPT IT IS NOT ABOVE THE FOLD ANYWAY. A procedure is text-primary; the first image
        // is usually below the first step, so deferring it lets the words arrive first. That ordering
        // is the point on a truck's connection: the crew can start reading before the pictures land.
        loading="lazy"
        // UNOPTIMIZED, AND WITHOUT IT THESE IMAGES DO NOT RENDER AT ALL.
        //
        // `next/image` rewrites the src to `/_next/image?url=...`, so the OPTIMIZER fetches our route
        // server-side — and it fetches it WITHOUT the viewer's session cookie. Our route requires a
        // session (correctly: an article image is customer-adjacent content behind `info:read`), so the
        // optimizer receives a 307 to /sign-in, cannot decode HTML as an image, and returns
        // `400 The requested resource isn't a valid image`. The browser then shows alt text.
        //
        // FOUND BY THE PAGEERROR FIXTURE (TURF-046), and worth recording how badly it was missed
        // otherwise: I verified `/today/info/img/<id>` directly, got 200 with real JPEG bytes, and
        // called the feature working — in production. But the page never requests that URL; it requests
        // the optimizer's. Testing the route instead of the path the browser actually takes is the
        // whole mistake, and the fixture caught it by failing on a console 400 that no assertion in the
        // suite was looking for.
        //
        // Costs nothing real: the comment above already argues there is nothing left to optimise, since
        // our own transcoder pre-sizes to 1280px at the binder profile. `width`/`height` still give the
        // intrinsic aspect ratio, and `loading="lazy"` still defers — the two reasons this is
        // `next/image` at all. What is dropped is a resize we do not want and a format negotiation
        // ADR-0011 already lists as accepted unavailability off-platform.
        unoptimized
        // `sizes` tells the browser this is a full-width image so it does not reserve for a 1280px
        // layout on a 390px phone. Without it Next warns and the layout reservation is wrong.
        sizes="100vw"
      />
      {/* NO SEPARATE CAPTION, and that is deliberate rather than unfinished. The schema has one text
          field — `alt_text` — because collapsing caption and alt into a single required field is right
          HERE, where the image IS the content. Two fields means an author fills one; and a caption that
          repeats the alt text is noise, while a caption that differs from it means the sighted and
          unsighted readers get different instructions. */}
    </figure>
  )
}
