import type { Micros } from '@/lib/money'
import type { CrewTone } from './property-list-view-model'

// THE PROP SHAPE THE DAY BOARD NEEDS (TURF-023 — the office landing page).
//
// Declared component-side and imported BY the query, the same arrangement
// `property-list-view-model.tsx` uses and for the same reason: components may not import from
// `@/db/*` (eslint.config.mjs, ADR-0001), so a contract both layers depend on has to live on
// this side of that line. The query satisfies it, the board renders it, neither owns it alone.
//
// MONEY IS PRESENT HERE ON PURPOSE, and it is the one thing that makes this file different from
// `field-view-model.ts`, whose types are incapable of holding a price. This is the office
// surface: the owner's own signature view is pricing and the book of work, and a board without
// it would be the crew screen with a desktop layout. Every money field is OPTIONAL — **absent**
// rather than null — for a viewer without `financials:read`, because "we did not read it" and
// "there is no revenue on this visit" are different facts and collapsing them would render a
// suspended-account stop and a seasonal-flat snow push identically (ADR-0013).
//
// WHAT IS DELIBERATELY NOT HERE. No margin, no cost, no revenue-per-worker-hour, no month or
// season roll-up, no trend. Not an oversight and not a layout decision — those numbers are not
// computable from what is in the database today. `visits.labor_cost_micros` is NULL on every
// completed visit, so a margin would be revenue dressed up as profit; and revenue per
// worker-hour needs `visits.crew_size`, which TURF-020 has not landed, so dividing by
// `labor_hours` alone would silently report a two-person crew as twice as productive as it is.
// A fabricated metric on a board an owner runs their business from is worse than a blank space,
// and a hiring manager who spots one distrusts every other number on the page.

/** A visit status the board can draw. `canceled` is excluded upstream — it is not work. */
export type BoardStopStatus = 'scheduled' | 'in_progress' | 'complete' | 'skipped'

/**
 * One stop on one crew's day, at OFFICE fidelity.
 *
 * Deliberately thinner than the crew screen's stop. The crew's question is "what is my next
 * stop and how do I work it", so their row carries gate codes, drive time, a maps handoff and a
 * scope checklist. The office question is "is the day on track and does anything need me", which
 * needs the account, the clock, and the money — and needs none of the working detail. Copying
 * the field row and bolting revenue onto it would produce a second crew screen that answers the
 * office's question worse than a table does.
 */
export type BoardStop = {
  visitId: string
  /**
   * Position within THIS CREW's day, 1-based — not within the whole board.
   *
   * The number has to match what the crew is looking at, or a dispatch phone call ("you're on
   * stop 3") refers to a different stop at each end. `getRouteForDate` sequences across every
   * crew because the field screen only ever asks for one, so the board re-numbers per crew.
   */
  sequence: number
  /**
   * The crew booked on this stop, exactly as recorded, or null when none is.
   *
   * Kept on the stop even though the board groups BY crew, because the grouping is derived from
   * it and a held or unassigned stop is rendered outside its crew's column — where the label is
   * the only thing that says whose day it belongs to.
   */
  assignedCrewLabel: string | null
  propertyId: string
  addressLine1: string
  city: string
  customerId: string
  customerName: string
  /** "Mowing", "Snow" — the same labels the field screen uses. */
  serviceLabel: string
  divisionName: string
  status: BoardStopStatus
  /** "8:10am", or null when the crew has not arrived. */
  arrivalLabel: string | null
  departureLabel: string | null
  /** The same two instants as epoch milliseconds, for placing the stop on the shift timeline. */
  arrivalAtMs: number | null
  departureAtMs: number | null
  /**
   * The account is on hold — non-payment (docs/domain-rules.md §5).
   *
   * THE OFFICE HALF of the field hold. The crew screen states one thing and refuses to elaborate
   * ("do not work — account on hold"), because the arrears are not theirs to collect and an
   * amount on a tablet is a liability. The board is the one place the ACCOUNT problem belongs,
   * because the office is the only party who can clear it. Still no amount on this type: an
   * arrears balance is a Slice 6 roll-up that does not exist yet, and inventing one here is
   * exactly what this file's header forbids.
   */
  isOnHold: boolean
  /**
   * Crews who helped on this stop besides the assigned one (`visit_crew_assists`).
   *
   * Recorded per VISIT, not per property (CLAUDE.md § Job costing), so "Crew A finished early
   * and helped Crew B at this address today" is expressible — and the board is where an owner
   * would notice it, because it is the reason a crew's stop count and its hours disagree.
   */
  assistingCrews: readonly string[]
  /** ABSENT, not null, for a viewer without `financials:read`. */
  revenueMicros?: Micros | null
}

