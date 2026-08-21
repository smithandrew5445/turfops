'use client'

// 'use client' JUSTIFIED: a checkbox the crew ticks must stay ticked while offline, so the
// checked state is local and durable rather than a server round trip per tick — which would mean a
// checklist that silently un-ticks itself in a dead zone.
//
// Real <input type="checkbox"> in a real <label>, sized 28px inside a 48px row: native
// checkboxes give keyboard operation, the space-bar toggle, and correct screen-reader
// semantics for free, and a div with role="checkbox" reimplements all three worse.
//
// WHERE A TICK GOES (TURF-013). It used to live in `useState` and evaporate on reload. It now sits
// in the persisted visit draft (visit-draft.tsx), and the items NOT ticked are summarised into the
// completion's `crewNote` — a completed visit already implies the rest were done, so listing those
// would be noise in a column the office reads. There is no per-tick write: `addVisitNote` does not
// exist and a scope tick is not one of the outbox's three actions. See TURF-025.

import type { ScopeItem } from './field-view-model'
import { useVisitDraft } from './visit-draft'

export function ScopeChecklist({
  visitId,
  items,
}: {
  visitId: string
  items: readonly ScopeItem[]
}) {
  const { draft, toggleScope } = useVisitDraft()
  const done = draft.doneScopeIds

  const remaining = items.filter((item) => !done.includes(item.id)).length

  return (
    <section
      aria-labelledby="scope-heading"
      data-visit-id={visitId}
      className="rounded-lg border border-hairline bg-surface p-4"
    >
      <h2
        id="scope-heading"
        className="font-display text-sm font-bold tracking-wide text-ink-muted uppercase"
      >
        Scope this visit
      </h2>
      <ul className="mt-2.5 space-y-1">
        {items.map((item) => {
          const isDone = done.includes(item.id)
          return (
            <li key={item.id}>
              {/* The whole row is the label, so the tap target is the full width — not just
                  the 28px box. This is the difference between usable and unusable in gloves. */}
              <label className="flex min-h-touch cursor-pointer items-center gap-3 rounded-sm px-1 text-lg has-focus-visible:outline-3 has-focus-visible:outline-focus">
                <input
                  type="checkbox"
                  checked={isDone}
                  onChange={() => toggleScope(item.id)}
                  className="size-7 shrink-0 accent-[var(--accent)]"
                />
                <span className={isDone ? 'text-ink-muted line-through' : 'text-ink'}>
                  {item.label}
                  {item.qualifier ? (
                    <span className="ml-1.5 text-base text-ink-subtle">{item.qualifier}</span>
                  ) : null}
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      <p aria-live="polite" className="mt-2 text-sm text-ink-subtle">
        {remaining === 0
          ? 'All scope items done.'
          : `${remaining} item${remaining === 1 ? '' : 's'} left.`}
      </p>
    </section>
  )
}
