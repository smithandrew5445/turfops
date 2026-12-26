'use client'

import { Check } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { ACCUMULATION_PRESETS } from './accumulation'
import { useVisitDraft } from './visit-draft'

// HOW DEEP, ON A SNOW STOP (TURF-014). One tap on a 3-up grid of gloved targets; nothing to type.
//
// NOT REQUIRED, for the reason the materials capture gives: a blocked Complete at 4am loses the arrival
// and departure timestamps, which on a snow visit ARE the liability record. An unanswered depth is a
// gap the office can fill; a refused write is a record that never existed.
//
// 'use client' for the same narrow reason as the other stop controls: a tapped tier must show as
// chosen immediately and locally, offline, before any network.

export function AccumulationCapture() {
  const { draft, toggleAccumulation } = useVisitDraft()

  return (
    <section aria-labelledby="accumulation-heading">
      <h2
        id="accumulation-heading"
        className="font-display text-lg font-bold tracking-tight text-ink"
      >
        Inches this push
      </h2>
      {/* THIS PASS, NOT THE STORM. On a long storm the crew plows three times; 2/3/2 and 7/7/7 bill
          very differently on a per-inch contract, and the next reader assumes storm total. */}
      <p className="mt-1 text-sm text-ink-muted">What you cleared this time, not the storm total.</p>

      <ul className="mt-2 grid grid-cols-3 gap-2.5">
        {ACCUMULATION_PRESETS.map((preset) => {
          const isChosen = draft.accumulationInches === preset.value
          return (
            <li key={preset.value}>
              <Button
                variant={isChosen ? 'accent' : 'surface'}
                size="field"
                block
                aria-pressed={isChosen}
                onClick={() => toggleAccumulation(preset.value)}
                className={cn(
                  'tabular h-full min-h-touch-lg px-1.5 py-2.5 text-base leading-tight whitespace-normal',
                  !isChosen && 'border-2 border-hairline',
                )}
              >
                {isChosen ? <Check aria-hidden="true" className="size-5 shrink-0" /> : null}
                {preset.label}
              </Button>
            </li>
          )
        })}
      </ul>

      {draft.accumulationInches === '12' ? (
        <p className="mt-1.5 text-sm text-ink-muted">
          Recorded as 12″. The office corrects a deeper storm.
        </p>
      ) : null}
    </section>
  )
}
