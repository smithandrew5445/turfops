# src/adapters — every paid or external service, behind an interface we own

Portability budget rule 5, and the one exception to YAGNI: these abstractions are justified
by the known phase-2 move off the free tier. `conduit` owns the contract shapes.

One folder per capability, each with:

- `types.ts` — the interface **we** define, in our vocabulary
- `<vendor>.ts` — the implementation
- `fake.ts` — an in-memory version so tests never hit the network or spend money

Capabilities. Built: `geocoder/`, `storage/`, `notifier/` (interface + fake; no vendor
transport yet). Not built: `weather/` — NWS/NOAA is the decided vendor (ADR-0008) but no code
exists, because nothing consumes weather until snow visits land (TURF-014).

## Belongs here

Vendor SDK imports, HTTP calls, API keys read from the environment, and translation of
vendor error shapes into our own `AppError` codes. A QuickBooks or R2 error shape never
reaches our UI.

## Must NOT import this

`src/domain/**`. Pure logic never calls out to a paid service — the caller in `actions/`
fetches first and passes the data in.

## Rules

- Business logic imports **our interface**, never a vendor SDK. Swapping a vendor must touch
  exactly one file. Reject any dependency that can't be swapped on those terms.
- **S3-compatible storage API only**, never a framework storage helper — so R2, Backblaze,
  and MinIO stay interchangeable.
- No Vercel-only primitives: no platform KV, blob, or cron. Cron is a plain authenticated
  route handler any scheduler can hit.
- Cost defaults are decided (see CLAUDE.md): US Census Geocoder, NWS/NOAA weather, MapLibre
  + OSM tiles. Geocode a property **once at creation** and cache coordinates forever.
- Notifications are email + web push. SMS is out of scope but must remain addable as a third
  channel without reshaping the interface.
