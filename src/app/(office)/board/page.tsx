import { CalendarOff, LockKeyhole } from 'lucide-react'
import type { Metadata } from 'next'
import { HeldAccountsPanel, UnassignedStopsPanel, UnbilledQueuePanel } from '@/components/office/day-board-attention'
import { NoSaltExceptionPanel } from '@/components/office/no-salt-exception-panel'
import { CrewColumn } from '@/components/office/day-board-crews'
import { RouteOrderActions } from '@/components/office/route-order-actions'
import { DayBoardScheduleActions } from '@/components/office/day-board-schedule-actions'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { getCrewOptions } from '@/db/queries/crews'
import { getNoSaltExceptions } from '@/db/queries/no-salt-exceptions'
import { getDayBoard } from '@/db/queries/day-board'
import { can } from '@/lib/auth'
import { BUSINESS_TIME_ZONE_NAME, businessLocalDate } from '@/lib/datetime'
import { formatMicros } from '@/lib/money'

// THE BOARD — the office landing page, and where `ROLE_HOME.office` now points (TURF-023).
//
// WHY THIS PAGE EXISTS. An office user who signed in was dropped on `/today`, the CREW screen,
// which strips money server-side by design — so the owner's own signature view (pricing, revenue,
// the book of work) was invisible on the first screen they saw after signing in. The previous
// comment in route-policy.ts admitted it: the only alternative was a 404.
//
// WHY '/board' AND NOT '/dashboard'. "Dashboard" names a genre, and the genre is a grid of stat
// cards — which is precisely the design the data cannot honestly support today: there is no cost
// column populated, no crew_size, no verified period aggregate, so half those cards would have to
// be invented. "The board" is also what this trade actually says: the whiteboard in the shop with
// the day's stops and who is on them. It is a word the owner already uses, it sets the right
// expectation (a day, not a quarter), and it is short to type — which matters, because this becomes
// a URL they open every morning.
//
// WHY THIS RATHER THAN '/properties' AS THE OFFICE HOME. `/properties` is a REFERENCE screen: 150
// addresses in a stable order, correct at any hour, answering "tell me about this place". Nothing
// about it changes between 5am and noon, so opening it first tells an owner nothing about today.
// The board is a STATUS screen: it changes hour by hour, and it answers the question an owner
// actually has when they open the laptop — what is happening now, and what needs me. The property
// list stays exactly where it is, reached from the nav, and every row here links into it.
//
// A Server Component. There is still no filter, no sort and no refresh button, and live-updating is
// still deliberately absent: a poll would be a client island plus a request every few seconds for a
// screen an owner reloads by habit anyway.
//
// IT IS NO LONGER ZERO JAVASCRIPT, and that is TURF-024 buying something specific with the bundle.
// The only island is `conduit`'s scheduling form, rendered per actionable stop and collapsed until
// asked for — see day-board-schedule-actions.tsx for where it sits and how hard it is to hit by
// accident. Nothing else on the page gained a client boundary: the rows, the panels, the money and
// the empty state are all still server-rendered.
//
// ---------------------------------------------------------------------------
// JUDGEMENT CALL — NO BULK "MOVE ALL REMAINING STOPS", AND THIS IS THE REASON
// ---------------------------------------------------------------------------
//
// It is the obviously useful rain-day feature and it is left out on purpose, because it cannot be
// built correctly at the level a bulk control implies.
//
// A reschedule requires TWO answers per visit that nothing can supply on the visit's behalf. The
// skip reason is the column the rain-day report reads, and while "rain" is plausibly the same answer
// for a whole afternoon, it is genuinely not always: one of those eleven stops moved because the
// customer asked, and filing that as weather corrupts the one report this whole enum exists to
// produce. Worse is the second answer. `customer_request` and `gate_locked_no_access` are billable or
// not depending on whose fault it was, and the domain layer REFUSES to default it (resolveSkip) —
// correctly, because defaulting to billable charges a customer for our own scheduling mistake and
// defaulting to not-billable forgives a real same-day fee. Both are silent money.
//
// So a correct bulk action is one where every visit still carries an explicit answer. Build that and
// you have a form with a reason select and a conditional billability pair PER ROW — eleven of each,
// plus one shared date. That is not a bulk action; it is the same eleven forms stacked on one page
// with one fewer button press, and it is worse than the per-row control because a single submission
// either applies all eleven or none, so one unanswered billability question rejects the whole
// afternoon's work and the owner cannot tell which row it was.
//
// The version that WOULD be usable is the version that defaults the reason to rain and skips the
// billability question. That is exactly the rule the domain layer refuses, implemented in the UI, and
// it would be a quiet money bug on the owner's own screen. Left out, stated here rather than in a
// backlog note so the next agent does not read the absence as an oversight and helpfully add it.
//
// WHAT MAKES THE REAL RAIN DAY BEARABLE INSTEAD: every remaining stop's control is already open on
// this screen, one collapsed line from the row, with the date field empty rather than pre-filled. The
// owner works down the column. That is eleven deliberate answers, which is eleven decisions that
// actually got made — and it is the honest cost of a data model that refuses to guess about money.
//
// A DATE PICKER would make this materially better (move a stop, then look at the day it landed on)
// and remains the next ticket, unchanged by this one.
//
// MONEY IS PRESENT AND BELONGS HERE. This is the office surface, gated on `financials:read`
// through the query's conditional SELECT — a crew never reaches this route (route-policy.ts) and
// would not read a money column if it did.

