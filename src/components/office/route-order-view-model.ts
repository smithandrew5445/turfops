// MOVING A STOP IN THE DAY'S ORDER (TURF-068) — the pure part, so it can be tested without a
// browser, a database or a session.
//
// WHY BUTTONS AND NOT DRAG-AND-DROP. Drag is the flashier demo and it is the wrong call here:
//
//  1. **Accessibility.** docs/standards.md § Accessibility says semantic HTML first. A native
//     <button> is keyboard-operable, announced, and works with a screen reader for free. An
//     accessible drag implementation needs a parallel keyboard affordance anyway — which is this —
//     so drag is strictly additional surface, not an alternative.
//  2. **It works without JavaScript.** Each move is a form submission to a Server Action. A drag
//     handle is inert until a bundle loads.
//  3. **The real edit is small.** A rain day moves one stop, or swaps two. Dragging shines when
//     re-sorting a whole list; "this one goes earlier" is one tap either way.
//
// The move is computed HERE and the whole resulting order is submitted, because `reorderRoute` takes
// the full ordered list rather than a relative move — see `reorderRouteSchema` for why (idempotency
// on a double-tapped board, and a stale client failing loudly instead of reordering the wrong stop).

/** The minimum a caller needs to render and reorder a row. Structural, so `BoardStop` satisfies it. */
export type OrderableStop = {
  visitId: string
}

/**
 * The ids of `stops` with the one at `index` moved one place earlier or later.
 *
 * RETURNS NULL WHEN THE MOVE IS IMPOSSIBLE — the first stop moving up, the last moving down, an
 * index off the end, or a list too short to reorder. Null rather than the unchanged array, because
 * the caller has to distinguish "no move to make" (render the button disabled) from "here is the new
 * order" (submit it). Returning the input unchanged would have the UI POST a no-op and report
 * success, which teaches an operator that the button does nothing on the very row where it is
 * correctly refusing.
 */
export function reorderedIds(
  stops: readonly OrderableStop[],
  index: number,
  direction: 'up' | 'down',
): readonly string[] | null {
  if (stops.length < 2) return null
  if (!Number.isInteger(index) || index < 0 || index >= stops.length) return null

  const target = direction === 'up' ? index - 1 : index + 1
  if (target < 0 || target >= stops.length) return null

  const ids = stops.map((stop) => stop.visitId)
  const moved = ids[index]
  const displaced = ids[target]
  // Both are in range by the guards above; the checks satisfy `noUncheckedIndexedAccess` without
  // asserting, which this codebase does not do.
  if (moved === undefined || displaced === undefined) return null

  ids[index] = displaced
  ids[target] = moved
  return ids
}

/**
 * Whether a row can move in a direction — the disabled state, derived from the same rule as the move
 * itself rather than restated as `index > 0`.
 *
 * Restating it is how the button and the action end up disagreeing: a future rule (say, a completed
 * stop cannot move) would have to be added in two places and would be added in one.
 */
export function canMove(
  stops: readonly OrderableStop[],
  index: number,
  direction: 'up' | 'down',
): boolean {
  return reorderedIds(stops, index, direction) !== null
}
