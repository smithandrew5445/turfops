'use client'

import { useVisitDraft } from './visit-draft'
import { resolveWhoWasHere, WHO_WAS_HERE_MAX } from './who-was-here'

/**
 * WHO WAS HERE (TURF-069). Optional free text, never a person picker: on a snow night the driver is
 * often a subcontractor hired hours ago. Nothing here comes from the office roster, and nothing here
 * can stop a crew finishing.
 */
export function WhoWasHereField({
  carriedNames,
  isEditable,
}: {
  /** What this crew wrote at its previous stop this shift, or null. */
  carriedNames: string | null
  isEditable: boolean
}) {
  const { draft, setWhoWasHere } = useVisitDraft()
  if (!isEditable) return null

  const isCarried = draft.whoWasHere === null && carriedNames !== null

  return (
    <section className="rounded-lg border-2 border-hairline-strong bg-surface p-4">
      <label
        htmlFor="who-was-here"
        className="font-display text-base font-bold tracking-tight text-ink"
      >
        Who was here? <span className="font-normal text-ink-muted">(optional)</span>
      </label>
      <textarea
        id="who-was-here"
        // Fixed height, so the page does not move under a thumb while typing.
        rows={2}
        maxLength={WHO_WAS_HERE_MAX}
        autoComplete="off"
        autoCapitalize="words"
        aria-describedby="who-was-here-hint"
        value={resolveWhoWasHere(draft.whoWasHere, carriedNames)}
        onChange={(event) => setWhoWasHere(event.target.value)}
        className="mt-2 block w-full resize-none rounded-md border-2 border-hairline-strong bg-surface px-3 py-2 text-lg text-ink focus:border-primary focus:outline-none"
      />
      <p id="who-was-here-hint" className="mt-1.5 text-sm text-ink-muted">
        {isCarried
          ? 'Copied from your last stop. Change it if somebody came or left.'
          : 'First names are fine. It carries to your next stop.'}
      </p>
    </section>
  )
}
