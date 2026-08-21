import { LockKeyhole } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import { EquipmentForm } from '@/components/office/equipment-form'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import {
  getCarrierOptions,
  getDivisionOptions,
  getEquipmentForEdit,
} from '@/db/queries/equipment-list'

// EDIT A MACHINE (TURF-032) — the lifecycle and the carrier relationship, both settable here.
//
// This is where "mark the leaf loader sold" and "take the blade off Truck 3 in April" happen. There
// is no delete: `crew_equipment_assignments.equipment_id` is `on delete restrict` because that row
// is the evidence behind a right-sizing decision, so disposal is a STATUS.
//
// `params` is a PROMISE in Next 16 and must be awaited.

export const metadata: Metadata = {
  // Deliberately does not name the machine: a <title> is not access-controlled by the page body,
  // so echoing a record's name into it would leak past the guard below.
  title: `Edit a machine — ${brand.name}`,
}

export default async function EditEquipmentPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const auth = await requirePermission('equipment:write')

  if (!auth.ok) {
    return (
      <div className="py-12">
        <EmptyState
          icon={<LockKeyhole aria-hidden="true" className="size-8" />}
          title="You’re signed out"
          description={auth.error.message}
          action={
            <LinkButton href="/sign-in" variant="primary" size="lg">
              Sign in
            </LinkButton>
          }
        />
      </div>
    )
  }

  const { id } = await params
  const viewer = { role: auth.data.role }

  const machine = await getEquipmentForEdit(viewer, id)
  // 404 for absent, soft-deleted and unauthorized alike — `getEquipmentForEdit` returns null for
  // all three indistinguishably, so a caller cannot enumerate equipment ids and learn which exist.
  if (machine === null) notFound()

  const [carrierOptions, divisions] = await Promise.all([
    // THE ROW BEING EDITED IS EXCLUDED FROM ITS OWN CARRIER PICKER — the ticket's acceptance
    // criterion. `equipment_no_self_parent` in the database and the schema's self-check in
    // `updateEquipmentSchema` are the backstops; this is why the option is never rendered at all.
    getCarrierOptions(viewer, machine.id),
    getDivisionOptions(viewer),
  ])

  return (
    <>
      <nav aria-label="Breadcrumb" className="text-sm">
        <Link
          href="/equipment"
          className="text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-primary"
        >
          Equipment
        </Link>
      </nav>

      <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink">
        {machine.name}
      </h1>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        Set the status when a machine goes into the shop, gets sold, or is kept for parts — the row
        stays either way, because the assignment history joins to it.
      </p>

      <EquipmentForm machine={machine} carrierOptions={carrierOptions} divisions={divisions} />
    </>
  )
}
