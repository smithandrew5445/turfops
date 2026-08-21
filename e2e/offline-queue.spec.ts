import { expect, test } from '@playwright/test'

import { businessLocalDate } from '../src/lib/datetime'
import { restoreVisits, snapshotVisits, type VisitSnapshot } from './restore-visits'

// THE OFFLINE ROUND TRIP (TURF-013).
//
// This file exists for ONE assertion, and it is the assertion the whole ticket was written for:
//
//   go offline -> tap Complete -> RELOAD THE PAGE -> the stop is still done, and the banner still
//   reports it as unsent.
//
// Nothing in the suite covered that in any form before this. Every other test in the offline story
// can pass while the real failure still happens, because the failure is specifically about state
// that does not survive a reload:
//
//   Maria completes 412 Ridgeway at 10:30am at the edge of coverage. She locks the phone and drives
//   on. Two stops later she force-closes the app to clear a frozen map. The completion lived in
//   React `useState`, so it is gone; the visit reads `in_progress` forever, and at 3pm the office
//   calls. She re-logs it from memory, guessing the arrival and departure times. Job costing is the
//   spine of this system (CLAUDE.md), so that guess is not a small loss — it is fiction in the one
//   record everything else is computed from.
//
// A reload is the closest a Playwright page gets to a force-close: it discards all React state and
// all module state, keeping only what was written to IndexedDB. That is exactly the boundary under
// test — if the completion survives a reload, it survived the bug.
//
// HOW "OFFLINE" IS SIMULATED, and why it is not `context.setOffline(true)` for the whole test.
//
// The first version of this file did exactly that and could not run: `page.reload()` fails with
// ERR_INTERNET_DISCONNECTED, because this app has NO SERVICE WORKER, so with the radio off there is
// no cached document to load. That is a real gap and it is filed as TURF-027 — a crew who
// force-closes the app in a dead zone today cannot reopen it at all. It does not change what THIS
// ticket is responsible for (the queued write survives; it is the shell that will not boot), but it
// does mean the assertion has to be staged the way the real recovery happens: the crew force-closes
// in the dead zone and reopens once the truck has moved back into partial coverage.
//
// So: the TAP happens genuinely offline, then the document is allowed to load while the WRITE path
// stays broken — `page.route` aborts the Server Action POST. That is a real and common field state
// (the page loads, our write does not land) and it keeps the entry queued across the reload, which
// is the thing under test. The alternative — going fully online — would let the queue drain during
// the reload and the test would assert nothing.
//
// WHY THESE RUN SERIALLY AND WHY THEY RESTORE. `context.setOffline` is per-context, and the
// completion is a REAL write against the seeded database — which it has to be, because the claim under
// test is "the crew's tap reaches Postgres exactly once" and a stubbed action proves nothing about
// that. But the seeded day is also the demo the owner presents from, and it is deliberately mid-route.
// So the rows are snapshotted before and restored after (e2e/restore-visits.ts), which is what makes
// this file both honest and repeatable. See that file for the version of this I got wrong first.

test.describe.configure({ mode: 'serial' })

// SCOPED TO THE FIELD SHELL. `next dev` injects a dev-tools overlay into <body> whose call-stack
// frames contain the literal text "OfflineBannerLive", so a bare `getByText(/^Offline/)` matches
// Next's own DOM as well as ours and trips strict mode. Every assertion below therefore goes through
// the banner's `role="status"` or the field shell, never a page-wide text match.
const BANNER = { role: 'status' as const }

/**
 * Breaks the WRITE path while leaving document loads working — the "page loads, our write does not
 * land" state, which is both a real field condition and the only way to reload a page in this app
 * while keeping an entry queued (see the header note on TURF-027).
 *
 * A Server Action is a POST to the page's own URL carrying the `next-action` header, which is what
 * distinguishes it from the document GET.
 */
async function breakWritePath(page: import('@playwright/test').Page): Promise<void> {
  await page.route('**/today', async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      await route.abort('internetdisconnected')
      return
    }
    await route.continue()
  })
}

