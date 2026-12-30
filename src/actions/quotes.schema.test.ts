import { describe, expect, it } from 'vitest'

import { saveQuoteSchema } from './quotes.schema'

const LEAD_ID = '66666666-6666-4666-8666-666666666666'

describe('the quote form', () => {
  const parse = (values: Record<string, string>) => saveQuoteSchema.safeParse({ leadId: LEAD_ID, ...values })
  const problems = (values: Record<string, string>) => parse(values).error?.issues.map((issue) => issue.path.join('.'))

  it('skips blank lines and counts one-time work once', () => {
    const result = parse({ 'description-0': 'Mow', 'price-0': '$45', 'unit-0': 'visit', 'times-0': '26', 'description-1': '', 'price-1': '', 'unit-1': 'visit', 'description-2': 'Cleanup', 'price-2': '120.50', 'unit-2': 'once', 'times-2': '9' })
    expect(result.data?.lines).toEqual([
      { description: 'Mow', priceMicros: 45_000_000n, unit: 'visit', timesPerYear: 26 },
      { description: 'Cleanup', priceMicros: 120_500_000n, unit: 'once', timesPerYear: 1 },
    ])
    expect(result.data?.send).toBe(false)
  })

  it.each([
    [{}, ['description-0']],
    [{ 'description-0': 'Mow' }, ['price-0']],
    [{ 'price-0': '45', 'unit-0': 'once' }, ['description-0']],
    [{ 'description-0': 'Mow', 'price-0': '45.005', 'unit-0': 'once' }, ['price-0']],
    [{ 'description-0': 'Mow', 'price-0': '-5', 'unit-0': 'once' }, ['price-0']],
    [{ 'description-0': 'Mow', 'price-0': '45', 'unit-0': 'hourly' }, ['unit-0']],
    [{ 'description-0': 'Mow', 'price-0': '45', 'unit-0': 'visit' }, ['times-0']],
    [{ 'description-0': 'Mow', 'price-0': '45', 'unit-0': 'visit', 'times-0': '400' }, ['times-0']],
  ])('points at the box that needs fixing: %o', (values, expected) => {
    expect(problems(values as Record<string, string>)).toEqual(expected)
  })
})
