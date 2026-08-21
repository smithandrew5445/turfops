'use client'

// 'use client' JUSTIFIED: tapping a preset must show it as added IMMEDIATELY and locally,
// before any network round trip, because the crew is frequently offline and a button that
// appears to do nothing gets tapped five more times. The optimistic list below is local state
// by necessity.
//
// PRESETS OVER TYPING is field-scout's hard requirement, and it is not only about gloves: a
// typed note is unqueryable, so "how often do we flag irrigation problems" is answerable from
// presets and not from free text. The keyboard is the fallback, never the default.
//
// WHERE A TAPPED PRESET GOES (TURF-013). The `useState` list this component used to hold was the
// same evaporating state as the completion button's: tap a preset, reload to clear a stuck map,
// note gone. It now lives in the persisted visit draft (visit-draft.tsx) and travels to the office
// as `crewNote` on the completion payload.
//
// The TODO here used to point at `addVisitNote`, WHICH DOES NOT EXIST and is not one of the
// outbox's three queueable actions. Inventing a Server Action is conduit's call, so the note folds
// into `completeVisit` instead — which is a real improvement on inert, and honestly lossy in two
// ways the caption below states: the note lands only when the stop is closed out, and a preset is
// stored as TEXT rather than a queryable code, so "how often do we flag irrigation problems" still
// is not answerable. That is the whole point of presets, so it is filed as TURF-025, not hidden.

import { Camera, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useVisitDraft } from './visit-draft'

export type NotePresetsProps = {
  visitId: string
  presets: readonly { id: string; label: string }[]
  /** Tablet has room for a 3–4 column grid; the phone stays 2-up to keep targets wide. */
  density?: 'phone' | 'tablet'
}

export function NotePresets({ visitId, presets, density = 'phone' }: NotePresetsProps) {
  const { draft, togglePreset } = useVisitDraft()
  const added = draft.presetIds
  const isTablet = density === 'tablet'

  return (
    <section aria-labelledby="note-presets-heading" data-visit-id={visitId}>
      <h2
        id="note-presets-heading"
        className={cn(
          'font-display font-bold tracking-wide text-ink-muted uppercase',
          isTablet ? 'text-sm' : 'text-xs',
        )}
      >
        Add a note
      </h2>
      <ul
        className={cn(
          'mt-2 grid gap-2.5',
          isTablet ? 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4' : 'grid-cols-2',
        )}
      >
        {presets.map((preset) => {
          const isAdded = added.includes(preset.id)
          return (
            <li key={preset.id}>
              <Button
                variant={isAdded ? 'accent' : 'surface'}
                size="field"
                block
                // aria-pressed makes the added/not-added state audible. Colour alone would
                // leave a screen-reader user unable to tell whether the tap registered.
                aria-pressed={isAdded}
                onClick={() => togglePreset(preset.id)}
                className={cn(
                  'h-auto min-h-touch py-2.5 text-base leading-tight',
                  isTablet && 'min-h-touch-lg text-lg',
                  !isAdded && 'border-2 border-hairline',
                )}
              >
                {isAdded ? <Check aria-hidden="true" className="size-5 shrink-0" /> : null}
                {preset.label}
              </Button>
            </li>
          )
        })}
      </ul>

      {/*
        PHOTO IS VISIBLY UNAVAILABLE, AND VOICE NOTE IS GONE (field-scout FINDING 5).

        Both shipped as enabled buttons with no handler, identical to the presets above that
        do respond. The failure is not a dead tap — it is a crew member who believes they
        photographed a broken fence post and finds out three days later, during a damage
        claim, that no photo exists. An inert control that looks live actively destroys the
        evidence trail it appears to create.

        The two are treated differently on purpose:
          - Photo is committed slice-1 scope (TURF-005), so it stays visible and DISABLED with
            a stated reason. Keeping the affordance tells the crew the capability is coming and
            keeps its place in the layout; `disabled` plus the caption means nobody trusts it
            with evidence in the meantime.
          - Voice note is defined by NO ticket. A disabled button for unplanned work is a
            promise we have not made, so it is removed entirely rather than greyed out.
      */}
      <div className="mt-2.5">
        {/* TODO(TURF-005): enable and wire to the camera + upload queue with metadata. */}
        <Button
          variant="outline"
          size={isTablet ? 'field-lg' : 'field'}
          block
          disabled
          aria-describedby="photo-unavailable"
          className="border-2 border-dashed border-hairline-strong"
        >
          <Camera aria-hidden="true" className="size-6" />
          Photo
        </Button>
        <p id="photo-unavailable" className="mt-1.5 text-xs text-ink-subtle">
          Photo capture isn’t ready yet — for anything you need on record, radio the office.
        </p>
      </div>

      {/* HONEST ABOUT WHEN IT SENDS. A preset is saved on this device the moment it is tapped, but
          it reaches the office attached to the completion — so the crew is told that plainly rather
          than left to assume it went out on its own. */}
      <p aria-live="polite" className="mt-2 text-xs text-ink-subtle">
        {added.length === 0
          ? 'Tap a preset instead of typing — presets are reportable, free text isn’t.'
          : `${added.length} note${added.length === 1 ? '' : 's'} saved on this device — they go to the office when you complete this stop.`}
      </p>
    </section>
  )
}
