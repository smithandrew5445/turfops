import 'server-only'

import { and, asc, eq, isNull } from 'drizzle-orm'

import { db } from '@/db/client'
import { crewEquipmentAssignments, equipment } from '@/db/schema/equipment'
import { can } from '@/lib/auth'
import { businessLocalDate } from '@/lib/datetime'
import {
  EQUIPMENT_CATEGORY_LABEL,
  EQUIPMENT_STATUS_LABEL,
  isCarrierCategory,
} from '@/components/office/equipment-list-view-model'
import {
  buildAssignmentTimeline,
  openSpanOf,
  type AssignmentHistory,
  type AssignmentSpan,
} from '@/components/office/assignment-history-view-model'

import type { Viewer } from './viewer'

// READERS FOR THE ASSIGNMENT HISTORY (Slice 2, TURF-033).
//
// `crew_equipment_assignments` had exactly one writer — the seed — and no reader outside a
// hand-typed psql session. That is the ticket: the fleet's assignment history is accurate exactly
// as long as the seed is the only thing that ever happened.
//
// GATED ON `equipment:read:list`, which office holds and crew is forbidden by a module-load
// invariant (src/lib/auth/roles.ts § CREW_FORBIDDEN_PERMISSIONS). The caller authorizes and passes
// the resolved `Viewer` in; this module never reads a session (ADR-0002 — a query that fetched its
// own session would make the caller's guard optional, and an optional guard is a missing one).
// Re-checked here anyway: defence in depth costs one comparison and the failure direction is an
// empty history rather than the fleet's whole movement record.
//
// NO MONEY IN ANY SELECT IN THIS FILE, and that is not incidental. `equipment.purchase_price_micros`
// is one join away and this screen has no use for it, so it is absent from the column list rather
// than selected-and-unrendered — a Server Component that renders a subset still serializes the
// whole object into the RSC payload (docs/security-baseline.md § 1).

/**
 * Every span for one machine, plus the derived timeline.
 *
 * Returns null for a missing, soft-deleted, or unauthorized machine — indistinguishably, so a
 * caller cannot enumerate equipment ids and learn which exist. Same contract as
 * `getEquipmentForEdit`.
 *
 * A machine with NO history at all returns an empty span list rather than null: "this machine has
 * never been assigned" is a real and ordinary state (a spare trimmer in the shop), and it is the
 * state the screen's empty action exists to fill.
 */
export async function getAssignmentHistory(
  viewer: Viewer,
  equipmentId: string,
  today: string = businessLocalDate(),
): Promise<AssignmentHistory | null> {
  if (!can(viewer.role, 'equipment:read:list')) return null

  const machineRows = await db
    .select({
      id: equipment.id,
      name: equipment.name,
      category: equipment.category,
      status: equipment.status,
    })
    .from(equipment)
    .where(and(eq(equipment.id, equipmentId), isNull(equipment.deletedAt)))
    .limit(1)

  const machine = machineRows[0]
  if (machine === undefined) return null

  const spans = await getSpansForEquipment(equipmentId)

  return {
    machine: {
      id: machine.id,
      name: machine.name,
      categoryLabel: EQUIPMENT_CATEGORY_LABEL[machine.category],
      statusLabel: EQUIPMENT_STATUS_LABEL[machine.status],
      isCarrier: isCarrierCategory(machine.category),
    },
    spans,
    // The gaps are derived at the point of DISPLAY and stored nowhere. A gap is a fact about two
    // rows, not a third row, and materialising it would be a derived value to keep in agreement
    // with its inputs forever (ADR-0014's general shape).
    timeline: buildAssignmentTimeline(spans, today),
    openSpan: openSpanOf(spans),
    today,
  }
}

/**
 * The raw spans for a machine, oldest first.
 *
 * INDEX: `crew_equipment_assignments_equipment_idx` is `(equipment_id, assigned_on desc)` —
 * bedrock's own note names this query ("the per-machine history on equipment detail"). Ordered
 * ASCENDING here, against the index's direction, which Postgres serves by reading the index
 * backwards at no cost. Oldest-first is the reader's order: the 5/31 move that makes the
 * right-sizing comparison possible reads as a boundary between two spans, and a reversed list puts
 * the effect above the cause.
 *
 * The crew LABEL comes from this table's own `crew` column and not from a join to `crews`. That is
 * correct rather than lazy: the composite FK `(crew_id, crew) → crews (id, name)` with
 * `on update cascade` means the denormalised label CANNOT drift, so joining would buy nothing and
 * would make the history depend on a `crews` row still existing.
 */
async function getSpansForEquipment(equipmentId: string): Promise<readonly AssignmentSpan[]> {
  const rows = await db
    .select({
      id: crewEquipmentAssignments.id,
      crewId: crewEquipmentAssignments.crewId,
      crewName: crewEquipmentAssignments.crew,
      assignedOn: crewEquipmentAssignments.assignedOn,
      releasedOn: crewEquipmentAssignments.releasedOn,
      reason: crewEquipmentAssignments.reason,
    })
    .from(crewEquipmentAssignments)
    .where(eq(crewEquipmentAssignments.equipmentId, equipmentId))
    .orderBy(asc(crewEquipmentAssignments.assignedOn), asc(crewEquipmentAssignments.id))

  return rows
}

/**
 * WHICH CREW CURRENTLY HOLDS EACH OF THESE MACHINES.
 *
 * One grouped statement for the whole fleet list rather than a lookup per row: at 16 machines the
 * per-row form is invisible and at 300 it is 300 index scans. Keyed by equipment id, and a machine
 * with no open row is simply absent from the map — which is the free-standing case and is not an
 * error.
 *
 * `released_on is null` in the WHERE makes this the exact predicate of
 * `crew_equipment_assignments_one_open_per_equipment`, the partial unique index, so the map can
 * hold at most one crew per machine by construction rather than by convention.
 */
export async function getOpenAssignments(
  viewer: Viewer,
): Promise<ReadonlyMap<string, { crewId: string; crewName: string; assignedOn: string }>> {
  if (!can(viewer.role, 'equipment:read:list')) return new Map()

  const rows = await db
    .select({
      equipmentId: crewEquipmentAssignments.equipmentId,
      crewId: crewEquipmentAssignments.crewId,
      crewName: crewEquipmentAssignments.crew,
      assignedOn: crewEquipmentAssignments.assignedOn,
    })
    .from(crewEquipmentAssignments)
    .where(isNull(crewEquipmentAssignments.releasedOn))

  const open = new Map<string, { crewId: string; crewName: string; assignedOn: string }>()
  for (const row of rows) {
    open.set(row.equipmentId, {
      crewId: row.crewId,
      crewName: row.crewName,
      assignedOn: row.assignedOn,
    })
  }
  return open
}
