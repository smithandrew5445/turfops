# TURF-028: high-stakes flags — the acknowledgement gate is declined, the flags get sharper instead

Slice: 1 — Property record + visit tracking
Status: **done — 2026-08-30.** (a), (b), (c) done, (e) resolved (2026-08-22), and (d) shipped
2026-08-30 as two halves: an unenforced reason field on the crew screen, plus an office worklist where
the ticket's "requires an explicit reason" is actually enforced. See its entry for why the enforcement
point moved off the field.
Size: L (was M — the gate was one component and one column; what replaces it touches the flag
model, the route list, and the Complete path. Item (a) alone is an **S** and is designed to ship
on its own if nothing else in this ticket does.)

Ruled on 2026-08-22 by `green-thumb`, which **declined the headline feature** — the required
acknowledgement before Start — and approved a cheaper set of changes instead. The ruling also
corrected a line `green-thumb` had itself written in `docs/domain-rules.md` § 6; that line is now
struck and the reasoning lives in § 6 and in **ADR-0016**.

## Why (original, still true)

`field-scout` asked for two things during TURF-013 that are about the **flags**, not the queue:

1. A high-stakes standing flag — `no_salt`, `animal_warning`, `access_code` — should be a
   **required acknowledgement before Start**, not a panel the crew may or may not have read.
2. If a stop's standing notes have not loaded, Start should be **unavailable with a stated
   reason** rather than optimistically allowed.

The flags render in `StandingNotesPanel` as the loudest block on the screen (a bright amber slab
on a near-black background) and Start is available regardless. That is display, not consent.

The cost of a missed `no_salt` is not a bad user experience: salt kills replanted beds, and it is
a liability claim. `access_code` missed means a wasted drive. `animal_warning` missed means an
injury.

**Requirement 2 survives the ruling, in a narrowed form (see (e)). Requirement 1 does not.**

## Why the gate is declined

Three compounding reasons. None of them is "too much work".

### 1. Wrong enforcement point

The `no_salt` mistake happens roughly **40 minutes into the visit, when the spreader goes on** —
not at Start. A consent tap at 04:12 and a spreader pull at 04:51 are separated by the entire
job. `animal_warning` has the same flaw: the dog is behind the gate, and a tap in the truck does
not stop a bite — looking before opening the latch does. `access_code` is pure efficiency (a
wasted drive costs 20 minutes and fuel), and reality already punishes a crew that misses it,
which is a self-correcting loop that needs no software gate.

Where harm happens mid-visit, the control belongs **on the action**, not in front of Start. That
is item (d).

### 2. It would drive the app off the snow route, and so REDUCE liability documentation

The 4am reality: solo driver, 5–15 stops before customers leave at 6:00, dark, wet gloves on a
capacitive screen.

- **Week one** the driver reads it.
- **Week two** they tap it from memory while pulling into the drive — the button is always in the
  same place and the answer is always the same. Standing notes change a few times a year, and the
  driver already knows the property better than the panel does.
- **Week three**, if the tap ever blocks work, they revert to paper on the passenger seat and
  enter it at the shop later, badly, from memory.

That last step takes arrival/departure timestamps and salt quantities with it — the exact
evidence snow liability depends on. **A gate meant to reduce liability reduces the documentation
instead.**

This ticket originally asked for a gate that "cannot be satisfied by tapping through blind". No
such control exists on a 4am snow route. Any dwell timer or scroll-to-bottom scheme is friction
paid fifteen times a night for information the driver already knows.

### 3. The record is liability-GENERATING and unattributable

No carrier asks whether a crew tapped an acknowledgement. Claims turn on timestamped
arrival/departure, accumulation, materials applied, and photos — all of which
`docs/domain-rules.md` § 4 already requires.

And for the customer dispute, *"your crew acknowledged the no-salt request at 04:12 and salted
anyway"* is a **worse** position than "we made a mistake": it converts negligence into documented
knowing disregard.

