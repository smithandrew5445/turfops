'use server'

import { and, eq, isNull, sql } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'

import { requirePermission } from '@/auth/guard'
import { dayAfter, dayBefore, spansOverlap } from '@/components/office/assignment-history-view-model'
import { db } from '@/db/client'
import { crewPersonAssignments } from '@/db/schema/crew-people'
import { crews } from '@/db/schema/crews'
import { businessLocalDate } from '@/lib/datetime'
import { err, ok, type Result } from '@/lib/result'
import {
  addCrewPersonSchema,
  endCrewPersonSchema,
  fieldErrorsFrom,
  moveCrewPersonSchema,
} from './crew-people.schema'

// WRITERS FOR THE CREW ROSTER (TURF-069): add someone, move them, end their time on a crew.
//
// The same rule as the equipment history: append a row or close a row, never change an open one's crew,
// and never delete. A move closes the old row the day before the new one starts.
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

  const parsed = addCrewPersonSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const data = parsed.data

  const dateCheck = checkNotFarFuture('assignedOn', data.assignedOn, today)
  if (!dateCheck.ok) return dateCheck

  const crew = await findActiveCrew(data.crewId)
  if (!crew.ok) return crew

  if (await overlapsOnCrew(data, crew.data.id, data.assignedOn)) {
    return alreadyThere(data, crew.data.name, 'assignedOn')
  }

  // Nothing returned means a second submit won the race to the one-open-row index.
  const inserted = await db
    .insert(crewPersonAssignments)
    .values({
      crewId: crew.data.id,
      crew: crew.data.name,
      firstName: data.firstName,
      lastName: data.lastName,
      employmentType: data.employmentType,
      assignedOn: data.assignedOn,
      assignedByUserId: auth.data.session.userId,
    })
    .onConflictDoNothing()
    .returning({ id: crewPersonAssignments.id })
  if (inserted.length === 0) return alreadyThere(data, crew.data.name, 'assignedOn')

  revalidatePath('/crews')
  return ok({ personName: fullName(data), crewName: crew.data.name })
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

/** `values` echoes what was typed: React resets a form after its action, which on a failure would
 *  otherwise clear the fields the operator is being asked to fix. */
export type RosterFormState = {
  result?: Result<RosterMutationResult>
  values?: Readonly<Record<string, string>>
}

async function submit(
  action: (input: unknown) => Promise<Result<RosterMutationResult>>,
  formData: FormData,
): Promise<RosterFormState> {
  const values: Record<string, string> = {}
  for (const [key, value] of formData) {
    if (typeof value === 'string' && !key.startsWith('$')) values[key] = value
  }
  const result = await action(values)
  return result.ok ? { result } : { result, values }
}

export async function submitAddCrewPersonForm(_previous: RosterFormState, formData: FormData) {
  return submit(addCrewPerson, formData)
}

export async function submitMoveCrewPersonForm(_previous: RosterFormState, formData: FormData) {
  return submit(moveCrewPerson, formData)
}

export async function submitEndCrewPersonForm(_previous: RosterFormState, formData: FormData) {
  return submit(endCrewPerson, formData)
}
