import { CalendarPlus } from 'lucide-react'
import Link from 'next/link'
import Image from 'next/image'
import { Badge } from '@/components/ui/badge'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Panel, PanelFooter, PanelHeader } from '@/components/ui/panel'
import { formatMicros } from '@/lib/money'
import { cn } from '@/lib/utils'
import type { ActivityEntry, ServiceType, SkipDetails } from './property-view-model'

// THE UNIFIED ACTIVITY THREAD — the centrepiece of the property record.
//
// One `<ol>`, newest first, every stage of the property's life in a single column. The
// operator's actual question is never "show me visits" — it is "what has happened at this
// address", and answering that in one thread is what makes the screen feel like a record
// rather than a CRUD table.
//
// Rendered as a Server Component with NO filter state: the wireframe's All/Visits/Quotes/
// Invoices tabs are omitted for now because quotes and invoices are later slices, and a tab
// bar with one populated tab is a lie. `ActivityEntry.kind` is a discriminated union with one
// member today, so adding those types is a new `case` plus a filter — not a restructure.

const SERVICE_LABEL: Record<ServiceType, string> = {
  mowing: 'Mowing',
  cleanup_spring: 'Spring cleanup',
  cleanup_fall: 'Fall cleanup',
  snow: 'Snow push',
  landscape: 'Landscape',
  treatment: 'Treatment',
}

const SKIP_REASON_LABEL: Record<SkipDetails['reason'], string> = {
  rain: 'rain',
  snow_below_trigger: 'accumulation below trigger depth',
  equipment_failure: 'equipment failure',
  customer_request: 'customer request',
  gate_locked_no_access: 'gate locked — no access',
  unsafe_conditions: 'unsafe conditions',
}

const STATUS_LABEL: Record<ActivityEntry['status'], string> = {
  scheduled: 'scheduled',
  in_progress: 'in progress',
  complete: 'completed',
  skipped: 'skipped',
  canceled: 'canceled',
}

/**
 * Status colour is derived, never passed in: snow reads ice-blue, landscape reads clay, a
 * skip reads amber whatever the service was. Skip wins over service type because "this did
 * not happen" is the more important fact when scanning a season of rows.
 */
function toneFor(entry: ActivityEntry): 'complete' | 'skipped' | 'snow' | 'landscape' | 'idle' {
  if (entry.status === 'skipped') return 'skipped'
  if (entry.status === 'canceled') return 'idle'
  if (entry.serviceType === 'snow') return 'snow'
  if (entry.serviceType === 'landscape' || entry.serviceType === 'treatment') return 'landscape'
  if (entry.status === 'complete') return 'complete'
  return 'idle'
}

const DOT_CLASS = {
  complete: 'bg-complete',
  skipped: 'bg-skipped',
  snow: 'bg-snow',
  landscape: 'bg-landscape',
  idle: 'bg-idle',
} as const

/**
 * CORRECTION 7 (docs/domain-rules.md § CORRECTIONS): the wireframe's snow visit showed
 * accumulation and service area but no salt. Materials are always recorded on a snow visit
 * and usually on landscape/treatment; mowing has none (gas and trimmer line are overhead,
 * not a per-job line item). CONDITIONAL — when `materials` is null nothing renders, so a
 * mowing row does not carry an empty "Materials: —".
 *
 * BILLED ONLY — never what the material cost us. This page gets turned around and
 * screen-shared with a customer during a billing dispute; billed is a number they already have
 * on their invoice, cost is our purchase price. This component previously rendered
 * "$12 cost, $45 billed" whenever a cost was present, so it would have leaked the markup the
 * first time a query selected the column. `VisitMaterials` no longer has the field at all,
 * which makes it a type error rather than a review item (green-thumb).
 *
 * Materials margin is a Slice 6 office report, per account per season.
 *
 * Amounts go through formatMicros because money is bigint microdollars (src/lib/money.ts).
 */
function MaterialsLine({ materials }: { materials: NonNullable<ActivityEntry['materials']> }) {
  const billed =
    materials.billedMicros === null ? null : `${formatMicros(materials.billedMicros)} billed`
  return (
    <p className="mt-1 text-sm text-ink-muted">
      <span className="font-medium text-ink">Materials:</span> {materials.summary}
      {billed !== null ? (
        <>
          <span aria-hidden="true"> — </span>
          <span className="tabular">{billed}</span>
        </>
      ) : null}
    </p>
  )
}

/**
 * The rain-delay chain, which is the single most domain-literate thing on this screen:
 * "skipped Aug 7 — rain, 1.4". Not billed. Rescheduled to Aug 8, completed."
 * Rescheduled date rendered as emphasized text (TURF-041: /visits/{id} is unbuilt, so the link
 * 404'd). The date and status together still make the chain readable without losing data.
 */
