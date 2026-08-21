'use client'

// 'use client' JUSTIFIED: a checkbox the crew ticks must stay ticked while offline, so the
// checked state is local and reconciled by the outbox. A server round trip per tick would mean
// a checklist that silently un-ticks itself in a dead zone.
//
// Real <input type="checkbox"> in a real <label>, sized 28px inside a 48px row: native
// checkboxes give keyboard operation, the space-bar toggle, and correct screen-reader
// semantics for free, and a div with role="checkbox" reimplements all three worse.

import { useState } from 'react'
import type { ScopeItem } from './field-view-model'

export function ScopeChecklist({
  visitId,
  items,
}: {
  visitId: string
  items: readonly ScopeItem[]
}) {
  const [done, setDone] = useState<readonly string[]>(
    items.filter((item) => item.isDone).map((item) => item.id),
  )

  // TODO(TURF-007): persist through the offline outbox alongside the visit's field progress.
  function toggle(id: string) {
    setDone((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    )
  }

  const remaining = items.length - done.length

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
                  onChange={() => toggle(item.id)}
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
