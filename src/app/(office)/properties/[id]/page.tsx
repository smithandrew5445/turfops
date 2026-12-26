import { Ban, LockKeyhole, Pencil } from 'lucide-react'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { ActivityThread } from '@/components/office/activity-thread'
import { VisitAssistActions } from '@/components/office/visit-assist-actions'
import { ContactLine } from '@/components/office/contact-line'
import { PropertyCrewNotesEditor } from '@/components/office/property-crew-notes-editor'
import { PropertyDetailsPanel } from '@/components/office/property-details-panel'
import { VisitScheduleActions } from '@/components/office/visit-schedule-actions'
import type { AgreementSummary, Division } from '@/components/office/property-view-model'
import { StandingNotesPanel } from '@/components/shared/standing-notes-panel'
import { Badge } from '@/components/ui/badge'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { createS3FileStore, s3ConfigFromEnv } from '@/adapters/storage/s3'
import type { FileStore } from '@/adapters/storage/types'
import { getCrewOptions } from '@/db/queries/crews'
import { parseActivityHistory } from '@/db/queries/activity-history'
import { getPropertyRecord } from '@/db/queries/properties'
import { can } from '@/lib/auth'

/**
 * The store used to sign photo URLs for READING, or `undefined` when object storage is
 * unconfigured.
 *
 * DELIBERATELY NOT SYMMETRIC WITH THE UPLOAD ROUTE, which falls back to an in-memory fake so a
 * write is accepted on an unconfigured deployment. A per-request fake is empty on every request,
 * so using one here would sign URLs for objects it has never held — turning "no picture" into "a
 * broken picture", which is worse: a broken image on a liability record looks like lost evidence
 * rather than an unconfigured bucket.
 *
 * Returning undefined keeps the documented degradation in `GetPropertyRecordDeps`: photos carry no
 * URL and the render sites drop them, rather than the page 500ing. `s3ConfigFromEnv` throws on
 * missing variables by design, so the env check has to come first.
 */
function photoStore(): FileStore | undefined {
  if (process.env.S3_ENDPOINT === undefined || process.env.S3_ENDPOINT === '') return undefined
  return createS3FileStore(s3ConfigFromEnv())
}

// THE PROPERTY RECORD — the office centrepiece (TURF-006).
//
// A Server Component end to end. Nothing on this screen needs client state: the activity
// thread is read-only, the header actions navigate, and editing happens on its own route.
// The one interaction that will need a client boundary later is the inline crew-note editor,
// and it will be a small island rather than this whole tree.
//
// `params` is a PROMISE in Next 16 and must be awaited (node_modules/next/dist/docs/01-app/
// 03-api-reference/03-file-conventions/dynamic-routes.md) — the synchronous access that
// worked pre-15 is gone.

const DIVISION_TONE: Record<Division, 'complete' | 'snow' | 'landscape' | 'idle'> = {
  lawncare: 'complete',
  snow: 'snow',
  landscape: 'landscape',
  treatment: 'landscape',
}

const DIVISION_LABEL: Record<Division, string> = {
  lawncare: 'Lawncare',
  snow: 'Snow',
  landscape: 'Landscape',
  treatment: 'Treatment',
}

function AgreementBadges({ agreements }: { agreements: readonly AgreementSummary[] }) {
  // Empty for every property until TURF-067 builds agreements, so silence is the honest state: "no
  // agreement" would read as a fact about an address that is mown every week.
  if (agreements.length === 0) return null
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5">
      {agreements.map((agreement) => (
        <li key={agreement.id}>
          <Badge tone={DIVISION_TONE[agreement.division]}>
            {DIVISION_LABEL[agreement.division]}, {agreement.cadenceLabel}
          </Badge>
        </li>
      ))}
    </ul>
  )
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params

  // Metadata authorizes too, and stays deliberately generic when it cannot read: a <title>
  // is not access-controlled by the page body, so leaking "1418 Kestrel Ridge Ln" into a browser
  // tab or a shared link preview for a signed-out viewer would sidestep the guard below.
  const auth = await requirePermission('property:read:list')
  if (!auth.ok) return { title: brand.name }

  const record = await getPropertyRecord(id, { role: auth.data.role })
  if (record === null) return { title: `Property not found — ${brand.name}` }

  return { title: `${record.property.addressLine1} — ${brand.name}` }
}

