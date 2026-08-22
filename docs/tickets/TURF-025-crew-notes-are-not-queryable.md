# TURF-025: crew notes and scope ticks are text, not data — so nothing can be reported on them

Slice: 1 — Property record + visit tracking
Status: todo
Size: M

## Why

`field-scout`'s rule for the field app is **presets over typing**, and it is not only about gloves:

> a typed note is unqueryable, so "how often do we flag irrigation problems" is answerable from
> presets and not from free text.

TURF-013 wired the preset buttons and the scope checklist to something real for the first time —
before it they were `useState` and evaporated on reload. But it wired them into the **`crewNote` text
column** on `completeVisit`, because that was the only landing place that existed.

So the presets are reportable in principle and unqueryable in practice. `crew_note` now contains
strings like:

```
Turf issue; Gate issue · Scope not done: Blow hardscape
```

Which is genuinely useful to a human reading the visit, and useless to `SELECT`. The whole
justification for presets over a keyboard is currently unmet.

## What this ticket is NOT

It is not "add an `addVisitNote` Server Action". The TODOs that TURF-013 removed pointed at exactly
that, and the action does not exist — `conduit` owns whether it should, and `bedrock` owns where the
rows go. This ticket asks for the capability, not the design.

Two things worth deciding rather than assuming:

1. **A note may not need its own write at all.** It currently travels attached to the completion,
   which has a real advantage: one queued entry per stop instead of one per tap, on a device whose
   battery has to last until dark. A separate action means a second outbox chain per visit.
2. **The scope checklist is a different question from the note presets.** A tick is a per-visit
   fact about a known list; a note preset is closer to a tag. They may not want the same table.

## Acceptance criteria

- [ ] A tapped note preset is stored as a **code**, not as a label inside a text column, so
      "how often did we flag irrigation problems in July" is a query
- [ ] Scope items ticked / not ticked are stored per visit as data
- [ ] `crew_note` remains for genuinely free-form text and is not overloaded to carry both
- [ ] The field UI does not regress: a tap is still durable before any network attempt, and the
      caption still tells the crew truthfully when the note reaches the office
- [ ] Whatever write path is chosen stays inside the outbox's queueable-action allow-list — a
      crew-facing write that cannot be queued is a write that fails in a dead zone

## Notes

The honest interim caption shipped with TURF-013 is
`"N notes saved on this device — they go to the office when you complete this stop."` If this ticket
changes when a note is sent, that copy has to change with it. It is deliberately specific so it
cannot quietly become wrong.

**Added 2026-08-22, from `green-thumb`'s TURF-028 ruling — access codes rotate, and the crew is who
finds out.** `domain-rules.md` § 6 lets crews ADD notes but not edit or delete them (deliberately —
it prevents accidental loss of a gate code). The consequence nobody costed: a rotated access code
leaves the stale one in place forever with the correct one appended below it, and the crew panel
shows **two codes with no way to tell which is live**. The office merge step § 6 describes is
currently a sentence, not a workflow, and a merge step with no queue does not happen. Two things
follow for this ticket, since it already owns the shape of note data:

- The office needs a real **queue of crew-added notes awaiting merge**, not an expectation that
  somebody re-reads property records.
- Flagged-note display must surface the **newest** flagged note of a given type most prominently.
  Chronological append order is exactly backwards for a code that rotates.

An untouched checklist is **no signal**, not a negative one — see `buildCrewNote` in
`src/components/field/visit-progress.ts`. Preserve that distinction in whatever replaces it:
"completed the visit and ticked nothing" must not become "did none of the work", which is what the
first implementation wrote to live Postgres before it was caught.
