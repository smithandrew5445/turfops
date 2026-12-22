import { z } from 'zod'

import { EMPLOYMENT_TYPES } from '@/components/office/crews-roster-view-model'

import { calendarDate, uuidField } from './crew-assignments.schema'

// The roster's inputs (TURF-069). As with equipment, there is no "update" schema: a person's crew
// changes by closing one row and opening another, so the history cannot be overwritten.

/** Collapses stray spaces, because `crew_person_assignments_names_normalized` rejects them. */
const personName = (label: string) =>
  z
    .string({ message: `${label} is required.` })
    .transform((value) => value.trim().replace(/\s+/g, ' '))
    .pipe(z.string().min(1, `${label} is required.`).max(80, `${label} is too long.`))

const placement = {
  employmentType: z.enum(EMPLOYMENT_TYPES, { message: 'Choose how they work for you.' }),
  crewId: uuidField('The crew'),
  assignedOn: calendarDate('Their first day'),
}

const newPersonSchema = z.object({
  ...placement,
  firstName: personName('First name'),
  lastName: personName('Last name'),
  /** A ticked checkbox: the name is close to one on record, and it is a different person. */
  isDifferentPerson: z
    .string()
    .nullish()
    .transform((value) => value === 'on'),
})

/** Somebody who has been on a crew before. Their name comes from that record, never from the form. */
const returningPersonSchema = z.object({ ...placement, returningId: uuidField('The person') })

/** Chosen by hand rather than with `z.union`, whose errors would not name a field. */
export function parseAddCrewPerson(input: unknown) {
  const returningId =
    typeof input === 'object' && input !== null && 'returningId' in input ? input.returningId : null
  return typeof returningId === 'string' && returningId !== ''
    ? returningPersonSchema.safeParse(input)
    : newPersonSchema.safeParse(input)
}

export const renameCrewPersonSchema = z.object({
  assignmentId: uuidField('The assignment'),
  firstName: personName('First name'),
  lastName: personName('Last name'),
})

export const confirmCrewRosterSchema = z.object({ crewId: uuidField('The crew') })

export const moveCrewPersonSchema = z.object({
  assignmentId: uuidField('The assignment'),
  crewId: uuidField('The crew'),
  startsOn: calendarDate('Their first day there'),
})

export const endCrewPersonSchema = z.object({
  assignmentId: uuidField('The assignment'),
  releasedOn: calendarDate('Their last day'),
})

export { fieldErrorsFrom } from '@/lib/field-errors'