export const metadata: Metadata = {
  // Static, and says nothing about the data: a <title> is not access-controlled by the page body,
  // so putting today's revenue in it would leak past the guard below.
  title: `The board — ${brand.name}`,
}

export default async function BoardPage() {
  // AUTHORIZE FIRST, on `visit:read:all` — the permission that separates "the whole day's work"
  // from a crew's own assigned stops, and one of the permissions crew is forbidden by a
  // module-load invariant (src/lib/auth/roles.ts). UI-level hiding protects nothing (ADR-0002).
  const auth = await requirePermission('visit:read:all')

  // ADR-0003: an expected denial is a Result branch, not a throw, so an enclosing try/catch
  // cannot swallow it and fall through to the data path.
  if (!auth.ok) {
    return (
      <div className="py-12">
        <EmptyState
          icon={<LockKeyhole aria-hidden="true" className="size-8" />}
          title="Not available for your role"
          // Vague by design (src/lib/auth/errors.ts): a denial naming the required role tells an
          // attacker which role to go phish.
          description={auth.error.message}
          action={
            <LinkButton href="/sign-in" variant="primary" size="lg">
              Sign in
            </LinkButton>
          }
        />
      </div>
    )
  }

  // THE DATE IS SERVER-DERIVED, never a search param, and it comes from `businessLocalDate()` —
  // the one implementation of "what calendar day is it" (src/lib/datetime.ts). Never
  // `new Date().toISOString().slice(0,10)`: that is UTC, so from 7pm Central onward it returns
  // TOMORROW and an owner reviewing the evening's work would be shown an empty board.
  //
  // Read here rather than off `auth.data`: `Authorized` carries `scope`, and an OFFICE scope is
  // `{ kind: 'all' }` with no date in it — the guard resolves a local date only to build a CREW's
  // `assigned_today` scope. Same function, same answer, no second notion of "today".
  //
  // A date picker is a real want and a later ticket. Today's board is the one that has to be right
  // first, and a `?date=` param would be the first hostile input on this screen.
  // SCHEDULING IS A SEPARATE PERMISSION FROM READING THE BOARD (TURF-024). `visit:read:all` opens
  // this page; moving or cancelling work needs `visit:write:schedule`, so the controls are resolved
  // independently rather than assumed from having got this far. UI agreement with the actions' own
  // guards and never a substitute for them — `cancelVisit` and `rescheduleVisit` each re-derive the
  // session and re-authorize the row (ADR-0002).
  //
  // The crew list is fetched ONLY when it will be rendered: it is the reschedule form's crew picker,
  // and a reader who cannot schedule has no use for the dispatch roster (src/db/queries/crews.ts).
  const canSchedule = can(auth.data.role, 'visit:write:schedule')

  const [board, crewOptions, noSaltExceptions] = await Promise.all([
    getDayBoard(businessLocalDate(), {
      role: auth.data.role,
      scope: auth.data.scope,
    }),
    canSchedule ? getCrewOptions({ role: auth.data.role }) : [],
    // WHERE SOMETHING THAT MELTS WENT DOWN ON A PROPERTY THAT REFUSED IT (TURF-028 (d)). Not scoped to
    // today, deliberately: the whole point is that a January application goes unnoticed until April,
    // and a report defaulting to today would show nothing on every day but the one it happened.
    getNoSaltExceptions({ role: auth.data.role }),
  ])

  const hasWork = board.totalStops > 0

  // CREW NAME → ID, for the reorder controls (TURF-068). `getDayBoard` groups by the crew LABEL —
  // deliberately, because the label is what every other screen renders and what a dispatch call uses
  // — while `reorderRoute` takes a crew ID, because an id is what scopes the write.
  //
  // Resolved HERE rather than added to the board query, and that is the cheaper correct answer: the
  // page already loads `crewOptions` for the reschedule picker, so this is a Map over a list already
  // in memory rather than a new column threaded through the view model. It cannot go stale relative
  // to the board either — both come from the same request.
  //
  // The composite FK `visits_crew_fk` on `(crew_id, assigned_crew)` referencing `crews (id, name)` is
  // what makes a name a safe key at all: a label physically cannot name a crew other than the one its
  // id points at (src/db/schema/visits.ts).
  const crewIdByName = new Map(crewOptions.map((crew) => [crew.name, crew.id]))
  const boardDate = businessLocalDate()

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">The board</h1>
          <p className="mt-1 text-sm text-ink-muted">
            {board.dayLabel}
            <span aria-hidden="true"> · </span>
            {BUSINESS_TIME_ZONE_NAME}
            {hasWork ? (
              <>
                <span aria-hidden="true"> · </span>
                <span className="tabular">
                  {board.completeCount} of {board.totalStops} stops done
                </span>
              </>
            ) : null}
          </p>
        </div>

        {/* Today's earned revenue — completed stops only, so it is a fact rather than a forecast.
            `formatMicros` (an AMOUNT, exactly two decimals), never `formatRate`, which is the
            sub-cent per-unit path and renders "$29.5295" on a figure like this. */}
        {board.completeRevenueMicros === undefined || !hasWork ? null : (
          <p className="text-right">
            <span className="block font-display text-xs font-bold tracking-wide text-ink-muted uppercase">
              Completed today
            </span>
            <span className="tabular block font-display text-3xl font-bold text-ink">
              {formatMicros(board.completeRevenueMicros)}
            </span>
          </p>
        )}
      </div>

      {/* NEEDS ATTENTION FIRST, above the route. Each panel renders nothing when its list is
          empty, so a clean morning shows no empty boxes — a "0 issues" card teaches an owner to
          skip the region where the real ones appear. */}
      <div className="mt-5 space-y-3">
        <HeldAccountsPanel stops={board.heldStops} />
        <UnassignedStopsPanel stops={board.unassigned} />
      </div>

      {hasWork ? (
        <div className="mt-5 grid items-start gap-4 xl:grid-cols-3">
          {/* The crews take two thirds and the money column one. Dense two-up on a laptop, three-up
              at desk width — the office is desktop and data-dense (docs/standards.md), so the
              default is columns side by side rather than a single stacked feed. */}
          <div className="space-y-4 xl:col-span-2">
            {board.crews.map((crew) => (
              <CrewColumn
                key={crew.name}
                crew={crew}
                // A RENDERER, not a boolean. The controls are a client island and `day-board-crews`
                // is a Server Component that should stay one; passing a function keeps the import of
                // the island — and the permission decision behind it — on this page.
                scheduleActionsFor={
                  canSchedule
                    ? (stop) => <DayBoardScheduleActions stop={stop} crews={crewOptions} />
                    : undefined
                }
                // THE REORDER PAIR (TURF-068), behind the same permission as rescheduling because it
                // is the same kind of decision: dispatch deciding what happens when.
                //
                // Returns nothing when the crew's id cannot be resolved. That should be impossible —
                // the composite FK guarantees the label names a real crew — but a retired crew is
                // excluded from `getCrewOptions` while its historical stops remain, so rendering a
                // control whose hidden `crewId` would be empty is a form that fails validation
                // instead of doing nothing visible.
                reorderActionsFor={
                  canSchedule
                    ? (crew, index) => {
                        const crewId = crewIdByName.get(crew.name)
                        if (crewId === undefined) return null
                        return (
                          <RouteOrderActions
                            stops={crew.stops}
                            index={index}
                            scheduledDate={boardDate}
                            crewId={crewId}
                          />
                        )
                      }
                    : undefined
                }
              />
            ))}
          </div>
          <div className="space-y-4">
            <UnbilledQueuePanel unbilled={board.unbilled} />
            {/* NO-SALT EXCEPTIONS (TURF-028 (d)). In BOTH branches, like the unbilled queue and for the
                same reason: it is a standing record question, not a today question — a January salt
                application still needs explaining on a Sunday in August, and rendering it only when
                today has work would hide it on exactly the quiet days somebody has time to chase it.
                It renders nothing when the operation has no no-salt properties. */}
            <NoSaltExceptionPanel report={noSaltExceptions} />
          </div>
        </div>
      ) : (
        // THE EMPTY STATE, AND IT IS REACHABLE EVERY WEEK — a Sunday, a rained-out day, or 5am
        // before anything is dispatched. It is not an error and must not look like one, so it names
        // the reason and offers the action that fills it. The unbilled queue still renders beside
        // it: billing backlog does not care that nothing is scheduled today, and on a quiet day it
        // is the most useful thing on the screen.
        //
        // UNCHANGED BY TURF-024, and its copy is now also the answer to the third judgement call.
        //
        // JUDGEMENT CALL — THE BOARD GAINS NO "CREATE VISIT" PATH. Booking new work needs a property
        // before it needs anything else: a visit cannot exist without one, and choosing it is the
        // decision the form is actually about. A create form launched from here would open with an
        // empty property picker — a searchable list of 150 addresses — which is the property list
        // with a worse interface, reached from a screen that was showing today. The property record
        // already HAS the context (the account, its standing notes, what is already booked there,
        // whether it is on hold), and `conduit`'s "Add job" affordance already lives there.
        //
        // The asymmetry is the point and it is not an inconsistency: cancel and reschedule take an
        // EXISTING visit as their subject, and the board is full of existing visits it has already
        // named. Create takes a property as its subject, and the board names properties only
        // incidentally, as the address of a stop. So this empty state keeps pointing at /properties,
        // which is where the create path correctly starts.
        <div className="mt-5 grid items-start gap-4 xl:grid-cols-3">
          <div className="rounded-md border border-hairline bg-surface xl:col-span-2">
            <EmptyState
              icon={<CalendarOff aria-hidden="true" className="size-8" />}
              title="Nothing scheduled today"
              description="No visits are on the books for today. Schedule work from a property record, and it appears here in route order the moment it is booked."
              action={
                <LinkButton href="/properties" variant="accent" size="lg">
                  Go to properties
                </LinkButton>
              }
            />
          </div>
          <div className="space-y-4">
            <UnbilledQueuePanel unbilled={board.unbilled} />
            {/* NO-SALT EXCEPTIONS (TURF-028 (d)). In BOTH branches, like the unbilled queue and for the
                same reason: it is a standing record question, not a today question — a January salt
                application still needs explaining on a Sunday in August, and rendering it only when
                today has work would hide it on exactly the quiet days somebody has time to chase it.
                It renders nothing when the operation has no no-salt properties. */}
            <NoSaltExceptionPanel report={noSaltExceptions} />
          </div>
        </div>
      )}

      <p className="mt-6 max-w-prose text-xs text-ink-subtle">
        Stops follow the standing route order until you move one, and moving one changes today only
        — next week goes back to the usual order. Nothing here is route-optimised, by design: the
        person sequencing the day holds constraints no optimiser can see. Arrival and departure times
        are what the crew recorded, so a scheduled stop shows no time rather than an estimated one.
      </p>
    </>
  )
}
