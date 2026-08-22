// ONE PREFIX EVERY E2E-CREATED ROW CARRIES, so one exclusion covers all of them.
//
// WHY THIS FILE EXISTS, stated plainly because it is a real defect that cost two runs.
//
// The e2e suite shares the live demo database (TURF-034's premise, and the reason
// e2e/restore-visits.ts exists). Specs therefore have to tell their own rows apart from the seeded
// fleet, and the first spec to need that — equipment.spec.ts — counted the real fleet as:
//
//     where deleted_at is null and name not like 'E2E-TURF032%'
//
// which excludes ITS OWN prefix and nothing else. That is correct exactly as long as it is the only
// spec creating equipment. The moment crew-assignments.spec.ts began creating `E2E-TURF033` machines,
// those rows counted as REAL FLEET in the other spec's assertion, and the two specs started failing
// each other — 81 passed / 2 failed against a baseline of 78/0, with DIFFERENT tests failing on each
// run and both specs passing in isolation. That signature is a shared-database race, not a logic bug,
// and it is the kind that gets diagnosed as flakiness and retried rather than fixed.
//
// A SHARED CONSTANT RATHER THAN A LIST OF PREFIXES, deliberately. A list has to be updated by whoever
// adds the next spec, and the failure mode of forgetting is an intermittent assertion in somebody
// else's file — the worst possible place for it to surface. Deriving every name from one common
// prefix means `not like 'E2E-%'` covers a spec that does not exist yet: the next author inherits the
// exclusion instead of having to remember it.
//
// The prefix is long and obviously synthetic so it can never collide with a name an operator would
// type over the radio ("Truck 3", "the 52 stander").

// ─────────────────────────────────────────────────────────────────────────────
// IF YOU ADD A `beforeAll` / `afterAll` THAT DELETES BY PREFIX, GUARD IT BY PROJECT.
//
// This is the second, worse half of the same lesson, and it cost three days and three wrong
// diagnoses (TURF-039). `test.skip(...)` on a describe is evaluated PER TEST, at run time — it does
// NOT skip the hooks. So a project that skips every test in a describe still runs its `beforeAll`
// and `afterAll`, and a prefix-wide `delete` there fires CONCURRENTLY with the project that IS
// running those tests, removing rows mid-assertion.
//
// `test.describe.configure({ mode: 'serial' })` does not help: it orders tests WITHIN a project, and
// this is two projects. Neither does giving the suite its own database — the contention is the suite
// against itself, not against the app.
//
// The shape that failed, and the fix:
//
//     test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, '…desktop-only')
//     test.beforeAll(deleteTestMachines)                         // ← runs in field-mobile too
//
//     test.beforeAll(async ({}, testInfo) => {                   // ← the fix
//       if (testInfo.project.name !== 'office-desktop') return
//       await deleteTestMachines()
//     })
//
// Keyed on the project NAME, not the viewport: "office-desktop owns these rows" is the actual rule
// and the viewport is only a proxy for it. `testInfo` is reachable in a hook where the describe-level
// skip callback receives only fixtures. Every spec in this directory that mutates shared state now
// follows this idiom — equipment, crew-assignments, customers, visit-scheduling, board and photos.
//
// The symptom to recognise: a test that passes alone and in `--workers=1`, fails ~50% in a full
// parallel run, and fails in a way that looks like the FEATURE is broken rather than the fixture.
// Suspect shared state before you touch the assertion or its timeout.
// ─────────────────────────────────────────────────────────────────────────────

/** The one prefix. Every e2e-created row's name starts with this, and every fleet count excludes it. */
export const E2E_PREFIX = 'E2E-'

/** The SQL `like` pattern that matches every e2e-created row and no seeded one. */
export const E2E_LIKE = `${E2E_PREFIX}%`

/**
 * A name unique to this run, namespaced by ticket.
 *
 * The ticket segment keeps two specs' rows distinguishable while debugging; the timestamp keeps a
 * leftover row from a crashed previous run from tripping `equipment_name_unique_ci` and failing the
 * next run for the wrong reason.
 */
export function e2eName(ticket: string, label: string): string {
  return `${E2E_PREFIX}${ticket} ${label} ${Date.now()}`
}