Worse still, the actor is wrong. Most crew members never log in, and snow crews include hired
**plow subcontractors** (§ 4: "crew size doubles — you hire plow subcontractors"), so the
acknowledgement attributes to a *tablet*, not a person — and on snow nights the person holding
that tablet is most often not an employee and is the least trained on the property's quirks.

> **A consent record whose actor is a device, held by a subcontractor, tapped by muscle memory,
> is not evidence — it is a false record with an evidentiary shape.**

`green-thumb`'s judgement is that this trap is **inherent to pre-work consent in this trade** and
is not avoidable by better design. See **ADR-0016**.

## The four-part threshold test for any future flag

A flag may stop work only if **all four** hold:

1. **Irreversibility** — non-compliance causes harm that cannot be undone on site. (Salt: yes,
   the beds are dead. Access code: no.)
2. **The point of no return is at Start** — the crew still has the information available and
   actionable at the moment they act. If the harm happens mid-visit, the gate is in the wrong
   place; put the control on the action.
3. **Compliance is possible** — there is always a lawful action that honours the flag. If
   honouring it can force an unsafe outcome, the gate manufactures a violation rather than
   preventing one.
4. **The record has a named actor** — if attribution lands on whoever is holding the tablet, the
   record is not evidence.

`no_salt` passes 1 and fails 2, 3 (sheet ice) and 4 (subcontractors). **Today's flag list is
empty under this test** — that is the answer to this ticket's original "which flags qualify".

## `no_salt` is not a boolean — the highest-value item in this ticket

Customers requesting no salt are almost never asking for "leave it icy". They are protecting dog
paws, a pet's stomach, replanted beds, a well, or concrete under warranty. **Most accept an
alternative:** sand or grit for traction, or a pet-safe / plant-safe de-icer (CMA / urea class),
often at their own cost and often supplied by them and left in the garage.

A boolean forces a false choice — violate the flag, or leave a hazard — and *that false choice
generates the entire "what happens when they decline" problem this ticket was wrestling with.*

The flag should carry **what is permitted instead**: `none` / `sand_or_grit_ok` /
`pet_safe_deicer_ok` / `customer_supplies_own`, with the free text continuing to carry the why.
Whether that is an enum on the flag or a second field is `bedrock`'s call.

This is also **a fall sales conversation the office should be having at agreement time**, not a
decision a driver makes alone at 4am. Capturing the field is what makes that conversation
possible.

## The declining case is legitimate and must never hard-block

"I read the no-salt flag and I am salting anyway" is real and correct. Freezing rain on a walk to
a front door is a slip-and-fall with a human on the other end; dead hostas are a plant. An
operator who lets someone break a hip to protect a perennial bed has the priorities backwards.

So: **never a hard block.** And **do not reuse the phone-the-office pattern** from the
suspended-account hold. That pattern is right for *credit* decisions, where the office knows
something the crew does not. It is wrong for *ice* decisions, where the crew is standing on it and
the office is not. (In a 3-crew operation the office **is** the owner, who at 4am is usually
driving a truck.)

## Absent vs stale notes behave DIFFERENTLY

Governing trade fact: **standing notes change on the order of months, not hours.** The route is
volatile; the notes are near-static.

- **Notes ABSENT → Start unavailable, with the reason stated, and a retry.** Starting work at a
  property with an unknown gate code and an unknown dog is where the software has made things
  worse than the paper it replaced.
- **Notes STALE (50 minutes, 6 hours) → Start fully available. Show the fetch time; do not
  degrade the button.** A 50-minute-old gate code still beats no gate code. Blocking a snow
  driver in a dead zone over 50-minute-old notes would take the exact failure TURF-027 was built
  to fix and reintroduce it as policy.
- **TURF-027's escalating staleness notice past 45 minutes is calibrated for the ROUTE and must
  not be reused as a gate on NOTES.**

