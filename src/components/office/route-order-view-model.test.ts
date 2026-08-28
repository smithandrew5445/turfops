import { describe, expect, it } from 'vitest'

import { canMove, reorderedIds } from './route-order-view-model'

// The move arithmetic, with no browser and no database. Every boundary is here because an off-by-one
// in a reorder is the kind of bug that looks like it works — the list changes, just not the way the
// operator asked.

const DAY = [{ visitId: 'a' }, { visitId: 'b' }, { visitId: 'c' }, { visitId: 'd' }]

describe('reorderedIds', () => {
  it('swaps a stop with the one before it', () => {
    expect(reorderedIds(DAY, 2, 'up')).toEqual(['a', 'c', 'b', 'd'])
  })

  it('swaps a stop with the one after it', () => {
    expect(reorderedIds(DAY, 1, 'down')).toEqual(['a', 'c', 'b', 'd'])
  })

  it('moving stop N up and stop N-1 down are the same order', () => {
    // Not a tautology worth skipping: these are the two buttons an operator sees on adjacent rows,
    // and if they disagree the list "jumps" depending on which row you clicked.
    expect(reorderedIds(DAY, 2, 'up')).toEqual(reorderedIds(DAY, 1, 'down'))
  })

  it('refuses to move the first stop up', () => {
    // NULL, not the unchanged list. A no-op POST that reports success teaches the operator the
    // button is broken on the one row where it is correctly refusing.
    expect(reorderedIds(DAY, 0, 'up')).toBeNull()
  })

  it('refuses to move the last stop down', () => {
    expect(reorderedIds(DAY, DAY.length - 1, 'down')).toBeNull()
  })

  it('refuses a single-stop day in either direction', () => {
    // A day with one stop has an order of exactly one, and offering a control on it is a lie.
    expect(reorderedIds([{ visitId: 'a' }], 0, 'up')).toBeNull()
    expect(reorderedIds([{ visitId: 'a' }], 0, 'down')).toBeNull()
  })

  it('refuses an empty day', () => {
    expect(reorderedIds([], 0, 'up')).toBeNull()
  })

  it('refuses an index off the end, and a negative one', () => {
    // The index reaches this function from a rendered list, so it should always be in range — which
    // is exactly why it is worth pinning. A stale render plus a stop rescheduled away is how it
    // stops being true.
    expect(reorderedIds(DAY, 4, 'up')).toBeNull()
    expect(reorderedIds(DAY, -1, 'down')).toBeNull()
  })

  it('refuses a non-integer index rather than swapping something adjacent', () => {
    expect(reorderedIds(DAY, 1.5, 'up')).toBeNull()
  })

  it('returns every id exactly once, so no stop is dropped or duplicated', () => {
    // THE INVARIANT THAT MATTERS MOST. `reorderRoute` rejects a list that is not exactly the day's
    // stops, so a move that dropped or duplicated an id would fail server-side — but it would fail
    // as "this day changed while you were looking at it", which sends the operator to reload a page
    // that was never stale. A wrong error message on a correct refusal is its own defect.
    const result = reorderedIds(DAY, 1, 'down')
    expect(result).not.toBeNull()
    expect([...(result ?? [])].sort()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('does not mutate the stops it was given', () => {
    // The caller renders from this array. Mutating it would reorder the list under React mid-render.
    const stops = [{ visitId: 'a' }, { visitId: 'b' }]
    reorderedIds(stops, 0, 'down')
    expect(stops.map((stop) => stop.visitId)).toEqual(['a', 'b'])
  })
})

describe('canMove', () => {
  it('agrees with reorderedIds at every position and direction', () => {
    // The disabled state is DERIVED from the move rather than restated as `index > 0`, and this is
    // the assertion that keeps it that way. A future rule — a completed stop cannot move, say —
    // added to one and not the other would show an enabled button the server refuses.
    for (let index = 0; index < DAY.length; index += 1) {
      for (const direction of ['up', 'down'] as const) {
        expect(canMove(DAY, index, direction)).toBe(reorderedIds(DAY, index, direction) !== null)
      }
    }
  })

  it('is false at both ends and true in the middle', () => {
    expect(canMove(DAY, 0, 'up')).toBe(false)
    expect(canMove(DAY, 0, 'down')).toBe(true)
    expect(canMove(DAY, 3, 'up')).toBe(true)
    expect(canMove(DAY, 3, 'down')).toBe(false)
  })
})
