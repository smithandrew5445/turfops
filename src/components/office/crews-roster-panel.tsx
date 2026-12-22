import { Panel, PanelBody, PanelHeader } from '@/components/ui/panel'
import { formatDate, parseCalendarDate } from '@/lib/datetime'
import { ConfirmRosterForm, EndPersonForm, FixNameForm, MovePersonForm } from './crews-roster-forms'
import {
  EMPLOYMENT_TYPE_LABELS,
  type CrewRoster,
  type RosterCrew,
  type RosterRow,
} from './crews-roster-view-model'
import type { CrewOption } from './visit-form-view-model'

const day = (date: string) => formatDate(parseCalendarDate(date))

/**
 * One crew's standing roster. The "as of" line is there whenever anything has been recorded: a stale
 * roster looks exactly as authoritative as a fresh one, so its age has to be part of what it says
 * (TURF-069, Ruling 2).
 */
export function CrewRosterCard({
  crew,
  today,
  activeCrews,
}: {
  crew: RosterCrew
  today: string
  activeCrews: readonly CrewOption[]
}) {
  const titleId = `crew-${crew.id}`
  const otherCrews = activeCrews.filter((option) => option.id !== crew.id)

  return (
    <Panel aria-labelledby={titleId}>
      <PanelHeader title={crew.isActive ? crew.name : `${crew.name} (retired)`} titleId={titleId} />
      <PanelBody>
        {crew.asOf === null ? null : (
          <p className="text-sm text-ink-muted">
            As of {day(crew.asOf)}
            {crew.confirmedOn === null ? null : ` · checked ${day(crew.confirmedOn)}`}
          </p>
        )}
        {crew.isStale && crew.asOf !== null ? (
          <div className="mt-2 rounded-sm border border-hairline px-3 py-3">
            <p className="text-sm font-medium text-ink">
              Nothing has changed here since {day(crew.asOf)}. Are these still the right people? If
              not, update them below.
            </p>
            <ConfirmRosterForm crewId={crew.id} crewName={crew.name} />
          </div>
        ) : null}

        {crew.people.length === 0 ? (
          <p className="text-base text-ink-muted">Nobody is recorded on this crew.</p>
        ) : (
          <ul className="mt-3 divide-y divide-hairline">
            {crew.people.map((person) => (
              <li key={person.id} className="py-3">
                <p className="text-base font-semibold text-ink">
                  {person.firstName} {person.lastName}
                </p>
                <p className="text-sm text-ink-muted">
                  {EMPLOYMENT_TYPE_LABELS[person.employmentType]} · {datesOf(person, today)}
                </p>
                <PersonActions label="Change" person={person}>
                  {person.releasedOn === null ? (
                    <>
                      {otherCrews.length === 0 ? null : (
                        <MovePersonForm assignmentId={person.id} crews={otherCrews} />
                      )}
                      <EndPersonForm assignmentId={person.id} />
                    </>
                  ) : null}
                </PersonActions>
              </li>
            ))}
          </ul>
        )}
      </PanelBody>
    </Panel>
  )
}

/** Everything that can be done to one person, folded away. Fixing the name is always offered. */
function PersonActions({
  label,
  person,
  children,
}: {
  label: string
  person: RosterRow
  children?: React.ReactNode
}) {
  return (
    <details className="mt-1">
      <summary className="flex min-h-touch cursor-pointer items-center text-sm font-semibold text-ink underline decoration-hairline-strong underline-offset-2">
        {label}
        <span className="sr-only">
          : {person.firstName} {person.lastName}
        </span>
      </summary>
      <div className="mt-2 max-w-xl space-y-6 rounded-sm border border-hairline px-3 py-3">
        {children}
        {/* Keyed by the name, so after a fix the form starts from the corrected one. */}
        <FixNameForm
          key={`${person.firstName} ${person.lastName}`}
          assignmentId={person.id}
          firstName={person.firstName}
          lastName={person.lastName}
        />
      </div>
    </details>
  )
}

function datesOf(person: RosterRow, today: string): string {
  const start =
    person.assignedOn > today
      ? `starts ${day(person.assignedOn)}`
      : `since ${day(person.assignedOn)}`
  return person.releasedOn === null ? start : `${start}, last day ${day(person.releasedOn)}`
}

export function PastRoster({ past }: { past: CrewRoster['past'] }) {
  if (past.length === 0) return null
  return (
    <Panel aria-labelledby="past-roster" className="mt-6">
      <PanelHeader title="Past" titleId="past-roster" />
      <PanelBody>
        <ul className="divide-y divide-hairline">
          {past.map((person) => (
            <li key={person.id} className="py-2 text-sm text-ink-muted">
              <span className="font-semibold text-ink">
                {person.firstName} {person.lastName}
              </span>{' '}
              · {person.crewName} · {EMPLOYMENT_TYPE_LABELS[person.employmentType]} ·{' '}
              {day(person.assignedOn)} to {day(person.releasedOn ?? person.assignedOn)}
              <PersonActions label="Fix the name" person={person} />
            </li>
          ))}
        </ul>
      </PanelBody>
    </Panel>
  )
}
