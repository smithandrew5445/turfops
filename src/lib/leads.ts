// The vocabulary of a lead, in one place because the schema, the actions and the screens all need it.
// Text with a check in the database rather than a pgEnum, so adding a source is an ordinary migration.

/** Where a lead stands. `won` and `lost` are closed; the rest are still being worked. */
export const LEAD_STAGES = ['new', 'contacted', 'quoted', 'won', 'lost'] as const
export type LeadStage = (typeof LEAD_STAGES)[number]

export const OPEN_LEAD_STAGES = ['new', 'contacted', 'quoted'] as const
export type OpenLeadStage = (typeof OPEN_LEAD_STAGES)[number]

export const LEAD_STAGE_LABEL: Readonly<Record<LeadStage, string>> = {
  new: 'New',
  contacted: 'Contacted',
  quoted: 'Quoted',
  won: 'Won',
  lost: 'Lost',
}

export function isOpenStage(stage: LeadStage): stage is OpenLeadStage {
  return stage !== 'won' && stage !== 'lost'
}

/** Kept short on purpose: this is what "which advertising works" will be counted by. */
export const LEAD_SOURCES = ['referral', 'web_search', 'social', 'flyer', 'sign_or_truck', 'repeat', 'other'] as const
export type LeadSource = (typeof LEAD_SOURCES)[number]

export const LEAD_SOURCE_LABEL: Readonly<Record<LeadSource, string>> = {
  referral: 'Referral',
  web_search: 'Web search',
  social: 'Social media',
  flyer: 'Flyer or mailer',
  sign_or_truck: 'Saw a sign or truck',
  repeat: 'Past customer',
  other: 'Other',
}

export const LEAD_LOST_REASONS = ['price', 'chose_someone_else', 'no_response', 'outside_area', 'not_our_work', 'other'] as const
export type LeadLostReason = (typeof LEAD_LOST_REASONS)[number]

export const LEAD_LOST_REASON_LABEL: Readonly<Record<LeadLostReason, string>> = {
  price: 'Price was too high',
  chose_someone_else: 'Chose someone else',
  no_response: 'Never answered',
  outside_area: 'Outside our area',
  not_our_work: 'Not work we do',
  other: 'Other',
}

/** Days until the next call, so nobody has to pick a date. A quote gets a little longer to think over. */
const FOLLOW_UP_DAYS: Readonly<Record<OpenLeadStage, number>> = { new: 0, contacted: 2, quoted: 4 }

/**
 * The follow-up date to save. A date someone chose is kept; a blank, or the old date left as it was
 * once that day has come, means "you pick", so a lead never drops off the call list by accident.
 */
export function nextFollowUp(input: {
  stage: OpenLeadStage
  chosen: string | null
  previous: string | null
  today: string
}): string {
  const { stage, chosen, previous, today } = input
  const isLeftover = chosen !== null && chosen === previous && chosen <= today
  if (chosen !== null && !isLeftover) return chosen
  const date = new Date(`${today}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + FOLLOW_UP_DAYS[stage])
  return date.toISOString().slice(0, 10)
}
