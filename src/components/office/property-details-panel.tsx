import { Panel, PanelHeader } from '@/components/ui/panel'
import { formatMinutes } from '@/lib/datetime'
import type { PropertyDetails, ServiceTimeEstimate } from './property-view-model'

// The static facts about the place. A definition list, not a table: these are attribute
// pairs, and `dl` gives a screen reader the term/description relationship for free.
//
// Rows omit themselves when the value is null rather than printing an em dash, so a
// half-filled property reads as a short card instead of a wall of blanks.

function Row({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-4 py-2">
      <dt className="shrink-0 text-ink-muted">{term}</dt>
      <dd className="tabular text-right font-medium text-ink">{children}</dd>
    </div>
  )
}

/**
 * CORRECTION 2 (docs/domain-rules.md § CORRECTIONS). The wireframe said "Mow time: 45 min",
 * which reads as fact and is actually a planning estimate. Rendered here as:
 *
 *   Est. service time    45 min
 *                        Avg actual 52 min · last 10 visits
 *
 * with the variance called out when actual runs materially over the estimate, because the
 * operator's real question is "am I quoting this wrong?" — and a 15% overrun repeated across
 * a season is the difference between a profitable route and a busy one.
 */
function ServiceTimeRow({ serviceTime }: { serviceTime: ServiceTimeEstimate }) {
  const { estimatedMinutes, averageActualMinutes, sampleSize } = serviceTime
  if (estimatedMinutes === null && averageActualMinutes === null) return null

  const hasVariance =
    estimatedMinutes !== null &&
    averageActualMinutes !== null &&
    Math.abs(averageActualMinutes - estimatedMinutes) / estimatedMinutes >= 0.15

  const varianceLabel =
    hasVariance && estimatedMinutes !== null && averageActualMinutes !== null
      ? averageActualMinutes > estimatedMinutes
        ? 'consistently over estimate'
        : 'consistently under estimate'
      : null

  // Two dt/dd groups, each its own direct child of the <dl>: a group nested inside another group's
  // div is invalid, and screen readers then misread the pairs.
  return (
    <>
      {/* border-b-0!: the <dl>'s divide-y would otherwise rule a line between the estimate and its
          average, which read as one row before this split and should still. */}
      <div className="flex items-baseline justify-between gap-4 border-b-0! px-4 pt-2">
        <dt className="shrink-0 text-ink-muted">Est. service time</dt>
        <dd className="tabular text-right font-medium text-ink">
          {estimatedMinutes === null ? 'Not set' : formatMinutes(estimatedMinutes)}
        </dd>
      </div>
      <div className="flex items-baseline justify-between gap-4 px-4 pt-1 pb-2 text-xs">
        <dt className="sr-only">Average actual service time</dt>
        <dd className="ml-auto text-right text-ink-muted">
          {averageActualMinutes === null ? (
            'No completed visits yet — average appears once work is logged'
          ) : (
            <>
              <span className="tabular">Avg actual {formatMinutes(averageActualMinutes)}</span>
              <span aria-hidden="true"> · </span>
              <span className="tabular">
                last {sampleSize} visit{sampleSize === 1 ? '' : 's'}
              </span>
              {varianceLabel ? (
                <span className="mt-0.5 block font-semibold text-skipped-ink">
                  {varianceLabel}
                </span>
              ) : null}
            </>
          )}
        </dd>
      </div>
    </>
  )
}

export function PropertyDetailsPanel({ property }: { property: PropertyDetails }) {
  const headingId = 'property-details-heading'
  return (
    <Panel aria-labelledby={headingId}>
      <PanelHeader title="Property details" titleId={headingId} />
      <dl className="divide-y divide-hairline text-sm">
        {property.turfAreaSqft === null ? null : (
          <Row term="Turf area">{property.turfAreaSqft.toLocaleString('en-US')} sq ft</Row>
        )}
        <ServiceTimeRow serviceTime={property.serviceTime} />
        {property.gateDetails ? <Row term="Gate">{property.gateDetails}</Row> : null}
        {property.slopeNotes ? <Row term="Slope">{property.slopeNotes}</Row> : null}
        {property.obstacles ? <Row term="Obstacles">{property.obstacles}</Row> : null}
        {property.parkingNotes ? <Row term="Parking">{property.parkingNotes}</Row> : null}
        {/*
          CORRECTION 1 (docs/domain-rules.md § CORRECTIONS): "Drive time from prior" used to
          sit here as a property attribute and has been REMOVED. Drive time depends on which
          route the property is on, what the preceding stop was, and traffic — none of which
          are facts about this address. It belongs on the route sheet (computed from lat/lng
          at planning time) and on the individual visit (odometer + timestamps, Slice 4).
        */}
      </dl>
    </Panel>
  )
}
