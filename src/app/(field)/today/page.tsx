import { CalendarCheck, Smartphone } from 'lucide-react'
import { CurrentJobCard } from '@/components/field/current-job-card'
import { LastVisitCard } from '@/components/field/last-visit-card'
import { NotePresets } from '@/components/field/note-presets'
import { OfflineBanner } from '@/components/field/offline-banner'
import { RouteList } from '@/components/field/route-list'
import { ScopeChecklist } from '@/components/field/scope-checklist'
import { VisitActionBar } from '@/components/field/visit-action-bar'
import { StandingNotesPanel } from '@/components/shared/standing-notes-panel'
import { EmptyState } from '@/components/ui/empty-state'
import { LinkButton } from '@/components/ui/button'
import { PLACEHOLDER_QUEUED_UPDATES, placeholderFieldDay } from './placeholder-data'

// TODAY — the crew screen (TURF-007).
//
// ONE ROUTE, ALL THREE FORM FACTORS. wireframes/field.html and field-tablet.html are the same
// screen at two densities, not two apps, so they are one page with responsive rules rather than
// a `/field-tablet` route the crew has to remember to open. A device-sniffing redirect would
// also be wrong: a tablet rotated to portrait is closer to the phone layout than to its own
// landscape layout.
//
// The breakpoint logic, stated plainly:
//   - phone (any orientation)      single column, 2-up presets, "Up next" inline
//   - tablet portrait              single column, wider type, 3-up presets, "Up next" inline
//   - tablet landscape (md+)       route pane pinned left, job detail two-up
// The tablet is HANDHELD, so the action bar is bottom-fixed in BOTH orientations — never a
// sidebar, never top-anchored.
//
// Server Component. Three client islands, each justified in its own file: OfflineBanner
// (navigator.onLine), NotePresets and ScopeChecklist (optimistic offline state), and
// VisitActionBar (skip-reason step + double-tap guard). Everything else — the job card, the
// standing notes, the route, the last-visit context — renders on the server and ships no JS.
//
// NO PRICING ANYWHERE. Not hidden by CSS, not fetched and discarded: `FieldDay` has no field
// that could hold a price (src/components/field/field-view-model.ts), and roles.ts strips
// financial columns server-side for the crew role.

export default async function TodayPage() {
  // TODO(TURF-007): const day = await getTodayForCrew(auth.data.scope) — src/db/queries/visits.ts,
  // owned by conduit, authorized with requirePermission('visit:read:assigned_today') first.
  const day = placeholderFieldDay()
  const queuedUpdates = PLACEHOLDER_QUEUED_UPDATES

  const upcoming = day.route.filter((stop) => stop.sequence > day.sequence)

  return (
    <>
      <OfflineBanner queuedCount={queuedUpdates} />

      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-4 py-3">
        <div>
          <p className="font-display text-xs font-bold tracking-wide text-ink-muted uppercase">
            {day.dayLabel}
            <span aria-hidden="true"> · </span>
            {day.crewLabel}
          </p>
          <p className="font-display text-lg font-bold text-ink md:text-xl">
            <span className="tabular">
              Stop {day.sequence} of {day.totalStops}
            </span>
            <span aria-hidden="true"> · </span>
            <span className="tabular font-medium text-ink-muted">{day.remainingStops} left</span>
          </p>
        </div>
        <div className="flex items-center gap-3">
          {/* PACE, not productivity. "+8 min against today's estimates" helps a crew decide
              whether to take the long way; revenue per worker-hour is office-only and would
              damage trust here (CLAUDE.md § Job costing). */}
          {day.paceLabel ? (
            <p className="text-right">
              <span className="block text-xs text-ink-muted">On pace</span>
              <span
                className={`tabular block font-display text-lg font-bold ${
                  day.isAheadOfPace ? 'text-complete-ink' : 'text-skipped-ink'
                }`}
              >
                {day.paceLabel}
              </span>
            </p>
          ) : null}
          <LinkButton href="/properties/412-ridgeway" variant="surface" size="field" className="text-sm">
            <Smartphone aria-hidden="true" className="size-5" />
            Property
          </LinkButton>
        </div>
      </header>

      {day.currentVisit === null ? (
        // EMPTY STATE — a real and frequent condition, not an edge case: it is what a crew sees
        // at 7am before dispatch, and after the last stop of the day. Both are answered here.
        <div className="px-4">
          <EmptyState
            icon={<CalendarCheck aria-hidden="true" className="size-10" />}
            title="Nothing assigned to you today"
            description="When the office schedules your route it shows up here — no refresh needed. If you expected work today, check with the office before heading out."
            action={
              <LinkButton href="/today" variant="accent" size="field-lg">
                Check again
              </LinkButton>
            }
          />
        </div>
      ) : (
        <div className="flex pb-40">
          {/* ROUTE PANE — landscape on a genuinely wide handheld only. Hidden in portrait,
              where the same stops appear inline as "Up next" further down, so nothing is
              unreachable in either orientation. */}
          <aside className="hidden w-72 shrink-0 border-r border-hairline bg-sunken px-2 py-3 md:landscape:block lg:w-80">
            <RouteList stops={day.route} heading="Today’s route" variant="pane" />
          </aside>

          <main id="field-main" className="min-w-0 flex-1 px-4 py-4 md:px-5">
            <CurrentJobCard visit={day.currentVisit} />

            <div className="mt-4 grid gap-4 xl:grid-cols-2">
              {/* THE PAPER IN THE TRUCK — the same component the office record renders, at
                  field density. A bright amber slab on a near-black screen: the loudest thing
                  on the page, which is what a gate code and a dog warning need to be. */}
              <StandingNotesPanel notes={day.currentVisit.crewNotes} density="field" />

              <div className="space-y-4">
                {day.currentVisit.scope.length > 0 ? (
                  <ScopeChecklist
                    visitId={day.currentVisit.visitId}
                    items={day.currentVisit.scope}
                  />
                ) : null}
                {day.currentVisit.lastVisit ? (
                  <LastVisitCard lastVisit={day.currentVisit.lastVisit} />
                ) : null}
              </div>
            </div>

            <div className="mt-5">
              <NotePresets visitId={day.currentVisit.visitId} presets={day.notePresets} />
            </div>

            {/* Up next, inline. Load-bearing in portrait and on the phone, where the route pane
                is not rendered — hidden only when the pane is actually visible. */}
            <div className="mt-6 md:landscape:hidden">
              <RouteList stops={upcoming.slice(0, 3)} heading="Up next" variant="list" />
            </div>

            <p className="mt-6 text-xs text-ink-subtle">
              No pricing in the field view — the crew role cannot read customer financials. Times,
              equipment and materials you record here are what the office costs the job from.
            </p>
          </main>
        </div>
      )}

      {/* THUMB ZONE. Fixed to the bottom in both orientations because the tablet is handheld,
          not mounted. Complete carries the only hi-vis slab on the screen. */}
      <VisitActionBar
        visitId={day.currentVisit?.visitId ?? ''}
        isActionable={day.currentVisit !== null}
        showPause
      />
    </>
  )
}
