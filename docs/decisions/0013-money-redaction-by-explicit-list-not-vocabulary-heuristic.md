# ADR-0013: Money-field redaction is decided by an explicit list plus a unit-suffix rule, not by a vocabulary heuristic

Date: 2026-08-21
Status: Accepted

## Context

Crew must never read pricing, revenue, labor cost or margin (TURF-011,
`docs/security-baseline.md` § 1). Row scoping is not enough: a crew member legitimately reads a
visit on their route, and that same row carries `revenue_micros` and `labor_cost_micros`.
Selecting the row is allowed; letting those columns reach the tablet is not.

So `src/lib/auth/roles.ts` carries `isRestrictedFinancialField(name)`, used by
`stripRestrictedFields` and by `assertNoRestrictedFields` — the tripwire wired at the crew read
boundary in `src/db/queries/visits.ts`. Deciding "is this field name money?" turned out to be
the hard part, and **three attempts failed** before the design changed. The history is the
Context, because each failure narrowed what a name rule can honestly do.

**Attempt 0 — substring match.** `/(revenue|price|cost|…|total|…)/i` against the raw field
name. It matched **`totalStops`**, the crew screen's "Stop 3 of 11" counter. `stripRestrictedFields`
would have silently deleted the stop count, and the tripwire would have thrown on every field
render. This is where the direction-of-error question got settled: "false positives fail
closed" is true only when the field is unused. **A false positive on a required crew field
breaks the screen**, and mid-storm that is a blanked route.

**Attempt 1 — whole-segment match, with `rate` in the vocabulary.** Segmenting the identifier
(`totalStops` → `[total, stops]`) correctly fixed the counter, and `total` was further
restricted to trailing position, where it is a sum (`lineTotal`) rather than a quantifier
(`totalStops`). But adding `rate` to the money vocabulary claimed **`applicationRate`** —
lbs per 1,000 sq ft — plus `spreadRate`, `snowfallRate` and `meltRate`. An application rate
belongs *on* the crew screen, next to "apply material". Same bug class as attempt 0, on the
columns this trade most needs.

**Attempt 2 — `rate` plus a required money qualifier.** A rate qualified per unit of time or
per job event bills (`hourlyRate`, `perPushRate`); a rate qualified by anything physical
measures. This was wrong in **both directions at once**:

- It still claimed **`snowfallRatePerHour`** and **`applicationRatePerSqFt`**, because the
  qualifier only had to appear *somewhere* in the name.
- It let **`mowingRate`**, `weeklyRate` and `plowRate` through, because **a whitelist of
  qualifiers cannot be completed, and an incomplete whitelist fails open.**

Patching the qualifier list a third time would have been the same mistake a third time. The
finding that ended it: no name rule separates "$/hour" from "inches/hour". Both are genuinely
rates, and the unit is not in the identifier.

The same argument applies to `amount`. `saltAmount` and `feeAmount` are structurally
identical — `amount` is the head noun in both, and only the qualifier says which one is money.
That qualifier space is unbounded: salt, sand, water, fuel, mulch. Guessing wrong deletes a
material quantity off a crew screen.

## Decision

**The heuristic declines to judge ambiguous head nouns. An explicit list decides them.**

`isRestrictedFinancialField` applies three rules, in order:

1. **The explicit list** — `RESTRICTED_FIELD_NAMES`. Every money-bearing name whose spelling
   the rules below cannot infer: `amountDue`, `hourlyRate`, `dayRate`, `flatRate`, `taxRate`,
   `discountRate`, `markup`, plus non-numeric commercial terms (`terms`,
   `taxExemptCertificate`, `invoiceDeliveryMethod`) and the legacy `*Cents` spellings.
2. **The unit suffix** — `/(micros|cents)$/i`. This is the durable rule, and the reason the
   whole design works. **Every money column in this schema carries its unit** (ADR-0005:
   money is `bigint` microdollars), so `perSqFtRateMicros` and `hourlyRateMicros` are caught
   with no vocabulary at all — including a column added next year by someone who has never
   opened this file.
