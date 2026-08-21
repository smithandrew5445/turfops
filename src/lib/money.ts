// Money is integer MICRODOLLARS (1 dollar = 1_000_000 micros) everywhere in this system.
// All conversion between micros and human-facing decimals goes through this file — no
// ad-hoc arithmetic anywhere else.
//
// WHY MICRODOLLARS RATHER THAN CENTS
// Two forces in this trade need sub-cent precision:
//   1. Unit rates are genuinely fractional. Per-sq-ft mowing and fertilization rates run
//      around $0.0035/sq ft; in cents that is 0.35 and rounds to either 0 or 1 — a 3x
//      pricing error on an 8,000 sq ft lawn.
//   2. Job costing divides constantly (revenue per hour, per sq ft, per mile, per crew).
//      Rounding to cents before dividing compounds error across a season of visits.
// Micros carry six decimal places, so a rate survives storage and division intact and
// rounding happens once, at the display or invoice boundary.
//
// WHY `bigint` IN POSTGRES AND `bigint` IN TS
// int4 overflows at $2,147.48 in micros — a single landscape job exceeds it. Every money
// column is `bigint`. On the TS side we use the native `bigint` type rather than `number`:
// Number.MAX_SAFE_INTEGER in micros is about $9.0 billion, which we would never hit, but
// `number` silently permits fractional micros and that is the bug class this file exists
// to prevent. `bigint` makes a non-integer amount a type error instead of a wrong invoice.

/**
 * A monetary amount in integer microdollars. 1 dollar = 1_000_000 micros.
 * Negative values are credits/refunds.
 */
export type Micros = bigint

export const MICROS_PER_DOLLAR = 1_000_000n
export const MICROS_PER_CENT = 10_000n

/** Rounding at a money boundary. Half-away-from-zero matches how invoices are read aloud. */
function divideRounded(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n
  const abs = negative ? -numerator : numerator
  const quotient = abs / denominator
  const remainder = abs % denominator
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient
  return negative ? -rounded : rounded
}

/**
 * Parse a user-entered dollar amount ("1,234.56", "$62", "0.0035") into micros.
 * Returns null on anything unparseable so callers must handle bad input explicitly
 * rather than silently billing 0.
 *
 * Parsed as a decimal string, never via `Number`: 0.1 as a float is not 0.1, and this is
 * the single point where that error would enter the system.
 */
export function dollarsToMicros(input: string | number): Micros | null {
  const raw = typeof input === 'number' ? String(input) : input
  const cleaned = raw.trim().replace(/[$,\s]/g, '')
  if (cleaned === '' || cleaned === '-' || !/^-?\d*\.?\d*$/.test(cleaned)) return null

  const negative = cleaned.startsWith('-')
  const unsigned = negative ? cleaned.slice(1) : cleaned
  const [wholePart = '', fractionPart = ''] = unsigned.split('.')
  if (wholePart === '' && fractionPart === '') return null

  // Pad or truncate the fraction to exactly 6 places, rounding the 7th away from zero.
  const sixPlaces = fractionPart.slice(0, 6).padEnd(6, '0')
  const seventh = fractionPart.charAt(6)
  let micros = BigInt(wholePart || '0') * MICROS_PER_DOLLAR + BigInt(sixPlaces)
  if (seventh !== '' && Number(seventh) >= 5) micros += 1n

  return negative ? -micros : micros
}

/** Micros to a plain decimal string with exactly two places, rounded: 62_500_000n -> "62.50". */
export function microsToDollarString(micros: Micros): string {
  const cents = microsToCents(micros)
  const negative = cents < 0n
  const abs = negative ? -cents : cents
  const whole = abs / 100n
  const fraction = String(abs % 100n).padStart(2, '0')
  return `${negative ? '-' : ''}${whole}.${fraction}`
}

/**
 * Micros to a full-precision decimal string, trailing zeros trimmed: used for unit RATES
 * where two places would destroy the value. 3_500n -> "0.0035".
 */
export function microsToRateString(micros: Micros): string {
  const negative = micros < 0n
  const abs = negative ? -micros : micros
  const whole = abs / MICROS_PER_DOLLAR
  const fraction = String(abs % MICROS_PER_DOLLAR)
    .padStart(6, '0')
    .replace(/0+$/, '')
  const sign = negative ? '-' : ''
  return fraction === '' ? `${sign}${whole}` : `${sign}${whole}.${fraction}`
}

/**
 * An AMOUNT, for display: 62_500_000n -> "$62.50". **Always exactly two decimals.**
 *
 * NO FLOAT PATH. An early version did `Intl.format(Number(...))`, which both round-tripped money
 * through a double — the thing this module exists to forbid — and truncated to two decimals, so a
 * $0.0035/sq-ft rate rendered as "$0.00". The digits are assembled from the integer and grouped
 * by hand.
 *
 * THE FIX FOR THAT OVERSHOT, AND THIS IS THE CORRECTION. The replacement kept full precision
 * whenever a value had sub-cent digits, so an amount could render as "$29.5295" — and
 * `activity-thread.tsx` calls this on a visit's revenue, on the page whose own comment says it
 * gets turned around and screen-shared with a customer during a billing dispute. "$0.00" reads as
 * "the rate was never saved"; "$29.5295" reads as "these people cannot produce an invoice."
 * Both are wrong, in opposite directions.
 *
 * An amount is two decimals, because that is what an amount IS — a per-8,437-sq-ft price of
 * 29_529_500n is $29.53. When the number is per-unit, call `formatRate`, which exists precisely
 * so this function does not have to guess which kind it was handed.
 */
