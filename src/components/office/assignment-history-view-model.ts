// THE ASSIGNMENT HISTORY, AS A TIMELINE (Slice 2, TURF-033).
//
// Declared component-side and imported BY the query, for the same reason
// `equipment-list-view-model.ts` is: components may not import from `@/db/*`
// (eslint.config.mjs, ADR-0001), so the shared contract lives on this side of that line. The
// query satisfies it, the table renders it, neither owns it alone.
//
// Everything here is PURE — data in, data out, no framework and no connection — because the
// derivation that matters (where the gaps are) is the part most likely to be wrong and the part
// a database test would prove least about.
//
// A NOTE ON DATE ARITHMETIC, since this file does the only date math in the feature.
// `assigned_on` and `released_on` are Postgres `date` columns, INCLUSIVE ON BOTH ENDS (the schema
// says so at the column, because a machine handed over on the 14th worked the 14th for the new
// crew). They are carried as 'YYYY-MM-DD' strings and never as `Date` values across the boundary.
// Every calculation below anchors at T00:00:00Z, so no local timezone is ever consulted and a
// span cannot shift a day for a reader west of UTC (docs/standards.md § Money and time).

const MS_PER_DAY = 86_400_000

/** A calendar date string to a UTC instant. Anchored at midnight UTC so the arithmetic is exact
 *  and timezone-free — these are calendar dates, not instants, and must not acquire an offset. */
function utcDay(date: string): number {
  return Date.parse(`${date}T00:00:00Z`)
}

/** A UTC instant back to 'YYYY-MM-DD'. */
function toCalendarDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** The day after `date`. Used to turn an inclusive end into the start of what follows it. */
export function dayAfter(date: string): string {
  return toCalendarDate(utcDay(date) + MS_PER_DAY)
}

/** The day before `date`. This is how a hand-off closes the outgoing span: the incoming crew owns
 *  the hand-off day itself, so the outgoing crew's last day is the one before it. */
export function dayBefore(date: string): string {
  return toCalendarDate(utcDay(date) - MS_PER_DAY)
}

/** Inclusive day count between two calendar dates. A one-day assignment is 1 day, not 0. */
export function inclusiveDays(from: string, to: string): number {
  return Math.round((utcDay(to) - utcDay(from)) / MS_PER_DAY) + 1
}

/**
 * Do two inclusive calendar spans overlap? An open end (`null`) means "still current", which
 * overlaps everything from its start onward.
 *
 * THIS IS THE PREDICATE THE DATABASE DOES NOT HAVE. `crew_equipment_assignments_one_open_per_equipment`
 * is a PARTIAL unique index on `released_on is null`, so it constrains open rows only — two
 * overlapping CLOSED spans insert cleanly, verified against the live database. Backdating is
 * required by this ticket ("the foreman records Monday's move on Wednesday") and backdating is
 * exactly how an overlap gets created, so this function is the only thing standing between a
 * backdated entry and a corrupted right-sizing figure: two spans covering one machine for the
 * same period make the Slice 6 join match two crews for one visit, and the hours-per-1000-sqft
 * number silently splits or doubles rather than erroring.
 */
