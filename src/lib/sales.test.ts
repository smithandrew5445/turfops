import { describe, expect, it } from 'vitest'

import { type PricedLine, priceText, yearlyValue } from './quotes'
import { assembleResults, type SalesLead } from './sales'

const line = (dollars: number, unit: PricedLine['unit'], timesPerYear = 1): PricedLine => ({ priceMicros: BigInt(dollars) * 1_000_000n, unit, timesPerYear })

describe('what a quote costs, in words', () => {
  it('adds up one-time work, and never adds visits that happen on different days', () => {
    expect(priceText([line(120, 'once'), line(410, 'visit', 26), line(685, 'visit', 14), line(30, 'once')])).toBe('$410.00 and $685.00 each visit, plus $150.00 one time')
    expect(priceText([line(900, 'season')])).toBe('$900.00 each season')
  })

  it('is worth a year of the work', () => {
    expect(yearlyValue([line(120, 'once'), line(45, 'visit', 26), line(200, 'month', 7)])).toBe(2_690_000_000n)
  })
})

describe('how sales are going', () => {
  const lead = (over: Partial<SalesLead>): SalesLead => ({
    id: 'x', name: 'X', stage: 'won', source: 'referral', lostReason: null, receivedOn: '2026-06-01', closedOn: '2026-06-10', quote: null, ...over,
  })
  const quote = (dollars: number, over: Partial<NonNullable<SalesLead['quote']>> = {}) =>
    ({ lines: [line(dollars, 'visit', 10)], status: 'accepted' as const, writtenLabel: 'Jun 2, 2026', isExpired: false, ...over })

  it('counts what closed in the period, and says which wins had no price', () => {
    const results = assembleResults([
      lead({ quote: quote(50) }),
      lead({}),
      lead({ stage: 'lost', lostReason: 'price', quote: quote(99, { status: 'declined' }) }),
      lead({ stage: 'lost', lostReason: 'price', closedOn: '2025-01-01', receivedOn: '2025-01-01' }),
      lead({ stage: 'contacted', source: 'social', closedOn: null }),
    ], '2026-01-01')
    expect(results).toMatchObject({ won: 2, lost: 1, wonLabel: '$500.00', wonWithoutQuote: 1, reasons: [{ label: 'Price was too high', count: 1 }], waiting: [] })
    expect(results.sources).toEqual([
      { label: 'Referral', leads: 3, won: 2, wonLabel: '$500.00' },
      { label: 'Social media', leads: 1, won: 0, wonLabel: '$0.00' },
    ])
  })

  it('lists open quotes however old, with a yes first', () => {
    const open = { stage: 'quoted' as const, closedOn: null, receivedOn: '2024-01-01' }
    const results = assembleResults([
      lead({ ...open, name: 'Waiting', quote: quote(10, { status: 'open' }) }),
      lead({ ...open, name: 'Late', quote: quote(10, { status: 'open', isExpired: true }) }),
      lead({ ...open, name: 'Yes', quote: quote(20) }),
    ], '2026-01-01')
    expect(results.waiting.map((row) => [row.name, row.isAccepted, row.isExpired])).toEqual([['Yes', true, false], ['Waiting', false, false], ['Late', false, true]])
    expect(results.waitingLabel).toBe('$400.00')
  })
})
