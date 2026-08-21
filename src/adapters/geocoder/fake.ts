import { err, ok, type Result } from '@/lib/result'
import {
  GEOCODER_ERROR_CODES,
  type GeocodeHit,
  type GeocodeQuery,
  type Geocoder,
} from './types'

// In-memory Geocoder. Tests and the demo seed use this so nothing hits the network
// (src/adapters/README.md). Also the reason the census implementation can be swapped with
// confidence: both are exercised against the same interface.

/** Normalized lookup key. Case and whitespace differences are not different addresses. */
function keyFor(query: GeocodeQuery): string {
  return [query.addressLine1, query.city, query.state, query.postalCode]
    .map((part) => part.trim().toLowerCase().replace(/\s+/g, ' '))
    .join('|')
}

export type FakeGeocoderSeed = {
  query: GeocodeQuery
  latitude: string
  longitude: string
  matchedAddress?: string
}

export type FakeGeocoder = Geocoder & {
  /** Every query received, in order. Lets a test assert the geocode-once rule by counting
   *  calls rather than by asserting a mock was invoked. */
  readonly calls: readonly GeocodeQuery[]
  seed(entry: FakeGeocoderSeed): void
  /** Force the next call to fail, to exercise the unavailable branch. */
  failNextWith(code: string): void
  reset(): void
}

export function createFakeGeocoder(seeds: readonly FakeGeocoderSeed[] = []): FakeGeocoder {
  const hits = new Map<string, GeocodeHit>()
  const calls: GeocodeQuery[] = []
  let pendingFailure: string | null = null

  function seed(entry: FakeGeocoderSeed): void {
    hits.set(keyFor(entry.query), {
      latitude: entry.latitude,
      longitude: entry.longitude,
      matchedAddress:
        entry.matchedAddress ??
        `${entry.query.addressLine1}, ${entry.query.city}, ${entry.query.state} ${entry.query.postalCode}`,
      source: 'census',
      geocodedAt: new Date('2026-01-01T00:00:00Z'),
    })
  }

  for (const entry of seeds) seed(entry)

  return {
    calls,
    seed,

    failNextWith(code: string): void {
      pendingFailure = code
    },

    reset(): void {
      hits.clear()
      calls.length = 0
      pendingFailure = null
    },

    async geocode(query: GeocodeQuery): Promise<Result<GeocodeHit>> {
      calls.push(query)

      if (pendingFailure !== null) {
        const code = pendingFailure
        pendingFailure = null
        return err({ code, message: 'Address lookup is unavailable. Try again later.' })
      }

      // Mirrors the real implementation's guard so a test written against the fake catches
      // the same blank-address bug.
      if (query.addressLine1.trim() === '' || query.postalCode.trim() === '') {
        return err({
          code: GEOCODER_ERROR_CODES.invalidQuery,
          message: 'A street address and postal code are required to look up coordinates.',
        })
      }

      const hit = hits.get(keyFor(query))
      if (!hit) {
        return err({
          code: GEOCODER_ERROR_CODES.noMatch,
          message: 'We could not find coordinates for this address. You can add them later.',
        })
      }
      return ok(hit)
    },
  }
}
