import { describe, expect, it } from 'vitest'

import {
  RISKY_AFTER_MS,
  STALE_AFTER_MS,
  formatFetchedAt,
  routeFreshness,
} from './route-freshness'

// Every one of these fails if the staleness decision breaks, which is the bar docs/standards.md
// sets. The branch that matters most is the unparseable one: it is the only case where getting it
// wrong produces SILENCE on a document of unknown age.

const RENDERED = '2026-08-22T10:00:00.000Z'
const RENDERED_MS = Date.parse(RENDERED)

describe('routeFreshness', () => {
  it('is live for a document rendered a moment ago', () => {
    expect(routeFreshness({ renderedAtIso: RENDERED, nowMs: RENDERED_MS + 1_500 })).toEqual({
      kind: 'live',
    })
  })

  it('is still live one millisecond under the threshold — the notice must not appear during normal use', () => {
    const result = routeFreshness({
      renderedAtIso: RENDERED,
      nowMs: RENDERED_MS + STALE_AFTER_MS - 1,
    })
    expect(result.kind).toBe('live')
  })

  it('is saved exactly at the threshold', () => {
    expect(routeFreshness({ renderedAtIso: RENDERED, nowMs: RENDERED_MS + STALE_AFTER_MS })).toEqual(
      { kind: 'saved', ageMs: STALE_AFTER_MS },
    )
  })

  it('escalates to risky once the copy is old enough to have missed a cancellation', () => {
    expect(routeFreshness({ renderedAtIso: RENDERED, nowMs: RENDERED_MS + RISKY_AFTER_MS })).toEqual(
      { kind: 'risky', ageMs: RISKY_AFTER_MS },
    )
  })

  it('treats a yesterday copy as risky', () => {
    const result = routeFreshness({
      renderedAtIso: RENDERED,
      nowMs: RENDERED_MS + 20 * 3_600_000,
    })
    expect(result.kind).toBe('risky')
  })

  it('treats an unparseable render time as risky, never as live', () => {
    // The dangerous alternative is a document of unknown age rendering with no notice at all.
    expect(routeFreshness({ renderedAtIso: 'not-a-timestamp', nowMs: RENDERED_MS }).kind).toBe(
      'risky',
    )
  })

  it('treats a device clock running behind the server as live, not as an error', () => {
    // Crew tablets drift. A document cannot be stale for being too NEW, and clamping to zero is
    // the only honest answer.
    expect(routeFreshness({ renderedAtIso: RENDERED, nowMs: RENDERED_MS - 90_000 })).toEqual({
      kind: 'live',
    })
  })
})

describe('formatFetchedAt', () => {
  it('renders a clock time with a lowercase meridiem', () => {
    // Constructed from local parts so the assertion does not depend on the runner's zone — the
    // point under test is the FORMAT, not the conversion.
    const local = new Date(2026, 7, 22, 6, 12).toISOString()
    expect(formatFetchedAt(local)).toBe('6:12am')
  })

  it('renders an afternoon time', () => {
    const local = new Date(2026, 7, 22, 15, 4).toISOString()
    expect(formatFetchedAt(local)).toBe('3:04pm')
  })

  it('returns null rather than "Invalid Date" for an unparseable value', () => {
    expect(formatFetchedAt('nonsense')).toBeNull()
  })
})
