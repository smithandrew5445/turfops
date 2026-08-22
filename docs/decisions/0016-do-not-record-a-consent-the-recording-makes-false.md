# ADR-0016: Do not record a consent that the recording process itself makes false

Date: 2026-08-22
Status: Accepted

## Context

TURF-028 asked for a required acknowledgement before Start on high-stakes standing flags —
`no_salt`, `animal_warning`, `requires_access_code`. The sentence that justified it was concrete
and sounded like evidence: *"the crew acknowledged the no-salt flag at 04:12."* `field-scout`
asked for it, `palette` deferred it to `scope-warden` and `green-thumb` rather than for time, and
`docs/domain-rules.md` § 6 had already written it in as a display rule.

`green-thumb` declined it and struck its own § 6 line. The specific reasoning is recorded in
§ 6.1–6.4 and in TURF-028. This ADR exists for the **general** principle, because the gate will
otherwise be re-proposed the next time a flag looks dangerous enough — and because the same
failure has a shape that recurs well outside standing crew notes.

Three properties of the proposed record, none of which are fixable by better UI:

**The actor is a device, not a person.** Most crew members never log in. Snow crews include hired
plow subcontractors (`domain-rules.md` § 4: crew size doubles during a storm). On a snow night the
person holding the tablet is most often not an employee, arrived mid-storm, and is the least
trained on the property's quirks. The record attributes to whoever was holding hardware.

**The act decays into a reflex.** Week one the driver reads the panel. Week two they tap it from
memory while pulling into the drive — the button is always in the same place, the answer is always
the same, and standing notes change a few times a year while the route changes nightly. There is
no control that fixes this: a dwell timer or a scroll-to-bottom requirement is friction paid
fifteen times a night for information the driver already knows, at 4am, in the dark, with wet
gloves on a capacitive screen. Week three, if the tap ever blocks work, the driver reverts to paper
on the passenger seat and enters it at the shop later, badly, from memory — taking arrival and
departure timestamps and salt quantities with it. **A gate intended to reduce liability reduces the
documentation liability actually depends on.**

**The record is worse than its own absence.** No carrier asks whether a crew tapped an
acknowledgement; claims turn on timestamped arrival and departure, accumulation, materials
applied, and photos, all of which § 4 already requires. And in a customer dispute, *"your crew
acknowledged the no-salt request at 04:12 and salted anyway"* is a **worse** position than "we made
a mistake": it converts negligence into documented knowing disregard.

So the record's evidentiary value is not merely low. It is negative, and it is negative
*specifically because* of how it was produced.

This is the same family of error as ADR-0014. There, storage and formatting laundered a guess into
a fact: `4_170_000` microdollars read as $4.17/hour over a figure whose true uncertainty was in the
leading digit. Here, the schema and the wording launder a reflex into an agreement. In both cases
the data model asserts a quality of knowledge the acquisition process cannot deliver, and in both
cases every downstream reader sees the assertion and not the acquisition.

## Decision

**Do not record a consent, agreement, or acknowledgement whose own recording process makes it
false.** Concretely:

1. **No required-acknowledgement gate ships in front of Start.** A flag may stop work only if it
   passes all four parts of the `domain-rules.md` § 6.2 threshold test: irreversible harm, point of
   no return at Start, compliance always possible, and a named actor on the record. Today's flag
   list passes none of them.
2. **Where the harm happens mid-visit, the control goes on the action, not on the visit.** Salt
   recorded against a `no_salt` property is challenged at the materials entry, ~40 minutes in, at
   the moment of the mistake — not consented to at 04:12 and then contradicted at 04:51.
3. **Record the business fact, not the promise.** "50 lb of pet-safe de-icer applied, reason: sheet
   ice on the front walk" is a true, dated, useful statement about the world. "I acknowledge and
   accept" is a statement about a person's state of mind, inferred from a tap. Prefer the former
   always; the former is also what a claim adjuster reads.
4. **Where display matters, log the display.** "This flag was shown on this screen at this time" is
   cheap, honest, frictionless, and asserts only what actually happened. Its wording — in the UI
   and in the column name — must never be dressed up as consent.
5. **Attribution is a prerequisite, not a detail.** Any feature whose value depends on knowing
   which *person* acted must not ship before that person is identifiable. Until TURF-038 lands,
   crew attribution on snow visits is **device-level**, and features are designed accordingly.

## Consequences

- TURF-028 loses its headline feature and keeps five cheaper items with better expected value; its
  Size moves from M to L because the replacement touches the flag model, the route list, and the
  Complete path rather than one component. The highest-value item — `no_salt` carrying *what is
  permitted instead* — is an S and ships alone if nothing else does.
- `domain-rules.md` § 6 loses a rule `green-thumb` itself wrote, and gains § 6.1–6.6. The struck
  line is left visible as a strikethrough rather than deleted, so a reader who remembers it finds
  out why it went.
- The four-part test is now the standing gate on future flags, including the snow-piling flag
  TURF-037 adds. It fails that test too, for the same reason `no_salt` does: the damage is done by
  the first push, mid-visit, and the driver may be a subcontractor.
- This does **not** forbid recording consent generally. A customer accepting a quote, or an
  employee signing off on a document in the office, has a named actor, a deliberate act, and no
  reflex pressure. The rule bites where the act is repetitive, gloved, hurried, and performed by
  whoever holds the shared device.

## Rejected

**Build the gate but make it un-tappable-blind** — a dwell timer, a scroll-to-bottom, a
two-step confirm. This is the option the original ticket actually asked for ("it cannot be
satisfied by tapping through blind"). It fails because no such control exists on a 4am snow route:
every version of it is friction on the compliant path, paid on every stop, for information the
driver already knows better than the panel does. Increasing the cost of the reflex does not remove
the reflex; it removes the app from the truck.

**Build the gate but only for `no_salt`, the one flag with irreversible harm.** `no_salt` is
exactly the flag where the gate is most harmful. It fails threshold test part 2 (the mistake
happens at the spreader, not at Start), part 3 (on sheet ice there may be no lawful action that
honours the flag, so the gate would manufacture a violation), and part 4 (subcontractors). Narrowing
the scope concentrates the error rather than reducing it.

**Keep the acknowledgement, and record it honestly as "displayed and dismissed".** Better, and it
is what decision 4 above allows for the *display* half. But once a dismissal is required in order
to proceed, the record documents that the crew was blocked until they cleared a warning — which
reads as consent to any adversarial reader regardless of the column name. The friction, and
therefore the abandonment risk, is identical to the full gate. The display log ships **without**
blocking.

**Have the office confirm the flag out of band before the crew starts.** In a 3-crew operation the
office *is* the owner, who at 4am is driving a truck. No out-of-band channel exists during a snow
event. This is also why the suspended-account hold's phone-the-office pattern does not transfer:
that is right for a **credit** decision, where the office knows something the crew does not, and
wrong for an **ice** decision, where the crew is standing on it and the office is not.

**Treat this as a UI concern and leave it out of the decision record.** It was a UI concern once,
which is how it got into `domain-rules.md` § 6 as a display rule and stayed there unexamined for
months. The argument against it is long and non-obvious; the argument for it is one persuasive
sentence. Asymmetries like that are exactly what an ADR is for.
