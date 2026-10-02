import { describe, expect, it } from 'vitest'

import { completeVisitSchema } from '@/actions/visits.schema'
import { ACCUMULATION_PRESETS, accumulationAfterTap, parseAccumulation } from './accumulation'

describe('accumulation presets', () => {
  it('starts at a salt-only run and tops out at a capped deep storm', () => {
    expect(ACCUMULATION_PRESETS[0]?.value).toBe('0')
    expect(ACCUMULATION_PRESETS.at(-1)?.value).toBe('12')
  })

  it('stores whole inches only — nobody measures half an inch with a stick', () => {
    for (const preset of ACCUMULATION_PRESETS) expect(preset.value).toMatch(/^\d+$/)
  })

  // The control and the action must agree, or every tap produces a payload the server rejects.
  it('produces only values the completeVisit schema accepts', () => {
    for (const preset of ACCUMULATION_PRESETS) {
      const shape = completeVisitSchema.shape.accumulationInches
      expect(shape.safeParse(preset.value).success).toBe(true)
    }
  })
})

describe('accumulationAfterTap', () => {
  it('selects a tier, and re-tapping it clears it', () => {
    expect(accumulationAfterTap(null, '3')).toBe('3')
    expect(accumulationAfterTap('3', '3')).toBeNull()
    expect(accumulationAfterTap('3', '6')).toBe('6')
  })

  it('ignores a value that is not a preset', () => {
    expect(accumulationAfterTap('3', '7.5')).toBe('3')
  })
})

describe('parseAccumulation', () => {
  it('keeps a stored preset and drops anything else from an old or tampered draft', () => {
    expect(parseAccumulation('4')).toBe('4')
    expect(parseAccumulation('4.5')).toBeNull()
    expect(parseAccumulation(4)).toBeNull()
    expect(parseAccumulation(undefined)).toBeNull()
  })
})
