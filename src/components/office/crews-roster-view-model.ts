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

/** The add form shows its "different person" box when the action fails with this. */
export const SIMILAR_NAME_CODE = 'SIMILAR_NAME'

export type RosterRow = {
  id: string
  crewId: string
  firstName: string
  lastName: string
  employmentType: EmploymentType
  assignedOn: string
  releasedOn: string | null
}

export type RosterCrewRow = {
  id: string
  name: string
  isActive: boolean
  /** The last day the owner said "still right". */
  confirmedOn: string | null
}

/** Somebody who has been on a crew and is not on one now, offered so their name is not retyped.
 *  `id` is their latest assignment. */
export type ReturningPerson = { id: string; name: string; employmentType: EmploymentType }

export type RosterCrew = Omit<RosterCrewRow, 'confirmedOn'> & {
  /** On the crew today, or due to start. */
  people: readonly RosterRow[]
  /** The last day this crew's roster changed. Null when nothing has taken effect yet. */
  asOf: string | null
  /** Set only when the owner confirmed the roster after its last change. */
  confirmedOn: string | null
  isStale: boolean
}

export type CrewRoster = {
  crews: readonly RosterCrew[]
  past: readonly (RosterRow & { crewName: string })[]
  returning: readonly ReturningPerson[]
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
    const confirmedOn =
      asOf !== null && crew.confirmedOn !== null && crew.confirmedOn > asOf
        ? crew.confirmedOn
        : null
    const checkedOn = confirmedOn ?? asOf
    return {
      ...crew,
      people,
      asOf,
      confirmedOn,
      // Asked only of a roster that claims somebody: an empty crew is not a stale claim.
      isStale:
        people.length > 0 &&
        checkedOn !== null &&
        inclusiveDays(checkedOn, today) - 1 > STALE_AFTER_DAYS,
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
    returning: returningPeople(rows, past),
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

export const personKey = (person: { firstName: string; lastName: string }) =>
  `${person.firstName} ${person.lastName}`.toLowerCase()

/** `past` is newest first, so the first row seen for a name is their latest. */
function returningPeople(
  rows: readonly RosterRow[],
  past: readonly RosterRow[],
): readonly ReturningPerson[] {
  const pastIds = new Set(past.map((row) => row.id))
  const onCrew = new Set(rows.filter((row) => !pastIds.has(row.id)).map(personKey))
  const latest = new Map<string, RosterRow>()
  for (const row of past) {
    const key = personKey(row)
    if (!onCrew.has(key) && !latest.has(key)) latest.set(key, row)
  }
  return [...latest.values()].sort(byName).map((row) => ({
    id: row.id,
    name: `${row.firstName} ${row.lastName}`,
    employmentType: row.employmentType,
  }))
}

/**
 * A known name that `name` looks like a misspelling of, or null. A name already known, in any case, is
 * not a misspelling. Accents are ignored, so "Ordonez" finds "Ordoñez".
 */
export function findSimilarName(name: string, known: readonly string[]): string | null {
  if (known.some((other) => other.toLowerCase() === name.toLowerCase())) return null
  const plain = withoutAccents(name)
  // Short names sit close together by chance, so they get less slack.
  const slack = plain.length < 8 ? 1 : 2
  return known.find((other) => editDistance(plain, withoutAccents(other)) <= slack) ?? null
}

function withoutAccents(name: string): string {
  return name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i]
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    }
    previous = current
  }
  return previous[b.length] ?? 0
}

/** One stretch of a truck being with a crew. */
export type TruckRow = {
  id: string
  crewId: string
  name: string
  assignedOn: string
  releasedOn: string | null
}

/** What a crew typed under "Who was here?" at one finished stop, or null if it left that blank. */
export type StopNamesRow = { crewId: string | null; names: string | null }

export type CrewDay = {
  id: string
  name: string
  people: readonly RosterRow[]
  trucks: readonly TruckRow[]
  /** The last change to this crew's people on or before that day, so an old claim shows its age. */
  peopleAsOf: string | null
  /** What the crew wrote at its stops that day, each different answer once, with how many stops. */
  wrote: readonly { names: string; stops: number }[]
  finishedStops: number
}

/**
 * Who was on which truck on a day, joined through the crew: people follow crews, not trucks, so there
 * is no person-to-truck record to look up. A crew with no truck that day is normal, not missing data.
 */
export function buildCrewDay(
  crews: readonly RosterCrewRow[],
  people: readonly RosterRow[],
  trucks: readonly TruckRow[],
  stops: readonly StopNamesRow[],
  on: string,
): readonly CrewDay[] {
  const covers = (row: { assignedOn: string; releasedOn: string | null }) =>
    row.assignedOn <= on && (row.releasedOn === null || row.releasedOn >= on)

  return crews
    .map((crew) => {
      const own = people.filter((row) => row.crewId === crew.id)
      const ownStops = stops.filter((row) => row.crewId === crew.id)
      return {
        crew,
        day: {
          id: crew.id,
          name: crew.name,
          people: own.filter(covers).sort(byName),
          trucks: trucks
            .filter((row) => row.crewId === crew.id && covers(row))
            .sort((a, b) => a.name.localeCompare(b.name)),
          peopleAsOf: lastChange(own, on),
          wrote: countNames(ownStops),
          finishedStops: ownStops.length,
        },
      }
    })
    // A crew retired since then still belongs in the answer if it had anybody or anything that day.
    .filter(
      ({ crew, day }) =>
        crew.isActive || day.people.length > 0 || day.trucks.length > 0 || day.finishedStops > 0,
    )
    .map(({ day }) => day)
}

function countNames(stops: readonly StopNamesRow[]): CrewDay['wrote'] {
  const counts = new Map<string, { names: string; stops: number }>()
  for (const { names } of stops) {
    if (names === null) continue
    const key = names.toLowerCase()
    const seen = counts.get(key)
    counts.set(key, { names: seen?.names ?? names, stops: (seen?.stops ?? 0) + 1 })
  }
  return [...counts.values()]
}
