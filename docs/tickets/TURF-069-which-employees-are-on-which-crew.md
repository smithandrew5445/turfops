# TURF-069: which employees are on which crew — and who drove which truck on a snow night

**Status:** built, not shipped (2026-12-22, branch `turf-069-crew-membership`) — **UNBLOCKED 2026-08-31.** The blocking question is answered; the design changed as a
result. Phase 2 only (nothing person-shaped reaches the public demo, permanently).
**Size:** L. Two halves that must not be collapsed into one — see Ruling 3.
**Depends on:** `PURGE_ALL` in `seeded-ids.ts` (does not exist yet — see Traps). The PII half is ruled
on (`docs/security-baseline.md` § the person-shaped boundary) and TURF-036's binding criterion is
discharged (`src/db/destructive/person-shaped.test.ts`).

## The ask, and the answer that unblocked it

"How do we add which employees are on which crew?" — asked 2026-08-28.

**The blocking question was: is the owner already writing this down anywhere?** Answered 2026-08-31:

> The owner knows who takes which truck each day, however, they also don't switch trucks often, so if
> it only needs updating when a truck is switched, that may be a lot fewer entries — and at least
> having the option to note in the platform who was on which truck seems like a beneficial thing.

Three things in that answer, all load-bearing:

1. **He knows it, but it is not written down** — it lives in his head. So this is not digitising an
   existing sheet, which is what the original ticket made the yes/no hinge on.
2. **"Only updating when a truck is switched"** — a STANDING record with exceptions, not a daily log.
   This dissolves the 250-entries-a-year objection that blocked the ticket.
3. **"The OPTION to note"** — optional, not required. That word decides the whole design; see Ruling 2.

## Ruling 1: the standing model is right for mowing and WRONG for snow

`green-thumb` split the premise, and the split is the design:

**Mowing season (May–October) — the owner is correct.** Composition changes on the order of months:
2–3 hires a year, 1–3 departures, maybe one permanent reassignment. **~5–10 standing updates a year**
for a two-crew operation. A standing record genuinely works here.

**Snow — it breaks completely.** Crew size DOUBLES during a storm, plow subcontractors are hired
per-event and may work 3–5 events all winter, and `docs/domain-rules.md:377` already says it: *"On a
snow night the person holding the tablet is most often not an employee."* Composition differs on
EVERY snow night — **100+ today-only changes a year**, concentrated in winter.

**This is why the owner said TRUCK and the original ticket said CREW.** In mowing season truck = crew
and the distinction is invisible. In snow, trucks move between crews and a subcontractor drives a truck
that is not "theirs" — and the question actually asked over the radio is *"who was driving Truck 3 last
night?"*, which is a per-event fact about a truck, not a standing fact about a crew.

## Ruling 2: OPTIONAL is what makes this safe, and it is not a softening

`green-thumb`'s sharpest objection, and it is correct: **a stale standing record fails INVISIBLY.** A
stale gate code fails loudly — the crew cannot get in. A record saying "Luis is on Truck 1" when Luis
quit in March looks authoritative and silently corrupts everything derived from it. The predicted decay:
the owner records the first hire, forgets the first departure, and by July it is 60% accurate and 100%
trusted.

The answer is not diligence. It is that **the owner asked for an OPTION, and an optional field that is
empty is HONESTLY empty.** Nobody trusts a blank. This is the same ruling as the materials capture
(TURF-028) and the no-salt reason (TURF-028 (d)): never required, never gates, filled when it matters.

**So staleness must be VISIBLE, which is the requirement that makes "both halves" better than a daily
log rather than the same thing with extra steps:**

- The standing roster renders **"as of"** its most recent change date, always. "Crew A — Luis, Marcus
  (unchanged since Mar 15)" in August is self-evidently a claim about March, not about today.
- Past a threshold (**one season, ~120 days**) the screen says so plainly rather than going quiet:
  *"Nothing has changed here since March. Still right?"* One line, no badge, no count.
- The per-event snow capture **never** reads from the standing roster as a default. Pre-filling a snow
  night with the mowing roster is precisely how a stale record launders itself into a liability record.

## Ruling 3: two halves, and they must not be collapsed

`green-thumb` warned that building both is "the daily log with extra steps." That is the failure mode to
design against, and the defence is that the halves answer different questions at different cadences and
**neither defaults from the other**:

### Half A — standing crew membership (mowing season's shape)

One table, mirroring `crew_equipment_assignments` (`src/db/schema/equipment.ts:402`) because **that
pattern already exists in this codebase and already behaves exactly as the owner described.** Verified
against the live database 2026-08-31: Crew A has had Truck 1 open-ended since April 6 — one row — and
the 36" walk-behind was released May 31 when the 52" Toro replaced it. Seasonal, a handful of rows a
year, one row per change.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | PK |
| `crew_id` | uuid | FK `crews.id`, `on delete restrict` — history outlives the label |
| `crew` | text | Denormalised, pinned by composite FK, same as the equipment table |
| `first_name`, `last_name` | text | NOT NULL. **Text, never a `people` table** — see Traps |
| `employment_type` | text | `'employee' \| 'seasonal' \| 'subcontractor'`, CHECK-constrained |
| `assigned_on` | date | NOT NULL |
| `released_on` | date | Nullable. Null = current. `>= assigned_on` |
| `assigned_by_user_id` | uuid | Nullable, `on delete set null` |
| timestamps | timestamptz | |

