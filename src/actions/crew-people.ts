'use server'

import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'

import { requirePermission } from '@/auth/guard'
import { dayAfter, dayBefore, spansOverlap } from '@/components/office/assignment-history-view-model'
import {
  findSimilarName,
  personKey,
  SIMILAR_NAME_CODE,
} from '@/components/office/crews-roster-view-model'
import { db } from '@/db/client'
import { crewPersonAssignments } from '@/db/schema/crew-people'
import { crews } from '@/db/schema/crews'
import { businessLocalDate } from '@/lib/datetime'
import { err, ok, type Result } from '@/lib/result'
import {
  confirmCrewRosterSchema,
  endCrewPersonSchema,
  fieldErrorsFrom,
  moveCrewPersonSchema,
  parseAddCrewPerson,
  renameCrewPersonSchema,
} from './crew-people.schema'

// WRITERS FOR THE CREW ROSTER (TURF-069): add someone, move them, end their time on a crew, fix the
// spelling of their name, or confirm that a crew has not changed.
//
// The same rule as the equipment history: append a row or close a row, never change an open one's crew,
// and never delete. A move closes the old row the day before the new one starts. Fixing a name is the
// one edit in place, because a misspelling was never a fact worth keeping.
//
// Each action authorizes first (ADR-0002) and takes `today` so tests need no clock.

export type RosterMutationResult = { personName: string; crewName: string }

const NOT_FOUND = {
  code: 'ASSIGNMENT_NOT_FOUND',
  message: 'That person’s crew record has changed. Reload the page and try again.',
} as const

const MAX_FUTURE_DAYS = 14

function checkNotFarFuture(field: string, date: string, today: string): Result<null> {
  let limit = today
  for (let day = 0; day < MAX_FUTURE_DAYS; day += 1) limit = dayAfter(limit)
  if (date <= limit) return ok(null)
  const message = 'That date is more than two weeks out — check the year.'
  return err({ code: 'DATE_TOO_FAR_FUTURE', message, fields: { [field]: message } })
}

function invalid(error: Parameters<typeof fieldErrorsFrom>[0]) {
  return err({
    code: 'VALIDATION_FAILED',
    message: 'Check the highlighted fields and try again.',
    fields: fieldErrorsFrom(error),
  })
}

async function findActiveCrew(crewId: string): Promise<Result<{ id: string; name: string }>> {
  const [crew] = await db
    .select({ id: crews.id, name: crews.name })
    .from(crews)
    .where(and(eq(crews.id, crewId), eq(crews.isActive, true)))
    .limit(1)
  if (crew !== undefined) return ok(crew)
  return err({
    code: 'CREW_NOT_AVAILABLE',
    message: 'That crew is not available. Reload and choose another.',
    fields: { crewId: 'Choose an active crew.' },
  })
}

class LostRaceError extends Error {}

type Person = { firstName: string; lastName: string }

const fullName = (person: Person) => `${person.firstName} ${person.lastName}`

function alreadyThere(person: Person, crewName: string, dateField: string): Result<never> {
  const message = `${fullName(person)} is already recorded on ${crewName} on or after that date.`
  return err({ code: 'ALREADY_ON_CREW', message, fields: { [dateField]: message } })
}

/** The database only stops two OPEN rows, so a backdated start on top of an ended one is caught here. */
async function overlapsOnCrew(person: Person, crewId: string, startsOn: string): Promise<boolean> {
  const spans = await db
    .select({
      assignedOn: crewPersonAssignments.assignedOn,
      releasedOn: crewPersonAssignments.releasedOn,
    })
    .from(crewPersonAssignments)
    .where(
      and(
        eq(crewPersonAssignments.crewId, crewId),
        sql`lower(${crewPersonAssignments.firstName}) = lower(${person.firstName})`,
        sql`lower(${crewPersonAssignments.lastName}) = lower(${person.lastName})`,
      ),
    )
  return spans.some((span) => spansOverlap({ assignedOn: startsOn, releasedOn: null }, span))
}

async function allPeople() {
  return db
    .select({
      id: crewPersonAssignments.id,
      crewId: crewPersonAssignments.crewId,
      crew: crewPersonAssignments.crew,
      firstName: crewPersonAssignments.firstName,
      lastName: crewPersonAssignments.lastName,
      assignedOn: crewPersonAssignments.assignedOn,
      releasedOn: crewPersonAssignments.releasedOn,
    })
    .from(crewPersonAssignments)
}

async function findOpenAssignment(assignmentId: string) {
  const [row] = await db
    .select({
      id: crewPersonAssignments.id,
      crewId: crewPersonAssignments.crewId,
      crew: crewPersonAssignments.crew,
      firstName: crewPersonAssignments.firstName,
      lastName: crewPersonAssignments.lastName,
      employmentType: crewPersonAssignments.employmentType,
      assignedOn: crewPersonAssignments.assignedOn,
    })
    .from(crewPersonAssignments)
    .where(
      and(eq(crewPersonAssignments.id, assignmentId), isNull(crewPersonAssignments.releasedOn)),
    )
    .limit(1)
  return row
}