## Acceptance criteria

In `green-thumb`'s priority order. (a) is the one to ship first.

- [x] **(a) `no_salt` carries what is permitted instead** — `none` / `sand_or_grit_ok` /
      `pet_safe_deicer_ok` / `customer_supplies_own`, free text unchanged, editable by the office
      on the property screen, and displayed on the crew flag panel as the permitted alternative
      rather than as a bare prohibition. Highest value, cheapest, **ship this even if nothing else
      in this ticket does.**
      **Done 2026-08-22**, migration `0005`. Enum column on `properties` with
      `properties_no_salt_alternative_needs_flag`, proven in both directions against a scratch
      `pg_dump` copy before the schema was trusted (TURF-034) — including the case an office edit
      actually reaches, unticking "No salt" while a permission stands. The same rule is restated as a
      Zod refinement so that mistake is a correctable field error rather than ADR-0003's "something
      went wrong". One shared `noSaltNoteBody` serves both the office and crew derivations so they
      cannot drift. The seed's Birch Hollow note already read "there is a bucket in the garage", so
      that property is `customer_supplies_own`: the column made a fact that was already in prose
      queryable and moved it in front of the driver.
- [x] **(b) Flags are scoped to service type and/or season.** A `no_salt` flag on a July mow is
      noise, and noise is how the amber panel stops being read by October. Banner blindness — not
      the absence of a gate — is the real threat to these flags.
      **Done 2026-08-22. No schema change** — `(flag, service_type)` are both already on the crew
      stop, so this is a filter, and the whole cost was getting the matrix right. `no_salt` on `snow`
      only; the gate code and the dog stay on everything. Scoped by service type and **not** by
      season: `snow` already carries the seasonality, and a date range is a second thing to get wrong.
      The filter is allowlist-shaped and applied once after assembly, both deliberately — it *hides a
      liability flag*, so a new service type must show nothing rather than everything, and a fourth
      flag (TURF-037) must not be addable without passing through the scope decision. The office
      record stays unscoped, asserted in both test files so the asymmetry reads as intended.
- [x] **(c) Flags are carried onto the route list, not only the stop detail.** The driver plans
      the night from the list; a marker visible at 03:40 changes behaviour where a panel shown
      after arrival does not.
      **Done 2026-08-22.** Icon-only, right-aligned, outside the truncating block — the subtext line
      is single-occupancy on this row (the hold *replaces* the service label), and a flag inside the
      `min-w-0 flex-1` span would truncate away on the narrow screen most likely to be in a driver's
      hand. The glyphs are the panel's own `KeyRound` / `PawPrint` / `Snowflake`, so a symbol means one
      thing across both screens; screen readers get words appended to the row's existing label, never
      the glyph alone. Derived from `deriveCrewNotes`, not the flag columns, so item (b)'s scoping
      cannot be duplicated and drift. **Suppressed on rows that are complete, skipped, held or
      failed-to-save** — those are history or are asking one specific question, and a gate code is
      irrelevant to a stop the crew must not work. Deliberately no count badge and no row-colour
      change: the row already encodes division, hold, blocked, queued, current, done and skipped by
      colour.
      **A seed change was required to make it visible at all**: every flagged stop on today's route was
      already closed out, so the feature rendered nowhere a human clicking through would see it. The
      HOA main entry now carries a gate code on a `scheduled` stop. Same trap as the suspended-account
      hold (roadmap, Slice 2) — correct, tested, and invisible.
