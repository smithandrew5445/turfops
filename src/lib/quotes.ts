import { formatMicros, type Micros } from './money'

// WHAT A QUOTE SAYS (TURF-093). Shared by the schema, the actions and both the owner's and customer's screens.

export const QUOTE_UNITS = ['once', 'visit', 'month', 'season'] as const
export type QuoteUnit = (typeof QUOTE_UNITS)[number]

export const QUOTE_UNIT_LABEL: Readonly<Record<QuoteUnit, string>> = {
  once: 'One time',
  visit: 'Each visit',
  month: 'Each month',
  season: 'Each season',
}

/** Work priced by the visit or the month needs a count before anyone can say what it is worth. */
export const needsTimes = (unit: QuoteUnit) => unit === 'visit' || unit === 'month'

/** `replaced` means the owner wrote a newer one. Expiry is a date, not a status, so nothing has to run. */
export const QUOTE_STATUSES = ['open', 'accepted', 'declined', 'replaced'] as const
export type QuoteStatus = (typeof QUOTE_STATUSES)[number]

export const QUOTE_GOOD_FOR_DAYS = 30

export type PricedLine = { unit: QuoteUnit; priceMicros: Micros; timesPerYear: number }

/**
 * "$45.00 each visit, plus $120.00 one time". Only one-time work is added up: mowing and plowing are both
 * charged by the visit, but never on the same one, so their sum is a price nobody will ever pay.
 */
export function priceText(lines: readonly PricedLine[]): string {
  return QUOTE_UNITS.flatMap((unit) => {
    const mine = lines.filter((line) => line.unit === unit)
    if (mine.length === 0) return []
    const prices = unit === 'once'
      ? formatMicros(mine.reduce((sum, line) => sum + line.priceMicros, 0n))
      : new Intl.ListFormat('en-US').format(mine.map((line) => formatMicros(line.priceMicros)))
    return `${prices} ${QUOTE_UNIT_LABEL[unit].toLowerCase()}`
  })
    // What they will pay again and again first, then the one-off.
    .sort((a, b) => Number(a.endsWith('one time')) - Number(b.endsWith('one time')))
    .join(', plus ')
}

/** What the work brings in over a year. For the owner's totals only, never shown to a customer. */
export const yearlyValue = (lines: readonly PricedLine[]): Micros =>
  lines.reduce((sum, line) => sum + line.priceMicros * BigInt(line.timesPerYear), 0n)