Partial unique index on `(crew_id, first_name, last_name) where released_on is null` — one open
assignment per person per crew, while allowing the same person to return next season.

### Half B — per-event composition (snow's shape)

**Optional free text on the VISIT**, beside `crew_size` where the crew already answers "how many".
Snow nights and subcontractor runs get filled; a routine Tuesday mow stays blank.

Deliberately NOT a second table and NOT a person picker: the actor is frequently a subcontractor hired
two hours ago with no row to point at, and `docs/decisions/0015` already ruled that a supplier is a text
field rather than a vendor entity for the same reason. Requiring a row guarantees the field goes
unfilled (TURF-038 makes this argument too).

**Why on the visit rather than on the truck:** cross-crew help is recorded per visit, not per property
(`CLAUDE.md`), and a snow push IS a visit. The truck is already reachable from the visit through
`equipment_used` and the crew's standing assignment.

### "Who was on which truck on June 5?"

A two-hop join, both indexed, and **no person→truck table**: `crew_person_assignments → crews →
crew_equipment_assignments`. People follow CREWS, not trucks — when a truck breaks down the crew takes
another one and the people go with the crew, so a person→truck link would have to close and reopen on
every equipment swap.

**Handle "crew with no truck" gracefully.** Verified 2026-08-31: Truck 2 (F-350) has NO open assignment,
deliberately — it is the seed's realistic backup truck and `odometer-gaps.spec.ts` depends on that.
Crew B currently has a trailer and a mower and no truck at all. The query must render "no truck
assigned" rather than assuming one exists.

## `visits.crew_size` STAYS, exactly as it is

Not derived, not deprecated, and this is not redundancy. They answer different questions and **must be
able to disagree**:

- `crew_size` = how many actually worked THIS stop. Counts the extra hand on a big property; counts the
  day Luis called out. It feeds job costing, and `visits_labor_hours_reconcile`
  (`src/db/schema/visits.ts:503`) depends on this column specifically.
- The standing roster = who is NOMINALLY on the crew. Changes slowly.

Deriving `crew_size` from assignments would either break the constraint the first time an unassigned
helper shows up, or force every one-day helper to be "assigned" — which is the 250-entries-a-year trap
this ticket exists to avoid.

**A disagreement is a COACHING FLAG, never an error.** "This visit recorded 3; the roster shows 2 on
this crew that day" is worth surfacing on an office screen and must never block a write.

## What this actually unlocks — honestly

`green-thumb`: **the only use case that is real today is subcontractor payment reconciliation** — paying
a per-push subcontractor for the stops they cleared, which is April accounting work and needs the
PER-EVENT record (Half B), not the standing one.

- **Coaching / "who do I ask about this job six months later"** — real, sporadic, low-stakes.
- **Individual certifications** (pesticide applicator — legally material in some states) — needs
  "did the certified person do THIS job", so Half B again. TURF-035, Slice 5.
- **Per-worker profitability** — needs hours PER PERSON, which neither half provides. Slice 6 at the
  earliest, and for an operation where the foreman is also the owner it is a luxury metric.
- **Explicitly NOT insurance/liability attribution.** Claims turn on crew-hours, arrival/departure
  timestamps and photos, all of which already exist. Individual attribution adds nothing.

**Demo value: 0/5** — unchanged, and stated plainly because it is unusual for a feature this wanted. The
demo seeds ZERO rows; this is invisible on the portfolio deployment. It demonstrates nothing to a hiring
manager that the existing role and redaction work does not demonstrate better.

**Business value: 3/5 now, 4/5 later.**

## What does NOT ship

**Cut forever:**

1. **No `people` table, and no FK from any record to a person.** Text names only. A subcontractor has no
   row; `visits.completed_by → people.id` breaks the first time one completes a visit, and the schema
   then asserts "every person must be a row", which `domain-rules.md:377` says is false.
2. **No pay rates, home addresses, emergency contacts, DOB, licence numbers, SSN/tax ids.** The field
   line is in `docs/security-baseline.md`; `person-shaped.test.ts` **fails the build** if one appears.
3. **Crew members as user accounts.** One shared login per crew is the design. No employee
   self-service, no HR module.
4. **No person picker on the crew screen.** Half A is office-only; crews do not manage their own roster.
   Half B is free text typed by whoever is closing out the stop.
5. **No per-worker punch in/out** — `src/db/schema/visits.ts:175`, "enterprise construction ceremony
   this trade does not run".
6. **No derivation of `crew_size` from assignments.**
7. **No pre-filling Half B from Half A.** Ruling 2. This is the one that would quietly turn a stale
   roster into a liability record.

**Cut for now:** certifications (TURF-035, Slice 5), per-person labour hours (Slice 6), work phone
numbers (permitted by the baseline, but no feature needs one yet).

## Traps

