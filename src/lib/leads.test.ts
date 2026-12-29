import { describe, expect, it } from 'vitest'

import { nextFollowUp } from './leads'

describe('nextFollowUp', () => {
  const today = '2026-12-30'
  it.each([
    ['picks a day when left blank', 'contacted', null, null, '2027-01-01'],
    ['gives a quote longer', 'quoted', null, null, '2027-01-03'],
    ['moves on from a date that has come', 'contacted', '2026-12-28', '2026-12-28', '2027-01-01'],
    ['keeps a date someone chose', 'contacted', '2027-02-01', '2026-12-28', '2027-02-01'],
    ['keeps an unchanged date still ahead', 'quoted', '2027-01-20', '2027-01-20', '2027-01-20'],
    ['keeps today when today was chosen', 'contacted', today, '2026-12-28', today],
  ] as const)('%s', (_name, stage, chosen, previous, expected) => {
    expect(nextFollowUp({ stage, chosen, previous, today })).toBe(expected)
  })
})
