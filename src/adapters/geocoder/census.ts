import 'server-only'

import { err, ok, type Result } from '@/lib/result'
import {
  GEOCODER_ERROR_CODES,
  type GeocodeHit,
  type GeocodeQuery,
  type Geocoder,
} from './types'

// US CENSUS GEOCODER — the only vendor file for geocoding.
//
// Chosen over Google/Mapbox/Nominatim on cost and licence (CLAUDE.md § Cost rules): free,
// no API key, public domain output, and no clause forbidding commercial use — which phase 2
// would otherwise violate. Nominatim's public instance is avoided because it explicitly
// discourages bulk use, and this app geocodes every new property.
//
// Coverage is US-only and weaker on new construction than a paid vendor. That is acceptable
// because a property without coordinates is still fully serviceable: only the map view and
// drive-time estimate degrade. The geocode is attempted ONCE at property creation and cached
// in Postgres forever, so a miss costs one optional manual entry, not a recurring failure.

const CENSUS_ENDPOINT =
  'https://geocoding.geo.census.gov/geocoder/locations/address'

// The Census "benchmark" pins which vintage of their address data answers the query.
// `Public_AR_Current` tracks their latest release rather than a frozen snapshot.
const CENSUS_BENCHMARK = 'Public_AR_Current'

// Long enough for a slow federal endpoint, short enough that a property form does not hang.
// The caller treats a timeout as "no coordinates yet", never as a failed creation.
const REQUEST_TIMEOUT_MS = 5_000

// Census returns 6-decimal coordinates as JSON numbers. We re-serialise to a string for the
// `numeric(9,6)` column rather than passing a float onward — see GeocodeHit.
function coordinateToString(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value.toFixed(6)
}

// Census has no published response type, so the body is narrowed by hand rather than cast.
// A shape change on their side becomes a `noMatch`, not a runtime crash on `undefined.x`.
function firstMatch(
  body: unknown,
): { latitude: string; longitude: string; matchedAddress: string } | null {
  if (typeof body !== 'object' || body === null) return null
  const result = (body as { result?: unknown }).result
  if (typeof result !== 'object' || result === null) return null
  const matches = (result as { addressMatches?: unknown }).addressMatches
  if (!Array.isArray(matches) || matches.length === 0) return null

  const match = matches[0]
  if (typeof match !== 'object' || match === null) return null

  const coordinates = (match as { coordinates?: unknown }).coordinates
  if (typeof coordinates !== 'object' || coordinates === null) return null

  const latitude = coordinateToString((coordinates as { y?: unknown }).y)
  const longitude = coordinateToString((coordinates as { x?: unknown }).x)
  if (latitude === null || longitude === null) return null

  const matchedAddress = (match as { matchedAddress?: unknown }).matchedAddress
  return {
    latitude,
    longitude,
    matchedAddress: typeof matchedAddress === 'string' ? matchedAddress : '',
  }
}

export function createCensusGeocoder(
  // Injected so the request path itself is testable without a network. Production passes
  // nothing and gets the global fetch.
  fetchImpl: typeof fetch = fetch,
): Geocoder {
  return {
    async geocode(query: GeocodeQuery): Promise<Result<GeocodeHit>> {
      if (query.addressLine1.trim() === '' || query.postalCode.trim() === '') {
        return err({
          code: GEOCODER_ERROR_CODES.invalidQuery,
          message: 'A street address and postal code are required to look up coordinates.',
        })
      }

      // `street`/`city`/`state`/`zip` is the structured form. The one-line `onelineaddress`
      // endpoint matches noticeably worse on rural routes.
      const url = new URL(CENSUS_ENDPOINT)
      url.searchParams.set('street', query.addressLine1.trim())
      url.searchParams.set('city', query.city.trim())
      url.searchParams.set('state', query.state.trim())
      url.searchParams.set('zip', query.postalCode.trim())
      url.searchParams.set('benchmark', CENSUS_BENCHMARK)
      url.searchParams.set('format', 'json')

      let body: unknown
      try {
        const response = await fetchImpl(url, {
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          // A property's coordinates are immutable once found, but the FAILURE path must not
          // be cached: a rural address that missed today should be retryable tomorrow.
          cache: 'no-store',
          headers: { accept: 'application/json' },
        })

        if (!response.ok) {
          // The status is logged, never returned — a vendor status code is an internal
          // detail (ADR-0003 §2, conduit non-negotiable 3).
          console.error('[geocoder:census] non-ok response', { status: response.status })
          return err({
            code: GEOCODER_ERROR_CODES.unavailable,
            message: 'Address lookup is unavailable right now. You can add coordinates later.',
          })
        }

        body = await response.json()
      } catch (cause) {
        // Timeout, DNS failure, or an HTML error page where JSON was promised. Census
        // sometimes returns 200 with an HTML body under load, which is why the parse is
        // inside the try rather than after it.
        console.error('[geocoder:census] request failed', cause)
        return err({
          code: GEOCODER_ERROR_CODES.unavailable,
          message: 'Address lookup is unavailable right now. You can add coordinates later.',
        })
      }

      const match = firstMatch(body)
      if (!match) {
        return err({
          code: GEOCODER_ERROR_CODES.noMatch,
          message: 'We could not find coordinates for this address. You can add them later.',
        })
      }

      return ok({
        latitude: match.latitude,
        longitude: match.longitude,
        matchedAddress: match.matchedAddress,
        source: 'census',
        geocodedAt: new Date(),
      })
    },
  }
}
