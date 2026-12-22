import { BookOpen, CalendarCheck, LayoutDashboard, LockKeyhole } from 'lucide-react'
import { CachedRouteNotice } from '@/components/field/cached-route-notice'
import { CurrentJobCard } from '@/components/field/current-job-card'
import { FieldCacheRegistrar } from '@/components/field/field-cache-registrar'
import { LastVisitCard } from '@/components/field/last-visit-card'
import { CrewSizeStepper } from '@/components/field/crew-size-stepper'
import { AccumulationCapture } from '@/components/field/accumulation-capture'
import { MaterialsCapture } from '@/components/field/materials-capture'
import { materialPresetsFor } from '@/components/field/materials'
import { NotePresets } from '@/components/field/note-presets'
import { OdometerPrompt } from '@/components/field/odometer-prompt'
import { OfflineBannerLive } from '@/components/field/offline-banner-live'
import { RouteList } from '@/components/field/route-list'
import { RouteSheet } from '@/components/field/route-sheet'
import { ScopeChecklist } from '@/components/field/scope-checklist'
import { SignedOutCachePurge } from '@/components/field/signed-out-cache-purge'
import { VisitActionBar } from '@/components/field/visit-action-bar'
import { UnsentWorkNotice } from '@/components/field/unsent-work-notice'
import { VisitDraftProvider } from '@/components/field/visit-draft'
import { WhoWasHereField } from '@/components/field/who-was-here-field'
import { StandingNotesPanel } from '@/components/shared/standing-notes-panel'
import { EmptyState } from '@/components/ui/empty-state'
import { LinkButton } from '@/components/ui/button'
import { requirePermission } from '@/auth/guard'
import { getPinnedInfoPaths, hasVisibleInfoArticles } from '@/db/queries/info'
import { slugsFromPinnedPaths } from '@/offline/pinned-slugs'
import { getAssignedMachinesForCrew } from '@/db/queries/crew-equipment'
import { getTodayForCrew } from '@/db/queries/visits'
import { redirectTargetFor } from '@/lib/auth'
import {
  BUSINESS_TIME_ZONE_ABBREVIATION,
  BUSINESS_TIME_ZONE_NAME,
  businessLocalDate,
} from '@/lib/datetime'

// TODAY — the crew screen (TURF-007).
//
// ONE ROUTE, ALL THREE FORM FACTORS. wireframes/field.html and field-tablet.html are the same
// screen at two densities, not two apps, so they are one page with responsive rules rather than
// a `/field-tablet` route the crew has to remember to open. A device-sniffing redirect would
// also be wrong: a tablet rotated to portrait is closer to the phone layout than to its own
// landscape layout.
//
// The breakpoint logic, stated plainly:
//   - phone (any orientation)   single column, 2-up presets, "Up next" + Route sheet
//   - tablet portrait           single column, wider type, 3-up presets, "Up next" + Route sheet
//   - tablet landscape (md+)    route pane pinned left, job detail two-up, no Route button
// The tablet is HANDHELD, so the action bar is bottom-fixed in BOTH orientations — never a
// sidebar, never top-anchored.
//
// Server Component. The client islands, each justified in its own file: OfflineBannerLive
// (navigator.onLine plus the device outbox depth), VisitActionBar (the write path — every tap
// captures a timestamp and enqueues), RouteList (per-stop status is the server's status overlaid
// with the DEVICE's queue, which only the browser can read), NotePresets and ScopeChecklist (the
// persisted visit draft), and RouteSheet (a focus-managing disclosure). Job card, standing notes
// and last-visit context still render on the server.
//
// WHAT THIS PAGE HANDS THE WRITE PATH (TURF-013). Nothing on this page decides whether a write
// saved — that answer is derived from the outbox inside the islands, never from `useState`, so it
// survives unmount, reload and force-close. The page's job is to supply the SERVER's status and the
// two fields a completion cannot be built without: `arrivalAtIso` and `assignedCrew`.
//
// NO PRICING ANYWHERE. Not hidden by CSS, not fetched and discarded: `FieldDay` has no field
// that could hold a price (src/components/field/field-view-model.ts), and getTodayForCrew never
// reads a money column.

