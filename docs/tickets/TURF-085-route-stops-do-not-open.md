# TURF-085: tapping a stop on the crew's route does not open it

Slice: 1 — Property record + visit tracking
Status: review
Size: M

## Why

Every row in the crew's route links to `/today?stop=N`, and `/today` never reads `stop`, so any tap
reloads the current stop. A crew cannot read the next stop's gate code early, work out of order, or
follow a "Didn't save, open this stop" message to the stop it names.

## Acceptance criteria

- [x] Tapping a stop shows that stop's address, notes and work
- [x] It is obvious when the stop on screen is not the one in progress, with one tap back to it
- [x] Complete and Skip can only act on the stop on screen
- [x] A finished stop opens read-only
- [x] It works offline: the right stop opens, not whichever was cached
- [x] An out-of-range or malformed `stop` shows the current stop

## Notes

Found 2026-12-26. The page now carries every stop and the browser picks one from `?stop=<visit id>`, so
switching needs no request and the service worker is unchanged. It is a visit id, not a position, because
the office can reorder the route while a crew is reading a stop.

A crew may open, read or skip any stop, but not start one while another is running. This was proposed to
the owner, who asked for the fix without answering it directly, so confirm it at review. The rule is on
the screen only: a start queued offline must not be refused later, because that would lose the arrival time.
