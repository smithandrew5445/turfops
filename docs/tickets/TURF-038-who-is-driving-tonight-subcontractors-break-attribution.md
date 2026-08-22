# TURF-038: nobody knows who was driving — subcontractors break every crew-attribution assumption

Slice: Accepted, not yet scheduled — cross-cutting
Status: todo
Size: M

Raised unprompted by `green-thumb` on 2026-08-22 while ruling on TURF-028, where it was the reason
the acknowledgement gate's record could not be evidence (ADR-0016, threshold test part 4).

## Why

Every attribution assumption in the schema holds for mowing season and breaks during a snow event.

- Snow work is **solo**: one truck, one driver (`domain-rules.md` § 4).
- **Crew size doubles during a storm — you hire plow subcontractors** (§ 4). They are seasonal, they
  arrive mid-storm, and they leave at the end of the season.
- They share a tablet, or use their own phone, or have no account at all. **Most crew members never
  log in.**
- They are the **least trained** on property quirks — which is exactly backwards from what the app
  assumes when it shows a standing-notes panel and treats reading it as sufficient.

So a snow visit today records a *crew*, and what actually happened was a person the system has
never heard of, driving a truck, holding whoever's device. `canceled_by` (§ 1) and photo `uploader`
(§ 2) are FKs to a user; on a snow night they point at whatever account was signed in on the
hardware.

This is not a data-quality nicety. It is the precondition for a whole class of features:

- **Per-worker profitability and revenue per worker-hour** — the roadmap's core job-costing payoff,
  and office-only by policy. It cannot rank people it cannot name.
- **Any consent, acknowledgement or sign-off record.** ADR-0016 rejects these partly *because* the
  actor is a device; if the actor becomes a person, threshold test part 4 changes answer and some of
  those designs become possible.
- **Coaching and liability follow-up.** "Which driver piled snow on the septic field" is a question
  the owner will ask in April, and the answer is currently "crew 2's tablet".
- **Subcontractor payment reconciliation.** A per-push subcontractor is paid for stops; the stops
  are recorded against a crew.

## Acceptance criteria

- [ ] A visit can record **who was actually driving**, distinct from the assigned crew, and it works
      for a person who has no login — a subcontractor is not a user account, and requiring one would
      guarantee the field goes unfilled
- [ ] Capture happens **once per night, not once per stop.** A driver entering their name fifteen
      times before 6am will stop doing it by week two — the same abandonment failure ADR-0016
      documents. "Who is driving tonight" is a route-level or shift-level question
- [ ] Subcontractors are distinguishable from employees on the record — they are paid differently,
      trained differently, and carry different insurance exposure
- [ ] Until this ships, features that depend on knowing which *person* acted are designed as
      **device-level** attribution and say so, rather than silently implying a person
- [ ] `sentinel` rules on the PII question before any person-shaped record ships — this is the same
      review that is already holding employee / crew-member profiles in the roadmap's "Accepted, not
      yet scheduled" section, and the two should be settled together
- [ ] No per-worker figure derived from this is ever crew-visible (roadmap Slice 6, `CLAUDE.md`)

## Notes

Deliberately **not** an employee-profile ticket. The roadmap already carries "employee / crew-member
profiles and individual certifications" as forthcoming with its PII half under `sentinel` review.
This ticket is narrower and could ship first: it needs a name and a type on a night's driving, not a
personnel record. If `sentinel` requires the full profile model first, this ticket sequences behind
it — but the *question* it answers is a job-costing question, not an HR one.

Ordering note: this blocks nothing in Slice 1, and Slice 1's open liability gaps (TURF-022 shipped,
TURF-027 shipped, TURF-028's item (a)) come first. It is recorded now because ADR-0016 leaned on it
and an argument that leans on an untracked gap decays into "we should look at that sometime".
