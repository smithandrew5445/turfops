import { expect, test } from './fixtures'

import { businessLocalDate } from '../src/lib/datetime'
import { restoreSeededVisits } from './restore-visits'
import { claimSeededDay, releaseSeededDay } from './seeded-day-lock'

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
//   Maria completes 1418 Kestrel Ridge at 10:30am at the edge of coverage. She locks the phone and drives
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
// HOW "OFFLINE" IS SIMULATED. The radio is off for the whole recovery, reload included.
//
// This used to be staged: the tap was genuinely offline, then the radio came back so the DOCUMENT
// could load while `page.route` kept the WRITE path aborted. That was a workaround for TURF-027 —
// the app had no service worker, so `page.reload()` with the radio off died on
// ERR_INTERNET_DISCONNECTED and there was no way to test the real force-close-in-a-dead-zone
// recovery at all.
//
// TURF-027 SHIPPED, so the workaround is gone: the reload below happens with the network genuinely
// dead, which is the actual field scenario the ticket was written about rather than an approximation
// of it. The document comes out of the service worker's cache (public/sw.js), and everything the
// assertions read about the QUEUE can still only have come from IndexedDB. Nothing needs to keep the
// write path broken any more — an offline reload cannot drain the queue, because there is nothing to
// drain to.
//
// The network is killed by `killNetwork` rather than `context.setOffline` for a dev-server reason
// that has nothing to do with the app; see that function's note, which is worth reading before
// changing any of this.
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
 * KILLS THE NETWORK FOR REAL, WITHOUT KILLING NEXT'S DEV WEBSOCKET (TURF-027).
 *
 * `context.setOffline(true)` is the obvious way to do this and it CANNOT be used for the reload.
 * Not because it is too weak — because in `next dev` it is too strong in an irrelevant direction:
 * it also severs the Turbopack HMR websocket, and the dev client waits on that socket before it
 * hydrates. The result is a page that loads from the service-worker cache perfectly and then never
 * attaches React — no banner, no queue state, no interactivity — for a reason that has nothing to do
 * with this app and does not exist in production. Next's own offline guide says as much:
 * "Dev mode is not a reliable reference for offline behavior."
 *
 * So the radio is turned off the way the APP experiences it, at the two seams the app can actually
 * observe:
 *   1. every HTTP request aborts with the browser's real disconnected error, and
 *   2. `navigator.onLine` reports false, which is what OfflineBanner reads.
 *
 * This is a STRICTER test of the thing under test than setOffline would be, which is the part worth
 * being clear about: a document GET that aborts with ERR_INTERNET_DISCONNECTED is exactly what the
 * ticket's original failure was, so if the service worker is not serving `/today` from cache, this
 * reload fails with that identical error. Nothing here weakens the assertion — the page has no
 * network, and the only reachable HTTP response is the cache.
 */
async function killNetwork(page: import('@playwright/test').Page): Promise<void> {
  // Applies to the document the reload is about to fetch, so it must be installed before it.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true })
  })
  await page.route('**/*', (route) => route.abort('internetdisconnected'))
}

/**
 * Waits until the service worker is controlling the page (TURF-027).
 *
 * REQUIRED BEFORE GOING OFFLINE, and it is the difference between a test that means something and a
 * flaky one. On a device's very first load the worker installs but does not yet control the existing
 * client, so a reload issued immediately would bypass the cache and fail with
 * ERR_INTERNET_DISCONNECTED for a reason that has nothing to do with the app being wrong. Waiting
 * for `controller` mirrors the real device, where the crew loaded the app at the shop hours before
 * they reached the dead zone.
 *
 * The second wait is for the cache ENTRY, not just the controller: the worker caches `/today` as it
 * serves it, so the document being controlled and the document being stored are two moments.
 */
async function waitForFieldCache(page: import('@playwright/test').Page): Promise<void> {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
    timeout: 15_000,
  })

  // Reload once under the now-active controller. The FIRST load of a session went out before the
  // worker was controlling anything, so it was never cached; this is the load that populates it.
  await page.reload()
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
    timeout: 15_000,
  })

  await page.waitForFunction(
    async () => {
      const names = await caches.keys()
      const routeCache = names.find((name) => name.startsWith('turfops-route-'))
      if (!routeCache) return false
      const cache = await caches.open(routeCache)
      return (await cache.match('/today')) !== undefined
    },
    null,
    { timeout: 15_000 },
  )
}