export default async function TodayPage() {
  // AUTHORIZE FIRST, then read. A page is not the security boundary an Action is, but the read
  // below is scoped BY the authorization result: `auth.data.scope` carries the WHERE clause
  // ("today's assigned work only"), so there is no code path that queries unscoped.
  const auth = await requirePermission('visit:read:assigned_today')

  // ADR-0003: denial is a Result branch, not an exception, so TypeScript makes it impossible to
  // fall through into the data path. Better Auth is wired now (TURF-011), so a signed-in crew user
  // takes the data path and this branch is reached by a real expired or missing session — which a
  // crew tablet does hit, mid-route, in a yard with no signal. It must land on a real screen with a
  // way forward, not a stack trace.
  if (!auth.ok) {
    return (
      <main id="field-main" className="px-4">
        {/* THE SIGN-OUT PURGE, AT THE ONLY PLACE THE APP LEARNS THE SESSION IS GONE (TURF-027).
            Whether the crew tapped sign out or the session simply expired, this branch is what
            renders — so hanging the purge here covers both without a sign-out button needing to
            remember. A shared tablet handed over at the shop must not still hold a readable route
            sheet with a gate code on it. The purge is a local CacheStorage delete, so it works with
            the radio off, which is the case that matters: the handover happens at the shop, often
            with no signal. The IndexedDB outbox is untouched — that is the crew's own unsent work,
            and the copy below promises it survives. */}
        <SignedOutCachePurge />
        <EmptyState
          icon={<LockKeyhole aria-hidden="true" className="size-10" />}
          title="You’re signed out"
          // auth.error.message is deliberately vague about role and permission
          // (src/lib/auth/errors.ts) and is already safe to show a user.
          description={`${auth.error.message} Your queued work stays on this device until you’re back in.`}
          action={
            <LinkButton href="/sign-in" variant="accent" size="field-lg">
              Sign in
            </LinkButton>
          }
        />
      </main>
    )
  }

  // fileStore is deliberately omitted: without object storage configured the last-visit photos
  // are absent rather than the whole route failing. A crew can work a stop without last week's
  // pictures; they cannot work one from an error page.
  // Both reads in parallel: the binder check is independent of the route, and serialising them would
  // add a round trip to the screen a crew opens fifteen times a day.
  const [day, hasInfo, pinnedPaths, machines] = await Promise.all([
    getTodayForCrew({ role: auth.data.role, scope: auth.data.scope }),
    hasVisibleInfoArticles({ role: auth.data.role }),
    // The binder articles the owner marked for a dead zone (Slice 3). Read here rather than on the
    // binder page because THIS is the screen a crew has open at the shop with signal — the pinning has
    // to happen before they lose it, and a crew who never opens the binder while online would
    // otherwise arrive at a dead zone with nothing cached.
    getPinnedInfoPaths({ role: auth.data.role }),
    // The trucks this crew holds, for the odometer prompt (TURF-060). Its own query rather than the
    // office fleet read: `equipment:read:list` carries `purchase_price_micros` and is crew-forbidden
    // by a module-load invariant, so this one selects no money column at all. Returns [] for a crew
    // with no open assignment, which is ordinary — a crew on foot, or a shared truck.
    getAssignedMachinesForCrew({ role: auth.data.role, scope: auth.data.scope }),
  ])

  const upcoming = day.route.filter((stop) => stop.sequence > day.sequence)
  const current = day.currentVisit

  // HOW MANY STOPS ARE CLOSED, which is what decides whether the odometer prompt is on screen.
  // Derived from the route already on this page rather than counted by a second query.
  //
  // A SKIP COUNTS AS CLOSED. The truck drove to the address and back whether or not the work
  // happened — a rained-off lawn is still deductible mileage — so counting only completions would
  // hide the prompt on exactly the kind of day it matters most, a wet morning of skips.
  const closedStopCount = day.route.filter(
    (stop) => stop.status === 'complete' || stop.status === 'skipped',
  ).length

  // THE CREW'S BUSINESS DATE, FROM THE SCOPE — resolved on the SERVER by `requirePermission`, which
  // is the same value `getTodayForCrew` filtered the route by. Read from here rather than computed
  // in the browser: this date is part of the odometer row's identity (it is what
  // `unique (equipment_id, log_date)` upserts on), so a tablet with a fast clock must not get to
  // pick it. `kind: 'all'` is an office user running a route, who gets the server's own day.
  const logDate =
    auth.data.scope.kind === 'assigned_today' ? auth.data.scope.localDate : businessLocalDate()

  // Lookups so the action bar can summarise the draft into the completion's `crewNote` without
  // re-deriving labels a client component does not otherwise need (TURF-013).
  const presetLabelsById = Object.fromEntries(day.notePresets.map((p) => [p.id, p.label]))
  const scopeLabelsById = Object.fromEntries(
    (current?.scope ?? []).map((item) => [item.id, item.label]),
  )

  // THE INSTANT THIS DOCUMENT WAS RENDERED (TURF-027). Baked into the HTML, which is the point: a
  // document replayed from CacheStorage carries the time it was ORIGINALLY produced, so comparing it
  // against the device clock is what tells a crew whether they are reading something live or a copy
  // from 6:12am. Not money and not route data — one timestamp.
  const renderedAtIso = new Date().toISOString()

  return (
    <>
      {/* Installs the service worker so this screen can be reopened with the radio off, and tells it
          which viewer is on the device so a role change purges the route (TURF-027). Crew-only
          registration; see the component for why it is not in the root layout. */}
      <FieldCacheRegistrar
        role={auth.data.role}
        // SLUGS, not paths — the worker owns the path shape and rebuilds it from its own prefix
        // constant. Shared with `/today/info`, which announces the same list (TURF-047); see
        // `pinned-slugs.ts` for why that conversion is one function rather than two inline copies.
        pinnedSlugs={slugsFromPinnedPaths(pinnedPaths)}
      />

      {/* The depth comes from the device outbox (TURF-013), which only a client island can read —
          this page renders on the server, where the queue is by definition invisible. */}
      <OfflineBannerLive />

      {/* STALENESS, ABOVE EVERYTHING IT QUALIFIES. Renders nothing on a live document — a notice
          that appears during normal use is one the crew learns to ignore, and this one has to be
          believed the single time it matters. */}
      <CachedRouteNotice renderedAtIso={renderedAtIso} />

      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-4 py-3">
        <div>
          <p className="font-display text-xs font-bold tracking-wide text-ink-muted uppercase">
            {day.dayLabel}
            {/* The short form: this header is one line on a phone, and the crew is local. It is
                here for whoever is NOT — the office travelling, or the demo's visitors. */}
            <abbr title={BUSINESS_TIME_ZONE_NAME} className="no-underline">
              {' '}
              {BUSINESS_TIME_ZONE_ABBREVIATION}
            </abbr>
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

          {/* THE ROUTE TOGGLE (field-scout FINDING 6). Rendered only where the route pane is
              hidden, so it never duplicates a route already on screen. Without it, portrait
              exposes only the next three stops and a crew concludes stop 7 was dropped. */}
          {day.route.length > 0 ? (
            <span className="md:landscape:hidden">
              <RouteSheet stops={day.route} />
            </span>
          ) : null}

          {/* THE 'PROPERTY' BUTTON WAS DELETED HERE (TURF-041), and it is worth recording why so it
              is not re-added. It pointed at `/properties/{id}` — an OFFICE route. Per
              route-policy.ts, crew lacks `visit:read:all`, so this button was ALWAYS broken for the
              only role that reads this screen: it rendered an office-chrome denial wall before the
              layout guard landed, and would silently bounce back to /today after it.
              TURF-018 records the intent: a crew-scoped property view, designed and never built —
              `property:read:for_assigned_visit` is granted to crew and consumed nowhere.
              Nothing was lost by deleting it. Everything a crew needs at the stop — gate codes,
              animals, no-salt rules — is already on this screen in the StandingNotesPanel below,
              louder and offline-safe. A dead button on the screen whose other buttons record
              liability timestamps teaches a crew that buttons here are unreliable. */}

          {/* THE ONLY WAY INTO THE SHOP BINDER FROM A TABLET (Slice 3), and without it the whole slice
              is unreachable by a human — the trap the roadmap records twice already.
              RENDERED ONLY WHEN THERE IS SOMETHING TO READ: a link to an empty binder is worse than no
              link, because a crew taps it once, finds nothing, and does not tap it again the week the
              lockdown procedure is finally written.
              A plain <a>, not <Link>, for the reason /today/info documents: a soft navigation fetches an
              RSC payload, which the service worker refuses to cache, so a Link would fail offline
              against a document sitting in CacheStorage. */}
          {hasInfo ? (
            // eslint-disable-next-line @next/next/no-html-link-for-pages
            <a
              href="/today/info"
              className="inline-flex min-h-touch items-center gap-2 rounded-md border border-hairline bg-surface px-3 text-sm font-semibold text-ink"
            >
              <BookOpen aria-hidden="true" className="size-5" />
              Shop info
            </a>
          ) : null}

          {/* THE WAY BACK OUT, FOR OFFICE ONLY.
              /today had no exit at all: the field layout ships no nav (deliberately — a crew has one
              screen and a row of tabs is 40px of glare-hostile chrome they never use), and TURF-041
              deleted the one outbound link on this screen because it pointed at an office route crew
              may not read. So an OWNER who opened their own route was stuck on the browser back
              button, which is not an affordance on a home-screen PWA — there is no browser chrome.
              ROLE-GATED, and that is the whole point rather than caution. route-policy.ts allows
              office on /today precisely because a working owner runs a route, and ROLE_HOME.office is
              /board. Crew lacks `visit:read:all`, so rendering this for them would be a link that
              bounces straight back here — the dead-button-teaches-buttons-are-unreliable failure this
              screen's other comments keep naming. Crew has nowhere else to be, so they get nothing.
              A plain <a> for the same reason as Shop info above: a soft navigation fetches an RSC
              payload the service worker will not cache, and this link's destination is office-only
              and never offline-pinned anyway. */}
          {auth.data.role === 'office' ? (
            // No eslint-disable needed here, unlike Shop info above: the rule only fires on a
            // literal internal path, and this href is resolved from ROLE_HOME at runtime.
            <a
              href={redirectTargetFor('office')}
              className="inline-flex min-h-touch items-center gap-2 rounded-md border border-hairline bg-surface px-3 text-sm font-semibold text-ink"
            >
              <LayoutDashboard aria-hidden="true" className="size-5" />
              Office
            </a>
          ) : null}
        </div>
      </header>

      {current === null ? (
        // EMPTY STATE — a real and frequent condition, not an edge case: it is what a crew sees
        // at 7am before dispatch, and after the last stop of the day. Both are answered here.
        <main id="field-main" className="px-4">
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
          {/* THE DANGEROUS EMPTY STATE. This branch is also what a crew sees AFTER THE LAST STOP,
              and "you're done" plus a non-empty outbox is how work still gets lost — so if anything
              is unsent, this says so before they park the truck and close the app. */}
          <UnsentWorkNotice />

          {/* AND IT IS THE MOST LIKELY PLACE THE READING ACTUALLY GETS ENTERED (TURF-060) — the crew
              has finished, the truck is parked, the dash is in front of them. Rendered in BOTH
              branches rather than only here, because gating on "route empty" is the failure the
              ticket names: a day dispatch extends at 3pm would never show it at all.
              `closedStopCount` still guards it, so this never appears at 7am on an empty route. */}
          <OdometerPrompt
            machines={machines}
            closedStopCount={closedStopCount}
            logDate={logDate}
          />
        </main>
      ) : (
        // ONE DRAFT PROVIDER around the stop's controls AND the action bar (TURF-013). The presets
        // and the checklist are inputs to the completion payload, so all three must read the same
        // draft — and it has to be persisted, because before this the state lived in `useState` in
        // two separate components and evaporated on reload exactly like the completion did.
        <VisitDraftProvider
          visitId={current.visitId}
          initialDoneScopeIds={current.scope.filter((item) => item.isDone).map((item) => item.id)}
        >
          {/* pb-52 (208px), not pb-40 (160px). MEASURED, not guessed: the action bar is 128px at
              rest but 164px in the `rejected` state, which stacks a two-line message above a 64px
              Call office / Clear row — so pb-40 clipped the bottom of the page content behind the
              fixed bar in exactly the state where the crew most needs to read what is on screen. */}
          <div className="flex pb-52">
            {/* ROUTE PANE — landscape on a genuinely wide handheld only. Hidden in portrait, where
                the full route is reachable through the Route button above and the next few appear
                inline as "Up next", so nothing is unreachable in either orientation. */}
            <aside className="hidden w-72 shrink-0 border-r border-hairline bg-sunken px-2 py-3 md:landscape:block lg:w-80">
              <RouteList stops={day.route} heading="Today’s route" variant="pane" isRouteTail />
            </aside>

            <main id="field-main" className="min-w-0 flex-1 px-4 py-4 md:px-5">
              <CurrentJobCard visit={current} />

              <div className="mt-4 grid gap-4 xl:grid-cols-2">
                {/* THE PAPER IN THE TRUCK — the same component the office record renders, at field
                    density. A bright amber slab on a near-black screen: the loudest thing on the
                    page, which is what a gate code and a dog warning need to be. */}
                {/* THE NOTES' OWN DATE, not the document's (TURF-028 (e), § 6.4). The route's
                    freshness is `CachedRouteNotice` at the top of the screen and is calibrated for a
                    volatile route; standing notes change on the order of months, so reporting both
                    with one figure makes a gate code correct since March look alarmingly old — and a
                    crew who learns the label overstates staleness ignores it the once it matters.
                    Absent when there are no notes: a date under an empty panel is noise. */}
                <StandingNotesPanel
                  notes={current.crewNotes}
                  density="field"
                  footnote={
                    current.crewNotesUpdatedLabel === null
                      ? undefined
                      : `Notes last changed ${current.crewNotesUpdatedLabel}. The office can update these; ask them to if something here is wrong.`
                  }
                />

                <div className="space-y-4">
                  {/* ABOVE THE SCOPE CHECKLIST, not below it, and not down beside the action bar.
                      The crew reads down this column while the work is happening; the headcount is
                      something they know on arrival and the checklist is something they tick as they
                      go. Putting the count first means it is set before the Complete tap rather than
                      being the thing standing between them and leaving.

                      Rendered only while the stop can still be completed — see `isEditable`. */}
                  <CrewSizeStepper
                    initialCrewSize={day.initialCrewSize}
                    isEditable={current.status === 'scheduled' || current.status === 'in_progress'}
                  />
                  <WhoWasHereField
                    carriedNames={day.carriedNames}
                    isEditable={current.status === 'scheduled' || current.status === 'in_progress'}
                  />
                  {current.scope.length > 0 ? (
                    <ScopeChecklist visitId={current.visitId} items={current.scope} />
                  ) : null}
                  {current.lastVisit ? <LastVisitCard lastVisit={current.lastVisit} /> : null}
                </div>
              </div>

              {/* HOW DEEP — snow only (TURF-014). Before the materials, because depth decides what
                  went down. Same open-stop gate as the controls below it: the value travels on the
                  `completeVisit` payload, so a closed stop has nothing to send it with. */}
              {current.serviceType === 'snow' &&
              (current.status === 'scheduled' || current.status === 'in_progress') ? (
                <div className="mt-5">
                  <AccumulationCapture />
                </div>
              ) : null}

              {/* WHAT THEY SPREAD OR APPLIED — snow and treatment (TURF-028's capture).
                  ABOVE the note presets and below the scope checklist, which is the order the work
                  happens in: do the job, record what it consumed, then annotate anything unusual. A
                  materials row on a mowing stop is a field nobody fills and everybody scrolls past,
                  so the check is here rather than inside the component — the page is what knows which
                  stop this is. Asked as "are there presets for this service type" rather than by
                  listing the types, so adding a fourth materials-consuming service touches one file.
                  Rendered while the stop can still be completed, matching the crew-size stepper: the
                  value travels on the `completeVisit` payload, so on a closed-out stop it is a
                  control that can no longer reach anything. */}
              {materialPresetsFor(current.serviceType).length > 0 &&
              (current.status === 'scheduled' || current.status === 'in_progress') ? (
                <div className="mt-5">
                  <MaterialsCapture property={current} serviceType={current.serviceType} />
                </div>
              ) : null}

              <div className="mt-5">
                <NotePresets visitId={current.visitId} presets={day.notePresets} />
              </div>

              {/* THE ODOMETER PROMPT, AT THE END OF THE STOP'S CONTROLS (TURF-060, TURF-077). Rendered
                  here as well as in the empty branch so it survives a route that dispatch extends at
                  3pm. In the scroll flow, not fixed over it: floating above the action bar, it covered
                  the materials capture on a phone until dismissed. Here it is the last thing above
                  Complete once the crew scrolls down to finish the stop, and it covers nothing.
                  It never blocks Complete: it is a sibling of the action bar, not a step in it. */}
              <OdometerPrompt
                machines={machines}
                closedStopCount={closedStopCount}
                logDate={logDate}
              />

              {/* Up next, inline. Load-bearing in portrait and on the phone, where the route pane
                  is not rendered — hidden only when the pane is actually visible.

                  `isRouteTail`: when this list is empty the crew is on their last stop, and the
                  "you're done" copy has to say so if the outbox is not empty. A crew who parks the
                  truck and closes the app on a full queue is how work still gets lost. */}
              <div className="mt-6 md:landscape:hidden">
                <RouteList
                  stops={upcoming.slice(0, 3)}
                  heading="Up next"
                  variant="list"
                  isRouteTail
                />
              </div>

              <p className="mt-6 text-xs text-ink-subtle">
                No pricing in the field view — the crew role cannot read customer financials. Times,
                equipment and materials you record here are what the office costs the job from.
              </p>
            </main>
          </div>

          {/* THUMB ZONE. Fixed to the bottom in both orientations because the tablet is handheld,
              not mounted. Complete carries the only hi-vis slab on the screen. */}
          <VisitActionBar
            visitId={current.visitId}
            serverStatus={current.status}
            assignedCrew={current.assignedCrew}
            arrivalAtIso={current.arrivalAtIso}
            // The day's resolved headcount, used when the crew has not touched the stepper. Required
            // rather than defaulted: a completion with no crew size is refused at the boundary, so a
            // missing prop must be a type error and not a screen whose Complete silently fails.
            initialCrewSize={day.initialCrewSize}
            carriedNames={day.carriedNames}
            presetLabelsById={presetLabelsById}
            scopeLabelsById={scopeLabelsById}
            scopeItemIds={current.scope.map((item) => item.id)}
            isActionable
            // REQUIRED, not defaulted to null (Slice 2). A `hold = null` default would let a future
            // field route forget to pass it and silently ship a screen where a suspended account can
            // be started — the exact thing the block exists to prevent. A missing prop must be a
            // type error, the same argument field-view-model.ts makes about the money fields.
            hold={current.hold}
          />

        </VisitDraftProvider>
      )}
    </>
  )
}
