import { isDemoMode } from '@/lib/demo/demo-mode'

// "YOUR CHANGES ARE REAL, AND THEY DO NOT LAST."
//
// The visitor-facing half of TURF-036. The reset makes visitor writes temporary; this is what makes
// that a stated choice rather than a surprise. Two audiences, one sentence:
//   - a hiring manager who books a visit and comes back tomorrow to find it gone learns that the
//     demo is maintained, not that the app lost their data;
//   - a visitor deciding whether to type something offensive into a crew note learns it will be
//     gone by morning, which removes most of the point.
//
// It also answers the ticket's "readable message explaining this is a demo" criterion in the shape
// this design needs. Write-denial would have put that message on a wall the visitor hits; because
// nothing is denied, the message belongs up front instead — before they invest effort, not after.
//
// THE MADE-UP NAMES LINE (TURF-069). The crew roster runs the same code here as on the owner's own
// deployment, so a real name typed here is readable by anyone with the published login until the reset.
//
// Server Component and it renders NOTHING when the flag is off, so the owner's own deployment pays
// no pixels and no bundle for it.
//
// NOT `role="alert"`. It is standing context, not an event: an alert would interrupt a screen reader
// on every navigation. A landmark region with a heading-free label is the right weight.
export function DemoBanner() {
  if (!isDemoMode()) return null

  return (
    <div
      // `aria-label` rather than a visible heading: the text below IS the whole content, and a
      // heading would add a level to every page's outline for one sentence.
      aria-label="Demo notice"
      role="region"
      className="border-b border-hairline bg-sunken px-4 py-2 text-center text-sm text-ink-muted"
    >
      <span className="font-semibold text-ink">Demo.</span> Everything here works — go ahead and book,
      cancel or edit. The data resets to the seeded demo every night, so your changes will not stick.
      Please use made-up names, not real people’s.
    </div>
  )
}
