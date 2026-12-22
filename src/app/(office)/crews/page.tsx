import { LockKeyhole, Users } from 'lucide-react'
import type { Metadata } from 'next'

import { calendarDate } from '@/actions/crew-assignments.schema'
import { requirePermission } from '@/auth/guard'
import { CrewDayLookup } from '@/components/office/crews-day-lookup'
import { AddPersonForm } from '@/components/office/crews-roster-forms'
import { CrewRosterCard, PastRoster } from '@/components/office/crews-roster-panel'
import { LinkButton } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { brand } from '@/config/brand'
import { getCrewDay, getCrewRoster } from '@/db/queries/crew-roster'

// THE STANDING CREW ROSTER (TURF-069). Office-only. On the public demo it is the same screen with
// nobody in it: the seed writes no people and the nightly reset removes any that were typed.

export const metadata: Metadata = {
  title: `Crews — ${brand.name}`,
}

const pastDay = calendarDate('A day')

/** The `?on=` day. Untrusted: it is whatever is in the address bar. */
function readDay(raw: string | string[] | undefined, today: string) {
  if (raw === undefined) return { on: '', isValid: false, error: undefined }
  const parsed = pastDay.safeParse(raw)
  if (!parsed.success) {
    const on = typeof raw === 'string' ? raw : ''
    return { on, isValid: false, error: parsed.error.issues[0]?.message }
  }
  if (parsed.data > today) {
    return { on: parsed.data, isValid: false, error: 'Choose today or an earlier day.' }
  }
  return { on: parsed.data, isValid: true, error: undefined }
}

export default async function CrewsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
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

  const asked = readDay((await searchParams).on, roster.today)
  const crewDay = asked.isValid ? await getCrewDay({ role: auth.data.role }, asked.on) : null

  const activeCrews = roster.crews
    .filter((crew) => crew.isActive)
    .map((crew) => ({ id: crew.id, name: crew.name }))
  const hasAnyone = roster.past.length > 0 || roster.crews.some((crew) => crew.people.length > 0)

  // The answer goes above the roster, so it is on screen when the page loads. A `#fragment` cannot do
  // it: this page streams in behind loading.tsx, after the browser has already tried to scroll.
  const hasAsked = asked.isValid || asked.error !== undefined
  const lookup = (
    <CrewDayLookup on={asked.on} error={asked.error} crews={crewDay} today={roster.today} />
  )

  return (
    <>
      <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Crews</h1>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        Who is normally on each crew. Update it when somebody starts, moves or leaves. It is not a
        daily sign-in, and it does not say who worked a particular stop.
      </p>

      {hasAsked ? lookup : null}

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

      {hasAsked ? null : lookup}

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