function SkipLine({ skip }: { skip: SkipDetails }) {
  return (
    <p className="mt-0.5 text-sm text-ink-muted">
      <span className="font-medium text-ink">Reason:</span> {SKIP_REASON_LABEL[skip.reason]}
      {skip.note ? `, ${skip.note}` : ''}.{' '}
      <span className={skip.isBillable ? 'text-ink' : undefined}>
        {skip.isBillable ? 'Billable.' : 'Not billed.'}
      </span>{' '}
      {skip.rescheduledTo ? (
        <>
          Rescheduled to <span className="font-medium text-ink">{skip.rescheduledTo.dateLabel}</span>
          , {STATUS_LABEL[skip.rescheduledTo.status]}.
        </>
      ) : (
        'Not yet rescheduled.'
      )}
    </p>
  )
}

function PhotoStrip({ photos }: { photos: readonly ActivityEntry['photos'][number][] }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5">
      {/* A photo whose URL could not be signed is DROPPED, not rendered empty. `src=""` makes the
          browser re-request the whole document, and an <a href=""> reloads the page on click —
          both worse than the photo simply being absent. The query returns null for that case.
          Narrowed with a type predicate rather than a cast: `as string` after a filter compiles
          today and silently stops being true the moment the filter is edited. */}
      {photos
        .filter((photo): photo is typeof photo & { url: string } => photo.url !== null)
        .map((photo) => (
        <li key={photo.id}>
          {/* A link, not a lightbox: the office user wants the full-resolution liability
              photo, and a plain anchor works with keyboard, middle-click, and no JS. */}
          <a
            href={photo.url}
            className="block overflow-hidden rounded-sm border border-hairline"
            target="_blank"
            rel="noreferrer"
          >
            <Image
              src={photo.url}
              alt={photo.alt}
              width={56}
              height={56}
              className="size-14 object-cover"
              unoptimized
            />
          </a>
        </li>
      ))}
    </ul>
  )
}

function ActivityRow({
  entry,
  scheduleActionsFor,
  assistActionsFor,
}: {
  entry: ActivityEntry
  scheduleActionsFor?: (entry: ActivityEntry) => React.ReactNode
  assistActionsFor?: (entry: ActivityEntry) => React.ReactNode
}) {
  const tone = toneFor(entry)
  const isSkipped = entry.status === 'skipped'

  return (
    <li className={cn('flex gap-3 px-4 py-3', isSkipped && 'bg-sunken')}>
      {/* The timeline dot is decorative — the status is in the text and the badge, so a
          screen-reader user is not relying on a coloured circle. */}
      <span
        aria-hidden="true"
        className={cn('mt-1.5 size-2 shrink-0 rounded-full', DOT_CLASS[tone])}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 className="font-display text-sm font-semibold text-ink">
            {SERVICE_LABEL[entry.serviceType]}
            <span aria-hidden="true"> — </span>
            <span className="sr-only">status: </span>
            {STATUS_LABEL[entry.status]}
          </h3>
          <p className="tabular text-xs text-ink-muted">{entry.occurredAtLabel}</p>
        </div>

        {/* Snow specifics: accumulation is measured (it decides billing on a tiered
            contract) and service area affects pricing. */}
        {entry.accumulationInches || entry.serviceArea ? (
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            {entry.accumulationInches ? (
              <Badge tone="snow" size="sm">
                <span className="tabular">{entry.accumulationInches}″ accumulation</span>
              </Badge>
            ) : null}
            {entry.serviceArea ? <span>{entry.serviceArea}</span> : null}
          </p>
        ) : null}

        {entry.skip ? <SkipLine skip={entry.skip} /> : null}

        {entry.crewNote ? (
          <p className="mt-1 text-sm text-ink-muted">
            <span className="font-medium text-ink">Crew note:</span> “{entry.crewNote}”
          </p>
        ) : null}

        {entry.whoWasHere ? (
          <p className="mt-1 text-sm break-words text-ink-muted">
            <span className="font-medium text-ink">Who was here:</span> {entry.whoWasHere}
          </p>
        ) : null}

        {entry.rosterNote ? <p className="mt-1 text-sm text-ink-muted">{entry.rosterNote}</p> : null}

        {entry.materials ? <MaterialsLine materials={entry.materials} /> : null}

        {entry.laborHoursLabel ? (
          <p className="mt-1 text-sm text-ink-muted">
            <span className="tabular">{entry.laborHoursLabel}</span>
            {entry.overageNote ? (
              <>
                <span aria-hidden="true"> — </span>
                <span className="font-medium text-skipped-ink">{entry.overageNote}</span>
              </>
            ) : null}
          </p>
        ) : null}

        {entry.photos.length > 0 ? <PhotoStrip photos={[...entry.photos]} /> : null}

        {/* Money and invoice link: office-only, and this whole tree is office-only by route.
            A null revenue on a completed snow push is CORRECT, not missing — a seasonal flat
            contract bills the season, so the row says so rather than showing $0.00. */}
        {entry.status === 'complete' || entry.status === 'skipped' ? (
          <p className="mt-1.5 text-xs text-ink-subtle">
            {/* ABSENT means redacted — render nothing. Only an explicit null is the seasonal-flat
                claim. Collapsing the two would tell a viewer who cannot read money that the
                account is on a seasonal contract, which is a false statement rather than a
                withheld one. */}
            {entry.revenueMicros === undefined ? null : entry.revenueMicros === null ? (
              <span>Seasonal contract — not separately billed</span>
            ) : (
              <span className="tabular font-medium text-ink">
                {formatMicros(entry.revenueMicros)}
              </span>
            )}
            {entry.invoice ? (
              <>
                <span aria-hidden="true"> · </span>
                <Link
                  href={`/invoices/${entry.invoice.id}`}
                  className="underline decoration-ink-subtle underline-offset-2 hover:text-ink"
                >
                  Invoice {entry.invoice.number}
                </Link>
              </>
            ) : null}
            {entry.isLiabilityRecord ? (
              <>
                <span aria-hidden="true"> · </span>
                <span>Timestamped for liability record</span>
              </>
            ) : null}
          </p>
        ) : null}

        {/* CANCEL / RESCHEDULE, on the visit the operator is already looking at (TURF-008).
            Injected by the page as a render prop rather than imported here, so this thread stays a
            Server Component with no knowledge of a client island — and so a future crew-facing
            thread can render the same rows with no scheduling controls at all by simply not passing
            one. The callback returns null for a terminal visit. */}
        {scheduleActionsFor?.(entry)}

        {/* CROSS-CREW HELP (TURF-045). Injected the same way and for the same reasons: this file
            stays a Server Component, and a surface that may not record costing simply passes
            nothing. The callback returns null on a visit that is not complete — there is nothing to
            have helped with on a stop that has not happened. */}
        {assistActionsFor?.(entry)}
      </div>
    </li>
  )
}

