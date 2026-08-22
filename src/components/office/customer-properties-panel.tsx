import { MapPinned } from 'lucide-react'
import Link from 'next/link'

import { Badge } from '@/components/ui/badge'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Panel, PanelFooter, PanelHeader } from '@/components/ui/panel'
import type { CustomerPropertyRow } from './customer-list-view-model'

// EVERY SERVICE LOCATION ON THE ACCOUNT — the panel that makes docs/domain-rules.md §5 visible.
//
// One customer, many properties. Ridgeline Commons HOA has three addresses and one invoice, and this
// list is where that relationship is finally navigable in the direction the office thinks in.
//
// EACH ROW LINKS TO /properties/[id] AND CARRIES NOTHING MORE THAN IT HAS TO. The property record
// already holds the activity thread, the standing crew notes, the service-time figures and the crew
// colour; restating any of that here would be a second copy to keep in agreement with the first. So
// a row is: what identifies the address, whether we still service it, and when it was last worked.

/** "1418 Kestrel Ridge Ln, Unit B" — the address as one scannable line. */
function addressLine(property: CustomerPropertyRow): string {
  return property.addressLine2 === null
    ? property.addressLine1
    : `${property.addressLine1}, ${property.addressLine2}`
}

export function CustomerPropertiesPanel({
  customerId,
  properties,
}: {
  customerId: string
  properties: readonly CustomerPropertyRow[]
}) {
  const headingId = 'properties-heading'

  // THE RELAY ITEM FROM `palette`: /properties/new already honours `?customer=`, so this link opens
  // the form with the account preselected. The picker on that form stays VISIBLE rather than hidden
  // when preselected — a property filed to the wrong account bills the wrong person, so the operator
  // has to be able to see and change what it was filed against.
  const addPropertyHref = `/properties/new?customer=${customerId}`

  return (
    <Panel aria-labelledby={headingId}>
      <PanelHeader
        title={`Properties (${properties.length})`}
        titleId={headingId}
        action={
          <LinkButton href={addPropertyHref} variant="outline" size="sm">
            Add property
          </LinkButton>
        }
      />

      {properties.length === 0 ? (
        // A REAL EMPTY STATE WITH THE ACTION THAT FILLS IT. An account with no address yet is the
        // ordinary state of a customer opened five minutes ago, and this is precisely the screen the
        // operator is on when they go to add the first one.
        <EmptyState
          icon={<MapPinned aria-hidden="true" className="size-8" />}
          title="No properties on this account"
          description="A customer is who we bill; a property is where the crew drives. This account has no service address yet, so there is nothing to route or quote."
          action={
            <LinkButton href={addPropertyHref} variant="accent" size="lg">
              Add the first property
            </LinkButton>
          }
        />
      ) : (
        <>
          <ul className="divide-y divide-hairline">
            {properties.map((property) => (
              <li key={property.id} className="px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <div className="min-w-0">
                    <Link
                      href={`/properties/${property.id}`}
                      className="font-medium text-ink underline decoration-hairline-strong underline-offset-2 hover:text-primary"
                    >
                      {addressLine(property)}
                    </Link>
                    <p className="mt-0.5 text-sm text-ink-muted">
                      <span className="tabular">
                        {property.city}, {property.state} {property.postalCode}
                      </span>
                      {/* The operator's own shorthand — "Main St entrance", "pool area". An HOA can
                          have six properties on one street and the street address alone does not
                          identify them, which is the whole reason the column exists. */}
                      {property.label !== null ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          {property.label}
                        </>
                      ) : null}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {/*
                      ARCHIVED IS MARKED, NEVER HIDDEN. An address we have stopped servicing is still
                      on the books and still anchors completed-visit history — dropping it from this
                      list would make the account look smaller than it is and strand the history.
                    */}
                    {!property.isActive ? (
                      <Badge tone="idle" size="sm">
                        Archived
                      </Badge>
                    ) : null}

                    {/*
                      "LAST WORKED", WHERE THE TICKET ASKED FOR "active agreement badges".
                      There is no `agreements` table in the database yet, so a cadence badge cannot be
                      rendered from data — see the note on CustomerPropertyRow.lastVisitLabel. This is
                      a fact the `visits` table actually holds and it answers the question the badge
                      was standing in for: is this address live?
                    */}
                    {property.lastVisitLabel !== null ? (
                      <span className="tabular text-xs text-ink-subtle">
                        Last worked {property.lastVisitLabel}
                      </span>
                    ) : (
                      <span className="text-xs text-ink-subtle">Never worked</span>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <PanelFooter>
            An agreement sets the recurring cadence for an address and is not built yet (no
            agreements table exists), so each row shows when it was last worked instead. Visit
            history lives on the property record.
          </PanelFooter>
        </>
      )}
    </Panel>
  )
}
