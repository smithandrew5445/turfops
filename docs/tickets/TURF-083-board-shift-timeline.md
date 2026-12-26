# TURF-083: the board shows the shift as a timeline

Slice: 1 — Property record + visit tracking (follows TURF-023, TURF-068)
Status: review
Size: M

## Why

The board was a stack of identical cards, so the owner had to read every row to learn how far along
each crew was, and the app looked like a template to anyone judging it as a portfolio piece.

## Acceptance criteria

- [x] One lane per crew on a shared clock, drawn from recorded arrival and departure times only
- [x] Stops not started sit in a queue in route order, with no estimated time (ADR-0009)
- [x] An open stop does not stretch the clock, however long it has been open
- [x] Every fact on the timeline is also text in the crew lists, which screen readers get instead
- [x] Crew colours are their own tokens and no longer share the status colours
- [x] The office navigation marks the current page
- [x] Reorder controls work by hover, keyboard and touch
- [ ] Owner has reviewed it

## Notes

The office accent is now green, and hi-vis stays on the field scheme, where sunlight earns it. The
property record, crew screen and landing page have not had their own redesign yet; they only pick up
the shared changes (office colours, sentence-case panel headings).
