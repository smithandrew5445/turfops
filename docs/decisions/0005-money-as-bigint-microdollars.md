# ADR-0005: Money is integer microdollars in a `bigint`

Date: 2026-08-21
Status: Accepted

## Context

`docs/standards.md` originally said money is integer cents or `numeric`, never floating point.
Cents turned out to be too coarse for this trade, for two reasons found while modelling job
costing. This ADR supersedes that rule, and `docs/standards.md` § Money and time has been
edited to match — a standards document that instructs the wrong representation is worse than
one that omits it, because agents read it as binding.

**Unit rates are genuinely fractional.** Per-square-foot mowing and fertilization rates run
around **$0.0035/sq ft**. In cents that is 0.35, which rounds to 0 or 1 — a 3x pricing error
on an 8,000 sq ft lawn, and a rate stored as 0 renders as "$0.00", which reads to the
operator as "the rate never saved".

**Job costing divides constantly** — revenue per hour, per square foot, per mile, per crew.
Rounding to cents before dividing compounds error across a season of visits.

The storage type matters independently. int4 overflows at **$2,147.48** expressed in micros.
A single landscape job exceeds that.

## Decision

Money is **integer microdollars** everywhere: 1 dollar = 1,000,000 micros. Six decimal
places, so a unit rate survives storage and division intact and rounding happens **once**, at
the display or invoice boundary.

Every money column is Postgres `bigint`. On the TypeScript side the type is native `bigint`,
not `number`:

```ts
export type Micros = bigint
export const MICROS_PER_DOLLAR = 1_000_000n
export const MICROS_PER_CENT = 10_000n
```

`Number.MAX_SAFE_INTEGER` in micros is about $9.0 billion, which this business will never
reach — so `number` is not rejected for range. It is rejected because `number` silently
permits a *fractional* micro, which is the bug class the module exists to prevent. `bigint`
makes a non-integer amount a **type error** instead of a wrong invoice.

All conversion goes through `src/lib/money.ts`. No ad-hoc money arithmetic anywhere else.
Consequences of that rule, all implemented there:

- **Parsing is decimal-string based, never `Number`.** `dollarsToMicros('0.0035')` walks the
  digits. `0.1` as a float is not `0.1`, and the parser is the single point where that error
  would enter the system.
- **Rounding is half-away-from-zero**, matching how an invoice is read aloud.
- **Formatting has no float path.** An earlier `formatMicros` did
  `Intl.format(Number(...))`, which both round-tripped money through a double and silently
  truncated to two decimals — so a $0.0035/sq-ft rate rendered as "$0.00". Digits are now
  assembled from the integer and grouped by hand.
- **Amounts and rates format differently, on purpose.** `formatMicros` shows two decimals;
  `formatRate` shows full precision. The failure modes are opposite: an amount at six
  decimals looks like a bug ("$62.500000"), while a rate truncated to two loses the value
  entirely.
- **`bigint` crosses the driver boundary as a string.** The postgres driver reads `bigint` as
  a string to avoid precision loss, so `dbStringToMicros` / `microsToDbString` are the only
  sanctioned crossings.

## Consequences

- Sub-cent unit rates are representable and divisible without loss. Per-square-foot pricing
  and revenue-per-hour costing work on the same stored values.
- `bigint` literals (`10_000n`) and no mixing with `number` is a real ergonomic tax. Accepted.
- `bigint` does not `JSON.stringify`. Anything crossing a serialization boundary converts
  explicitly, which is a feature: it forces a decision about units at the boundary.
- Two allocators exist, and choosing between them is a deliberate act:
  `allocateMicros` (micros in, micros out) for internal splits, and `allocateCents` for an
  invoice that must reconcile in whole pennies. Both use largest-remainder so no unit is
  created or lost.

### The incident this ADR exists to record

`allocateMicros` originally converted to cents internally and **returned cents from a
signature that said micros**. A $500 job split three ways returned `16_667n` per line. Stored
in a micros column, that renders as **$0.05 on a $500 invoice** — a 10,000x under-bill.

Its own unit tests asserted the cents values as correct. So the suite was **green while
certifying the bug**. Nothing in CI could have caught it; it took a cross-agent review
reading the signature against the assertions.

Fixed in commit `1dff6c9` by splitting the operation in two — `allocateMicros` and
`allocateCents` — over a shared unit-agnostic `allocateUnits`. The lesson generalizes past
money: **a test that encodes the wrong unit as correct is worse than no test**, because it
converts a bug into a certified behavior.

## Rejected

- **Integer cents** — cannot represent $0.0035/sq ft. This is the trade's real unit rate, not
  an edge case.
- **Postgres `numeric` for money** — exact, but arrives as a string and invites ad-hoc
  arithmetic in application code, and `numeric` money mixed with integer costing math is how
  units get confused. `numeric` is still correct for *non-money* decimals with a fixed
  meaning: `latitude`/`longitude` at `numeric(9,6)`, `labor_hours` at `numeric(6,2)`,
  `accumulation_inches` at `numeric(4,1)`.
- **`number` micros** — permits fractional micros silently. That is the whole bug class.
- **A Money class or a money library** — a branded `bigint` plus one module of functions gives
  the same safety with no dependency and no wrapper allocation per line item.
