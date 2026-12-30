# TURF-089: work a lead from first call to customer

Slice: 7 — Sales
Status: done
Size: L

## Why

People who ask about work have nowhere to live in the app until they are customers, so calls get
forgotten and nobody knows which advertising or referrals bring in work. This is the first step of the
sales work the stakeholder asked for on 2026-12-29, and every later step counts these rows.

## Acceptance criteria

- [x] A lead needs only a name, a phone or email, and how they heard about you
- [x] The list opens on who to call today, most overdue first, and shows leads with no date separately
- [x] One save records what was said, where the lead stands and when to call next
- [x] Winning a lead creates the customer and property together, once, or adds to an existing customer
- [x] Losing a lead needs a reason; a lost lead can be reopened and a won one cannot
- [x] Search covers closed leads and finds a phone number however it was typed
- [x] Crew accounts cannot read or change leads
- [x] The demo's leads are fictional and the nightly reset restores them
- [x] Owner has reviewed it, and it is live

## Notes

- Migration 0018. The nav links to `/leads`, which reads the new tables, so production needs the
  migration BEFORE the code (order in `notes/start-here.md`).
- **Real leads must not go into the public demo.** Its login is published.
- `source_detail` is free text until referrals (who sent them) and campaigns (which ad) exist.