3. **A whole-segment vocabulary match** — `revenue`, `price`, `cost`, `margin`, `invoice`,
   `billed`, `wage`, `payroll`, `dollars`, `usd`, `spend` and similar. Segment, not substring,
   so `stops` is never read as part of a money word. A few words (`total`, `subtotal`, `paid`)
   count only as the **head noun**, determined after stripping structural suffixes — so
   `paidAt` restricts (a timestamp *of* a payment fact) while `saltAmount` does not.

**`rate` and `amount` are in none of those.** A bare `*Rate` or `*Amount` is not restricted by
the heuristic. That is the decision, not an oversight, and the code says so at length.

The corollary is a naming obligation rather than a smarter rule: **a money field must carry its
unit in its name.** `docs/standards.md` § Money and time already requires this. A money rate
spelled without its unit is a naming bug to fix at the column — `feeAmountMicros`, not
`feeAmount` — and until it is fixed it goes in the explicit list.

## Consequences

- **A whitelist of qualifiers fails open, and that is the load-bearing reason this is a list.**
  A denylist of money words fails closed but breaks crew screens; a whitelist of "safe"
  qualifiers fails open and leaks. Neither can be completed, because the qualifier space is
  the whole vocabulary of a trade. An explicit list of *fields* is finite and reviewable, and
  when it is wrong it is wrong visibly, in a diff.
- **The safe direction of error is not "too strict."** Over-redaction is harmless only for an
  unused field. A false positive on a required crew field deletes the number that decides how
  much salt goes down, or throws and blanks the route. So where the rule cannot tell which
  direction it is wrong in, it declines — and the explicit list absorbs the cost.
- **A new money column is caught automatically only if it is named correctly.** That is a
  deliberate trade: the rule that generalises (unit suffix) depends on a convention we already
  enforce for other reasons, rather than on a word list nobody maintains.
- **Adding a money column with an unconventional name is now a two-line change** — the column,
  and an entry in `RESTRICTED_FIELD_NAMES`. Forgetting the second is caught by
  `assertNoRestrictedFields` only if the *name* is inferable, which it is not by definition. So
  the primary defence stays what it always was: **do not SELECT the column for a viewer without
  `financials:read`** (see the conditional column spread in
  `src/db/queries/todays-route.ts`). An unread column cannot leak. Redaction is the fallback for
  payloads whose shape we do not control.
- **Both exclusions are mutation-tested.** Restoring `rate` to the vocabulary fails 9 tests;
  restoring `amount` fails 1. A rule this easy to get wrong needs tests that fail when someone
  re-adds the wrong word, not tests that merely pass today.
- The explicit list will drift out of date. It is small, it lives beside the vocabulary it
  supplements, and a stale entry costs nothing — a name no longer in the schema simply never
  matches.

## Rejected

- **Patch the qualifier whitelist a third time.** Rejected: it was already wrong in both
  directions after two attempts, and the failures were not caused by missing words but by the
  premise that a name encodes its unit. Fixing a list that cannot be completed is how the same
  defect ships three times.
- **Drop `rate` handling and add nothing.** Rejected as an actual hole — `hourly_rate` exists
  in the schema, and TURF-017 makes hourly snow billing real. The explicit list is what closes
  it; removing `rate` without the list would have opened exactly the leak the whitelist was
  criticised for.
- **Restrict every field containing `rate` and let the UI opt out.** Rejected: it inverts the
  failure mode onto the crew screen, where every physical rate in the trade lives
  (application, spread, snowfall, melt, flow). It also makes redaction a per-screen negotiation
  rather than a data statement, which is the shape that leaks the day someone forgets to opt
  out.
- **Type-level redaction — a branded `Money` type stripped by the serializer.** Attractive, and
  the right long-term answer for payloads we construct. Rejected as *the* mechanism because the
  tripwire must also guard shapes we do not control (a vendor response, a generic serializer,
  a `SELECT *` in a future query), and types are gone at runtime, which is where the tablet is.
- **Restrict by column, from the Drizzle schema, at build time.** The nearest good idea:
  generate the list rather than write it. Rejected for now on cost — it needs a codegen step in
  CI to stay honest, and the name rules already catch the conventionally-named 95%. Worth
  revisiting if the explicit list grows past a screenful.
- **Redact in the React component instead.** Rejected: the boundary must be the query, because
  a value that reaches the client is readable in the RSC payload whether or not it renders.