export type ActivityThreadProps = {
  activity: readonly ActivityEntry[]
  hasEarlierActivity: boolean
  earlierActivityRangeLabel: string | null
  /** Which page of the thread is showing; `all` is the bounded full history (TURF-066). */
  activityHistory: 'recent' | 'all'
  /** Where "Load earlier activity" goes. Passed in, like `addVisitHref`. */
  fullHistoryHref: string
  /** Where "Add visit" goes — passed in so the thread does not know the route shape. */
  addVisitHref: string
  /**
   * Per-row scheduling controls, supplied by the caller. Optional: a surface that may not schedule
   * (a crew-facing thread, TURF-018) omits it and no control renders. Keeping this a callback rather
   * than an import is what lets this file stay a Server Component.
   */
  scheduleActionsFor?: (entry: ActivityEntry) => React.ReactNode
  /**
   * Per-row cross-crew help control (TURF-045). Optional for the same reason as
   * `scheduleActionsFor`: recording an assist needs `visit:write:job_costing`, which is office-only,
   * so a crew-facing thread omits it and nothing renders.
   */
  assistActionsFor?: (entry: ActivityEntry) => React.ReactNode
}

export function ActivityThread({
  activity,
  hasEarlierActivity,
  earlierActivityRangeLabel,
  activityHistory,
  fullHistoryHref,
  addVisitHref,
  scheduleActionsFor,
  assistActionsFor,
}: ActivityThreadProps) {
  const headingId = 'activity-thread-heading'

  return (
    <Panel aria-labelledby={headingId}>
      <PanelHeader
        title="Activity — everything on this property"
        titleId={headingId}
        action={
          <p className="text-xs text-ink-subtle">
            <span className="tabular">{activity.length}</span> shown, newest first
          </p>
        }
      />

      {activity.length === 0 ? (
        <EmptyState
          icon={<CalendarPlus aria-hidden="true" className="size-8" />}
          title="Nothing logged here yet"
          description="Every visit, skip, photo and crew note for this property lands in this thread. Schedule the first visit and the record starts building itself."
          action={
            <LinkButton href={addVisitHref} variant="primary" size="lg">
              Schedule a visit
            </LinkButton>
          }
        />
      ) : (
        <ol className="divide-y divide-hairline">
          {activity.map((entry) => (
            <ActivityRow
              key={entry.id}
              entry={entry}
              scheduleActionsFor={scheduleActionsFor}
              assistActionsFor={assistActionsFor}
            />
          ))}
        </ol>
      )}

      {/* A link with a search param rather than client state keeps this a Server Component and
          keeps the earlier history linkable. The page READS the param (TURF-066); before that,
          this link reloaded the same 25 rows, a dead control on the durable-record screen. */}
      {hasEarlierActivity && activityHistory === 'recent' ? (
        <PanelFooter className="text-center">
          <Link
            href={fullHistoryHref}
            className="font-medium text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary"
          >
            Load earlier activity
            {earlierActivityRangeLabel ? ` (${earlierActivityRangeLabel})` : ''}
          </Link>
        </PanelFooter>
      ) : null}
      {/* The full history is bounded, so it can still come back full. Say so plainly rather than
          offer a second "load more" that would load the same rows. */}
      {hasEarlierActivity && activityHistory === 'all' ? (
        <PanelFooter className="text-center text-sm text-ink-muted">
          Showing the most recent <span className="tabular">{activity.length}</span> entries, the
          longest history this screen loads.
        </PanelFooter>
      ) : null}
    </Panel>
  )
}
