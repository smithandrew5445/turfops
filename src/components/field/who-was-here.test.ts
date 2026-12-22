import { describe, expect, it } from 'vitest'

import { parseWhoWasHere, resolveWhoWasHere, WHO_WAS_HERE_MAX } from './who-was-here'

describe('who was here', () => {
  it('uses the previous stop’s names until the crew touches the box', () => {
    expect(resolveWhoWasHere(null, 'Sam, Alex')).toBe('Sam, Alex')
    expect(resolveWhoWasHere('Sam', 'Sam, Alex')).toBe('Sam')
    expect(resolveWhoWasHere(null, null)).toBe('')
  })

  it('does not bring the names back after the crew cleared them', () => {
    expect(resolveWhoWasHere('', 'Sam, Alex')).toBe('')
  })

  it('cuts a stored value to length, and ignores one that is not text', () => {
    expect(parseWhoWasHere('x'.repeat(WHO_WAS_HERE_MAX + 5))).toHaveLength(WHO_WAS_HERE_MAX)
    expect(parseWhoWasHere('')).toBe('')
    expect(parseWhoWasHere(undefined)).toBeNull()
    expect(parseWhoWasHere(3)).toBeNull()
  })
})
