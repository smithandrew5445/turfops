# TURF-077: the odometer prompt covers the stop's controls on a phone

Slice: 4 — Manual trip + arrival logging (follow-up to TURF-060)
Status: done — 2026-12-21
Size: XS

## Why

On a phone, the end-of-day odometer prompt floated `fixed bottom-52` above the action bar. Expanded,
it is two large fields and a button, and it sat over whatever stop control scrolled beneath it — the
materials capture most often, and the stop card's "Navigate here" link at the top of the page — until
the crew dismissed it. A recordkeeping aid that hides the controls it sits beside trains the crew to
dismiss it unread, which defeats TURF-060's purpose. Found 2026-10-02; not ticketed until now.

## Acceptance criteria

- [x] On the crew stop screen, the prompt renders in the page flow at the end of the stop's controls,
      never over them
- [x] The empty-route branch renders it in flow as well (there is no action bar there to clear)
- [x] It still never blocks Complete; the existing "never blocks the crew" spec still passes
- [x] An e2e test samples five scroll positions on `field-mobile` and fails if any control outside the
      prompt intersects it. Verified red against the old `fixed` layout ("at scrollY=0 the odometer
      prompt overlaps: Navigate here") and green against the fix

## Notes

The original placement argued that the crew's attention is at the bottom of the screen, where
Complete is. Rendering the prompt as the last item above the action bar keeps it near Complete once
the crew scrolls down to finish the stop, without covering anything.
