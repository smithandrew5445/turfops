import 'server-only'

import { asc, eq } from 'drizzle-orm'

import {
  buildCrewDay,
  buildCrewRoster,
  type CrewDay,
  type CrewRoster,
} from '@/components/office/crews-roster-view-model'
import { db } from '@/db/client'
import { crewPersonAssignments } from '@/db/schema/crew-people'
import { crews } from '@/db/schema/crews'
import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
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

  const [crewRows, personRows] = await Promise.all([selectCrews(), selectPeople()])
  return buildCrewRoster(crewRows, personRows, today)
}

/**
 * Each crew's people and trucks on one day (TURF-069). Null for a role that may not see the roster.
 *
 * Includes trucks sold or removed since, because the question is about then. Selects no price column.
 */
export async function getCrewDay(viewer: Viewer, on: string): Promise<readonly CrewDay[] | null> {
  if (!can(viewer.role, 'roster:manage')) return null

  const [crewRows, personRows, truckRows] = await Promise.all([
    selectCrews(),
    selectPeople(),
    db
      .select({
        id: crewEquipmentAssignments.id,
        crewId: crewEquipmentAssignments.crewId,
        name: equipment.name,
        assignedOn: crewEquipmentAssignments.assignedOn,
        releasedOn: crewEquipmentAssignments.releasedOn,
      })
      .from(crewEquipmentAssignments)
      .innerJoin(equipment, eq(equipment.id, crewEquipmentAssignments.equipmentId))
      .where(eq(equipment.category, 'truck')),
  ])

  return buildCrewDay(crewRows, personRows, truckRows, on)
}

function selectCrews() {
  return db
    .select({
      id: crews.id,
      name: crews.name,
      isActive: crews.isActive,
      confirmedOn: crews.rosterConfirmedOn,
    })
    .from(crews)
    .orderBy(asc(crews.sortOrder), asc(crews.name))
}

function selectPeople() {
  return db
    .select({
      id: crewPersonAssignments.id,
      crewId: crewPersonAssignments.crewId,
      firstName: crewPersonAssignments.firstName,
      lastName: crewPersonAssignments.lastName,
      employmentType: crewPersonAssignments.employmentType,
      assignedOn: crewPersonAssignments.assignedOn,
      releasedOn: crewPersonAssignments.releasedOn,
    })
    .from(crewPersonAssignments)
}
