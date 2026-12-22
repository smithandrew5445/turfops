import 'server-only'

import { asc } from 'drizzle-orm'

import {
  buildCrewRoster,
  type CrewRoster,
} from '@/components/office/crews-roster-view-model'
import { db } from '@/db/client'
import { crewPersonAssignments } from '@/db/schema/crew-people'
import { crews } from '@/db/schema/crews'
import { can } from '@/lib/auth'
import { businessLocalDate } from '@/lib/datetime'
import type { Viewer } from './viewer'

/**
 * Who is on each crew, and who used to be (TURF-069). Null for a role that may not see it.
 *
 * FOR THE ROSTER SCREEN ONLY. It must not supply a default for who was on a visit: on a snow night the
 * standing roster is usually wrong, and a pre-filled name would turn it into a liability record.
 */
export async function getCrewRoster(
  viewer: Viewer,
  today: string = businessLocalDate(),
): Promise<CrewRoster | null> {
  if (!can(viewer.role, 'roster:manage')) return null

  const [crewRows, personRows] = await Promise.all([
    db
      .select({
        id: crews.id,
        name: crews.name,
        isActive: crews.isActive,
        confirmedOn: crews.rosterConfirmedOn,
      })
      .from(crews)
      .orderBy(asc(crews.sortOrder), asc(crews.name)),
    db
      .select({
        id: crewPersonAssignments.id,
        crewId: crewPersonAssignments.crewId,
        firstName: crewPersonAssignments.firstName,
        lastName: crewPersonAssignments.lastName,
        employmentType: crewPersonAssignments.employmentType,
        assignedOn: crewPersonAssignments.assignedOn,
        releasedOn: crewPersonAssignments.releasedOn,
      })
      .from(crewPersonAssignments),
  ])

  return buildCrewRoster(crewRows, personRows, today)
}
