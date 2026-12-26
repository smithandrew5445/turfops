# TURF-085: tapping a stop on the crew's route does not open it

Slice: 1 — Property record + visit tracking
Status: todo
Size: M

## Why

Every row in the crew's route links to `/today?stop=N`, and `/today` never reads `stop`, so any tap
reloads the current stop. A crew cannot read the next stop's gate code early, work out of order, or
follow a "Didn't save, open this stop" message to the stop it names.

## Acceptance criteria

- [ ] Tapping a stop shows that stop's address, notes and work
- [ ] It is obvious when the stop on screen is not the one in progress, with one tap back to it
- [ ] Complete and Skip can only act on the stop on screen
- [ ] A finished stop opens read-only
- [ ] It works offline: the service worker must serve the right stop, not the last cached `/today`
- [ ] An out-of-range or malformed `stop` shows the current stop

## Notes

Found 2026-12-26. `e2e/accessibility.spec.ts` visits `/today?stop=1` and has been scanning the current
stop. Open question for the owner: may a crew start a stop while another is still in progress?
