# TURF-069: which employees are on which crew

**Status:** todo — **scoped, deliberately not built.** Phase 2 only; see the ruling. **Blocked on one
question to the owner**, stated at the bottom, which decides whether this ships at all.
**Size:** S if the answer to that question is yes; do not build it if the answer is no.
**Depends on:** Nothing technically. The PII half is ruled on (`docs/security-baseline.md` § the
person-shaped boundary) and TURF-036's binding criterion is discharged
(`src/db/destructive/person-shaped.test.ts`).

## The ask

"How do we add which employees are on which crew?" Asked 2026-08-28. Today there is **no answer at
all**: `crews` has six columns (`id`, `name`, `is_active`, `sort_order`, `color_tone`, timestamps),
there is no `crew_members`/`employees`/`workers` table, and **there is no crew CRUD UI whatsoever** —
crews are created by the seed only, and `src/actions/` has no `crews.ts`. Headcount exists solely as
`visits.crew_size` and `visit_crew_assists.assisting_crew_size`, two smallints that count people and
name nobody.

Two independent reviews (`scope-warden` on the slice, `sentinel` on the PII) reached the same
conclusion from different directions, which is why this is a ticket rather than a branch.

## Ruling 1: nothing ships on the public demo, permanently

Not "blocked pending mitigation" — **out of scope for that deployment**. The full reasoning is in
`docs/security-baseline.md` § the person-shaped boundary. The short form: the reset controls retention,
not disclosure; the likeliest leak is the owner testing the feature with their real crew's real details
at 8pm on a deployment whose credentials are on an indexed page; and there is nothing to weigh against
it, because a personnel screen demonstrates nothing to a hiring manager that the existing role and
redaction work does not demonstrate better.

**Demo value: 0/5.** Stated plainly because it is unusual for a feature this obviously wanted.

## Ruling 2: it is a DAILY LOG, not a roster — and the ask may not need a person record at all

**`crew_members.crew_id → crews.id` is the wrong model**, and the schema already says so at
`src/db/schema/crews.ts:29`:

> **WHAT A CREW IS NOT: a roster.** Crew composition changes daily, so the number of people who showed
> up is a fact about the VISIT, not about this row.

A join table asserting "Luis is on Crew 1" is a useful truth in July and a false record in January,
when he is helping Crew 2 and a subcontractor is driving his truck. `docs/domain-rules.md:377`: *"On a
snow night the person holding the tablet is most often not an employee."*

**This is the same trap TURF-068 just walked out of.** Route order looked like a property attribute and
was actually a per-day decision; crew membership looks like a person attribute and is actually a per-day
fact. Recognising it twice in one week is the argument for not building the roster.

So the minimum is a **daily crew composition log** — `crew_id`, `date`, and names as text, with **no
FK to a person**, because a snow subcontractor has no row to point at and requiring one would guarantee
the field goes unfilled (TURF-038 makes this argument already).

That delivers most of what was asked — "who worked today", per-crew labour attribution, and the named
actor TURF-038 wants — for a fraction of the surface area, and it never becomes a personnel system.

## What this actually unlocks — honestly, very little today

- **Per-worker profitability** — Slice 6, office-only forever. Needs hours *per person*, which a
  names-only log does not provide. So this is a step toward it, not the unlock.
- **TURF-038's named actor** — genuinely helped. Per `sentinel`'s ruling, TURF-038 can now ship
  **first**, with first name / last name / employment type only, and does **not** have to sequence
  behind a profile model.
- **Individual certifications** — TURF-035's alerting plus a person to hang them on. Slice 5.
- **Coaching and subcontractor payment reconciliation** — real, sporadic, April work.

**Business value 2/5 now, 4/5 later.** It makes the owner's April reconciliation faster. It does not
make the app more impressive.

## What does not ship

Pay rates, home addresses, emergency contacts, dates of birth, licence numbers, SSN/tax ids — the field
line and the reasoning are in `docs/security-baseline.md`, and `person-shaped.test.ts` now **fails the
build** if any of them is added. Also cut: a person picker (this is a text field the office types once
a day), and any per-worker punch in/out (`src/db/schema/visits.ts:175` — "enterprise construction
ceremony this trade does not run").

**Cut forever:** crew members as user accounts. One shared login per crew is the design, most crew
members never log in, and `auth.ts`, `crews.ts` and TURF-038 all converge on it. No employee
self-service, no HR module.

## Traps

1. **Building a roster** — the wrong unit of time, per Ruling 2.
2. **Adding FKs to it.** `visits.completed_by → crew_members.id` fails the first time a subcontractor
   with no row completes a visit, and the schema then forces "every person must be a row", which
   `domain-rules.md:377` says is false.
3. **Gating it with a feature flag.** `src/lib/demo/demo-mode.ts` forbids it: a per-deployment branch
   "puts the untested path on the owner's own instance." Gate by SEED — same code both places, zero
   rows seeded on the demo, empty state renders. That needs a `PURGE_ALL` classification in
   `seeded-ids.ts`, which today deliberately refuses an empty seeded-id list because `not in ()`
   deletes the whole table.
4. **Deleting a departing employee.** Sever with `ended_at` and `on delete restrict`; keep the name,
   because it is the liability record.

## The blocking question, and it is the whole ticket

**Is the owner already writing down who is on which truck today — on paper, in a text file, anywhere?**

Both reviews landed on this independently, and it decides everything:

- **Yes** → this is digitising a sheet they already fill in. Cheap, wanted, ships as described.
- **No** → it is **250 net-new data-entry events a year** for a two-crew operation, and it will be
  abandoned by week three. The data then rots into something worse than nothing: a log that is right
  for three weeks and silently stale after, which is exactly the failure mode the app exists to fix.

**Do not build this until that is answered.** If the answer is no, the honest options are to wait for
geofenced auto-fill (unbuilt, TURF-020's territory) or to accept that `crew_size` is the right fidelity
for this business and close the ticket.

## Acceptance criteria

- [ ] The blocking question above is answered before any code is written
- [ ] Nothing person-shaped is reachable on the public demo — `person-shaped.test.ts` stays green, and
      the new table is registered in it with a reason
- [ ] One code path on both deployments; no `isDemoMode()` branch anywhere near it
- [ ] `PURGE_ALL` exists in `seeded-ids.ts` with its own coverage test before the table ships
- [ ] No FK from any visit/photo/equipment record to a person row
- [ ] Names are text; no home address, emergency contact, pay rate, DOB or licence number
- [ ] A departing person is severed (`ended_at`), never deleted, and history still resolves

## Notes

- Filed 2026-08-28 in response to a direct question, and scoped rather than built at the user's
  instruction.
- The PII review recorded at `docs/roadmap.md` as "forthcoming — PII half under review by `sentinel`"
  is now **closed**; that row should point here.
- `sentinel` recommends the § the person-shaped boundary ruling become an ADR, since the field ranking
  and the severance rule are decisions future agents will otherwise relitigate. Not done yet — the
  ruling is recorded in `security-baseline.md` and referenced from here.