export function formatMicros(micros: Micros): string {
  const body = microsToDollarString(micros)
  const negative = body.startsWith('-')
  const unsigned = negative ? body.slice(1) : body

  const [whole = '0', fraction] = unsigned.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const digits = fraction === undefined ? grouped : `${grouped}.${fraction}`

  return `${negative ? '-' : ''}$${digits}`
}

/**
 * A unit rate at full precision: 3_500n -> "$0.0035".
 *
 * Distinct from `formatMicros` because the two have opposite failure modes. An AMOUNT shown at
 * six decimals looks like a bug ("$62.500000"); a RATE truncated to two loses the value
 * entirely. Call this when the number is per-unit.
 */
export function formatRate(micros: Micros, unit?: string): string {
  const body = microsToRateString(micros)
  const negative = body.startsWith('-')
  const unsigned = negative ? body.slice(1) : body
  const [whole = '0', fraction] = unsigned.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const digits = fraction === undefined ? grouped : `${grouped}.${fraction}`
  const amount = `${negative ? '-' : ''}$${digits}`
  return unit ? `${amount}/${unit}` : amount
}

/**
 * Micros to integer cents, rounded half-away-from-zero.
 * THE ROUNDING BOUNDARY: QuickBooks and every customer-facing invoice accept two decimals
 * only. Round here and nowhere else. See `allocateMicros` for summed line items.
 */
export function microsToCents(micros: Micros): bigint {
  return divideRounded(micros, MICROS_PER_CENT)
}

/** Integer cents to micros. Exact — cents are a subset of micros. */
export function centsToMicros(cents: bigint | number): Micros {
  return BigInt(cents) * MICROS_PER_CENT
}

/**
 * Multiply an amount by a quantity expressed with decimals (labor hours, cubic yards,
 * square feet). Quantity is a decimal STRING to keep floats out of money math entirely.
 * `microsPerUnit` may be fractional-cent — that is the point of this representation.
 */
export function multiplyMicros(microsPerUnit: Micros, quantity: string): Micros | null {
  const parsed = dollarsToMicros(quantity) // reuse the 6-place decimal parser
  if (parsed === null) return null
  return divideRounded(microsPerUnit * parsed, MICROS_PER_DOLLAR)
}

/**
 * Split a total across line items, in MICROS, so the parts sum exactly to the total.
 *
 * UNIT DISCIPLINE: takes micros, returns micros. An earlier version converted to cents
 * internally and returned cents from a signature that said micros — so a $500 job split three
 * ways returned 16_667n per line, which stored in a micro column and rendered as $0.05 on a
 * $500 invoice. A 10,000x under-bill. Its own tests encoded the wrong unit as correct, which is
 * why a green suite did not catch it. Never mix the units in here again.
 *
 * Use `allocateCents` when the destination is an invoice that must reconcile in whole pennies —
 * that is a different, deliberate operation.
 *
 * Largest-remainder method: floor every share, then hand the leftover units to the items with
 * the biggest discarded remainder, so no unit is created or lost.
 */
export function allocateMicros(totalMicros: Micros, weights: readonly bigint[]): Micros[] {
  return allocateUnits(totalMicros, weights)
}

/**
 * Split a total across line items in whole CENTS, so the parts sum exactly to the rounded cent
 * total. Without this an invoice's lines add to a penny more or less than its own total, which
 * QuickBooks rejects and a customer notices.
 */
export function allocateCents(totalMicros: Micros, weights: readonly bigint[]): bigint[] {
  return allocateUnits(microsToCents(totalMicros), weights)
}

/** The largest-remainder split itself, unit-agnostic. Both allocators delegate here. */
function allocateUnits(total: bigint, weights: readonly bigint[]): bigint[] {
  const totalWeight = weights.reduce((sum, w) => sum + w, 0n)
  if (totalWeight === 0n) return weights.map(() => 0n)

  const negative = total < 0n
  const absTotal = negative ? -total : total

  const exact = weights.map((w) => (absTotal * w) / totalWeight)
  const remainders = weights.map((w, i) => ({ i, rem: (absTotal * w) % totalWeight }))

  let distributed = exact.reduce((sum, c) => sum + c, 0n)
  const shares = [...exact]
  remainders.sort((a, b) => (b.rem === a.rem ? a.i - b.i : b.rem > a.rem ? 1 : -1))

  let cursor = 0
  while (distributed < absTotal && remainders.length > 0) {
    const target = remainders[cursor % remainders.length]
    if (target === undefined) break
    shares[target.i] = (shares[target.i] ?? 0n) + 1n
    distributed += 1n
    cursor += 1
  }

  return shares.map((c) => (negative ? -c : c))
}

/**
 * Postgres `bigint` arrives from the driver as a string to avoid precision loss.
 * This is the only sanctioned way to bring a stored amount into the micros domain.
 */
export function dbStringToMicros(value: string): Micros | null {
  if (!/^-?\d+$/.test(value.trim())) return null
  return BigInt(value.trim())
}

/** Micros to the string form the Postgres driver expects for a `bigint` column. */
export function microsToDbString(micros: Micros): string {
  return micros.toString()
}
