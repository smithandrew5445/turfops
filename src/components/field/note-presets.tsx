'use client'

// 'use client' JUSTIFIED: tapping a preset must show it as added IMMEDIATELY and locally,
// before any network round trip, because the crew is frequently offline and a button that
// appears to do nothing gets tapped five more times. The optimistic list below is local state
// by necessity.
//
// PRESETS OVER TYPING is field-scout's hard requirement, and it is not only about gloves: a
// typed note is unqueryable, so "how often do we flag irrigation problems" is answerable from
// presets and not from free text. The keyboard is the fallback, never the default.

import { useState } from 'react'
import { Camera, Check, Mic } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type NotePresetsProps = {
  visitId: string
  presets: readonly { id: string; label: string }[]
  /** Tablet has room for a 3–4 column grid; the phone stays 2-up to keep targets wide. */
  density?: 'phone' | 'tablet'
}

export function NotePresets({ visitId, presets, density = 'phone' }: NotePresetsProps) {
  const [added, setAdded] = useState<readonly string[]>([])
  const isTablet = density === 'tablet'

  // TODO(TURF-007): addVisitNote from src/actions/visits.ts via the offline outbox. Toggling
  // locally first is the optimistic update; the queue reconciles on reconnect.
  function toggle(id: string) {
    setAdded((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    )
  }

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
                onClick={() => toggle(preset.id)}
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

      <div className={cn('mt-2.5 grid gap-2.5', isTablet ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2')}>
        {/* TODO(TURF-005): opens the camera and queues the upload with metadata. */}
        <Button
          variant="outline"
          size={isTablet ? 'field-lg' : 'field'}
          block
          className="border-2 border-hairline-strong"
        >
          <Camera aria-hidden="true" className="size-6" />
          Photo
        </Button>
        <Button
          variant="outline"
          size={isTablet ? 'field-lg' : 'field'}
          block
          className="border-2 border-hairline-strong"
        >
          <Mic aria-hidden="true" className="size-6" />
          Voice note
        </Button>
      </div>

      <p aria-live="polite" className="mt-2 text-xs text-ink-subtle">
        {added.length === 0
          ? 'Tap a preset instead of typing — presets are reportable, free text isn’t.'
          : `${added.length} note${added.length === 1 ? '' : 's'} added to this visit.`}
      </p>
    </section>
  )
}
