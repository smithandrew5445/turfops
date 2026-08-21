// Money is integer cents everywhere in this system. `0.1 + 0.2 !== 0.3` would otherwise
// appear on a customer invoice. All conversion between cents and human-facing decimals
// goes through this file — no ad-hoc `/ 100` anywhere else.

/** A monetary amount in integer cents. Negative values are credits/refunds. */
export type Cents = number

const CENTS_PER_DOLLAR = 100

export function isCents(value: number): boolean {
  return Number.isInteger(value)
}

/**
 * Parse a user-entered dollar amount ("1,234.56", "$62", "62.5") into integer cents.
 * Returns null on anything unparseable so callers must handle bad input explicitly
 * rather than silently billing 0.
 */
export function dollarsToCents(input: string | number): Cents | null {
  const raw = typeof input === 'number' ? String(input) : input
  const cleaned = raw.trim().replace(/[$,\s]/g, '')
  if (cleaned === '' || !/^-?\d*\.?\d*$/.test(cleaned)) return null

  const value = Number(cleaned)
  if (!Number.isFinite(value)) return null

  // Round through a string-free integer path: scale then round half-away-from-zero, which
  // matches how invoices are read aloud. Math.round alone biases negatives upward.
  const scaled = value * CENTS_PER_DOLLAR
  return scaled < 0 ? -Math.round(-scaled) : Math.round(scaled)
}

/** Cents to a plain decimal string, always two places: 6250 -> "62.50". */
export function centsToDollarString(cents: Cents): string {
  const negative = cents < 0
  const abs = Math.abs(cents)
  const whole = Math.trunc(abs / CENTS_PER_DOLLAR)
  const fraction = String(abs % CENTS_PER_DOLLAR).padStart(2, '0')
  return `${negative ? '-' : ''}${whole}.${fraction}`
}

/** Cents to a localized currency string for display: 6250 -> "$62.50". */
export function formatCents(cents: Cents, locale = 'en-US', currency = 'USD'): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
  }).format(cents / CENTS_PER_DOLLAR)
}

/**
 * Postgres `numeric` arrives from the driver as a string to avoid precision loss.
 * This is the only sanctioned way to bring one into the cents domain.
 */
export function numericStringToCents(value: string): Cents | null {
  return dollarsToCents(value)
}

/** Cents to a `numeric(12,2)`-compatible string for storage. */
export function centsToNumericString(cents: Cents): string {
  return centsToDollarString(cents)
}
