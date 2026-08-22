'use client'

// THE STANDING-NOTE EDITOR — inline on the property record, not a route. JUDGEMENT CALL 1.
//
// The alternative was `/properties/[id]/edit`, which is how `/equipment/[id]/edit` works and which
// this ticket also ships (for the other eight fields). Crew notes are the one field that does not
// belong there, for four reasons:
//
//  1. THE EDIT SHAPE IS ONE LINE AT A TIME. The owner learns a single fact about a single property
//     at 4pm — "the dog escapes", "gate code changed to 2290" — and that is the whole edit. A route
//     costs a navigation, a full form render, a save, and a navigation back, five interactions to
//     add nine words. The consistency argument loses to a 5:1 interaction cost on the app's
//     most-edited field.
//  2. THE CONTEXT IS THE POINT. Editing in place keeps the existing notes, the flags, and the
//     activity thread visible — so the owner can see that "steep slope in back" is already written
//     before adding it again, and can see the three flag rows the panel floats above the prose. On
//     the edit route the note is one textarea among nine fields with none of that around it.
//  3. IT CANNOT BLANK ANYTHING. The action behind this posts two fields (see
//     `updateCrewNotesSchema`); a form that round-tripped all nine columns would silently null any
//     one it failed to echo back. Narrower write, smaller blast radius, on the field whose loss
//     hurts most.
//  4. THE FULL FORM STILL HAS THE FIELD. This is not the only way to edit a note — the edit route
//     includes `crewNotes` like every other column, so "change the address and the notes together"
//     is still one save. This is the fast path, not the sole path.
//
// WHERE THIS WOULD BE THE WRONG CALL: on the crew tablet. Crew cannot edit these at all
// (`property:write`, forbidden to crew by a module-load invariant), so no equivalent exists there
// and none should be added by copying this component.
//
// 'use client' IS JUSTIFIED, AND IT IS NOT WHAT MAKES THE EDITOR WORK.
// Required per docs/standards.md § React and Next.js. Three things need the boundary:
//   useActionState — holds the failure Result so the message renders against the textarea, and
//                    holds the success flag so the panel can collapse and confirm.
//   useFormStatus  — the disable-on-submit and the visible pending label.
//   useState(isOpen) — collapses the editor to a button when not in use, so the record's left
//                    column is not a permanently-open textarea.
//
// WITHOUT JAVASCRIPT IT STILL SAVES. `<form action={serverAction}>` is a native POST through Next's
// progressive-enhancement path (ADR-0002). The hooks degrade to "no inline error, no pending label",
// and the collapse degrades to ALWAYS OPEN — the safe direction, because an expanded textarea is
// merely taller while a collapsed one behind a JS-only toggle would be unreachable.

import { useActionState, useEffect, useRef, useState } from 'react'
import { useFormStatus } from 'react-dom'

import { submitCrewNotesForm, type CrewNotesFormState } from '@/actions/properties'
import { Button } from '@/components/ui/button'

const EMPTY: CrewNotesFormState = {}

/** Tall enough for the four-or-five short lines a laminated card actually holds, so the common edit
 *  needs no scrolling and no resize. */
const NOTE_ROWS = 8

function SaveButton() {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant="accent" size="md" disabled={pending}>
      {pending ? 'Saving…' : 'Save notes'}
    </Button>
  )
}

