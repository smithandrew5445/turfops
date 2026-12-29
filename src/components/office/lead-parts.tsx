import { cn } from '@/lib/utils'
import { LEAD_SOURCE_LABEL, LEAD_STAGE_LABEL, OPEN_LEAD_STAGES, type LeadStage } from '@/lib/leads'
import type { LeadListRow } from './lead-view-model'

const LINK = 'underline decoration-hairline-strong underline-offset-4 hover:decoration-ink'

/** How far along an open lead is: three steps, filled to where it stands, with the word beside them. */
export function LeadStageMark({ stage }: { stage: LeadStage }) {
  const reached = OPEN_LEAD_STAGES.findIndex((open) => open === stage)
  return (
    <span className="inline-flex items-center gap-2 text-base text-ink">
      {reached === -1 ? null : (
        <span aria-hidden="true" className="flex gap-0.5">
          {OPEN_LEAD_STAGES.map((open, index) => (
            <span
              key={open}
              className={cn('h-3 w-4 rounded-[2px] border border-primary', index <= reached && 'bg-primary')}
            />
          ))}
        </span>
      )}
      {LEAD_STAGE_LABEL[stage]}
    </span>
  )
}

/** Real `tel:` and `mailto:` links, because this is a list of people to call. */
export function LeadContact({ lead }: { lead: Pick<LeadListRow, 'phone' | 'email'> }) {
  return (
    <span className="flex flex-wrap content-start gap-x-5 text-base text-ink">
      {lead.phone ? (
        <a href={`tel:${lead.phone.replace(/[^\d+]/g, '')}`} className={cn('tabular', LINK)}>
          {lead.phone}
        </a>
      ) : null}
      {lead.email ? (
        <a href={`mailto:${lead.email}`} className={cn('break-all', LINK)}>
          {lead.email}
        </a>
      ) : null}
    </span>
  )
}

export function leadSourceText(lead: Pick<LeadListRow, 'source' | 'sourceDetail'>): string {
  const label = LEAD_SOURCE_LABEL[lead.source]
  return lead.sourceDetail ? `${label}, ${lead.sourceDetail}` : label
}