- [x] **(d)'s BLOCKER IS CLEARED — 2026-08-28. The materials capture exists.**

      `src/components/field/materials-capture.tsx` plus `materials.ts`, on the crew screen, in the
      `completeVisit` payload, and verified reaching `visits.materials_used` end to end. So (d) now has
      a real input to guard instead of a hypothetical one, which is the whole reason it was blocked.

      **PRESET PLUS FREE TEXT**, which reconciles two rulings that read as opposed. `green-thumb` said
      free text — "~350 lb bulk salt" is the crew's genuine knowledge, nobody runs a scale on a
      spreader, and a numeric field forces false precision or gets skipped. `note-presets.tsx` says the
      opposite — "presets are reportable, free text isn't". Both are right about different halves of the
      same string: the PRODUCT is a closed vocabulary and the QUANTITY is not. Stored as
      `"Bulk salt · ~350 lb"` — greppable at the front, honest at the back.

      **NEVER REQUIRED**, and that is a decision rather than an omission. `green-thumb` called it
      mandatory for billing and is right about the money; `field-scout` ruled it must not block
      Complete, because "we salted, don't remember how much" has to be sayable and a blocked completion
      loses the arrival and departure timestamps travelling beside it — which on a snow visit ARE the
      liability record. Incomplete beats blocked. Enforcement belongs at office reconciliation and
      invoice time; neither exists yet.

      **THE GATE WAS TOO NARROW, and this is the correction worth recording.** I scoped it snow-only.
      `green-thumb` corrected the DOMAIN, not just the demo: late August is the peak curative
      grub-control window in central Indiana, and a grub treatment is ~$85–120 labour against ~$40–65
      materials — the same ~35% of the invoice that salt is on a push, plus proof-of-application when a
      customer calls in September, plus licensing and re-entry obligations on some products. So the gate
      is snow OR treatment, with separate non-overlapping preset lists (`materialPresetsFor`).

      **AND IT WOULD HAVE BEEN INVISIBLE.** Every seeded snow visit is Dec–Feb, so on any summer day the
      control rendered nowhere a human clicking through would see it — the fifth instance of that trap
      here, after the service hold, the access-code flag, the odometer prompt and the gap report. Fixed
      honestly rather than by seeding a snow push in August, which would be a domain lie on a portfolio
      piece: two treatments now sit on today's route, one completed (so the office sees a finished
      materials record) and one scheduled on the NO-SALT property (so the crew control is reachable and
      the restriction is demonstrated). `e2e/materials.spec.ts` asserts the SEED carries such a stop, so
      a future cadence change fails by name rather than silently hiding the feature again.

      `conflictsWithNoSalt` ships with it — the comparison `properties.no_salt_alternative` was created
      for, answered from the PRESET and never from keywords in the free text, because "no salt used,
      sanded only" contains the word "salt" and means the opposite. A crew tapping a melting product on
      a no-salt property now sees the restriction and the permitted alternative stated; what it does NOT
      do is gate, ask for a confirmation, or disable anything.

      **WHAT IS LEFT FOR (d):** the REASON prompt. Recording the "why" as a business fact when the
      conflict fires. It is genuinely still unbuilt, and `field-scout` designed it as a new outbox
      blocked state (`requires_materials_justification`) rather than a Zod refinement — a schema
      rejection would refuse the whole write and lose the timestamps with it, which is the failure
      ADR-0003 exists to prevent.

      ---

      **The original blocker, for the record:**

      **(d) WAS BLOCKED — its premise was false. There was no materials path on the crew screen.**
      Found 2026-08-22 while starting the item. `materials_used` has exactly **one writer**, the
      `completeVisit` action, and **the field UI never sends it**: `buildPayload` in
      `visit-action-bar.tsx` sends `assignedCrew`, `arrivalAt`, `departureAt`, `laborHours` and
      `crewNote`, and nothing else. The 14 seeded materials lines were written by the seed, not
      through the app. **A crew today cannot record that they salted.**
      So this check would guard an input that does not exist — it would pass every test written for
      it and never fire in production, which is the exact defect class TURF-034 exists for.
      **What (d) actually requires first: a materials capture on the crew screen.** That is a
      feature, not a check — a field input, an outbox payload key, offline behaviour, and it matters
      *only on snow visits*, the service type the crew screen has never been exercised against. It
      needs `green-thumb` on what a snow crew records at 4am in gloves, and `field-scout` on the
      input, rather than being inferred from a ticket that assumed the path existed.
      One thing already checked and useful: `materials_used` is **free text, not money**, so unlike
      `materialsCostMicros` it is not refused at enqueue (`MONEY_PAYLOAD_KEYS`) and can cross the
      offline boundary without the wholesale-rejection problem that gate exists to prevent.
      **Do not start (d) until the capture is designed.** The check itself stays as specified below
      and is still correct — it is the enforcement point `green-thumb` called right, because the
      mistake happens ~40 minutes in when the spreader goes on, not at Start.