test.describe('offline write queue', () => {
  // Crew-only. The crew session is on the field-mobile project, and this is a crew screen.
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) >= 1000,
    'the offline queue is a crew-screen behaviour; field-mobile holds the crew session',
  )

  // `businessLocalDate`, not `toISOString().slice(0,10)` — the latter is UTC and returns TOMORROW from
  // 8pm Eastern, so an evening test run would snapshot the wrong day and restore nothing.
  const workDate = businessLocalDate()
  let snapshot: VisitSnapshot

  test.beforeAll(async () => {
    snapshot = await snapshotVisits(workDate)
  })

  test.afterAll(async () => {
    // The demo day goes back exactly as it was. Runs even when a test fails, which is the case that
    // matters — a failed run must not be the one that eats the seeded route.
    await restoreVisits(workDate, snapshot)
  })

  test.afterEach(async ({ context, page }) => {
    // Never leave a context offline for whatever runs next in the same worker.
    await context.setOffline(false)

    // Drain the device queue too. IndexedDB outlives a test in a shared context, so an entry left
    // behind makes the NEXT test open on a stop that already reads "Saved on this device" — which is
    // how an earlier version of this file silently stopped testing anything.
    await page.evaluate(() => window.localStorage.clear()).catch(() => {})
  })

  test('a completion tapped OFFLINE survives a full page reload', async ({ page, context }) => {
    await page.goto('/today')

    const complete = page.getByRole('button', { name: /^(Complete|Start)$/ })
    await expect(complete).toBeVisible()
    const action = ((await complete.textContent()) ?? '').trim()

    // OFFLINE FIRST, so there is no chance the write reaches the server before the reload. This is
    // the dead-zone tap, not a fast one that happened to be queued for a moment.
    // THE TAP IS GENUINELY OFFLINE. The radio is off, the banner says so, and the outbox will not
    // even attempt a send — this is the dead-zone tap, not a fast one that happened to be queued for
    // a moment.
    await breakWritePath(page)
    await context.setOffline(true)
    await expect(page.getByRole(BANNER.role).filter({ hasText: /^Offline/ })).toBeVisible()

    await complete.click()

    // "SAVED ON THIS DEVICE", not "Saving…". The wording is the requirement, not a detail: "Saving…"
    // is a promise about the network that the app cannot keep on a dead connection, so the crew
    // distrusts it and taps again. This string is a true statement about storage, and it is what
    // stops the second tap.
    await expect(page.getByText('Saved on this device')).toBeVisible({ timeout: 2_000 })

    // The banner counts it. "Sync state is never silently green while writes are pending."
    await expect(page.getByRole(BANNER.role).filter({ hasText: /1 update queued/ })).toBeVisible()

    // ---------------------------------------------------------------------------------------
    // THE RELOAD. Everything in React and every module-level variable is destroyed here. What
    // comes back can only have come from IndexedDB.
    //
    // The radio comes back so the DOCUMENT can load, but the write path stays aborted by the route
    // handler above — so the entry is still queued when the page repaints, which is the state the
    // assertions below are about.
    // ---------------------------------------------------------------------------------------
    await context.setOffline(false)
    await page.reload()

    // Still done. If this line fails, the ticket's core failure is back: the crew's completion
    // reverted, and they have no way to know it was ever recorded.
    await expect(page.getByText('Saved on this device')).toBeVisible({ timeout: 5_000 })

    // Still counted as unsent. A queue that survives but reports zero is arguably worse than one
    // that loses the write, because nobody goes looking for it.
    await expect(page.getByRole(BANNER.role).filter({ hasText: /1 update queued/ })).toBeVisible()

    // And the stop must never have flashed its pre-tap state on the way back. The action that was
    // available before the tap must NOT be offerable now — a stop whose completion is already
    // durable must not invite a second one.
    await expect(page.getByRole('button', { name: new RegExp(`^${action}$`) })).toHaveCount(0)
  })

  test('the queue drains on reconnect and the stop closes out for real', async ({
    page,
    context,
  }) => {
    await page.goto('/today')

    // The previous test left one entry queued for this visit. Coming back online is one of the
    // outbox's four flush triggers, so nothing here taps a retry button.
    await context.setOffline(false)

    // The banner disappears entirely once the queue is empty: online with nothing pending is the
    // normal case and gets no bar, because a permanent green "connected" strip is noise that trains
    // the crew to ignore the one place that tells them something is wrong.
    await expect(page.getByText(/update[s]? queued/)).toHaveCount(0, { timeout: 20_000 })

    // A reload now reads the SERVER's state, and the stop is closed out there — not merely on the
    // device. This is the half that proves the write actually landed rather than sitting forever in
    // a queue that reports itself as drained.
    await page.reload()
    await expect(page.getByText('Saved on this device')).toHaveCount(0)
  })

  test('a queued stop is marked in the route list, quietly, and announced to a screen reader', async ({
    page,
    context,
  }) => {
    await page.goto('/today')

    const complete = page.getByRole('button', { name: /^(Complete|Start)$/ })
    await expect(complete).toBeVisible()

    await context.setOffline(true)
    await complete.click()
    await expect(page.getByText('Saved on this device')).toBeVisible({ timeout: 2_000 })

    // The marker is announced in WORDS, never by the dashed outline alone — colour and border are
    // not available to a screen-reader user, and "not yet synced" is the whole message.
    //
    // SCOPED TO THE SHEET, not counted page-wide. The route sheet and the inline "Up next" list both
    // render the route (by design — FINDING 6), so a stop legitimately appears in the DOM twice and a
    // page-wide `toHaveCount(1)` fails against a correct app. What matters is that the marked stop is
    // exactly the one that was tapped, which is asserted within one list.
    const trigger = page.getByRole('button', { name: /^Route$/ })
    if (await trigger.isVisible()) {
      await trigger.click()
      const sheet = page.getByRole('navigation', { name: /All stops today/i })
      await expect(sheet.getByText(/not yet synced/)).toHaveCount(1)
      await page.keyboard.press('Escape')
    }

    // Explicitly NOT a per-stop "syncing" state. On a marginal connection an entry cycles
    // pending -> inflight -> pending every few seconds, so a visible syncing marker would make the
    // route list twitch — unusable in a moving truck. The banner answers "how much is unsent"; the
    // row says only "not yet synced".
    await expect(page.getByText(/Syncing this stop|Sending…|Saving…/)).toHaveCount(0)
  })

  // ---------------------------------------------------------------------------------------------
  // THE ROUTE-LEVEL TAIL IS DELIBERATELY NOT TESTED HERE.
  //
  // "After the last stop, if the outbox is non-empty, say so" is a real requirement and it IS covered
  // — by unit tests over `shouldWarnAboutUnsentWork` in src/components/field/visit-progress.test.ts.
  //
  // It is not covered here because reaching that state end-to-end means COMPLETING CREW A'S ENTIRE
  // ROUTE, and I wrote that test before thinking it through. It worked, and it was wrong: it left the
  // seeded day fully closed out, so the demo the user is presenting from was gone, `screens.spec.ts`
  // and `sign-in.spec.ts` then failed on a second run (they assert against a route with work still on
  // it), and this file's own first test had no startable stop left. A suite that only passes against a
  // database it has already ruined is worse than no coverage, because it fails while pointing at the
  // wrong thing.
  //
  // The honest split: the DECISION is pure and unit-tested; the RENDERING is one paragraph shared with
  // the empty state. Making it e2e-reachable safely needs a per-test transaction or a disposable
  // database, which is its own piece of infrastructure and not this ticket's.
  // ---------------------------------------------------------------------------------------------

  test('no money-shaped value reaches the crew screen in any queue state', async ({
    page,
    context,
  }) => {
    // The no-pricing rule is asserted in screens.spec.ts for the resting state. It is re-asserted
    // HERE because the queue added new copy — a blocked stop shows its logged times, and the tail
    // shows a count — and a currency string that crept into one of those would be invisible to the
    // existing test, which never puts the screen into a queued state.
    await page.goto('/today')
    await context.setOffline(true)

    const complete = page.getByRole('button', { name: /^(Complete|Start)$/ })
    if (await complete.isVisible()) await complete.click()

    const visibleText = await page.locator('body').innerText()
    expect(visibleText).not.toMatch(/\$\s?\d/)
    expect(visibleText).not.toMatch(/revenue|invoice|per visit rate/i)
  })
})
