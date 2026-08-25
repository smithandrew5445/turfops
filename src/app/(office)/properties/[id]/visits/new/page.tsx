import { LockKeyhole } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import { VisitCreateForm } from '@/components/office/visit-create-form'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { getCrewOptions } from '@/db/queries/crews'
import { getDivisionOptions } from '@/db/queries/equipment-list'
import { getPropertyRecord } from '@/db/queries/properties'
import { businessLocalDate } from '@/lib/datetime'

// BOOK A ONE-OFF JOB (TURF-008). The screen that closes the gap the ticket names: `createVisit` has
// been written, validated and unit-tested since Slice 1 and was reachable from NOWHERE, so the
// office could not put a fallen branch on the schedule at all.
//
// ITS OWN ROUTE, NOT A MODAL ON THE PROPERTY SCREEN — judgement call 1, and the same call as
// /equipment/new. Deliberately consistent, and the reasons transfer rather than merely rhyming:
//
//  1. IT NEEDS NO CLIENT JS TO EXIST. A route is a server render and a native form POST; the hooks
//     in the form are polish (ADR-0002). A modal has to be mounted by JavaScript before it can be
//     opened, so the whole feature would become unavailable in exactly the degraded conditions this
//     app is built to survive.
//  2. VALIDATION FAILURE HAS SOMEWHERE TO LAND. `createVisit` returns field errors, and a form with
//     seven fields will collect them. A route re-renders with every typed value and every message
//     in place; a modal has to keep itself open across a server round trip or silently discard the
//     operator's work.
//  3. IT IS LINKABLE AND BACK-BUTTON FRIENDLY. "Book something at 412 Ridgeway" is a URL the owner
//     can bookmark, and Cancel is a plain link rather than state teardown.
//
// WHERE A MODAL WOULD HAVE WON, stated so the difference is legible: when the surrounding context
// is the input — cancel and reschedule act on ONE VISIT the operator is looking at in the thread,
// and sending them to a separate screen would make them re-find the row they had already found.
// Those two are inline disclosures inside the thread for that reason, not routes. The distinction is
// whether the screen you came from is reference material or the argument itself.

export const metadata: Metadata = {
  title: `Book a job — ${brand.name}`,
}

export default async function NewVisitPage({ params }: { params: Promise<{ id: string }> }) {
  // `params` is a PROMISE in Next 16 and must be awaited — the synchronous access that worked
  // pre-15 is gone (node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/
  // dynamic-routes.md).
  const { id } = await params

  // AUTHORIZE FIRST, on `visit:write:schedule` — the same permission the Server Action requires, and
  // one the crew role does not hold. The page guard is navigation; the action's own guard is the
  // boundary (ADR-0002), and both exist.
  const auth = await requirePermission('visit:write:schedule')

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

  const viewer = { role: auth.data.role }

  // The property is read to CONFIRM IT EXISTS and to put its address in the heading — booking a job
  // against a deleted property should 404 here rather than fail as a foreign-key error after the
  // operator has filled in seven fields. `createVisit` still re-checks by FK, because a property can
  // be deleted between this render and that POST.
  const [record, divisions, crews] = await Promise.all([
    getPropertyRecord(id, viewer),
    getDivisionOptions(viewer),
    getCrewOptions(viewer),
  ])

  if (record === null) notFound()

  const { property } = record

  return (
    <>
      <nav aria-label="Breadcrumb" className="text-sm">
        <Link
          href={`/properties/${id}`}
          className="text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-primary"
        >
          <span aria-hidden="true">← </span>
          {property.addressLine1}
        </Link>
      </nav>

      <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink">Book a job</h1>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        A one-off at {property.addressLine1} — a fallen branch, an extra mow the customer asked for.
        Recurring service belongs on an agreement instead, which generates its own visits.
      </p>

      <VisitCreateForm
        propertyId={id}
        divisions={divisions}
        crews={crews}
        // Today in the BUSINESS timezone, not the server's or the browser's: the office books
        // same-day work constantly, and a date defaulted from a UTC clock is yesterday's date for
        // four hours every evening (src/lib/datetime.ts).
        defaultDate={businessLocalDate()}
      />
    </>
  )
}
