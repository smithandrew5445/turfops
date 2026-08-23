import { describe, expect, it } from 'vitest'

import { completeVisitSchema } from '@/actions/visits.schema'

import { CREW_SIZE_MAX, CREW_SIZE_MIN, parseCrewSize, resolveInitialCrewSize } from './crew-size'

// TURF-020, criterion 5: the crew screen captures crew size with a stepper.

describe('the bounds agree across all three layers', () => {
  // THE FAILURE THIS PREVENTS IS SILENT. A stepper that steps to 25 against a constraint that stops
  // at 20 produces a completion the crew cannot save and cannot diagnose — the Complete button just
  // refuses, in a truck, at 4am. The database is the guarantee; these constants only exist to keep
  // the crew from ever reaching a value it would reject.
  it.each([CREW_SIZE_MIN, 2, CREW_SIZE_MAX])('the schema accepts %i', (size) => {
    const parsed = completeVisitSchema.shape.crewSize.safeParse(size)
    expect(parsed.success).toBe(true)
  })

  it.each([CREW_SIZE_MIN - 1, CREW_SIZE_MAX + 1])('the schema rejects %i', (size) => {
    const parsed = completeVisitSchema.shape.crewSize.safeParse(size)
    expect(parsed.success).toBe(false)
  })
})

describe('resolveInitialCrewSize', () => {
  it('carries the day’s established count forward', () => {
    // The whole reason this is not just `1`: a crew of three does not become a crew of one between
    // stops, and a default that charges two taps for the honest answer at every stop is a default
    // that gets ignored — which silently divides the day's cost by three.
    expect(resolveInitialCrewSize([3, 3])).toBe(3)
  })

  it('uses the MOST RECENT completed stop, not the first', () => {
    // Someone left at noon. The afternoon stops are a crew of two, and the count must follow the
    // truck rather than the morning.
    expect(resolveInitialCrewSize([3, 3, 2])).toBe(2)
  })

  it('falls back to one on the first stop of the day', () => {
    expect(resolveInitialCrewSize([])).toBe(CREW_SIZE_MIN)
  })

  it('skips historical rows that predate the column', () => {
    // Nulls are rows completed before TURF-020 added `crew_size`. Treating one as zero, or letting it
    // win over a real count behind it, would send the stepper back to 1 mid-route.
    expect(resolveInitialCrewSize([2, null])).toBe(2)
    expect(resolveInitialCrewSize([null, null])).toBe(CREW_SIZE_MIN)
  })

  it('clamps a value the database should never have held', () => {
    // Rows written before `visits_crew_size_plausible` existed could hold anything. Feeding one
    // through unclamped would put the stepper outside its own bounds — both buttons enabled at a
    // value the schema rejects.
    expect(resolveInitialCrewSize([99])).toBe(CREW_SIZE_MAX)
    expect(resolveInitialCrewSize([0])).toBe(CREW_SIZE_MIN)
    expect(resolveInitialCrewSize([-4])).toBe(CREW_SIZE_MIN)
  })

  it('skips a non-integer rather than rounding it', () => {
    // 2.5 people is not a measurement, it is a corrupted row. Rounding it would launder bad data
    // into a plausible-looking default.
    expect(resolveInitialCrewSize([2.5, null])).toBe(CREW_SIZE_MIN)
  })
})

describe('parseCrewSize', () => {
  it('accepts a value inside the bounds', () => {
    expect(parseCrewSize(3)).toBe(3)
  })

  it.each([
    ['a string', '3'],
    ['a float', 2.5],
    ['zero', 0],
    ['above the max', 21],
    ['NaN', Number.NaN],
    ['null', null],
    ['undefined', undefined],
    ['an object', {}],
  ])('rejects %s', (_label, value) => {
    // This reads back from `localStorage`, which survives an app version change and a tablet the
    // crew shares. Anything unusable must degrade to "not set" — which the stepper replaces with the
    // day's resolved count — rather than reaching a check constraint.
    expect(parseCrewSize(value)).toBeNull()
  })
})