export async function addCrewPerson(
  input: unknown,
  today: string = businessLocalDate(),
): Promise<Result<RosterMutationResult>> {
  const auth = await requirePermission('roster:manage')
  if (!auth.ok) return auth

  const parsed = parseAddCrewPerson(input)
  if (!parsed.success) return invalid(parsed.error)
  const data = parsed.data

  const dateCheck = checkNotFarFuture('assignedOn', data.assignedOn, today)
  if (!dateCheck.ok) return dateCheck

  const crew = await findActiveCrew(data.crewId)
  if (!crew.ok) return crew

  const known = await allPeople()
  let person: Person
  if ('returningId' in data) {
    const record = known.find((row) => row.id === data.returningId)
    if (record === undefined) return err(NOT_FOUND)
    person = record
  } else {
    person = data
    const similar = findSimilarName(fullName(data), known.map(fullName))
    if (similar !== null && !data.isDifferentPerson) {
      return err({
        code: SIMILAR_NAME_CODE,
        message: `That is very close to ${similar}, who is already on record. If it is the same person, use that spelling. If not, tick the box to add them.`,
      })
    }
  }

  if (await overlapsOnCrew(person, crew.data.id, data.assignedOn)) {
    return alreadyThere(person, crew.data.name, 'assignedOn')
  }

  // Nothing returned means a second submit won the race to the one-open-row index.
  const inserted = await db
    .insert(crewPersonAssignments)
    .values({
      crewId: crew.data.id,
      crew: crew.data.name,
      firstName: person.firstName,
      lastName: person.lastName,
      employmentType: data.employmentType,
      assignedOn: data.assignedOn,
      assignedByUserId: auth.data.session.userId,
    })
    .onConflictDoNothing()
    .returning({ id: crewPersonAssignments.id })
  if (inserted.length === 0) return alreadyThere(person, crew.data.name, 'assignedOn')

  revalidatePath('/crews')
  return ok({ personName: fullName(person), crewName: crew.data.name })
}

export async function moveCrewPerson(
  input: unknown,
  today: string = businessLocalDate(),
): Promise<Result<RosterMutationResult>> {
  const auth = await requirePermission('roster:manage')
  if (!auth.ok) return auth

  const parsed = moveCrewPersonSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const data = parsed.data

  const dateCheck = checkNotFarFuture('startsOn', data.startsOn, today)
  if (!dateCheck.ok) return dateCheck

  const current = await findOpenAssignment(data.assignmentId)
  if (current === undefined) return err(NOT_FOUND)

  const crew = await findActiveCrew(data.crewId)
  if (!crew.ok) return crew

  if (crew.data.id === current.crewId) {
    const message = `${fullName(current)} is already on ${current.crew}. Choose the crew they are moving to.`
    return err({ code: 'SAME_CREW', message, fields: { crewId: message } })
  }

  if (data.startsOn <= current.assignedOn) {
    const message = `They started on ${current.crew} on ${current.assignedOn}, so the move has to be after that.`
    return err({ code: 'MOVE_BEFORE_START', message, fields: { startsOn: message } })
  }

  if (await overlapsOnCrew(current, crew.data.id, data.startsOn)) {
    return alreadyThere(current, crew.data.name, 'startsOn')
  }

  try {
    const moved = await db.transaction(async (tx) => {
      const closed = await tx
        .update(crewPersonAssignments)
        .set({ releasedOn: dayBefore(data.startsOn), updatedAt: new Date() })
        .where(
          and(eq(crewPersonAssignments.id, current.id), isNull(crewPersonAssignments.releasedOn)),
        )
        .returning({ id: crewPersonAssignments.id })
      if (closed.length === 0) return false

      const opened = await tx
        .insert(crewPersonAssignments)
        .values({
          crewId: crew.data.id,
          crew: crew.data.name,
          firstName: current.firstName,
          lastName: current.lastName,
          employmentType: current.employmentType,
          assignedOn: data.startsOn,
          assignedByUserId: auth.data.session.userId,
        })
        .onConflictDoNothing()
        .returning({ id: crewPersonAssignments.id })
      // Thrown, not returned: the close above must roll back, or they would be left on no crew.
      if (opened.length === 0) throw new LostRaceError()
      return true
    })
    if (!moved) return err(NOT_FOUND)
  } catch (error) {
    if (error instanceof LostRaceError) return alreadyThere(current, crew.data.name, 'startsOn')
    throw error
  }

  revalidatePath('/crews')
  return ok({ personName: fullName(current), crewName: crew.data.name })
}

