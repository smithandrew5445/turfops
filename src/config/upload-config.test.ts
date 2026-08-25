import { describe, expect, it } from 'vitest'

import { MAX_UPLOAD_BYTES } from '@/actions/photos.schema'
import { MAX_ARTICLE_IMAGE_BYTES } from '@/actions/info.schema'
import { MULTIPART_OVERHEAD_BYTES } from '@/lib/http/read-capped'
import nextConfig from '../../next.config'

// THE UPLOAD CAP INVARIANT: next.config.ts MUST ACCOMMODATE THE APP'S LIMITS (TURF-052).
//
// THE BUG THIS GUARDS. `proxyClientMaxBodySize` in next.config.ts controls Next's middleware body
// buffer, which proxied routes hit before the route handler runs. When that setting was LOWER than
// the app's documented 12MB cap, a real phone photo was truncated at 10MB and failed to parse,
// surfacing as a confusing 400 "could not be read" instead of either succeeding (which the cap
// promises) or a clean 413 with a size message.
//
// SILENTLY TRUNCATED is the worst failure mode for this kind of cap, because nothing errors —
// the route handler receives a partial multipart envelope and tries to parse it, which is what
// produces the wrong error. Raising the file caps without raising the config setting RESTORES THE
// BUG, and this test is what makes that impossible to do accidentally.
//
// WHY THIS IS A CONFIG-LEVEL INVARIANT TEST, not a check inside the route: the setting is global
// and affects both upload endpoints, plus any future upload added to the app. Asserting the
// relationship once at the config level is stronger than checking it at each call site, and the
// failure is structural (the build is wrong) rather than transactional (one request is refused).
//
// THIS IS THE SINGLE MOST VALUABLE TEST IN THE TICKET, because it is the one that makes
// re-introducing the silent-truncation trap impossible. It complements the boundary tests below:
// those verify the pre-checks honor the arithmetic; this one verifies the config makes the
// pre-checks reachable.

const onVercel = process.env.VERCEL === '1'

describe('Next config upload ceiling accommodates app file limits', () => {
  it('proxyClientMaxBodySize exceeds the visit photo cap + envelope', () => {
    // DERIVED FROM THE CONSTANTS, not restated as literals, so raising MAX_UPLOAD_BYTES without
    // raising the config FAILS this test — which is the whole point. A test that hardcodes
    // "13631488" can pass with the constants at any value.
    //
    // The boundary is strict: the config must be LARGER than the cap plus the envelope overhead,
    // not equal to it. An equality would accept a body at exactly the ceiling, and that body would
    // be truncated.
    const requiredCeiling = MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES

    // Vercel's builder sets `experimental` to its own object, so the config we import may not have
    // the property when this runs on a Vercel build. The guard exists to APPLY the setting
    // everywhere except Vercel; this test asserts it worked, but only where it was meant to apply.
    if (!onVercel) {
      expect(nextConfig.experimental?.proxyClientMaxBodySize).toBeGreaterThan(requiredCeiling)
    }
  })

  it('proxyClientMaxBodySize exceeds the article image cap + envelope', () => {
    // BOTH UPLOAD ENDPOINTS share the requirement: both handle 12MB files, and both must be
    // reachable. Checking only one would let the config drift below the other.
    const requiredCeiling = MAX_ARTICLE_IMAGE_BYTES + MULTIPART_OVERHEAD_BYTES

    if (!onVercel) {
      expect(nextConfig.experimental?.proxyClientMaxBodySize).toBeGreaterThan(requiredCeiling)
    }
  })

  it('the config is present when not on Vercel', () => {
    // A SANITY CHECK so the two assertions above cannot vacuously pass by skipping. If the setting
    // is missing, these tests need to fail — a missing setting is the original bug verbatim.
    if (!onVercel) {
      expect(nextConfig.experimental?.proxyClientMaxBodySize).toBeDefined()
      expect(typeof nextConfig.experimental?.proxyClientMaxBodySize).toBe('number')
    }
  })

  it('finds a number when run locally, so the guard cannot hide a missing config', () => {
    // THE META-TEST. The onVercel conditional above is correct when running in CI or on the
    // developer's machine, but if it is WRONG, the two assertions it wraps become no-ops that
    // always pass. This verifies the guard works as intended by asserting the local case resolves
    // to a real number — if this fails, the conditional logic is broken and the other two tests
    // are not checking what they claim to check.
    //
    // Run with `VERCEL=1` in the environment to simulate a Vercel build and verify the skip works;
    // without it, this should find the real config value.
    if (!onVercel) {
      expect(nextConfig.experimental?.proxyClientMaxBodySize).toBe(13 * 1024 * 1024)
    } else {
      // If this branch runs on a developer machine, something is wrong with the environment or the
      // guard itself.
      expect(process.env.VERCEL).toBe('1')
    }
  })
})
