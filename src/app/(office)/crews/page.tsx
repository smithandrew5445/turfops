import { LockKeyhole, Users } from 'lucide-react'
import type { Metadata } from 'next'

import { requirePermission } from '@/auth/guard'
import { AddPersonForm } from '@/components/office/crews-roster-forms'
import { CrewRosterCard, PastRoster } from '@/components/office/crews-roster-panel'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { getCrewRoster } from '@/db/queries/crew-roster'

// THE STANDING CREW ROSTER (TURF-069). Office-only. On the public demo it is the same screen with
// nobody in it: the seed writes no people and the nightly reset removes any that were typed.

export const metadata: Metadata = {
  title: `Crews — ${brand.name}`,
}

export default async function CrewsPage() {
  const auth = await requirePermission('roster:manage')
  const roster = auth.ok ? await getCrewRoster({ role: auth.data.role }) : null

  if (!auth.ok || roster === null) {
    return (
      <div className="py-12">
        <EmptyState
          icon={<LockKeyhole aria-hidden="true" className="size-8" />}
          title="Not available for your role"
          description={auth.ok ? 'You do not have access to this.' : auth.error.message}
          action={
            <LinkButton href="/sign-in" variant="primary" size="lg">
              Sign in
            </LinkButton>
          }
        />
      </div>
    )
  }

  const activeCrews = roster.crews
    .filter((crew) => crew.isActive)
    .map((crew) => ({ id: crew.id, name: crew.name }))
  const hasAnyone = roster.past.length > 0 || roster.crews.some((crew) => crew.people.length > 0)

  return (
    <>
      <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Crews</h1>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        Who is normally on each crew. Update it when somebody starts, moves or leaves. It is not a
        daily sign-in, and it does not say who worked a particular stop.
      </p>

      {hasAnyone ? (
        <>
          <div className="mt-6 grid items-start gap-4 lg:grid-cols-2">
            {roster.crews.map((crew) => (
              <CrewRosterCard
                key={crew.id}
                crew={crew}
                today={roster.today}
                activeCrews={activeCrews}
              />
            ))}
          </div>
          <PastRoster past={roster.past} />
        </>
      ) : (
        <div className="mt-6 rounded-md border border-hairline bg-surface">
          <EmptyState
            icon={<Users aria-hidden="true" className="size-8" />}
            title="Nobody is on a crew yet"
            description="This is optional. Add people if you want to look up later who was on which crew."
            action={
              <LinkButton href="#add-person" variant="accent" size="lg">
                Add the first person
              </LinkButton>
            }
          />
        </div>
      )}

      <section
        id="add-person"
        aria-labelledby="add-person-heading"
        className="mt-8 scroll-mt-4 rounded-md border border-hairline bg-surface px-4 py-4"
      >
        <h2
          id="add-person-heading"
          className="mb-4 font-display text-lg font-bold tracking-tight text-ink"
        >
          Add someone to a crew
        </h2>
        <AddPersonForm crews={activeCrews} returning={roster.returning} />
      </section>
    </>
  )
}