/** One crew's day. The board's primary grouping, because a crew is who an owner calls. */
export type BoardCrew = {
  /** The label exactly as recorded on `visits.assigned_crew`, so it matches every other screen. */
  name: string
  /** Same five tokens the property list uses, from the same pure hash — one crew, one colour. */
  tone: CrewTone
  stops: readonly BoardStop[]
  completeCount: number
  remainingCount: number
  /** True when one of this crew's stops is `in_progress` — the crew is out and working. */
  isWorking: boolean
  /**
   * Hours recorded against this crew's completed stops today, as a decimal string.
   *
   * A STRING, kept exactly as `numeric(6,2)` stored it, summed in Postgres. Parsing it into a
   * float to add it up here is the one thing this codebase will not do with a stored decimal,
   * and hours are what the eventual costing divides by. Null when nothing is complete yet.
   */
  laborHours: string | null
  /**
   * Hours this crew worked HELPING ANOTHER CREW today, as a decimal string (TURF-045).
   *
   * SEPARATE FROM `laborHours`, NOT FOLDED INTO IT, and that is the whole design decision. Before
   * this field the board summed `visits.labor_hours` grouped by the visit's own crew, so assist
   * hours were credited to NOBODY — on the seeded route for 2026-08-23 the board read Crew A 4.07
   * hours while Crew A had also worked 1.25 hours on Crew B's stop, a 23% understatement of their
   * day. Because those hours inflated no one, the error cancelled out of every total and was
   * invisible unless you went looking.
   *
   * Kept as its own number rather than added into `laborHours` for two reasons. It answers a
   * different question — "was this crew doing their own route or bailing out another one?" is the
   * management question, and a single blended figure cannot express it. And `laborHours` is scoped to
   * this crew's OWN completed stops, which is what the per-stop revenue beside it divides by; adding
   * borrowed hours to that denominator would make revenue-per-hour wrong in the other direction.
   *
   * Null when this crew helped nobody today, which is the common case.
   */
  assistHours: string | null
  /** Revenue on this crew's COMPLETED stops. Absent without `financials:read`. */
  completeRevenueMicros?: Micros
}

/**
 * The uninvoiced queue.
 *
 * Every completed visit with no `invoice_id`, which is what `visits_invoice_idx` — a partial
 * index on exactly this predicate — exists to serve. It is the honest answer to "what have we
 * done and not billed for", and it is the one number on this board that is money the business
 * has earned and not asked for.
 */
export type UnbilledQueue = {
  visitCount: number
  /** The oldest uninvoiced visit's scheduled day, formatted. Null when the queue is empty. */
  oldestLabel: string | null
  /** Absent without `financials:read`. */
  totalMicros?: Micros
  /**
   * Completed, uninvoiced visits with NO revenue recorded.
   *
   * Called out separately rather than folded into the total, because it is the reason the total
   * is an understatement — and it is a data-entry gap an owner can actually close. A queue total
   * presented as complete while some of its rows are missing their price is the "green suite
   * certifying a wrong number" failure this project keeps writing tests against.
   */
  missingRevenueCount: number
}

export type DayBoard = {
  /** The business-local calendar day this board describes, 'YYYY-MM-DD'. */
  date: string
  /** "Friday, Aug 21" */
  dayLabel: string
  crews: readonly BoardCrew[]
  /** Stops whose crew is unassigned — real, and invisible if the board only grouped by crew. */
  unassigned: readonly BoardStop[]
  totalStops: number
  completeCount: number
  /** Stops on an account that is on hold, across every crew. The board's first worklist. */
  heldStops: readonly BoardStop[]
  unbilled: UnbilledQueue
  /** Revenue on every completed stop today. Absent without `financials:read`. */
  completeRevenueMicros?: Micros
}
