# ADR-0014: A derived number is not stored at higher precision than its inputs support

Date: 2026-08-21
Status: Accepted

## Context

Slice 2's equipment schema originally carried `hourly_ownership_cost_micros` on `equipment` — the
cost of owning a machine per hour of use, to be read by Slice 6's equipment right-sizing analysis
("does this crew do better on a smaller or larger mower?").

`green-thumb` was asked to rule on it before migration 0002 was applied anywhere, and ruled
against it. The argument is not "this number is hard to get right"; it is that **the number cannot
be computed at all from anything this business measures.**

Hours are never measured. Most machines in this fleet have no hour meter, and nobody reads the
ones that do. So the figure would have been:

    purchase price ÷ guessed service life ÷ guessed annual hours

Three stacked guesses, and — this is the decisive part — **all three err in the same direction.**
An operator overestimates how long a machine will last and overestimates how much they use it,
because both feel like the machine earning its keep. The errors compound rather than cancel.

A 2–3x error is entirely plausible on that expression. And a 2–3x error **flips the decision the
column existed to inform**: whether the 52" stander is worth its ownership cost over the 36"
walk-behind is decided by a ratio well inside that error bar. A number that cannot rank the two
options it exists to rank is not a low-quality input. It is not an input.

Then the precision question, which is the general principle and the reason this is an ADR rather
than a schema comment. Stored as an exact integer in microdollars, `4_170_000` reads as
$4.17/hour — six decimal places of apparent authority over a figure whose true uncertainty is the
leading digit. **Storage and formatting launder a guess into a fact.** Nobody downstream sees the
three guesses; they see a column, typed, non-null, in the same units as the revenue figures beside
it, and they divide by it. ADR-0005 chose microdollars precisely so money arithmetic would be
exact — and exactness applied to a fabrication propagates the fabrication with full confidence.

`bedrock` agreed and dropped the column before migration 0002 was applied anywhere, so there is no
migration to reverse and no stored value to distrust.

## Decision

**Do not store a derived number at higher precision than its inputs support.** Concretely, for
this schema and every one after it:

1. `hourly_ownership_cost_micros` is dropped. Equipment carries acquisition facts it can actually
   know — price, purchase date, category, status, carrier — and nothing derived from a guessed
   denominator.
2. A derived figure whose inputs are unmeasured is **not persisted**. If it is wanted for display,
   it is computed at the point of display, where the guessed inputs are visible next to it and can
   be labelled as guesses.
3. If a number's plausible error range is wide enough to reverse the decision it informs, it does
   not ship as a stored column at all. Widening the type or adding a `_estimated` suffix does not
   fix this; readers do not carry the suffix into their arithmetic.
4. Equipment right-sizing (Slice 6) therefore ships on **measured** quantities only: elapsed time
   per 1,000 sq ft from visit arrival/departure timestamps, and the trailer-fit constraint. Both
   are things the crew actually records.

Losing the column costs the analysis less than expected, which is worth stating plainly: the
right-sizing question in practice is "which machine finishes this property faster, and does it fit
on the trailer with everything else." That is answerable, today, from data already captured — and
`foreman` has run it against seeded data (Crew A at 0.172 hrs per 1,000 sq ft on the 52" stander
versus 0.197 on the 36" walk-behind, a 13% difference).

## Consequences

- Slice 6 cannot report cost per machine-hour, and `docs/roadmap.md` is corrected to stop implying
  it will. This is a deliberate reduction in scope, not a deferral — the number does not become
  available later unless hour meters start being read, which TURF-030 tracks separately and does
  not assume.
- The same test applies to future derived columns. Candidates already visible: any "average" over
  a season with fewer than a season of rows, and any per-mile figure computed before odometer
  capture (Slice 4) is real.
- A reader who wants cost per hour can still compute it by hand, from the price and their own
  assumptions, and will see those assumptions while doing it. That is the correct amount of
  friction for a number this soft.

## Rejected

**Keep the column, document the uncertainty in a comment.** The comment does not travel with the
value. A query, a view model, or a dashboard reads the column; the caveat stays in the schema file.
Every laundering failure in this repository has had a correct comment somewhere.

**Keep it nullable and populate only where an hour meter exists.** The fleet would then split into
machines that have a cost per hour and machines that do not, and the analysis would silently
compare only the metered subset — which is not a random subset, it is the newest and largest
machines. A biased sample presented as a fleet comparison is worse than no comparison.

**Store it at lower precision — dollars, or a bucket.** Better, and still wrong for the same
reason: a coarser type still asserts the value is knowable. The problem is not the number of
decimal places, it is that the numerator's denominator is invented.

**Store the three inputs (price, guessed life, guessed hours) and derive on read.** This is
honest, and it is what rule 2 above allows — but nobody has asked for the figure, so building the
inputs for it now is speculative. If Slice 6 turns out to want it, the price is already stored and
the two guesses can be entered then, visibly, as guesses.
