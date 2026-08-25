import { LockKeyhole } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'

import { EquipmentForm } from '@/components/office/equipment-form'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { requirePermission } from '@/auth/guard'
import { getCarrierOptions, getDivisionOptions } from '@/db/queries/equipment-list'

// ADD A MACHINE (TURF-032). The screen that closes the gap the ticket names: the owner buys a used
// stander in March, and until now there was nowhere in the app to record it — so it went on paper,
// which is the exact three-places-that-disagree problem this app exists to remove.

export const metadata: Metadata = {
  title: `Add a machine — ${brand.name}`,
}

export default async function NewEquipmentPage() {
  // AUTHORIZE FIRST, on `equipment:write` — the same permission the Server Action requires. The
  // page guard is navigation; the action's own guard is the boundary (ADR-0002), and both exist.
  const auth = await requirePermission('equipment:write')

  if (!auth.ok) {
    return (
      <div className="py-12">
        <EmptyState
          icon={<LockKeyhole aria-hidden="true" className="size-8" />}
          title="Not available for your role"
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

  const viewer = { role: auth.data.role }
  // Fetched in parallel — they are independent and awaiting them in series would add a round trip
  // to a form that is otherwise one render.
  const [carrierOptions, divisions] = await Promise.all([
    // No id to exclude: the row does not exist yet, so a self-parent is unreachable on create.
    getCarrierOptions(viewer),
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
        Add a machine
      </h1>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        Anything with its own purchase price and its own breakdowns gets its own row — a plow, a
        V-box, a pusher box. The bucket that came with the skid steer does not; that is part of the
        machine.
      </p>

      <EquipmentForm machine={null} carrierOptions={carrierOptions} divisions={divisions} />
    </>
  )
}
