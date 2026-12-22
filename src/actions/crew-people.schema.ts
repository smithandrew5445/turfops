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

export const addCrewPersonSchema = z.object({
  firstName: personName('First name'),
  lastName: personName('Last name'),
  employmentType: z.enum(EMPLOYMENT_TYPES, { message: 'Choose how they work for you.' }),
  crewId: uuidField('The crew'),
  assignedOn: calendarDate('Their first day'),
})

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
