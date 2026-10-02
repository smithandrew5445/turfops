# ADR-0010: `timestamptz` stored UTC, rendered in the business timezone through one module

Date: 2026-08-21
Status: Accepted

## Context

This operation works across timezone-sensitive edges constantly: DST boundaries mid-mowing
season, and 4am snow pushes where the work spans midnight. Two separate decisions are needed —
what to store, and whose clock to render in.

Storage is the easy half: `timestamptz`, always, UTC. `docs/standards.md` already binds that.

Rendering is where the bugs live, and the usual answer — render in the *viewer's* local
timezone — is wrong here. An office user checking the evening's work from a hotel two zones
away would see a 4am snow push land on the wrong calendar day. Worse, a server-rendered route
sheet formatted in the server's zone would **disagree with the same page after hydration**
formatted in the browser's.

## Decision

**Store UTC `timestamptz`. Render in the BUSINESS timezone. All rendering goes through
`src/lib/datetime.ts` and nowhere else.**

```ts
export const BUSINESS_TIME_ZONE = process.env.BUSINESS_TIME_ZONE ?? 'America/Chicago'
```

Single-tenant, one metro area, so the zone is **configuration, not per-user state**. Read
without a `NEXT_PUBLIC_` prefix on purpose: the module is imported by Server Components and the
value must not be a client-tunable input.

`businessLocalDate()` is **the only correct way to answer "what day is it"** in this app:

```ts
export function businessLocalDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now)
}
```

`en-CA` yields ISO-ordered digits, which sort correctly and match a Postgres `date`. Never
assembled from `getMonth()`/`getDate()`, which silently use the server's zone.

Two related storage choices follow from the same reasoning:

- **A scheduled visit is a `date`, not a `timestamptz`.** A visit is scheduled for "Tuesday",
  not for an instant. Same for `customers.acquired_date` — nobody records the hour they won an
  account.
- **`parseCalendarDate` parses a `date` column at noon UTC, deliberately.** Midnight would fall
  on the previous day once shifted into any western business timezone — the classic off-by-one
  on a route sheet.

Formatting helpers live here too, and encode trade conventions rather than defaults: times
lower-cased to "9:12am" because that is how the trade writes it; a visit span collapsed to one
meridiem ("9:12–9:58am") the way a foreman writes it on paper; durations as "1 hr 20 min" and
never "1.33 hrs", because nobody reads a route sheet in decimal hours.

Storage-layer dates are the one exception, and it is marked as such: the S3 object-key prefix
uses `toISOString().slice(0, 10)` on purpose, because that is a **storage partition, not a
user-facing date**, and a stable prefix matters more than the local calendar day.

## The bug this prevents

`new Date().toISOString().slice(0, 10)` returns the **UTC** date. From **8pm Eastern onward it
returns tomorrow.**

That is not hypothetical here. `businessLocalDate` was duplicated — the auth guard had one
implementation and the query layer had grown a UTC variant. They disagreed for four hours
every evening. An office user reviewing the evening's work was shown **tomorrow's route**, and
the crew-scope check evaluated "today's assigned visits" against a different day than the
query that fetched them. During a 1am snow event it is worse: UTC is already the next date, so
the entire overnight push lands on the wrong day.

Fixed by deleting the duplicate and importing the single implementation. The guard now carries
a comment saying exactly that, so it does not get re-added.

## Consequences

- Every user sees the same date for the same visit, regardless of where they are or whether the
  markup came from the server or the client. Server and client renders agree by construction,
  because neither consults the ambient zone.
- A crew genuinely travelling into another zone sees business-zone times. Correct: the route
  sheet is the business's day, not the traveller's.
- Adding a second metro area would need this to become per-something. Explicitly out of scope —
  single-tenant, one operation, forever.
- `BUSINESS_TIME_ZONE` is listed in `.env.example`.
- `Intl.DateTimeFormat` instances are constructed once at module scope, not per call. Formatter
  construction is the expensive part, and the route sheet formats a timestamp per stop.

## Rejected

- **Render in the viewer's local timezone** — hydration mismatches, and a snow push on the wrong
  calendar day for anyone who travels.
- **Store local time without a zone** (`timestamp`, no `tz`) — the DST-ambiguous hour has two
  valid readings and no way to choose. Unrecoverable data loss.
- **A date library (date-fns-tz, Luxon, dayjs)** — `Intl` plus `timestamptz` covers every case
  in this file. A dependency for formatting a dozen shapes is not worth its bundle or its
  upgrade surface.
- **Storing a scheduled visit as a `timestamptz`** — implies a precision that does not exist
  and makes "the visits on Tuesday" a range query with timezone edges.

## Amendment — 2026-10-02: Central, and the zone is labelled

The operation is in **Minnesota**, so the default is `America/Chicago`, not `America/New_York`.
The code had been one hour off since the start, and so had the window when UTC is already
tomorrow: it opens at 7pm Central (6pm in winter), not 8pm.

The owner asked for the zone to "switch based on who is using the app". The reasons in
**Rejected** were put to them again and still hold, so the decision stands: one business zone
for every date, every day boundary, and every clock time. What changed is that the zone is now
**shown**. The office board shows "Central Time" beside the day, and the crew header shows "CT".
Someone in another zone (a hiring manager on the demo, the owner travelling) can now see that
the times are the business's and not theirs. The generic names are used ("Central Time", not
"CDT"), so the label does not change twice a year.

If a per-viewer preference is ever wanted, it is a display-only setting stored on the user and
read on the server. It must never change `businessLocalDate()`, so the route, "today", and every
date stay in business time.
