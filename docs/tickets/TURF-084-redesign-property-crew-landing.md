# TURF-084: the property page, crew screen and landing page read in the order they are used

Slice: 1 — Property record + visit tracking (follows TURF-083)
Status: review
Size: M

## Why

The owner liked the board's new direction and asked for the rest to follow it, with intuitive as the
test. Each of these screens made its reader hunt: crew warnings sat below turf size, the crew was asked
to record a stop before being told what to do there, and the landing page explained itself for four
paragraphs before showing the way in.

## Acceptance criteria

- [x] Property page: customer and phone under the address, crew notes first, unfinished visits apart
      from history, a hold stated across the top
- [x] Crew screen: notes and work first, then one "Before you leave" section, shown only on an open stop
- [x] Crew button labels wrap inside their buttons; pace says "ahead" or "behind"
- [x] The field scheme is green rather than near-black and still passes the WCAG AA scan
- [x] Landing page: one sentence, two ways in, then the board's own timeline on sample stops
- [x] The timeline stacks on a phone, so hour labels and blocks do not collide
- [ ] Owner has reviewed it