export default async function PropertyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id } = await params
  // `?history=all` is "Load earlier activity" (TURF-066). Parsed as a closed set: it picks one of
  // two bounded limits and is never interpolated. A Promise in Next 16, like `params`.
  const history = parseActivityHistory(await searchParams)

  // AUTHORIZE FIRST. The property record carries revenue, invoice links and customer
  // financials, so the read is gated on a permission the crew role does not hold — UI-level
  // hiding would protect nothing (docs/standards.md § Security).
  const auth = await requirePermission('property:read:list')

  // ADR-0003: an expected denial is a Result branch, not a throw, so it cannot be swallowed by
  // an enclosing try/catch and fall through to the data path. Better Auth is wired (TURF-011), so
  // this branch is now reached by a real denial rather than by the fail-closed default.
  if (!auth.ok) {
    return (
      <div className="py-12">
        <EmptyState
          icon={<LockKeyhole aria-hidden="true" className="size-8" />}
          title="Not available for your role"
          // Vague by design (src/lib/auth/errors.ts): a denial naming the required role tells
          // an attacker which role to go phish.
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

  // Returns null both when the property does not exist and when this viewer may not see it —
  // the two are deliberately indistinguishable, so a 404 cannot be used to probe which
  // property IDs are real.
  //
  // THE `fileStore` IS WHAT MAKES PHOTOS APPEAR, and omitting it was a silent bug (found by
  // `conduit` while building TURF-022). `deps` defaults to `{}`, so `derivePhotos` signed no URL,
  // every photo came back with `url: null`, and the render sites correctly filtered them all out
  // — so NO photo displayed on this screen at all, including the 14 seeded ones. Nothing errored
  // and nothing logged; the page just quietly had no pictures, which is the worst shape of defect
  // for a feature whose entire point is liability evidence on a snow visit.
  const record = await getPropertyRecord(
    id,
    { role: auth.data.role },
    { fileStore: photoStore() },
    { history },
  )

  // The EMPTY-ROUTE case, distinct from an empty activity feed: a property that does not exist
  // is a 404, not a blank record. not-found.tsx renders the recovery path.
  if (record === null) notFound()

  const { property, customer, agreements, crewNotes, activity } = record
  const addVisitHref = `/properties/${id}/visits/new`

  // The crew list for the reschedule form's optional reassignment. Loaded only when this viewer may
  // actually schedule — `can`, not a second session read, because the guard above already resolved
  // the role and re-deriving it here would make that guard look optional (ADR-0002).
  const canSchedule = can(auth.data.role, 'visit:write:schedule')
  // Cross-crew help is a COSTING write, not a scheduling one (TURF-045), so it is gated separately.
  // The two permissions travel together on the office role today, but conflating them here would
  // make a future read-only-scheduler role able to edit job-costing numbers.
  const canRecordCosting = can(auth.data.role, 'visit:write:job_costing')
  const crewOptions =
    canSchedule || canRecordCosting ? await getCrewOptions({ role: auth.data.role }) : []

  return (
    <>
      {/* HEADER. Address first and largest — it is how the operator identifies the record,
          not the customer name and not an ID. */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="lettering text-4xl leading-none font-bold text-ink">
            {property.addressLine1}
            {property.addressLine2 ? `, ${property.addressLine2}` : ''}
          </h1>
          <p className="mt-1.5 flex flex-wrap gap-x-5 text-sm text-ink-muted">
            <span className="tabular">
              {property.city}, {property.state} {property.postalCode}
            </span>
            <span className="capitalize">{property.propertyType}</span>
            {customer.customerSinceLabel ? <span>{customer.customerSinceLabel}</span> : null}
          </p>
          <ContactLine customer={customer} />
          <AgreementBadges agreements={agreements} />
        </div>

        {/* Action order is deliberate: the destructive-adjacent and low-frequency controls are
            outline, and the ONE action that creates work carries the hi-vis accent. Spending
            the accent on more than one control per screen is what makes it stop meaning
            anything. */}
        <div className="flex flex-wrap gap-2">
          <LinkButton href={`/properties/${id}/edit`} variant="outline" size="lg">
            <Pencil aria-hidden="true" className="size-4" />
            Edit property
          </LinkButton>
          {/* THE ONE AFFORDANCE THAT CREATES WORK, and until TURF-008 it went to a route that did
              not exist. "Add job", not "Add visit": a one-off is a JOB in this trade's vocabulary
              and a `visit` is one occurrence of an agreement (docs/standards.md § Naming). The route
              is still /visits/new because that is what the row is. */}
          <LinkButton href={addVisitHref} variant="accent" size="lg">
            Add job
          </LinkButton>
        </div>
      </div>

      {/* The consequence of missing this is a crew doing unpaid work (domain-rules §5), so it
          interrupts the page instead of sitting beside the name as a badge. */}
      {customer.status === 'suspended' ? (
        <p className="mt-5 rounded-md bg-danger-soft px-4 py-2.5 text-base text-ink">
          <Ban aria-hidden="true" className="mr-2 inline size-4 align-[-0.15em] text-danger-ink" />
          <strong className="font-semibold text-danger-ink">Account on hold, do not work.</strong>{' '}
          Crews are told to skip this address.
        </p>
      ) : null}

      <div className="mt-6 grid gap-x-8 gap-y-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-1">
          {/* What a crew must know, before what the property measures. The crew screen renders this
              same component, so a gate code edited here cannot drift from what the crew sees. */}
          <div className="space-y-2">
            <StandingNotesPanel
              notes={crewNotes}
              density="office"
              footnote="The crew sees these on every visit."
            />
            {/* A sibling, not the panel's `action`: the editor renders its own trigger. Office can
                edit; crew can only add (domain-rules §6). */}
            <PropertyCrewNotesEditor propertyId={id} crewNotes={property.crewNotesRaw} />
          </div>

          <PropertyDetailsPanel property={property} />
        </div>

        <div className="lg:col-span-2">
          <ActivityThread
            activity={activity}
            hasEarlierActivity={record.hasEarlierActivity}
            earlierActivityRangeLabel={record.earlierActivityRangeLabel}
            activityHistory={record.activityHistory}
            fullHistoryHref={`/properties/${id}?history=all#activity-thread-heading`}
            addVisitHref={addVisitHref}
            // CANCEL AND RESCHEDULE, per visit (TURF-008). Rendered here rather than inside the
            // thread so the thread keeps no knowledge of a client island, and so the controls appear
            // only where scheduling is permitted. `canSchedule` is UI agreement with the action's own
            // guard, never a substitute for it — both `cancelVisit` and `rescheduleVisit` re-derive
            // the session (ADR-0002).
            scheduleActionsFor={
              canSchedule
                ? (entry) => (
                    <VisitScheduleActions
                      visitId={entry.id}
                      status={entry.status}
                      crews={crewOptions}
                    />
                  )
                : undefined
            }
            // CROSS-CREW HELP, per visit (TURF-045). Only on a COMPLETED visit: an assist records
            // work that happened, and `recordVisitAssist` refuses one on any other status — so
            // offering the control on a scheduled stop would be an invitation to a refusal.
            //
            // `entry.assists` carries what is already recorded, so a correction reads as a
            // correction rather than as a second row appearing from nowhere.
            assistActionsFor={
              canRecordCosting
                ? (entry) =>
                    entry.status === 'complete' ? (
                      <VisitAssistActions
                        visitId={entry.id}
                        assists={entry.assists}
                        crewOptions={crewOptions}
                        // Excluded from the list: "Crew B helped Crew B" would double-count that
                        // crew's hours through two statements that cannot see each other.
                        bookedCrewName={entry.assignedCrew}
                      />
                    ) : null
                : undefined
            }
          />
        </div>
      </div>
    </>
  )
}
