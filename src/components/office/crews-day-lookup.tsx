import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/panel'
import { formatDate, parseCalendarDate } from '@/lib/datetime'
import type { CrewDay } from './crews-roster-view-model'

const day = (date: string) => formatDate(parseCalendarDate(date))

/**
 * WHO WAS ON WHICH TRUCK ON A DAY (TURF-069). A plain GET form, so the answer has its own address and
 * works without JavaScript.
 */
export function CrewDayLookup({
  on,
  error,
  crews,
  today,
}: {
  /** What was asked for, valid or not, so a rejected date stays in the box. */
  on: string
  error: string | undefined
  crews: readonly CrewDay[] | null
  today: string
}) {
  return (
    <Panel aria-labelledby="look-up-heading" className="mt-6">
      <PanelHeader title="Look up a day" titleId="look-up-heading" />
      <PanelBody>
        <form method="get" action="/crews" className="flex flex-wrap items-end gap-3">
          <TextField
            id="look-up-day"
            name="on"
            type="date"
            label="Day"
            max={today}
            defaultValue={on}
            isInvalid={error !== undefined}
            describedBy={error === undefined ? undefined : 'look-up-error'}
          />
          <Button type="submit" variant="outline" size="lg">
            Show crews and trucks
          </Button>
        </form>
        {error === undefined ? null : (
          <p id="look-up-error" className="mt-2 text-sm font-medium text-danger-ink">
            {error}
          </p>
        )}
        {crews === null ? null : <CrewDayAnswer on={on} crews={crews} />}
      </PanelBody>
    </Panel>
  )
}

function CrewDayAnswer({ on, crews }: { on: string; crews: readonly CrewDay[] }) {
  return (
    <div className="mt-5">
      <h3 className="font-display text-lg font-bold tracking-tight text-ink">{day(on)}</h3>
      {/* The limit is stated with the answer, because this is the screen that would be quoted. */}
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        The usual people and truck come from the crew list, and are not a record of who worked. “Who was
        here” is what the crew wrote at its stops on that day’s route.
      </p>
      <ul className="mt-3 divide-y divide-hairline">
        {crews.map((crew) => (
          <li key={crew.id} className="py-3">
            <h4 className="text-base font-semibold text-ink">{crew.name}</h4>
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-base text-ink">
              <dt className="text-ink-muted">Truck</dt>
              <dd>
                {crew.trucks.length === 0
                  ? 'No truck assigned'
                  : crew.trucks.map((truck) => truck.name).join(', ')}
              </dd>
              <dt className="text-ink-muted">Usual people</dt>
              <dd>
                {crew.people.length === 0
                  ? 'Nobody recorded'
                  : crew.people.map((person) => `${person.firstName} ${person.lastName}`).join(', ')}
                {crew.peopleAsOf === null ? null : (
                  <span className="block text-sm text-ink-muted">
                    Crew last changed {day(crew.peopleAsOf)}
                  </span>
                )}
              </dd>
              <dt className="text-ink-muted">Who was here</dt>
              <dd className="min-w-0 break-words">
                {crew.wrote.length === 0
                  ? crew.finishedStops === 0
                    ? 'No finished stops'
                    : 'Nothing written down'
                  : crew.wrote.map(({ names, stops }) => (
                      <span key={names} className="block">
                        {names}{' '}
                        <span className="text-sm text-ink-muted">
                          ({stops} of {crew.finishedStops}{' '}
                          {crew.finishedStops === 1 ? 'stop' : 'stops'})
                        </span>
                      </span>
                    ))}
              </dd>
            </dl>
          </li>
        ))}
      </ul>
    </div>
  )
}
