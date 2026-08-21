import type { Result } from '@/lib/result'

// The geocoding contract WE own (portability budget rule 5). Business logic imports this
// file and never a vendor module, so swapping the US Census Geocoder for anything else
// touches exactly one implementation file.
//
// Deliberately narrow: one address in, one coordinate out. No reverse geocoding, no
// autocomplete, no batch endpoint — none of which this app calls. A wider interface would
// be harder to reimplement against a second vendor, which is the whole point of the seam.

export const GEOCODE_SOURCES = ['census', 'manual'] as const

/** Matches `properties.geocode_source`, so a result is storable without translation. */
export type GeocodeSource = (typeof GEOCODE_SOURCES)[number]

/** The address parts a US geocoder needs. Line 2 is deliberately absent: a unit number
 *  never improves a match and frequently breaks one. */
export type GeocodeQuery = {
  addressLine1: string
  city: string
  state: string
  postalCode: string
}

/**
 * Coordinates as DECIMAL STRINGS, not numbers. `properties.latitude/longitude` are
 * `numeric(9,6)` and the postgres driver reads and writes them as strings; parsing to a
 * float here and back would introduce the drift the numeric column exists to prevent.
 */
export type GeocodeHit = {
  latitude: string
  longitude: string
  /** What the vendor believes the address is. Stored nowhere yet; useful for a
   *  "did you mean" confirmation on the property form. */
  matchedAddress: string
  source: GeocodeSource
  geocodedAt: Date
}

export const GEOCODER_ERROR_CODES = {
  /** The vendor answered, and no candidate matched. An expected outcome for rural and
   *  new-construction addresses, which must stay serviceable without coordinates. */
  noMatch: 'GEOCODE_NO_MATCH',
  /** The address we were given cannot be sent to any geocoder. */
  invalidQuery: 'GEOCODE_INVALID_QUERY',
  /** Network failure, timeout, 5xx, or an unparseable body. Retryable. */
  unavailable: 'GEOCODE_UNAVAILABLE',
} as const

/**
 * A geocoder. Returns `Result` rather than throwing: a failed geocode is an expected
 * outcome (ADR-0003 §1) and must not block creating the property.
 *
 * Implementations MUST translate every vendor error shape into a GEOCODER_ERROR_CODES
 * value. A Census Bureau HTML error page never reaches our UI.
 */
export type Geocoder = {
  geocode(query: GeocodeQuery): Promise<Result<GeocodeHit>>
}
