'use client'

import { useActionState } from 'react'
import { useFormStatus } from 'react-dom'
import { ChevronDown, ChevronUp } from 'lucide-react'

import { submitReorderRouteForm } from '@/actions/visits'
import { canMove, reorderedIds, type OrderableStop } from './route-order-view-model'

// PER-ROW REORDER CONTROLS FOR THE DAY BOARD (TURF-068).
//
// 'use client' IS JUSTIFIED narrowly: `useActionState` surfaces a rejection inline instead of
// navigating, and `useFormStatus` disables the pair while one is in flight. WITHOUT JAVASCRIPT both
// buttons still work — they are native submit buttons in a native form POSTing to a Server Action
// (ADR-0002) — and the whole intended order travels in a hidden field, so the degraded path is a full
// page reload with the same result, not a broken control.
//
// TWO BUTTONS, NOT DRAG-AND-DROP. Drag is the flashier demo and the wrong call: a native <button> is
// keyboard-operable and announced for free (docs/standards.md § Accessibility — semantic HTML
// first), an accessible drag implementation needs exactly this as its keyboard affordance anyway, and
// the real edit on a rain day is "this one goes earlier", which is one tap either way. The
// arithmetic is in `route-order-view-model.ts` and unit-tested there.
//
// THE WHOLE ORDER IS SUBMITTED, not "move visit X up". `reorderRoute` takes the full list because
// that is idempotent under the double-tap this board invites, and because a stale client then fails
// loudly rather than reordering whatever now sits in position 3.
//
// WHY THE ERROR IS RENDERED PER ROW rather than once per crew: the failure this actually produces is
// `VISIT_REORDER_STALE`, which means the day changed under the operator. Showing that beside the
// button they just pressed is what makes "reload" obviously the next step; a message at the top of a
// column of eleven rows reads as a page-level problem with no clear subject.

export function RouteOrderActions({
  stops,
  index,
  scheduledDate,
  crewId,
}: {
  /** The crew's stops IN THEIR CURRENT ORDER — the same array the column renders. */
  stops: readonly OrderableStop[]
  index: number
  scheduledDate: string
  crewId: string
}) {
  const [state, formAction] = useActionState(submitReorderRouteForm, {})

  const up = reorderedIds(stops, index, 'up')
  const down = reorderedIds(stops, index, 'down')

  // NOTHING AT ALL ON A DAY THAT CANNOT BE REORDERED — one stop, or none. Two disabled buttons on a
  // single-stop day is chrome offering an action that does not exist.
  if (up === null && down === null) return null

  const error = state.result !== undefined && !state.result.ok ? state.result.error : null

  return (
    <div className="relative">
      <form action={formAction} className="flex flex-col items-center">
        <input type="hidden" name="scheduledDate" value={scheduledDate} />
        <input type="hidden" name="crewId" value={crewId} />

        {/* THE ORDER GOES IN A HIDDEN FIELD, and which order depends on which button was pressed.
            `formAction` on a submit button overrides the form's — but the VALUE has to differ too, so
            each button carries its own resulting order as its own `value` on a shared field name.
            One field, two buttons, one submitted value: whichever button was pressed.

            `name` on a <button> submits its value, which is how one form expresses two moves without
            JavaScript deciding anything. */}
        <MoveButton
          name="visitIds"
          value={up === null ? '' : up.join(',')}
          disabled={!canMove(stops, index, 'up')}
          label="Move this stop earlier"
        >
          <ChevronUp aria-hidden="true" className="size-3.5" />
        </MoveButton>

        <MoveButton
          name="visitIds"
          value={down === null ? '' : down.join(',')}
          disabled={!canMove(stops, index, 'down')}
          label="Move this stop later"
        >
          <ChevronDown aria-hidden="true" className="size-3.5" />
        </MoveButton>
      </form>

      {error === null ? null : (
        // `role="status"` rather than `alert`: this is the outcome of an action the operator just
        // took, and an assertive interruption on a routine reorder is noise. It is also not
        // `getByRole('alert')`-collidable with Next's own route announcer, which the board's other
        // forms hit (see equipment.spec.ts).
        <p role="status" className="absolute top-0 left-full z-10 ml-1 w-60 rounded-sm border border-danger bg-surface p-2 text-xs text-danger-ink">
          {error.message}
        </p>
      )}
    </div>
  )
}

/**
 * One move button.
 *
 * ICON PLUS AN ACCESSIBLE NAME, never an icon alone. `aria-label` carries the whole meaning because
 * a chevron is not a word, and `title` repeats it so a sighted mouse user gets the same sentence on
 * hover (docs/standards.md § Accessibility: an icon-only control needs a name).
 *
 * DISABLED IS DERIVED, not styled-to-look-disabled: a real `disabled` attribute is what keeps a
 * keyboard user from tabbing to a control that cannot act, and it is what makes the first row's
 * "earlier" button honest rather than a POST the server refuses.
 */
function MoveButton({
  name,
  value,
  disabled,
  label,
  children,
}: {
  name: string
  value: string
  disabled: boolean
  label: string
  children: React.ReactNode
}) {
  // Both buttons go inert while either is in flight. Without this, a fast second click submits the
  // order computed from the PRE-move render — which the action would reject as stale, correctly, but
  // the operator would see an error for having done a normal thing quickly.
  const { pending } = useFormStatus()

  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={disabled || pending}
      aria-label={label}
      title={label}
      className="inline-flex size-6 items-center justify-center rounded-sm border border-hairline-strong bg-surface text-ink hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-hairline-strong disabled:hover:text-ink"
    >
      {children}
    </button>
  )
}
