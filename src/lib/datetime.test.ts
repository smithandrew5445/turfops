import { describe, expect, it } from 'vitest'

import {
  BUSINESS_TIME_ZONE,
  BUSINESS_TIME_ZONE_ABBREVIATION,
  BUSINESS_TIME_ZONE_NAME,
  businessLocalDate,
} from './datetime'
describe('businessLocalDate', () => {
  it('returns the BUSINESS day, not the UTC day, during the evening offset window', () => {
    // 2026-08-21 01:30 UTC is still Aug 20 in America/Chicago (20:30 CDT). The naive
    // `toISOString().slice(0,10)` returns Aug 21 here, which showed an office user reviewing
    // the evening's work TOMORROW's route with today's completed stops missing.
    const evening = new Date('2026-08-21T01:30:00Z')
    expect(evening.toISOString().slice(0, 10)).toBe('2026-08-21')
    expect(businessLocalDate(evening)).toBe('2026-08-20')
  })

  it('returns the business day during a 4am snow event', () => {
    // 09:00 UTC on Feb 3 is 04:00 EST — the same calendar day locally. The failure mode is
    // the reverse case above, but a plow shift is exactly when being off by one costs money.
    const snowMorning = new Date('2026-02-03T09:00:00Z')
    expect(businessLocalDate(snowMorning)).toBe('2026-02-03')
  })

  it('is ISO-ordered so it sorts and matches a Postgres date column', () => {
    expect(businessLocalDate(new Date('2026-08-21T16:00:00Z'))).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('the business time zone', () => {
  it('defaults to Central, where the operation is', () => {
    expect(BUSINESS_TIME_ZONE).toBe('America/Chicago')
  })

  // The generic name, never "CDT"/"CST": a label that flips twice a year reads as a change
  // to the data when nothing changed.
  it('is labelled without a daylight-saving suffix', () => {
    expect(BUSINESS_TIME_ZONE_NAME).toBe('Central Time')
    expect(BUSINESS_TIME_ZONE_ABBREVIATION).toBe('CT')
  })
})
