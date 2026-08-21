# ADR-0007: Geocode once at property creation; US Census Geocoder

Date: 2026-08-21
Status: Accepted

## Context

The map view, the route board, and any drive-time estimate need coordinates for every
property. Two questions: when to geocode, and with what.

**When.** The default in most apps is to geocode on read, or on save of any address edit.
Per-request geocoding is the single largest avoidable recurring cost in this system — every
route board render across a season multiplies into real money on a paid vendor, against a
target of about $8/mo self-hosted.

**With what.** Google and Mapbox are per-request paid, and their terms restrict caching, which
is exactly what we need to do. Nominatim's public instance is free but explicitly discourages
bulk use, and this app geocodes every new property.

## Decision

**Geocode a property exactly once, at creation, and cache the coordinates in Postgres
forever.** Properties do not move. There is no expiry, no refresh job, and no read-path
geocode.

**Vendor: the US Census Geocoder.** Free, no API key, output is US federal government work in
the public domain, and there is **no clause forbidding commercial use** — which phase 2 would
otherwise violate. Its cost line stays $0 in both phases, and `.env.example` needs no
credential for it by design.

The schema records provenance alongside the values (`src/db/schema/properties.ts`):

```
latitude        numeric(9,6)   -- exact round-trip, no float drift on re-save
longitude       numeric(9,6)
geocoded_at     timestamptz
geocode_source  enum('census','manual')
```

Coordinates are `numeric`, not `double precision`, and cross the boundary as **decimal
strings** in both directions — the driver reads `numeric` as a string, and parsing to a float
and back would reintroduce the drift the column type exists to prevent.

A check constraint (`properties_geocode_complete`) requires all four columns to be null or all
four non-null. Coordinates and their provenance move as one unit; a latitude with no
`geocoded_at` is a half-written geocode nobody can audit later.

A partial index (`properties_geo_idx ... where latitude is not null and longitude is not
null`) serves the map viewport fetch. Rows without coordinates can never satisfy that query,
so there is no point indexing them.

**A geocode failure must not block creating the property.** The adapter returns `Result`
(ADR-0003 §1), and all four columns stay null. A property with no coordinates is still fully
serviceable — only the map pin and drive-time estimate degrade. Census coverage is US-only and
weaker on new construction than a paid vendor; a miss costs one optional manual entry, which
is what `geocode_source: 'manual'` is for, not a recurring failure.

The adapter interface is deliberately narrow — one address in, one coordinate out. No reverse
geocoding, no autocomplete, no batch endpoint, none of which this app calls. `addressLine1`
only: a unit number never improves a match and frequently breaks one. A wider interface would
be harder to reimplement against a second vendor, which is the whole point of the seam
(ADR-0011 rule 5).

## Consequences

- Geocoding cost is $0 and does not scale with traffic. It scales with *new properties*, which
  is a handful a month.
- An address edit does **not** currently re-geocode. That is a real gap: a corrected street
  number leaves a stale pin. The rule "properties don't move" holds for the property; it does
  not hold for a typo. Re-geocoding on an address-line change needs to land with the property
  edit path.
- US-only, by construction. Acceptable — this is one operation in one metro area, single-tenant
  forever.
- Census returns HTML error pages and has no published response type. The adapter narrows the
  body by hand rather than casting, so a shape change on their side becomes a `noMatch`
  instead of a runtime crash. Timeout is 5s: long enough for a slow federal endpoint, short
  enough that a property form does not hang.
- Swapping to a paid vendor later is one file (`src/adapters/geocoder/census.ts`) with the
  interface, the column types, and the cached rows all unchanged.

## Rejected

- **Google / Mapbox Geocoding** — per-request cost, and caching restrictions that conflict
  with caching forever.
- **Nominatim's public instance** — discourages bulk use, and every new property is a request.
  Self-hosting Nominatim is a multi-gigabyte service on an $8/mo box.
- **Geocoding on read, or on every save** — the cost this ADR exists to avoid.
- **Storing coordinates as `double precision`** — drifts the pin on re-save, for no benefit at
  six decimal places.