export function spansOverlap(
  a: { assignedOn: string; releasedOn: string | null },
  b: { assignedOn: string; releasedOn: string | null },
): boolean {
  const aStart = utcDay(a.assignedOn)
  const bStart = utcDay(b.assignedOn)
  const aEnd = a.releasedOn === null ? Number.POSITIVE_INFINITY : utcDay(a.releasedOn)
  const bEnd = b.releasedOn === null ? Number.POSITIVE_INFINITY : utcDay(b.releasedOn)
  // Inclusive on both ends, so touching endpoints ARE an overlap: if Crew A held it through the
  // 31st and Crew B from the 31st, the 31st is double-attributed.
  return aStart <= bEnd && bStart <= aEnd
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/**
 * One row of the history: a crew held this machine over an inclusive date range.
 *
 * There is no `isCurrent` flag on the DATA — the open assignment is simply the row whose
 * `releasedOn` is null, which is why the schema has no such column to drift out of agreement with
 * the dates. `isOpen` below is derived here, at the point of display, from that one fact.
 *
 * NO MONEY. The machine's purchase price is not on this shape and must not be added: this screen
 * exists to make a temporal record writable, and the price belongs to the fleet list, which has
 * its own permission and its own select.
 */
export type AssignmentSpan = {
  id: string
  crewId: string
  crewName: string
  assignedOn: string
  /** Null means "still has it". */
  releasedOn: string | null
  reason: string | null
}

/**
 * A GAP IS A FIRST-CLASS ENTRY, NOT WHITESPACE.
 *
 * green-thumb called the gap "the most useful thing in the table", and the schema agrees at
 * length: a plow's April-to-November gap is not a hole in the record, it is the record. "We owned
 * an $8,000 V-plow, it was mounted 19 weeks and pushed 14 nights" is a real capital-allocation
 * conversation and it exists ONLY because the row closed on the day the blade came off. A history
 * that renders spans back-to-back and lets the reader infer the gap from two dates loses it —
 * nobody subtracts dates by eye, and the whole point is the size of the number.
 *
 * `isCurrent` marks the gap that runs to today with no open row after it: the machine is on a
 * stand in the shop right now. That is a true and ordinary state in August and is never rendered
 * as an error or as missing data.
 */
export type AssignmentGap = {
  from: string
  to: string
  days: number
  isCurrent: boolean
}

export type AssignmentTimelineEntry =
  | { kind: 'span'; span: AssignmentSpan; days: number | null; isOpen: boolean }
  | { kind: 'gap'; gap: AssignmentGap }

/**
 * The spans and the gaps between them, oldest first.
 *
 * OLDEST FIRST, deliberately, even though the query's index is `(equipment_id, assigned_on desc)`.
 * The reader's question is "what changed and when", which is a narrative — the 5/31 move that
 * makes the right-sizing comparison possible reads as a boundary between two spans, and a
 * reversed list puts the effect above the cause. The sort is done here rather than trusted from
 * the caller so the gap derivation cannot be fed an unordered list.
 *
 * `today` is passed in rather than read from the clock, so the trailing gap is testable and so the
 * business timezone stays the caller's decision (`businessLocalDate`, src/lib/datetime.ts). A
 * server rendering "today" in UTC would show a machine as unassigned for a day it was assigned.
 */
export function buildAssignmentTimeline(
  spans: readonly AssignmentSpan[],
  today: string,
): readonly AssignmentTimelineEntry[] {
  const ordered = [...spans].sort((a, b) => {
    if (a.assignedOn !== b.assignedOn) return a.assignedOn < b.assignedOn ? -1 : 1
    // A tie on the start date is only reachable through hand-entered history; ordered by id so the
    // render is stable between page loads rather than heap-ordered.
    return a.id < b.id ? -1 : 1
  })

  const entries: AssignmentTimelineEntry[] = []

  for (const span of ordered) {
    const previous = entries.at(-1)
    if (previous?.kind === 'span' && previous.span.releasedOn !== null) {
      const gapFrom = dayAfter(previous.span.releasedOn)
      // Strictly-later start only. Contiguous spans (released the 31st, assigned the 1st) have no
      // gap, and an OVERLAP would produce a negative range — which cannot happen through this
      // app because `assertNoOverlap` refuses the write, but a row hand-entered in SQL could do
      // it, and rendering a negative gap would be worse than rendering none.
      if (span.assignedOn > gapFrom) {
        entries.push({
          kind: 'gap',
          gap: {
            from: gapFrom,
            to: dayBefore(span.assignedOn),
            days: inclusiveDays(gapFrom, dayBefore(span.assignedOn)),
            isCurrent: false,
          },
        })
      }
    }

    // Narrowed on the property rather than on an `isOpen` boolean: TypeScript does not carry a
    // narrowing through a separate variable, and `span.releasedOn!` would be an assertion silencing
    // the compiler (docs/standards.md § TypeScript).
    entries.push({
      kind: 'span',
      span,
      // An open span has no length yet. Deliberately NOT measured to today: that number would
      // grow every time the page is loaded, and presenting it beside the fixed lengths of the
      // closed spans invites the reader to compare a running total against a finished one.
      days: span.releasedOn === null ? null : inclusiveDays(span.assignedOn, span.releasedOn),
      isOpen: span.releasedOn === null,
    })
  }

  // THE TRAILING GAP — the V-plow case, and the reason this function takes `today` at all. The
  // seeded 9' V-plow was released on 2026-04-10 and has no open row, so without this the history
  // ends at April and says nothing about the four months since. That silence is exactly the
  // "mounted 19 weeks" figure going missing.
  const last = entries.at(-1)
  if (last?.kind === 'span' && last.span.releasedOn !== null) {
    const gapFrom = dayAfter(last.span.releasedOn)
    if (today >= gapFrom) {
      entries.push({
        kind: 'gap',
        gap: { from: gapFrom, to: today, days: inclusiveDays(gapFrom, today), isCurrent: true },
      })
    }
  }

  return entries
}

/** The open span, or null. Derived from the dates and never from a flag. */
export function openSpanOf(spans: readonly AssignmentSpan[]): AssignmentSpan | null {
  return spans.find((span) => span.releasedOn === null) ?? null
}

/**
 * A day count as an operator would say it.
 *
 * Weeks past a fortnight, because "19 weeks" is the unit the capital-allocation conversation
 * happens in ("it was mounted 19 weeks and pushed 14 nights") and "133 days" is not. Below that,
 * days — a three-day loan of the stander is three days, not "0 weeks".
 */
export function formatSpanLength(days: number): string {
  if (days < 14) return days === 1 ? '1 day' : `${days} days`
  const weeks = Math.round(days / 7)
  return `${weeks} weeks`
}

// ---------------------------------------------------------------------------
// The screen's shape
// ---------------------------------------------------------------------------

/** The machine the history belongs to. Name and category only — enough for a heading and a
 *  breadcrumb, and deliberately no price: this surface is about time, not money. */
export type AssignmentMachine = {
  id: string
  name: string
  categoryLabel: string
  statusLabel: string
  /** A carrier stays assigned across the season boundary while a plow closes, so the screen says
   *  which of the two this is rather than leaving the operator to infer it from the category. */
  isCarrier: boolean
}

export type AssignmentHistory = {
  machine: AssignmentMachine
  spans: readonly AssignmentSpan[]
  timeline: readonly AssignmentTimelineEntry[]
  openSpan: AssignmentSpan | null
  /** The business-local date the timeline was built against, so the footer can say what "current"
   *  means rather than implying the reader's own clock. */
  today: string
}