1. **Building a roster with no end date.** The objection at `src/db/schema/crews.ts:29` — *"WHAT A CREW
   IS NOT: a roster"* — stands against a bare FK. An assignment with `released_on` dodges it because it
   asserts a time-bounded relationship rather than a permanent fact about a person. **It only dodges it
   while the end date is actually used.**
2. **Adding FKs to it.** See Cut forever 1.
3. **Gating it with a feature flag.** `src/lib/demo/demo-mode.ts` forbids it: a per-deployment branch
   "puts the untested path on the owner's own instance." **Gate by SEED** — same code both places, zero
   rows seeded on the demo, empty state renders. That requires a `PURGE_ALL` classification in
   `seeded-ids.ts`, which today deliberately refuses an empty seeded-id list because `not in ()` would
   delete the whole table. **Build `PURGE_ALL` with its own coverage test BEFORE the table ships.**
4. **Deleting a departing employee.** Sever with `released_on` and `on delete restrict`. Keep the name —
   it is the liability record.
5. **Letting Half A imply Half B is unnecessary.** The standing roster is right ~5–10 times a year and
   wrong on every snow night. Snow is 30–40% of revenue and the highest-liability season.
6. **THIS FEATURE WILL BE INVISIBLE ON THE DEMO BY DESIGN**, which is the sixth instance of a trap this
   project has hit repeatedly (service hold, access-code flag, odometer prompt, gap report, materials
   capture). Do not "fix" it by seeding a person. The invisibility is the ruling.

## Acceptance criteria

- [x] `PURGE_ALL` exists in `seeded-ids.ts` with its own coverage test, before the table ships
- [x] Nothing person-shaped is reachable on the public demo; `person-shaped.test.ts` stays green and the
      new table is registered in it with a reason
- [x] One code path on both deployments; no `isDemoMode()` branch anywhere near it
- [x] The standing roster always renders its "as of" date, and says so plainly past ~120 days
- [x] Half B never defaults from Half A
- [x] No FK from any visit/photo/equipment record to a person row
- [x] Names are text; no field below the baseline's line
- [x] A departing person is severed, never deleted, and history still resolves
- [x] `visits.crew_size` is unchanged and still the sole input to `visits_labor_hours_reconcile`
- [x] "Who was on which truck on ⟨date⟩" resolves, and renders "no truck assigned" for a crew without one
- [x] A crew_size / roster disagreement surfaces on an office screen and blocks nothing

## Decisions, 2026-12-22 (owner)

- **Half B carries forward within a night.** The names a crew typed at its previous stop the same night
  pre-fill the next one, still editable, so nobody types them fifteen times (TURF-038). They come only
  from what that crew typed, never from the standing roster: Ruling 2 stands.
- **Real names on the demo: accepted, with a notice.** The demo runs the same code, so someone with its
  published login can type a real name, and it stays until the nightly reset. The demo banner asks for
  made-up names. "Nothing person-shaped is reachable on the public demo" therefore means the seed writes
  nobody and the reset empties the table; it does not mean the screen is absent there.

## Build order

1. [x] `PURGE_ALL` in the reset
2. [x] `crew_person_assignments` (migration 0015)
3. [x] Office roster screen at `/crews`, with the "as of" date. Typos: people from before are
   offered by name, a near miss is stopped, and a name can be corrected everywhere it appears. "Yes,
   still right" clears the season-old question (migration 0016, `crews.roster_confirmed_on`)
4. [x] Who was on which truck on a date: "Look up a day" on `/crews` (`?on=YYYY-MM-DD`)
5. [x] Half B on the visit: `visits.who_was_here` (migration 0017), an optional box on the crew's stop
   screen, shown on the office's visit history and in "Look up a day". "The same night" is the crew's
   last finished stop, if they left it within 4 hours, so names survive midnight but do not reach the
   next morning. A box left blank or cleared carries as blank. The seed sets the column to null
   explicitly, because the reset only restores columns those rows mention
6. [x] The crew size / roster disagreement flag: a plain line on the visit in the office's property
   history. Silent when the crew list is empty for that day, because an empty list claims nothing

## Notes

- Filed 2026-08-28; unblocked and re-scoped 2026-08-31 after the owner answered the blocking question.
- `scope-warden` and `green-thumb` reviewed the re-scope independently and **disagreed**: `scope-warden`
  endorsed the standing table (M) as sufficient; `green-thumb` argued it is wrong for snow and that only
  a per-event log is worth building. Both positions were put to the owner, who chose to build both
  halves. The disagreement is preserved here because it is the reason Ruling 3 exists — the halves are
  separate precisely because one reviewer was right about mowing and the other about snow.
- **A middle option was offered and not taken:** Half B alone (optional per-visit note, size S), which
  would have delivered the one use case that is real today. Recorded so that if Half A stalls or decays
  as `green-thumb` predicts, shipping Half B on its own is a known-good fallback rather than a retreat.
- `sentinel` recommends the § the person-shaped boundary ruling become an ADR, since the field ranking
  and the severance rule are decisions future agents will otherwise relitigate. Still not done.
- The roadmap row that says "forthcoming — PII half under review by `sentinel`" should point here.