- [x] **(d) DONE — 2026-08-30, as TWO HALVES, and the enforcement point moved.**

      **The field half is unenforced and that is the ruling, not a shortcut.** Tapping a melting preset
      on a no-salt property reveals a reason field inline, with the copy "You can still finish without
      this. It will show up on the office list until someone explains it." It does not gate, disable, or
      block. `field-scout`'s original design was a new outbox blocked state
      (`requires_materials_justification`); that was dropped after checking the Outbox — `blocked` is
      TERMINAL and there is no amend operation, so a blocked completion at 4am would strand the arrival
      and departure timestamps that ARE the liability record on a snow push. Trading a liability record
      for a sentence is the wrong trade in the exact scenario the ticket cares about.

      Placement was MEASURED, not assumed: the reveal sits LAST in the section, because a browser check
      showed it pushed the quantity field down under the fixed action bar when it rendered first.

      **The office half is where "requires an explicit reason" is actually enforced.**
      `src/db/queries/no-salt-exceptions.ts` plus `NoSaltExceptionPanel` on `/board` — a worklist of
      every melting application on a property that refused it, unexplained rows first and newest first
      within each group, with the crew to ask and what the property does take. Modelled on the odometer
      gap report. Both explained and unexplained rows are listed on purpose: one exception in a season
      is a judgement call, five is a crew ignoring the flag, and only the pattern answers that.

      **It matches the PRODUCT SLOT, never keywords.** `composeMaterials` always puts the product first,
      so the report is a prefix match (`like 'Bulk salt%'`). The asymmetry against `materials.ts`'s
      refusal to answer from text is deliberate and argued in the query file: a false positive costs the
      office one glance at a desk, and costs the crew its trust in every future warning.

      **Permitted pairs are excluded** — a property that accepts pet-safe de-icer does not generate an
      unclearable row for pet-safe de-icer, while bulk salt on that same property still flags.

      **THE COLUMN IS ITS OWN, and is a business fact.** `visits.no_salt_exception_reason`
      (migration 0011), nullable, no CHECK. Never `no_salt_acknowledged` or `_override`: a crew member
      cannot bind a customer to accepting damage to their own beds (ADR-0016). Not appended to
      `materials_used` because `composeMaterials` truncates from the END at 500, so appending would
      silently eat it. No CHECK because the constraint would need another table's row, and enforcing it
      in the field would refuse a completion.

      Covered by `no-salt-exception-view-model.test.ts` (ordering and counts),
      `integration/no-salt-exceptions.test.ts` (the predicate against real Postgres, including that the
      match is anchored and that "no salt used, sanded only" does NOT flag), and
      `e2e/no-salt-exceptions.spec.ts` (both row shapes, the panel being mounted, and the crew denial).

      **Original specification, met:** Recording salt or de-icer
      against a `no_salt` property is not accepted silently: it requires an explicit reason,
      recorded as a **business fact** (what was applied and why) and never worded as a promise or
      a consent. It fires at the moment of the mistake, never becomes muscle memory because it
      appears only on a rare property-plus-action combination, and costs **zero friction on the
      compliant path**.