export async function endCrewPerson(
  input: unknown,
  today: string = businessLocalDate(),
): Promise<Result<RosterMutationResult>> {
  const auth = await requirePermission('roster:manage')
  if (!auth.ok) return auth

  const parsed = endCrewPersonSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const data = parsed.data

  const dateCheck = checkNotFarFuture('releasedOn', data.releasedOn, today)
  if (!dateCheck.ok) return dateCheck

  const current = await findOpenAssignment(data.assignmentId)
  if (current === undefined) return err(NOT_FOUND)

  if (data.releasedOn < current.assignedOn) {
    const message = `They started on ${current.assignedOn}, so their last day cannot be before that.`
    return err({ code: 'END_BEFORE_START', message, fields: { releasedOn: message } })
  }

  const closed = await db
    .update(crewPersonAssignments)
    .set({ releasedOn: data.releasedOn, updatedAt: new Date() })
    .where(and(eq(crewPersonAssignments.id, current.id), isNull(crewPersonAssignments.releasedOn)))
    .returning({ id: crewPersonAssignments.id })
  if (closed.length === 0) return err(NOT_FOUND)

  revalidatePath('/crews')
  return ok({ personName: fullName(current), crewName: current.crew })
}

/**
 * Corrects a name on every row that carries it, so a person is not split between two spellings.
 *
 * Correcting to a name already on record joins the two, which is how a duplicate made by a typo is
 * repaired. Refused when both were on one crew at once: that is two people, or a mistake to end first.
 */
export async function renameCrewPerson(input: unknown): Promise<Result<RosterMutationResult>> {
  const auth = await requirePermission('roster:manage')
  if (!auth.ok) return auth

  const parsed = renameCrewPersonSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const data = parsed.data

  const known = await allPeople()
  const target = known.find((row) => row.id === data.assignmentId)
  if (target === undefined) return err(NOT_FOUND)

  const own = known.filter((row) => personKey(row) === personKey(target))
  const others = known.filter(
    (row) => personKey(row) === personKey(data) && personKey(row) !== personKey(target),
  )
  const clash = others.find((other) =>
    own.some((row) => row.crewId === other.crewId && spansOverlap(row, other)),
  )
  if (clash !== undefined) {
    const message = `${fullName(clash)} was on ${clash.crew} at the same time, so they cannot be the same person.`
    return err({ code: 'NAME_TAKEN', message, fields: { firstName: message } })
  }

  await db
    .update(crewPersonAssignments)
    .set({ firstName: data.firstName, lastName: data.lastName, updatedAt: new Date() })
    .where(
      inArray(
        crewPersonAssignments.id,
        [...own, ...others].map((row) => row.id),
      ),
    )

  revalidatePath('/crews')
  return ok({ personName: fullName(data), crewName: target.crew })
}

/** "Yes, still right": the crew's people have not changed, so stop asking for another season. */
export async function confirmCrewRoster(
  input: unknown,
  today: string = businessLocalDate(),
): Promise<Result<{ crewName: string }>> {
  const auth = await requirePermission('roster:manage')
  if (!auth.ok) return auth

  const parsed = confirmCrewRosterSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  const [crew] = await db
    .update(crews)
    .set({ rosterConfirmedOn: today, updatedAt: new Date() })
    .where(eq(crews.id, parsed.data.crewId))
    .returning({ name: crews.name })
  if (crew === undefined) return err(NOT_FOUND)

  revalidatePath('/crews')
  return ok({ crewName: crew.name })
}

/** `values` echoes what was typed: React resets a form after its action, which on a failure would
 *  otherwise clear the fields the operator is being asked to fix. `attempt` counts submits, so the form
 *  can rebuild its fields from those values. */
export type RosterFormState = {
  attempt?: number
  result?: Result<RosterMutationResult>
  values?: Readonly<Record<string, string>>
}

async function submit(
  action: (input: unknown) => Promise<Result<RosterMutationResult>>,
  previous: RosterFormState,
  formData: FormData,
): Promise<RosterFormState> {
  const values: Record<string, string> = {}
  for (const [key, value] of formData) {
    if (typeof value === 'string' && !key.startsWith('$')) values[key] = value
  }
  const result = await action(values)
  const attempt = (previous.attempt ?? 0) + 1
  return result.ok ? { attempt, result } : { attempt, result, values }
}

export async function submitAddCrewPersonForm(previous: RosterFormState, formData: FormData) {
  return submit(addCrewPerson, previous, formData)
}

export async function submitMoveCrewPersonForm(previous: RosterFormState, formData: FormData) {
  return submit(moveCrewPerson, previous, formData)
}

export async function submitEndCrewPersonForm(previous: RosterFormState, formData: FormData) {
  return submit(endCrewPerson, previous, formData)
}

export async function submitRenameCrewPersonForm(previous: RosterFormState, formData: FormData) {
  return submit(renameCrewPerson, previous, formData)
}

/** A plain form action, with nothing to fill in and so nothing to report back beside a field. */
export async function submitConfirmCrewRosterForm(formData: FormData): Promise<void> {
  const result = await confirmCrewRoster({ crewId: formData.get('crewId') })
  if (!result.ok) throw new Error(result.error.message)
}
