import 'server-only'

import { asc, eq } from 'drizzle-orm'

import { db } from '@/db/client'
import type { CrewOption } from '@/components/office/visit-form-view-model'
import { crews } from '@/db/schema/crews'
import { can } from '@/lib/auth'
import type { Viewer } from './viewer'

// THE CREW LIST, for the one thing a query layer should offer a form: the options it may pick from.
//
// Before migration 0003 a crew was a free-text label, so every dropdown either hardcoded
// ['Crew A', 'Crew B'] or ran `select distinct assigned_crew`. Both are wrong in the same way: the
// first cannot learn about a third crew, and the second offers whatever typo is already in the data
// as though it were a real crew — which is how a season's hours split across two phantom crews
// (src/db/schema/crews.ts).
//
// Takes a `Viewer` and never reads a session (docs/standards.md § Database access): the caller
// authorizes and this narrows.

// Re-exported so a caller can name the return type without a second import path. The shape itself is
// DECLARED in the view model, not here: a component may not import a query module even for a type
// (eslint no-restricted-imports), so the contract lives on the side both a Server Component and a
// client component may see.
export type { CrewOption }

/**
 * The crews that may be assigned NEW work — active only, in the owner's own order.
 *
 * ACTIVE ONLY, and that is not the same filter as the one a read uses. A retired crew keeps every
 * visit it ever ran, because those rows are job-costing history and `crews` is retire-never-delete.
 * But it must not be offered on a visit being scheduled for next Tuesday, since it will not be
 * there. Same split as `getDivisionOptions`: the filter belongs on the OPTIONS query, never on the
 * join that renders history.
 *
 * Gated on `visit:read:all` rather than a crew-specific permission: this is the office dispatch
 * list, and a crew member has no use for the roster of other crews.
 */
export async function getCrewOptions(viewer: Viewer): Promise<readonly CrewOption[]> {
  if (!can(viewer.role, 'visit:read:all')) return []

  return db
    .select({ id: crews.id, name: crews.name })
    .from(crews)
    .where(eq(crews.isActive, true))
    // Leads on `crews_active_sort_idx` (is_active, sort_order, name), which is exactly this.
    // `sort_order` is the dispatch order the owner thinks in, so the list reads the way the
    // whiteboard does; name only breaks a tie.
    .orderBy(asc(crews.sortOrder), asc(crews.name))
}
