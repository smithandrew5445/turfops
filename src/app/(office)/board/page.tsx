import { CalendarOff, LockKeyhole } from 'lucide-react'
import type { Metadata } from 'next'
import { HeldAccountsPanel, UnassignedStopsPanel, UnbilledQueuePanel } from '@/components/office/day-board-attention'
import { CrewColumn } from '@/components/office/day-board-crews'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { getDayBoard } from '@/db/queries/day-board'
import { businessLocalDate } from '@/lib/datetime'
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
// A Server Component with no client bundle at all. Every action is a link; there is no filter, no
// sort, no refresh button. Live-updating this would be the obvious next reach and is deliberately
// not here: a poll would be a client island plus a request every few seconds for a screen an owner
// reloads by habit anyway.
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
          title="You’re signed out"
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
  // `new Date().toISOString().slice(0,10)`: that is UTC, so from 8pm Eastern onward it returns
  // TOMORROW and an owner reviewing the evening's work would be shown an empty board.
  //
  // Read here rather than off `auth.data`: `Authorized` carries `scope`, and an OFFICE scope is
  // `{ kind: 'all' }` with no date in it — the guard resolves a local date only to build a CREW's
  // `assigned_today` scope. Same function, same answer, no second notion of "today".
  //
  // A date picker is a real want and a later ticket. Today's board is the one that has to be right
  // first, and a `?date=` param would be the first hostile input on this screen.
  const board = await getDayBoard(businessLocalDate(), {
    role: auth.data.role,
    scope: auth.data.scope,
  })

  const hasWork = board.totalStops > 0

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">The board</h1>
          <p className="mt-1 text-sm text-ink-muted">
            {board.dayLabel}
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
              <CrewColumn key={crew.name} crew={crew} />
            ))}
          </div>
          <div className="space-y-4">
            <UnbilledQueuePanel unbilled={board.unbilled} />
          </div>
        </div>
      ) : (
        // THE EMPTY STATE, AND IT IS REACHABLE EVERY WEEK — a Sunday, a rained-out day, or 5am
        // before anything is dispatched. It is not an error and must not look like one, so it names
        // the reason and offers the action that fills it. The unbilled queue still renders beside
        // it: billing backlog does not care that nothing is scheduled today, and on a quiet day it
        // is the most useful thing on the screen.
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
          </div>
        </div>
      )}

      <p className="mt-6 max-w-prose text-xs text-ink-subtle">
        Stops are in manual route order, not optimised — sequencing is a `sort_order` column by
        design. Arrival and departure times are what the crew recorded, so a scheduled stop shows
        no time rather than an estimated one.
      </p>
    </>
  )
}
