import { inclusiveDays } from './assignment-history-view-model'

// THE CREW ROSTER, SHAPED FOR THE SCREEN (TURF-069). Pure, and declared on the component side of the
// ADR-0001 line so the query and the components share it.
//
// Dates are inclusive 'YYYY-MM-DD' strings, as on the equipment history: a last day of the 14th means
// they worked the 14th.

/** Mirrors `EMPLOYMENT_TYPES` in src/db/schema/crew-people.ts, which a component may not import. Kept
 *  in step by src/db/schema/crew-people.test.ts. */
export const EMPLOYMENT_TYPES = ['employee', 'seasonal', 'subcontractor'] as const
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number]

export const EMPLOYMENT_TYPE_LABELS: Readonly<Record<EmploymentType, string>> = {
  employee: 'Employee',
  seasonal: 'Seasonal',
  subcontractor: 'Subcontractor',
}

/** About one season. Past this, an unchanged roster gets a plain question beside it. */
export const STALE_AFTER_DAYS = 120

export type RosterRow = {
  id: string
  crewId: string
  firstName: string
  lastName: string
  employmentType: EmploymentType
  assignedOn: string
  releasedOn: string | null
}

export type RosterCrewRow = { id: string; name: string; isActive: boolean }

export type RosterCrew = RosterCrewRow & {
  /** On the crew today, or due to start. */
  people: readonly RosterRow[]
  /** The last day this crew's roster changed. Null when nothing has taken effect yet. */
  asOf: string | null
  isStale: boolean
}

export type CrewRoster = {
  crews: readonly RosterCrew[]
  past: readonly (RosterRow & { crewName: string })[]
  today: string
}

export function buildCrewRoster(
  crews: readonly RosterCrewRow[],
  rows: readonly RosterRow[],
  today: string,
): CrewRoster {
  const hasEnded = (row: RosterRow) => row.releasedOn !== null && row.releasedOn < today

  const cards = crews.map((crew): RosterCrew => {
    const own = rows.filter((row) => row.crewId === crew.id)
    const people = own.filter((row) => !hasEnded(row)).sort(byName)
    const asOf = lastChange(own, today)
    return {
      ...crew,
      people,
      asOf,
      // Asked only of a roster that claims somebody: an empty crew is not a stale claim.
      isStale:
        people.length > 0 && asOf !== null && inclusiveDays(asOf, today) - 1 > STALE_AFTER_DAYS,
    }
  })

  const nameOf = new Map(crews.map((crew) => [crew.id, crew.name]))
  const past = rows
    .filter(hasEnded)
    .sort((a, b) => (b.releasedOn ?? '').localeCompare(a.releasedOn ?? '') || byName(a, b))
    .map((row) => ({ ...row, crewName: nameOf.get(row.crewId) ?? '' }))

  return {
    // A retired crew appears only while someone is still recorded on it, so they can be moved off.
    crews: cards.filter((crew) => crew.isActive || crew.people.length > 0),
    past,
    today,
  }
}

function byName(a: RosterRow, b: RosterRow): number {
  return (
    a.lastName.localeCompare(b.lastName) ||
    a.firstName.localeCompare(b.firstName) ||
    a.id.localeCompare(b.id)
  )
}

function lastChange(rows: readonly RosterRow[], today: string): string | null {
  const dates = rows
    .flatMap((row) => [row.assignedOn, row.releasedOn])
    .filter((date): date is string => date !== null && date <= today)
  return dates.sort().at(-1) ?? null
}
