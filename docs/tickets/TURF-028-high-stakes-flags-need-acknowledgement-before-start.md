# TURF-028: a high-stakes flag is displayed, not acknowledged

Slice: 1 — Property record + visit tracking
Status: todo
Size: M

## Why

`field-scout` asked for two things during TURF-013 that are about the **flags**, not about the queue:

1. A high-stakes standing flag — `no_salt`, `animal_warning`, `access_code` — should be a **required
   acknowledgement before Start**, not a panel the crew may or may not have read.
2. If a stop's standing notes have not loaded, Start should be **unavailable with a stated reason**
   rather than optimistically allowed.

Today the flags render in `StandingNotesPanel` as the loudest block on the screen (a bright amber slab
on a near-black background) and Start is available regardless. That is display, not consent.

The cost of a missed `no_salt` is not a bad user experience: salt kills replanted beds, and it is a
liability claim. `access_code` missed means a wasted drive. `animal_warning` missed means an injury.

## Why this was NOT built as part of TURF-013

Deliberately deferred by `palette`, with reasons rather than for time:

- **It is a scope and domain question first.** Whether a crew must tap "I read this" before starting
  work — and which flags qualify, and what happens when they decline — is `scope-warden` and
  `green-thumb` territory. A modal gate in front of Start is exactly the kind of friction crews route
  around if it is wrong, and a crew who learns to dismiss an acknowledgement without reading it is
  worse than no acknowledgement, because it manufactures a false record of consent.
- **It probably wants to be recorded, which makes it a write.** "The crew acknowledged the no-salt
  flag at 04:12" is the sentence that has value in a claim, and that means a column, a queueable
  action, and an outbox chain — `bedrock` and `conduit`, not a component.
- **Half of the second requirement does not currently exist as a state.** `/today` is a Server
  Component: the standing notes and the Start button arrive in the *same* RSC payload, so there is no
  window in which the button is interactive and the notes have not loaded. It becomes a real
  requirement the moment either the notes are fetched separately or the shell is cached offline
  (TURF-027) — and it should be built then, against a state that exists, rather than guarded against
  speculatively now.

## Acceptance criteria

- [ ] `scope-warden` and `green-thumb` rule on which flags require acknowledgement, and on what a
      crew who cannot comply does instead (a `no_salt` walk on sheet ice is a real conflict, and
      "acknowledge and proceed" may be the wrong answer)
- [ ] Acknowledgement is **recorded** with a timestamp and an actor, not just enforced in the UI
- [ ] The write is queueable through the outbox — an acknowledgement that fails in a dead zone would
      block Start on exactly the 4am snow visit where the flags matter most
- [ ] The gate is a 48px+ target and readable in direct sun; it must not be a small "OK" link
- [ ] It cannot be satisfied by tapping through blind — whatever the design, dismissing it without
      the content being on screen must not count
- [ ] Revisit "Start unavailable with a stated reason" if and when standing notes can be absent while
      the button is live (TURF-027)

## Notes

Existing behaviour to preserve: the flags are already the loudest thing on the field screen, and
`e2e/screens.spec.ts` asserts that the `no_salt` flag surfaces on the property that carries it (Birch
Hollow Way in the seed, not Ridgeway). Do not weaken the display in the course of adding the gate —
acknowledgement is in addition to prominence, not a replacement for it.
