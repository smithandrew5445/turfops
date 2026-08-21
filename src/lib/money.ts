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

/** Micros to a localized currency string for display: 62_500_000n -> "$62.50". */
export function formatMicros(micros: Micros, locale = 'en-US', currency = 'USD'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(
    Number(microsToDollarString(micros)),
  )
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
 * Split a total across line items so the ROUNDED cents of the parts sum exactly to the
 * rounded cents of the total. Without this, an invoice's lines can add to a penny more or
 * less than its total — which QuickBooks rejects and a customer notices.
 *
 * Largest-remainder method: floor every share, then hand the leftover pennies to the
 * items with the biggest discarded remainder.
 */
export function allocateMicros(totalMicros: Micros, weights: readonly bigint[]): bigint[] {
  const totalWeight = weights.reduce((sum, w) => sum + w, 0n)
  if (totalWeight === 0n) return weights.map(() => 0n)

  const totalCents = microsToCents(totalMicros)
  const negative = totalCents < 0n
  const absTotal = negative ? -totalCents : totalCents

  const exact = weights.map((w) => (absTotal * w) / totalWeight)
  const remainders = weights.map((w, i) => ({
    i,
    rem: (absTotal * w) % totalWeight,
  }))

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
