'use client'

// 'use client' JUSTIFIED: this is a disclosure. Opening and closing a slide-over is local UI
// state with no server involvement, and it owns two keyboard behaviours a Server Component
// cannot provide — Escape to close, and returning focus to the trigger afterwards.
//
// WHY IT EXISTS (field-scout FINDING 6). In portrait the landscape route pane is off-screen,
// and "Up next" shows only the next three stops. Devon at stop 3 of 9 who wants to check stop
// 7 — skipped last week for standing water — has no way to see it and concludes the stop was
// dropped from the route. The wireframe had a Route toggle for exactly this
// (wireframes/field-tablet.html:32); it was missing here.
//
// Rendered only where the pane is hidden (`md:landscape:hidden` at the call site), so the
// control never duplicates a route that is already visible.

import { useEffect, useId, useRef, useState } from 'react'
import { ListOrdered, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { RouteStop } from './field-view-model'
import { RouteList } from './route-list'

export function RouteSheet({ stops }: { stops: readonly RouteStop[] }) {
  const [isOpen, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!isOpen) return

    // Focus moves into the sheet so the next Tab lands on the route, not back in the page
    // behind it. Without this a keyboard or switch-control user opens the sheet and their
    // focus is still on the trigger underneath the overlay.
    closeRef.current?.focus()

    function onKeyDown(event: KeyboardEvent) {
      // Escape must take the SAME path as the close button, focus return included. Calling
      // setOpen(false) directly here left focus on the removed close button, which drops the
      // keyboard user at the top of the document and forces a re-tab through the whole screen.
      if (event.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)

    // The page behind a full-height overlay must not scroll under the thumb.
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
    }
  }, [isOpen])

  function close() {
    setOpen(false)
    // Focus returns to the trigger, so closing the sheet does not dump focus at the top of
    // the document and force a re-tab through the whole screen.
    triggerRef.current?.focus()
  }

  return (
    <>
      <Button
        ref={triggerRef}
        variant="surface"
        size="field"
        className="border-2 border-hairline-strong text-sm"
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={() => setOpen(true)}
      >
        <ListOrdered aria-hidden="true" className="size-5" />
        Route
      </Button>

      {isOpen ? (
        <div className="fixed inset-0 z-50 flex flex-col bg-canvas">
          <div className="flex items-center justify-between gap-3 border-b border-hairline px-4 py-3">
            <h2 className="font-display text-lg font-bold tracking-tight text-ink">
              Today’s route
              <span className="ml-2 tabular font-medium text-ink-muted">
                {stops.length} stops
              </span>
            </h2>
            <Button
              ref={closeRef}
              variant="surface"
              size="icon-field"
              onClick={close}
              aria-label="Close route"
            >
              <X aria-hidden="true" className="size-6" />
            </Button>
          </div>

          {/* The FULL route, not a window onto it — that is the entire point of the control.
              Scrollable, because nine stops do not fit a phone in portrait. */}
          <div id={panelId} className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
            <RouteList stops={stops} heading="All stops today" variant="list" onOpen={close} />
          </div>
        </div>
      ) : null}
    </>
  )
}
