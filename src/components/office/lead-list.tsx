import Link from 'next/link'
import { cn } from '@/lib/utils'
import { LEAD_LOST_REASON_LABEL } from '@/lib/leads'
import { LeadContact, LeadStageMark, leadSourceText } from './lead-parts'
import { leadListHref, type LeadList, type LeadListRow, type LeadView } from './lead-view-model'

// THE CALL LIST (TURF-089). Grouped by when to call, not laid out as columns of stages: a stage says how
// far along someone is, and the question at 8am is who to call.

const VIEWS: readonly { value: LeadView; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'won', label: 'Won' },
  { value: 'lost', label: 'Lost' },
]

export function LeadListControls({ list }: { list: LeadList }) {
  const { filters, counts } = list
  return (
    <>
      <form method="get" action="/leads" role="search" className="mt-4 max-w-xl">
        <label htmlFor="lead-search" className="block text-sm font-medium text-ink">
          Find a lead
        </label>
        <div className="mt-1 flex gap-2">
          <input
            id="lead-search"
            type="search"
            name="q"
            defaultValue={filters.q ?? ''}
            maxLength={80}
            placeholder="Name, phone or street"
            autoComplete="off"
            className="h-11 min-w-0 flex-1 rounded-sm border-2 border-hairline-strong bg-surface px-3 text-base text-ink placeholder:text-ink-subtle"
          />
          <button
            type="submit"
            className="h-11 rounded-sm bg-primary px-5 text-base font-semibold text-primary-ink hover:bg-primary-hover"
          >
            Search
          </button>
        </div>
      </form>

      <nav aria-label="Which leads" className="mt-4 flex flex-wrap gap-x-6 border-b border-hairline-strong">
        {VIEWS.map(({ value, label }) => {
          const selected = filters.q === null && filters.view === value
          return (
            <Link
              key={value}
              href={leadListHref(value)}
              aria-current={selected ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center gap-2 border-b-3 text-base whitespace-nowrap',
                selected
                  ? 'border-primary font-semibold text-ink'
                  : 'border-transparent text-ink-muted hover:border-hairline-strong hover:text-ink',
              )}
            >
              {label}
              <span className="tabular font-normal">{counts[value]}</span>
            </Link>
          )
        })}
      </nav>
    </>
  )
}

function LeadRow({ lead }: { lead: LeadListRow }) {
  return (
    <li className="grid gap-x-6 gap-y-1 border-t border-hairline px-4 py-3 first:border-t-0 md:grid-cols-[minmax(0,5fr)_minmax(0,3fr)_minmax(0,3fr)]">
      <div className="min-w-0">
        <Link
          href={`/leads/${lead.id}`}
          className="lettering text-xl leading-snug font-semibold text-ink hover:underline"
        >
          {lead.name}
        </Link>
        {lead.request ? <p className="line-clamp-2 max-w-prose text-base text-ink">{lead.request}</p> : null}
        <p className="flex flex-wrap gap-x-4 text-sm text-ink-muted">
          <span>{leadSourceText(lead)}</span>
          {lead.city ? <span>{lead.city}</span> : null}
        </p>
      </div>
      <LeadContact lead={lead} />
      <div>
        {lead.followUpLabel ? (
          <p className={cn('tabular text-base font-medium', lead.isDue && lead.followUpLabel !== 'Today' ? 'text-danger-ink' : 'text-ink')}>
            {lead.followUpLabel}
          </p>
        ) : null}
        {lead.answer === null ? (
          <LeadStageMark stage={lead.stage} />
        ) : (
          <p className="text-base font-semibold text-ink">Said {lead.answer} to your quote</p>
        )}
        <p className="text-sm text-ink-muted">
          {lead.lostReason ? LEAD_LOST_REASON_LABEL[lead.lostReason] : `Got in touch ${lead.receivedLabel}`}
        </p>
      </div>
    </li>
  )
}

export function LeadGroups({ list }: { list: LeadList }) {
  return (
    <div className="mt-5 space-y-6">
      {list.groups.map((group) => {
        const rows = (
          <ul className="rounded-md border border-hairline-strong bg-surface">
            {group.rows.map((lead) => (
              <LeadRow key={lead.id} lead={lead} />
            ))}
          </ul>
        )
        return group.title === '' ? (
          <div key={group.key}>{rows}</div>
        ) : (
          <section key={group.key} aria-labelledby={`leads-${group.key}`}>
            <h2 id={`leads-${group.key}`} className="lettering mb-2 text-2xl leading-tight font-bold text-ink">
              {group.title}
              <span className="tabular ml-2 font-normal text-ink-muted">{group.rows.length}</span>
            </h2>
            {rows}
          </section>
        )
      })}
    </div>
  )
}
