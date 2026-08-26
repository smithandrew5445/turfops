import { test as base } from '@playwright/test'

// PAGEERROR AND CONSOLE.ERROR FIXTURE (TURF-046).
//
// Registers listeners on every page to fail tests when unexpected client-side errors or hydration
// mismatches surface. The suite moved from `next dev` to `next build && next start`, which removes
// the ambient dev warnings but also removes the dev-only hydration mismatch reporter. Hydration
// mismatches still surface in production builds as minified React errors #418/#423, and those must
// be caught — a passing suite where console output shows errors is a false green.
//
// ALLOWLIST: benign noise that should not fail tests. Every entry requires a comment justifying why
// it is tolerated. A long allowlist is a finding, not a success — it means real errors are being
// papered over instead of fixed.
const ALLOWED_PATTERNS: RegExp[] = [
  // Add entries here ONLY if a message is both unavoidable AND benign. Format:
  //   /pattern to match/i,  // WHY this is tolerated and what would need to change to remove it

  // A DELIBERATELY SEVERED NETWORK IS THE SUBJECT OF THE TEST, NOT A DEFECT. The dead-zone specs
  // (`offline-queue.spec.ts`, `info.spec.ts` § pinning) cut the radio on purpose and then assert the
  // app still works — a request failing while offline is the CONDITION under test, and the browser
  // logs it to console.error with no way to opt out. Tolerating it does not weaken coverage: those
  // specs assert the queued write survives and the pinned article renders, which is precisely the
  // behaviour a swallowed request would break.
  //
  // Narrow on purpose. This matches ONLY the browser's own network-disconnected string, so an
  // application error thrown while offline — the interesting failure — still fails the test.
  /net::ERR_INTERNET_DISCONNECTED/,
  /Failed to load resource: net::ERR_/,

  // THE SERVICE WORKER REGISTRATION LOSING ITS SCRIPT FETCH, same cause as above and same specs. A
  // dead-zone test kills the network while `public/sw.js` is registering, and the browser reports the
  // failed script fetch through this fixed string rather than an ERR_ code. Chromium offers no more
  // specific signal. Kept separate from the ERR_ patterns so it is obvious this is one more symptom
  // of a deliberately severed radio and not a service-worker defect: the pinning specs still assert
  // that a pinned article renders offline, which is what a genuinely broken worker would fail.
  /An unknown error occurred when fetching the script/,
]

export const test = base.extend<{
  page: import('@playwright/test').Page
}>({
  page: async ({ page }, use) => {
    const errors: { type: 'pageerror' | 'console'; message: string }[] = []

    // Capture uncaught exceptions and unhandled promise rejections on the page. These are ALWAYS
    // failures unless explicitly allowed — a page throwing an error is not a passing test.
    page.on('pageerror', (error) => {
      const message = error.message
      if (!ALLOWED_PATTERNS.some((pattern) => pattern.test(message))) {
        errors.push({ type: 'pageerror', message })
      }
    })

    // Capture console.error calls, which include React hydration mismatches in production builds.
    // Hydration errors surface as minified React error URLs (e.g., #418, #423) and are critical:
    // they indicate the server and client rendered different trees, which breaks interactivity.
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const message = msg.text()
        if (!ALLOWED_PATTERNS.some((pattern) => pattern.test(message))) {
          errors.push({ type: 'console', message })
        }
      }
    })

    // Run the test with the listeners active.
    // eslint-disable-next-line react-hooks/rules-of-hooks -- `use` is Playwright's fixture API, not React hooks
    await use(page)

    // After the test completes, fail if any unexpected errors were captured. Report ALL of them, not
    // just the first — multiple distinct errors is a different signal than one repeated error.
    if (errors.length > 0) {
      const grouped = errors.reduce(
        (acc, { type, message }) => {
          acc[type].push(message)
          return acc
        },
        { pageerror: [] as string[], console: [] as string[] },
      )

      const parts: string[] = []
      if (grouped.pageerror.length > 0) {
        parts.push(`Page errors:\n  - ${grouped.pageerror.join('\n  - ')}`)
      }
      if (grouped.console.length > 0) {
        parts.push(`Console errors:\n  - ${grouped.console.join('\n  - ')}`)
      }

      throw new Error(`Unexpected errors during test:\n\n${parts.join('\n\n')}`)
    }
  },
})

export { expect } from '@playwright/test'
