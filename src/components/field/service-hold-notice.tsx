// THE SERVICE HOLD, ON SCREEN. Roadmap Slice 2: "a hard visual block on the field screen so crews
// know not to work."
//
// Server Component — no 'use client'. It renders a fixed string from the view model and has no
// interaction of its own, so it also composes safely inside the client route list.
//
// -----------------------------------------------------------------------------------------------
// WHY DANGER (RUST), NOT SKIPPED (AMBER), AND NOT THE HI-VIS ACCENT.
//
// The field screen already spends amber twice — a skipped stop and an unsent write — and both mean
// "needs a decision". A hold does not need a decision; it removes one. Reusing amber would make the
// loudest instruction on the screen look like the third amber thing that day, which is how a crew
// learns to scan past it. `accent` is worse still: hi-vis is the GO colour on this screen, reserved
// for the one slab that commits work.
//
// So this uses the `danger` ramp, which nothing else on the crew screen uses, and it is the only
// place a crew ever sees it — first sighting is unambiguous. Soft fill plus a danger-ink headline
// rather than a solid rust slab, because `--danger` inverts between themes (rust-600 in light, a
// pale salmon at night) and a solid fill that reads white-on-rust by day reads white-on-salmon at
// 4am. Soft-fill-plus-ink keeps AA in both.
//
// NOT COLOUR ALONE, three ways over: a `Ban` glyph, the word "hold" in the text, and a
// `role="alert"` on the panel so it is announced when the stop is opened. Remove the colour
// entirely and the meaning survives.
// -----------------------------------------------------------------------------------------------
//
// NO MONEY. `ServiceHold` has no field that could carry one and both strings are literals chosen in
// src/db/queries/visits.ts. "This customer owes $840" is precisely what must not appear here: the
// crew needs to know not to work, and the arrears are the office's (CLAUDE.md § Job costing).

import { Ban } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ServiceHold } from './field-view-model'

/**
 * The full block, above the current job card. Full-width and unmissable at arm's length in sun.
 *
 * `aria-labelledby` is not used: the headline and the instruction are both load-bearing, so the
 * whole panel is the alert.
 */
export function ServiceHoldPanel({ hold, className }: { hold: ServiceHold; className?: string }) {
  return (
    <section
      // ASSERTIVE. The crew screen reserves assertive announcements for the two things that must
      // not be missed — a write that did not save, and this. Everything else is polite.
      role="alert"
      aria-live="assertive"
      className={cn(
        'rounded-lg border-4 border-danger bg-danger-soft p-4 md:p-5',
        className,
      )}
    >
      <p className="flex items-start gap-3">
        <Ban aria-hidden="true" className="mt-0.5 size-8 shrink-0 text-danger-ink md:size-9" />
        <span className="min-w-0">
          <span className="block font-display text-xl font-bold tracking-tight text-danger-ink uppercase md:text-2xl">
            {hold.headline}
          </span>
          <span className="mt-1.5 block text-base font-medium text-ink md:text-lg">
            {hold.instruction}
          </span>
        </span>
      </p>
    </section>
  )
}

/**
 * The route-row marker. The block has to be visible BEFORE the crew taps into a stop — the failure
 * this feature prevents is a crew driving to stop 7 and unloading, and a warning that only appears
 * once they are already on the stop's screen has arrived too late to prevent anything.
 *
 * Deliberately terse: a route row has one line of subtext, and "DO NOT WORK" in three words beats
 * the full instruction truncated at the row's edge.
 */
export function ServiceHoldRowLabel({ hold }: { hold: ServiceHold }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-bold text-danger-ink uppercase">
      <Ban aria-hidden="true" className="size-4 shrink-0" />
      {/* Not `hold.headline`: the current-job copy varies with whether the stop is underway, and a
          route row is scanned, not read. One fixed phrase keeps every held row identical. */}
      Do not work — on hold
      <span className="sr-only">. {hold.instruction}</span>
    </span>
  )
}
