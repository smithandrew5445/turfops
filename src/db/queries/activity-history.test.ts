import { describe, expect, it } from 'vitest'

import {
  ACTIVITY_THREAD_FULL_LIMIT,
  activityLimitFor,
  parseActivityHistory,
} from './activity-history'
import { ACTIVITY_THREAD_LIMIT } from './property-activity'

describe('parseActivityHistory', () => {
  it('selects the full history only for exactly "all"', () => {
    expect(parseActivityHistory({ history: 'all' })).toBe('all')
    expect(parseActivityHistory({ history: ['all', 'x'] })).toBe('all')
  })

  it('falls back to recent for anything else, including hostile input', () => {
    expect(parseActivityHistory()).toBe('recent')
    expect(parseActivityHistory({ history: 'ALL' })).toBe('recent')
    expect(parseActivityHistory({ history: "all'; drop table visits;--" })).toBe('recent')
    expect(parseActivityHistory({ history: '1000000' })).toBe('recent')
  })
})

describe('activityLimitFor', () => {
  it('keeps the default page at the thread limit', () => {
    expect(activityLimitFor('recent')).toBe(ACTIVITY_THREAD_LIMIT)
  })

  // An unbounded "all" over a nested read is a slow screen for a long-tenured account.
  it('bounds the full history', () => {
    expect(activityLimitFor('all')).toBe(ACTIVITY_THREAD_FULL_LIMIT)
    expect(ACTIVITY_THREAD_FULL_LIMIT).toBeGreaterThan(ACTIVITY_THREAD_LIMIT)
  })
})