- [x] **(e) — the STALE half is done; the ABSENT half is architecturally unreachable today.**
      Split 2026-08-22 after checking the premise rather than building to it.

      **STALE: done.** Start is fully available, the button is not degraded, and the freshness is
      stated — TURF-027's `CachedRouteNotice` already did this for the document as a whole. What was
      genuinely missing is § 6.4's refinement: notes and route now carry **separate** timestamps
      (`crewNotesUpdatedLabel`, from the property's `updated_at`, rendered as the panel's footnote).
      One blended figure made a gate code correct since March read as alarmingly old, and a crew who
      learns the label overstates staleness ignores it the once it matters. Asserted both in unit
      tests and e2e, including that Complete stays enabled.

      **ABSENT: cannot arise, so no gate was built.** The flag columns and `crew_notes` come from
      `properties` in the **same row of the same query** as the route stop (`todays-route.ts`), and
      there is **no try/catch anywhere in the field data path** — so there are exactly two states:
      the whole document loaded, or the page failed. There is no partial state in which the route is
      present and the notes are missing.
      A property with genuinely no notes returns `crewNotes: []`, which is **not** the same thing and
      must not block Start: an empty panel on a property that has never needed a note is the normal
      case, and gating on it would stop work at most stops in the book. "Unknown" is only
      distinguishable from "none" if we know the property *has* notes and we failed to load them,
      which this architecture cannot report.
      **A gate here would be dead code guarding an impossible state** — and the way to make it
      reachable would be to add a failure mode to the data path in order to have something to guard,
      which is backwards.
      **Revisit if notes ever move to their own fetch.** TURF-025 is the likely trigger, since it is
      making notes queryable in their own right. That is the point at which a partial load becomes
      possible and this criterion becomes real work.
- [ ] **Log that a flag was DISPLAYED, not acknowledged.** Cheap, honest, no friction, no false
      consent, and useful for the owner's coaching case. Low priority. **Its UI copy must never be
      dressed up as consent** — nothing in the interface may imply the crew agreed to anything.
- [ ] No required-acknowledgement interstitial is built. No hard block on a `no_salt` property.
- [ ] The existing prominence of the flag panel is not weakened by any of the above.

### Refinement for `palette`

If notes and route can carry separate timestamps, show them separately — *"Route as of 03:40,
notes as of yesterday 18:00"* reads correctly to a driver, whereas one blended figure makes
near-static notes look alarmingly old and trains the crew to ignore the label.

## Rejected

- **The required-acknowledgement interstitial before Start.** Three reasons above; ADR-0016.
- **A dwell timer, scroll-to-bottom, or any anti-blind-tap scheme.** No such control exists on a
  4am snow route; it is friction paid fifteen times a night for known information.
- **A hard block on a `no_salt` property.** The declining case is legitimate and safety-driven.
- **Reusing the phone-the-office pattern from the suspended-account hold.** Right for credit
  decisions, wrong for ice decisions.
- **Reusing TURF-027's 45-minute route staleness escalation as a gate on notes.** Notes change on
  the order of months; the calibration does not transfer.
- **The office confirms out of band.** In a 3-crew operation the office *is* the owner, who is
  usually driving a truck at 4am. **No out-of-band channel exists during a snow event.**

## Notes

Existing behaviour to preserve: the flags are already the loudest thing on the field screen, and
`e2e/screens.spec.ts` asserts that the `no_salt` flag surfaces on the property that carries it
(Birch Hollow Way in the seed, not Ridgeway). Item (b)'s service-type scoping must not
accidentally hide that flag from the assertion's snow stop.

Related, split out of this ruling as their own tickets:

- **TURF-037** — the flag set is missing where snow may not be piled, the highest-liability snow
  note in the trade.
- **TURF-038** — subcontractor plow drivers break every crew-attribution assumption; threshold
  test item 4 cannot be satisfied for snow visits until that is solved.
- **TURF-025** already owns making crew notes queryable; the access-code rotation problem
  (§ 6's office merge step) is recorded there.