export function PropertyCrewNotesEditor({
  propertyId,
  crewNotes,
}: {
  propertyId: string
  /** The column verbatim — newlines and blank lines intact, so the textarea opens on exactly what
   *  the crew currently reads. */
  crewNotes: string
}) {
  const [state, formAction] = useActionState(submitCrewNotesForm, EMPTY)
  const [isOpen, setIsOpen] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const error = state.result && !state.result.ok ? state.result.error : undefined
  const fieldError = error?.fields?.crewNotes ?? error?.fields?._form

  // COLLAPSE ON A SUCCESSFUL SAVE. `revalidatePath` in the action has already re-rendered the panel
  // above with the new note, so closing returns the operator to the rendered result rather than
  // leaving them looking at a textarea wondering whether it took.
  //
  // ADJUSTED DURING RENDER, NOT IN AN EFFECT. The first version did this in a `useEffect`, which
  // `react-hooks/set-state-in-effect` rejects and is right to: an effect that sets state renders the
  // open textarea once, commits it, then re-renders collapsed — a visible flash of the editor the
  // operator has just finished with. Comparing the action's result against the last one this
  // component handled is the sanctioned "adjusting state when props change" pattern; React discards
  // the in-progress render and redoes it before anything reaches the DOM.
  // NORMALISED TO A BOOLEAN BEFORE COMPARING, and that is the whole bug this line once had.
  // `state.isSaved` is `undefined` on the initial state, so `undefined !== false` was true while
  // `setHandledSave(undefined === true)` stored `false` — the guard never settled, so the render
  // adjusted state forever and hung the entire property page. Comparing the same normalised value
  // that gets stored is what makes this converge in one pass.
  const [handledSave, setHandledSave] = useState(false)
  const isSaved = state.isSaved === true
  if (isSaved !== handledSave) {
    setHandledSave(isSaved)
    if (isSaved) setIsOpen(false)
  }

  // Focus lands in the textarea when the editor opens, so a keyboard user is not tabbed back to the
  // top of the panel to reach the field they just asked for.
  useEffect(() => {
    if (isOpen) textareaRef.current?.focus()
  }, [isOpen])

  if (!isOpen) {
    return (
      <div className="space-y-2">
        <Button
          variant="outline"
          size="md"
          onClick={() => setIsOpen(true)}
          aria-expanded={false}
          aria-controls="crew-notes-editor"
        >
          {crewNotes.trim() === '' ? 'Add standing notes' : 'Edit standing notes'}
        </Button>

        {/*
          THE SAVE CONFIRMATION, and it is a live region rather than a toast. The panel above has
          already re-rendered with the new text, so the visual change is the real feedback — but a
          screen-reader user who just submitted a form gets no signal from a re-render they cannot
          see. One sentence, announced, then the operator moves on.
        */}
        <div role="status" aria-live="polite">
          {state.isSaved ? (
            <p className="text-sm font-medium text-ink-muted">
              Standing notes saved. The crew sees this on their next visit.
            </p>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <form id="crew-notes-editor" action={formAction} noValidate className="space-y-3">
      {/*
        THE ERROR REGION IS ALWAYS IN THE DOM while the editor is open. A live region inserted at
        the same moment its text appears is frequently not announced at all — the screen reader has
        nothing to observe changing.
      */}
      <div role="alert" aria-live="assertive">
        {error ? (
          <p className="rounded-sm border-2 border-danger bg-danger-soft px-3 py-2 text-sm font-medium text-danger-ink">
            {fieldError ?? error.message}
          </p>
        ) : null}
      </div>

      {/* The id rides as a hidden field rather than being closed over, so the action receives it
          through the same FormData whether the bundle has loaded or not. It is client-supplied input
          and trusted exactly as little as a query parameter — `updateCrewNotesSchema` re-parses it
          as a uuid and `updateCrewNotes` re-authorizes (ADR-0002). */}
      <input type="hidden" name="id" value={propertyId} />

      <div className="space-y-1.5">
        <label
          htmlFor="crew-notes"
          className="block font-display text-sm font-bold tracking-wide text-ink"
        >
          Standing notes
        </label>
        <p id="crew-notes-hint" className="text-sm text-ink-muted">
          One thing per line. This is the laminated card in the truck — gate codes, dogs,
          bag-vs-mulch, where not to blow clippings. Line breaks are kept exactly as you type them.
        </p>
        <textarea
          ref={textareaRef}
          id="crew-notes"
          name="crewNotes"
          rows={NOTE_ROWS}
          defaultValue={crewNotes}
          aria-invalid={fieldError !== undefined || undefined}
          aria-describedby="crew-notes-hint"
          // `font-mono` is deliberate and is about the DATA, not the aesthetic: these notes are full
          // of gate codes and door codes ("4417#", "2290"), and a proportional font makes a 1 and a
          // 7 and a lowercase l hard to tell apart in the one string where a misread costs the crew
          // a locked gate. Monospace is also what makes the line structure visible while editing.
          className="w-full rounded-sm border-2 border-hairline-strong bg-surface px-3 py-2 font-mono text-sm leading-relaxed text-ink"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SaveButton />
        {/*
          `type="button"`, so it cannot submit the form it sits in. Cancel discards by collapsing —
          the textarea is uncontrolled, so reopening reads `defaultValue` from the server-rendered
          prop again and an abandoned edit leaves nothing behind.
        */}
        <Button type="button" variant="ghost" size="md" onClick={() => setIsOpen(false)}>
          Cancel
        </Button>
      </div>

      <p className="text-xs text-ink-subtle">
        Clearing this field removes the notes. That is allowed on purpose: a gate code the homeowner
        has since changed is worse than none, because a crew that trusts it stops looking for the
        real answer.
      </p>
    </form>
  )
}
