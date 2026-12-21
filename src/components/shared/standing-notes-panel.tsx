import { KeyRound, MountainSnow, PawPrint, Snowflake } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { StandingCrewNote } from '@/components/office/property-view-model'

// THE PAPER IN THE TRUCK. The one component shared verbatim between the office record and
// the crew screens, because they must never drift: a gate code the office edited and the
// crew cannot see is a crew standing at a locked gate.
//
// The amber panel keeps its identity across both schemes (--color-note-*), but the field
// variant scales type up and inverts against a near-black background so it is the loudest
// element on the screen. Same data, same component, different density — which is the whole
// argument for tokens over per-screen colours.

const FLAG_META = {
  access_code: { Icon: KeyRound, label: 'Access code' },
  animal_warning: { Icon: PawPrint, label: 'Animal on site' },
  no_salt: { Icon: Snowflake, label: 'No salt' },
  no_pile: { Icon: MountainSnow, label: 'Where not to pile snow' },
} as const

export type StandingNotesPanelProps = {
  notes: readonly StandingCrewNote[]
  /** `field` scales type and spacing for gloves and sunlight. */
  density?: 'office' | 'field'
  /** Office shows an edit affordance; crew cannot edit or delete (domain-rules §6). */
  action?: React.ReactNode
  footnote?: string
  className?: string
}

export function StandingNotesPanel({
  notes,
  density = 'office',
  action,
  footnote,
  className,
}: StandingNotesPanelProps) {
  const isField = density === 'field'
  const headingId = 'standing-notes-heading'

  // Flagged notes float to the top regardless of author order (domain-rules §6 display
  // rule). A dog warning buried under "bag clippings Apr–Jun" has failed at its job.
  const flagged = notes.filter((note) => note.flag !== null)
  const plain = notes.filter((note) => note.flag === null)
  const ordered = [...flagged, ...plain]

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        'rounded-md border-2 border-note-border bg-note text-note-ink',
        isField && 'border-[3px]',
        className,
      )}
    >
      <div
        className={cn(
          'flex items-center justify-between gap-3 border-b border-note-border/70',
          isField ? 'px-4 py-2.5' : 'px-4 py-2',
        )}
      >
        <h2
          id={headingId}
          className={cn(
            'font-display font-bold tracking-wide text-note-label uppercase',
            isField ? 'text-sm' : 'text-xs',
          )}
        >
          {isField ? 'Standing notes — read every visit' : 'Crew notes — standing'}
        </h2>
        {action}
      </div>

      {ordered.length === 0 ? (
        // Empty state inline: this panel is small enough that a full EmptyState block would
        // dominate the column, but "no notes yet" still has to say what belongs here.
        <p className={cn('text-note-ink/80', isField ? 'px-4 py-4 text-base' : 'px-4 py-3 text-sm')}>
          {isField
            ? 'No standing notes for this property.'
            : 'No standing notes yet. Add the things a crew needs before they get out of the truck — gate codes, dogs, bag-vs-mulch, no-salt requests.'}
        </p>
      ) : (
        <ul
          className={cn(
            'font-medium',
            isField ? 'space-y-3 px-4 py-3.5 text-lg leading-snug' : 'space-y-2 px-4 py-3 text-sm',
          )}
        >
          {ordered.map((note) => {
            const meta = note.flag ? FLAG_META[note.flag] : null
            return (
              <li key={note.id} className="flex gap-2.5">
                {meta ? (
                  <>
                    <meta.Icon
                      aria-hidden="true"
                      className={cn('mt-0.5 shrink-0', isField ? 'size-6' : 'size-4')}
                    />
                    {/* The flag is spoken, not just coloured — an icon alone is invisible
                        to a screen reader and ambiguous in sunlight. */}
                    <span className="sr-only">{meta.label}:</span>
                  </>
                ) : (
                  <span aria-hidden="true" className={cn('shrink-0', isField && 'text-xl')}>
                    •
                  </span>
                )}
                <span className={meta ? 'font-semibold' : undefined}>{note.body}</span>
              </li>
            )
          })}
        </ul>
      )}

      {footnote ? (
        <p
          className={cn(
            'border-t border-note-border/70 text-note-label',
            isField ? 'px-4 py-2.5 text-sm' : 'px-4 py-2 text-xs',
          )}
        >
          {footnote}
        </p>
      ) : null}
    </section>
  )
}
