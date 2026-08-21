# ADR-0008: NWS/NOAA for weather, not Open-Meteo

Date: 2026-08-21
Status: Accepted

## Context

Weather is not decoration in this app. It drives the two most consequential operational
decisions:

- **Mowing:** rain cancels the day. `skip_reason: 'rain'` is the most common non-completion in
  the record, 2–4 times a month in season.
- **Snow:** the whole division is event-driven. Contracts activate at a trigger depth
  (typically 1–2"), so accumulation decides whether a billable event exists at all, and the
  work happens overnight in a compressed window.

Free weather APIs are plentiful. Their **licences** are where they differ, and phase 2 is a
real business running on this software — commercial use, unambiguously.

## Decision

**NWS/NOAA (weather.gov) for weather.** Free, no API key, and — decisively — **no commercial
restriction.** It is US federal government work.

**Open-Meteo is explicitly rejected.** Its free tier is **non-commercial only.** It would work
fine in phase 1, where this is a portfolio demo, and would silently become a licence violation
the moment phase 2 starts running the owner's business on it. A dependency whose legality
changes when the project succeeds is not a dependency, it is a deadline.

Weather is **polled on a schedule and cached, never fetched per page load** (CLAUDE.md § Cost
rules). This costs nothing on a free keyless API, but it is a hard rule anyway: the crew field
screen must render from cache, because a tablet with one bar of signal cannot wait on a
federal endpoint, and a shared cached forecast is what makes the office and the crew see the
*same* forecast rather than two reads minutes apart. The poll is an authenticated route
handler any scheduler can call, not a platform cron primitive (ADR-0011 rule 3).

Like every external service, weather sits behind an interface we own, in
`src/adapters/weather/` (ADR-0011 rule 5). NWS is one implementation file, plus a `fake.ts`
so tests never hit the network.

## Status of implementation

**Not built.** `src/adapters/weather/` does not exist yet, and neither does the poll route or
the cache table. Nothing in the codebase reads weather today. This ADR records a **decided
constraint** so that whoever builds it does not reach for Open-Meteo — which is the obvious
choice on developer experience alone, and the wrong one here.

## Consequences

- Weather cost is $0 in both phases, with no key to rotate and no per-request meter.
- NWS is **US-only** and its API is notably less pleasant than Open-Meteo's: a two-step
  lookup (point → gridpoint → forecast), verbose GeoJSON, and occasional 500s from a
  government endpoint. The adapter absorbs that ugliness and must treat unavailability as an
  expected outcome, degrading to the last cached forecast rather than failing a page.
- The point lookup needs coordinates, which ties weather to the geocode cache (ADR-0007). A
  property without coordinates has no forecast. Since the operation is one metro area, a
  single business-location forecast is sufficient for the route-level rain call; per-property
  forecasts are not needed and would multiply requests for no decision value.
- Snow accumulation from a forecast is an *estimate*. What gets billed is
  `visits.accumulation_inches`, recorded by the crew. The forecast informs dispatch; it never
  becomes a billing input.

## Rejected

- **Open-Meteo** — free tier is non-commercial only. Phase 2 would violate it.
- **OpenWeatherMap** — free tier is rate-limited and requires a key; the terms have tightened
  before and can again.
- **A paid weather API** — recurring cost against an $8/mo target, for data the federal
  government publishes for free.
- **Fetching per page load** — a crew screen blocking on a government endpoint, and two users
  seeing different forecasts.
