import { History, LockKeyhole } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import {
  AssignmentHistoryTable,
  AssignmentSummary,
} from '@/components/office/assignment-history-table'
import {
  AssignmentAssignForm,
  AssignmentMoveForm,
} from '@/components/office/assignment-move-form'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { getAssignmentHistory } from '@/db/queries/crew-assignments'
import { getCrewOptions } from '@/db/queries/crews'

// THE ASSIGNMENT HISTORY (Slice 2, TURF-033) — its own route, and that is judgement call 1.
//
// IT IS NOT PART OF `/equipment/[id]/edit`, and this is the ticket's central design risk rather than
// a filing preference. The edit form is CURRENT STATE: eleven fields, all of them mutable, all of
// them overwritten on save. An assignment is a TEMPORAL RECORD: append a row, close a row, never
// update in place. Put them on one screen and the temporal half inherits the mental model of the
// half beside it — the ticket says so outright ("bundling them is how the temporal part gets
// implemented as a dropdown at 5pm on the day the list ships"), and a dropdown that overwrites
// destroys the 5/31 boundary the whole right-sizing comparison rests on.
//
// A separate route buys three things a tab or a section on the edit form would not:
//
//   1. THE SAVE BUTTONS CANNOT BE CONFUSED. On the edit form, "Save changes" writes eleven columns
//      at once; here, "Record the move" writes new rows and says so under the button. Two verbs on
//      one screen, one of which silently overwrites and one of which appends, is the failure.
//   2. IT IS LINKABLE. "Here's what happened to the stander" is a URL an owner can send, and the
//      history is exactly the kind of thing that gets pointed at in an argument about a purchase.
//   3. IT HAS ITS OWN EMPTY STATE. A machine with no assignment history needs "assign it", which is
//      not a state the edit form has any way to express.
//
// `params` is a PROMISE in Next 16 and must be awaited
// (node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/page.md).

export const metadata: Metadata = {
  // Deliberately does not name the machine: a <title> is not access-controlled by the page body, so
  // echoing a record's name into it would leak past the guard below.
  title: `Assignment history — ${brand.name}`,
}

export default async function EquipmentAssignmentsPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  // AUTHORIZE FIRST, on `equipment:write` — the same permission the edit form holds, because this
  // page carries write controls. Crew holds neither this nor `equipment:read:list`; both are in
  // CREW_FORBIDDEN_PERMISSIONS, so granting either throws at module load.
  const auth = await requirePermission('equipment:write')

  // ADR-0003: an expected denial is a Result branch, not a throw, so an enclosing try/catch cannot
  // swallow it and fall through to the data path.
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

  const { id } = await params
  const viewer = { role: auth.data.role }

  const [history, crews] = await Promise.all([
    getAssignmentHistory(viewer, id),
    getCrewOptions(viewer),
  ])

  // 404 for absent, soft-deleted and unauthorized alike — the query returns null for all three
  // indistinguishably, so a caller cannot enumerate equipment ids and learn which exist.
  if (history === null) notFound()

  const { machine, openSpan, timeline } = history

  return (
    <>
      <nav aria-label="Breadcrumb" className="text-sm">
        <Link
          href="/equipment"
          className="text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-primary"
        >
          Equipment
        </Link>
        <span aria-hidden="true" className="px-2 text-ink-subtle">
          /
        </span>
        <Link
          href={`/equipment/${machine.id}/edit`}
          className="text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-primary"
        >
          {machine.name}
        </Link>
      </nav>

      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
            Assignment history
          </h1>
          <p className="mt-1 max-w-prose text-sm text-ink-muted">
            {machine.name} — {machine.categoryLabel}, {machine.statusLabel.toLowerCase()}. Every crew
            that has had it, and when it changed hands.{' '}
            {machine.isCarrier
              ? 'A truck or trailer normally stays with one crew all year; only the gear on it moves.'
              : 'A machine comes off when it physically moves — there is no season rollover here.'}
          </p>
        </div>
        <LinkButton href={`/equipment/${machine.id}/edit`} variant="outline" size="lg">
          Edit the machine
        </LinkButton>
      </div>

      <AssignmentSummary
        openCrewName={openSpan?.crewName ?? null}
        isCarrier={machine.isCarrier}
      />

      {timeline.length === 0 ? (
        <div className="mt-4 rounded-md border border-hairline bg-surface">
          <EmptyState
            icon={<History aria-hidden="true" className="size-8" />}
            title="This machine has never been assigned"
            description="Nothing has been recorded about which crew runs it. Assign it to a crew and the equipment comparison has a span to measure — until then, every visit on this machine is attributed to nobody."
            // `action` is a REQUIRED prop by design (empty-state.tsx): an empty state without the
            // action that fills it is the commonest reason a demo looks unfinished. The action here
            // is the form already on this page, so this is an in-page jump rather than a second
            // route — a link somewhere else would leave the form below it looking decorative.
            action={
              <LinkButton href="#assign-a-crew" variant="accent" size="lg">
                Assign it to a crew
              </LinkButton>
            }
          />
        </div>
      ) : (
        <AssignmentHistoryTable timeline={timeline} today={history.today} />
      )}

      {/*
        ONE CONTROL, DECIDED BY WHETHER A SPAN IS OPEN, and that is the one-open-assignment invariant
        made structural: when a crew has the machine there is no way to assign it to a second one,
        because the assign form is not on the page. The action re-checks it and names the holding crew
        regardless — a Server Action is a public URL and an absent form protects nothing.
      */}
      <section
        id="assign-a-crew"
        className="mt-8 scroll-mt-4 rounded-md border border-hairline bg-surface px-4 py-4"
      >
        <h2 className="font-display text-lg font-bold tracking-tight text-ink">
          {openSpan === null ? 'Assign it to a crew' : 'Record a move'}
        </h2>
        <p className="mt-1 mb-4 max-w-prose text-sm text-ink-muted">
          {openSpan === null
            ? 'Nobody has this machine. Recording who takes it, and when, is what lets a visit be attributed to the right machine.'
            : 'A machine only ever moves by closing one span and opening another. Nothing here overwrites what is above.'}
        </p>
        {openSpan === null ? (
          <AssignmentAssignForm equipmentId={machine.id} crews={crews} />
        ) : (
          <AssignmentMoveForm
            assignmentId={openSpan.id}
            currentCrewName={openSpan.crewName}
            crews={crews}
          />
        )}
      </section>
    </>
  )
}