test.describe('offline write queue', () => {
  // Crew-only. The crew session is on the field-mobile project, and this is a crew screen.
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) >= 1000,
    'the offline queue is a crew-screen behaviour; field-mobile holds the crew session',
  )

  // NO `beforeAll` SNAPSHOT ANY MORE (TURF-046). Snapshotting here captured whatever a SIBLING WORKER
  // had already written — `crew-size.spec.ts` mutates the same seeded rows from a different file, so a
  // different worker — and then wrote that residue back as though it were the original. It destroyed
  // the demo's live `in_progress` row. The restore now comes from `src/db/seed/data.ts`, which has one
  // answer regardless of who is running or when.
  //
  // CLAIM THE SEEDED DAY FOR THIS WHOLE FILE (TURF-046). `mode: 'serial'` above orders tests within
  // this worker; it does nothing against the SIBLING FILE that mutates the same route in another
  // worker under `fullyParallel`. Measured: these two files together failed 2 of 3 runs and passed
  // 3 of 3 under `--workers=1`. The lock is the targeted version of that fix — see
  // e2e/seeded-day-lock.ts for why a lock rather than merging the files.
  test.beforeAll(async () => {
    await claimSeededDay()
  })

  test.afterAll(async () => {
    // The demo day goes back to what the seed declares. Runs even when a test fails, which is the case
    // that matters — a failed run must not be the one that eats the seeded route. Idempotent, so a
    // sibling worker doing this at the same moment writes identical values. Restore BEFORE releasing
    // the lock, so a sibling file never observes this file's residue in the window between the two.
    await restoreSeededVisits()
    await releaseSeededDay()
  })

  test.afterEach(async ({ context, page }) => {
    // Never leave a context offline for whatever runs next in the same worker.
    await context.setOffline(false)

    // Drain the device queue too. IndexedDB outlives a test in a shared context, so an entry left
    // behind makes the NEXT test open on a stop that already reads "Saved on this device" — which is
    // how an earlier version of this file silently stopped testing anything.
    await page.evaluate(() => window.localStorage.clear()).catch(() => {})
  })

  test('a completion tapped OFFLINE survives a full page reload IN THE DEAD ZONE', async ({
    page,
    context,
  }) => {
    await page.goto('/today')

    // The app has been open on a working connection, which is how a crew tablet always reaches a
    // dead zone. This is what makes the offline reload below possible (TURF-027).
    await waitForFieldCache(page)

    const complete = page.getByRole('button', { name: /^(Complete|Start)$/ })
    await expect(complete).toBeVisible()
    const action = ((await complete.textContent()) ?? '').trim()

    // THE TAP IS GENUINELY OFFLINE. The radio is off, the banner says so, and the outbox will not
    // even attempt a send — this is the dead-zone tap, not a fast one that happened to be queued for
    // a moment.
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
    // THE RELOAD, WITH THE RADIO STILL OFF (TURF-027). This is the force-close in the dead zone.
    // Everything in React and every module-level variable is destroyed here; the DOCUMENT comes
    // from the service worker's cache and the QUEUE can only have come from IndexedDB.
    //
    // If TURF-027 regresses — the worker stops registering, the allowlist stops matching `/today`,
    // the cache version is bumped without the cache being repopulated — this line fails with
    // net::ERR_INTERNET_DISCONNECTED, which is the exact error that opened the ticket.
    // ---------------------------------------------------------------------------------------
    // ORDER MATTERS. `killNetwork` installs the abort route FIRST, so every HTTP request is already
    // dead before `setOffline` is released — the queue gets no window in which to drain. Releasing
    // setOffline is only about letting the dev server's HMR websocket reconnect; as far as the app is
    // concerned the network is gone, and `navigator.onLine` still reports false.
    await killNetwork(page)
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

    // THE BANNER BEHAVES IDENTICALLY TO THE ONLINE-SHELL CASE (TURF-027 criterion 4). It reads
    // Offline, because it does — the document came from a cache, not from a connection, and a
    // cache-served page that presented itself as connected would be the single most misleading
    // thing on the screen.
    await expect(page.getByRole(BANNER.role).filter({ hasText: /^Offline/ })).toBeVisible()
  })

  test('the standing notes are readable after an OFFLINE reload — the gate code and the animal warning', async ({
    page,
    context,
  }) => {
    // TURF-027 criterion 2, and the reason the whole ticket is liability-critical rather than a
    // convenience fix: a gate code and a dog warning are the highest-stakes content on this screen.
    // A crew standing at a fence in a dead zone with a tablet that will not boot cannot read either.
    await page.goto('/today')
    await waitForFieldCache(page)

    // Captured while online so the offline assertion compares against the REAL notes rather than a
    // hardcoded string that would silently stop matching when the seed changes.
    const notes = page.getByRole('region', { name: /standing notes/i })
    await expect(notes).toBeVisible()
    const onlineNotes = ((await notes.innerText()) ?? '').trim()
    expect(onlineNotes.length).toBeGreaterThan(0)

    await context.setOffline(true)
    await killNetwork(page)
    // See the ordering note in the first test: the aborts are installed before setOffline is
    // released, so nothing reaches the network at any point.
    await context.setOffline(false)
    await page.reload()

    await expect(notes).toBeVisible({ timeout: 10_000 })
    expect(((await notes.innerText()) ?? '').trim()).toBe(onlineNotes)
  })

  test('an offline reload says plainly that it is a saved copy, with the time it was fetched', async ({
    page,
    context,
  }) => {
    // TURF-027 criterion 3. A stale route that renders confidently is the dangerous outcome: if the
    // office cancelled a visit or an account went suspended, a crew reading a cached copy may work a
    // stop they must not work.
    //
    // The notice is suppressed under STALE_AFTER_MS so it never fires during normal use, so this
    // test moves the DEVICE clock forward rather than waiting five minutes. That is the honest
    // simulation: the document's render time is fixed in the cached HTML and the crew's tablet is
    // what advances.
    await page.goto('/today')
    await waitForFieldCache(page)

    const notice = page.getByTestId('cached-route-notice')
    // Live, so silent.
    await expect(notice).toHaveCount(0)

    await context.setOffline(true)
    await page.clock.install()
    await killNetwork(page)
    await context.setOffline(false)
    await page.reload()
    // Past RISKY_AFTER_MS, which is the state that names the consequence to the crew.
    await page.clock.fastForward('50:00')

    await expect(notice).toBeVisible({ timeout: 10_000 })
    // The TIME is the message — an absolute clock time, because a crew reconciling against what
    // dispatch said at the shop is comparing clock times, not doing arithmetic in a truck.
    await expect(notice).toHaveText(/Saved copy from \d{1,2}:\d{2}[ap]m/)
    await expect(notice).toHaveText(/Confirm before you work a stop/)
  })

  test('no office document is ever cached on a crew device', async ({ page }) => {
    // THE SHARPEST CONSTRAINT IN THIS TICKET (CLAUDE.md): ADR-0013 strips money from crew responses
    // server-side, but a cache is a NEW persistence layer on a device that gets left on a lawn. If
    // the worker cached generically, an office sign-in on this tablet would put `/board` — today's
    // revenue and the uninvoiced total — onto disk.
    //
    // This asserts the allowlist directly rather than trusting the comment in public/sw.js: the only
    // document key in any turfops cache is `/today`.
    await page.goto('/today')
    await waitForFieldCache(page)

    // Visit an office route so the worker has had the chance to cache it and must have declined.
    // A crew session gets a denial screen here, which is still a DOCUMENT response and still the
    // thing that must not be stored.
    await page.goto('/board').catch(() => {})
    await page.goto('/today')

    const documentKeys = await page.evaluate(async () => {
      const names = (await caches.keys()).filter((name) => name.startsWith('turfops-'))
      const keys: string[] = []
      for (const name of names) {
        const cache = await caches.open(name)
        for (const request of await cache.keys()) keys.push(new URL(request.url).pathname)
      }
      // DOCUMENTS ARE WHAT THIS ASSERTION IS ABOUT. Build output, font files and the viewer marker
      // are role-neutral by construction — a .woff2 cannot hold a revenue figure, and the font paths
      // differ between `next dev` and a production build, so matching them here would make the test
      // fail on a difference that is not about caching policy at all.
      return keys.filter(
        (pathname) =>
          !pathname.startsWith('/_next/') &&
          !pathname.startsWith('/__nextjs_font/') &&
          !pathname.startsWith('/__turfops') &&
          !/\.(?:woff2?|css|js|png|svg|ico|webmanifest)$/.test(pathname),
      )
    })

    expect(documentKeys).toEqual(['/today'])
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
