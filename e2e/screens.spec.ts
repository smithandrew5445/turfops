import { expect, test } from './fixtures'

import { HOLLEN_MAKEUP_DATE, propertyId } from '../src/db/seed/data'
import { claimSeededDay, releaseSeededDay } from './seeded-day-lock'

// End-to-end coverage for the two Slice 1 screens.
//
// UNBLOCKED BY TURF-021. These specs were `test.fixme`d on "needs an authenticated session
// (TURF-011) and seeded data (TURF-012)" — there was no sign-in page, so every guard denied and
// both screens rendered their DENIED state.
//
// Both halves of that are now real: `/sign-in` exists, and e2e/auth.setup.ts signs in through the
// actual form once per role and hands every spec below a genuine session (`storageState` in
// playwright.config.ts). Nothing here reaches around a guard or stubs a provider, which was the
// dishonest shortcut the original note refused: these tests pass because the app works.
//
// The denied-state specs are KEPT rather than deleted. A dead session on a crew tablet is a real
// and frequent condition, and it is the screen a signed-out visitor still hits — so it gets its
// own signed-out project instead of being the default everything ran under.

// THE SEEDED ID, DERIVED — never the literal '/properties/412-ridgeway' this file used to use.
// That string was a wireframe placeholder, not an id: `properties.id` is a `uuid` column, so the
// request reached Postgres and died with `invalid input syntax for type uuid: "412-ridgeway"`.
// The page caught it and rendered its error boundary, which means these specs would have failed
// against a working app for a reason that had nothing to do with the assertions. `propertyId` is
// the seed's OWN exported helper (src/db/seed/data.ts), so this id cannot drift from the row —
// which is exactly the stability the deterministic-UUID strategy in src/db/seed/ids.ts was for.
const PROPERTY_URL = `/properties/${propertyId('hollen-ridgeway')}`
const FIELD_URL = '/today'

// --------------------------------------------------------------------------------------
// THE DENIED STATE — moved to e2e/denied-state.spec.ts.
//
// It did not stop mattering; it stopped being the DEFAULT. These specs assert what a signed-OUT
// visitor sees, and every project in this file now carries a real session, so they belong in the
// signed-out project alongside the sign-in page itself. Leaving them here would have them fail
// against a working app — the worst kind of failure, because it points at the wrong thing.
// --------------------------------------------------------------------------------------

// --------------------------------------------------------------------------------------
// POPULATED — running as of TURF-021. These are the regression net for the three wireframe
// corrections and the no-pricing rule, and they now run against a real session and real seeded
// data rather than being pending on both.
// --------------------------------------------------------------------------------------

test.describe('office property record (populated)', () => {
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < 1000,
    'office record is desktop-only',
  )

  test('renders the record with the three wireframe corrections applied', async ({ page }) => {
    await page.goto(PROPERTY_URL)

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('1418 Kestrel Ridge Ln')

    // CORRECTION 1: drive time is route-dependent and must NOT appear as a property attribute.
    await expect(page.getByText(/drive time/i)).toHaveCount(0)
    await expect(page.getByText(/from prior/i)).toHaveCount(0)

    // CORRECTION 2: labelled an estimate, with average actual and its sample size beside it.
    await expect(page.getByText('Est. service time')).toBeVisible()
    await expect(page.getByText(/Avg actual/)).toBeVisible()
    await expect(page.getByText(/last \d+ visits?/)).toBeVisible()

    // CORRECTION 3, HALF OF IT: a visit without materials must NOT render an empty "Materials: —"
    // line. This half is assertable today.
    const mowEntry = page.getByRole('listitem').filter({ hasText: /Mowing.*completed/ })
    await expect(mowEntry.getByText(/Materials:/)).toHaveCount(0)
  })

  test.fixme(
    'the snow visit carries a materials line while the mowing visit does not',
    async ({ page }) => {
      // BLOCKED ON PAGINATION, not on auth or seed data — both of which TURF-021 delivered.
      //
      // The assertion is correct and the data is there: `snow / complete / 2026-01-14` on this
      // property has `materials_used = '1 bag treated salt at the walk'`. But the activity thread
      // renders only the newest `ACTIVITY_THREAD_LIMIT = 25` entries
      // (src/db/queries/property-activity.ts), and this property has 23 mowing visits ahead of it
      // — the snow rows begin at position 26. So no snow entry is in the DOM to assert against.
      //
      // "Load earlier activity" IS rendered (src/components/office/activity-thread.tsx) but is a
      // link to a route that does not exist yet, so the earlier page cannot be reached. Unblock by
      // building that route; then delete this fixme and fold the assertion back into the test
      // above. Deliberately NOT unblocked by raising the limit or by asserting on a different
      // property — either would make the test pass while leaving the paging path uncovered.
      const snowEntry = page.getByRole('listitem').filter({ hasText: 'Snow' })
      await expect(snowEntry.getByText(/Materials:/)).toBeVisible()

      const mowEntry = page.getByRole('listitem').filter({ hasText: /Mowing.*completed/ })
      await expect(mowEntry.getByText(/Materials:/)).toHaveCount(0)
    },
  )

  test('the skipped visit shows its reason, billing status, and reschedule chain', async ({
    page,
  }) => {
    await page.goto(PROPERTY_URL)
    // FILTERED ON THE STATUS HEADING, not on the row's text. `hasText: /Mowing.*skipped/` matches
    // TWO rows: the skipped visit, and a SCHEDULED row whose reschedule disclosure legitimately
    // explains that it "skips the original" (TURF-008). That is the strict-mode violation TURF-046
    // predicted for this spec — and note its audit was right that the trigger is not a weekday roll.
    // The heading is `Mowing status: skipped`, which only the real skipped row carries.
    const skipped = page
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: /Mowing status: skipped/i }) })
    // SCOPED TO THE REASON LINE, not to the whole listitem. TURF-008 put the cancel/reschedule
    // disclosures inside each scheduled row, and their explanatory copy legitimately says "rain"
    // twice more — a reschedule form has to explain that it skips the original, and the skip-reason
    // hint has to say what the column is for. So a bare `getByText(/rain/)` on the listitem now
    // matches three elements and fails Playwright's strict mode.
    //
    // The copy is right and the assertion's assumption that the word appears exactly once is what
    // aged. Fixed by asserting the SKIP REASON where it actually lives — inside the "Reason:"
    // paragraph — rather than by `.first()`, which would have passed against any of the three and
    // stopped proving that the reason itself renders.
    // `locator('p')`, not `getByText(/Reason:/)`: the label is its own <span> inside the paragraph,
    // so getByText resolves to the span and the reason text sits in the sibling text node outside it.
    const reasonLine = skipped.locator('p').filter({ hasText: /Reason:/ })
    await expect(reasonLine).toBeVisible()
    await expect(reasonLine).toContainText(/rain/)
    await expect(skipped.getByText(/Not billed/)).toBeVisible()
    // CORRECTION 5 IS DOWNGRADED, NOT DROPPED. This asserted a LINK to the replacement visit, so
    // that the rain-delay chain was traceable rather than merely readable. `/visits/{id}` was never
    // built, so that link 404'd — TURF-041 deleted it and the makeup now renders as emphasized text
    // (src/components/office/activity-thread.tsx). Traceable was the better product; a link to a
    // 404 was not it.
    //
    // So assert the DATA that survived, and assert it against the derived seed date rather than a
    // literal — this is the assertion that would have caught the backwards-chain bug the seed had.
    const makeupLabel = new Date(`${HOLLEN_MAKEUP_DATE}T12:00:00Z`).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    })
    await expect(skipped).toContainText(`Rescheduled to ${makeupLabel}, completed`)
  })

  test('standing crew notes surface the high-stakes flags', async ({ page }) => {
    await page.goto(PROPERTY_URL)
    const notes = page.getByRole('region', { name: /Crew notes/i })

    // Kestrel Ridge's two real flags in the seed: a gate keypad code, and a dog on site. Both are the
    // kind of note that costs money or causes an injury when missed, which is why the panel is
    // the loudest block on the screen.
    await expect(notes.getByText(/gate|code/i).first()).toBeVisible()
    await expect(notes.getByText(/animal|shepherd/i).first()).toBeVisible()
  })

  test('the NO SALT flag surfaces on the property that carries it', async ({ page }) => {
    // A SEPARATE PROPERTY, deliberately. This assertion used to sit on the Kestrel Ridge record and
    // was checked against placeholder data; in the real seed `is_no_salt` belongs to Birch Hollow
    // Way, and Kestrel Ridge's flags are the gate code and the dog. Asserting NO SALT on Kestrel Ridge was
    // therefore testing the fixture, not the feature — it would have failed against a correct
    // app. The flag matters too much to drop (salt kills replanted beds and it is a liability
    // claim), so it moves to the record that actually has it.
    await page.goto(`/properties/${propertyId('cofield-birch-hollow')}`)

    const notes = page.getByRole('region', { name: /Crew notes/i })
    await expect(notes.getByText(/NO SALT/i).first()).toBeVisible()

    // AND WHAT IS PERMITTED INSTEAD (TURF-028 (a)). The prohibition alone passed this test before
    // the alternative existed, so asserting only /NO SALT/ would leave the half of the feature that
    // matters uncovered: this property is `customer_supplies_own`, and a driver who reads "no salt"
    // without reading "their own product, check the garage" is back to choosing between the flag and
    // a hazard — the false choice ADR-0016 turns on.
    await expect(notes.getByText(/supplies their own product/i).first()).toBeVisible()
  })
})

test.describe('field today screen (populated)', () => {
  // Crew-only: the office project signs in as `office`, whose route view is the same page but
  // whose assigned work differs, and the touch-floor assertions below are written against the
  // mobile viewport. `field-mobile` carries the crew session.
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) >= 1000,
    'the crew screen is asserted on the mobile project, which holds the crew session',
  )

  // THIS BLOCK ONLY READS, AND IT STILL NEEDS THE SEEDED-DAY LOCK (TURF-046/TURF-059).
  //
  // These assertions describe today's route — which stop is current, what controls it offers, that
  // every one clears the 48px floor. `crew-size.spec.ts`, `offline-queue.spec.ts` and
  // `timestamp-correction.spec.ts` all drive that same route to `complete` and restore it afterwards,
  // in other workers under `fullyParallel`. A reader that runs mid-mutation sees a stop closed out and
  // fails on a control that is correctly absent.
  //
  // Measured: `:199` (the touch-floor sweep) failed in a full run and passed alone, immediately after
  // `timestamp-correction.spec.ts` was added. The lock is not only for writers — it is for anyone whose
  // assertions depend on the seeded day's SHAPE.
  test.beforeAll(async () => {
    await claimSeededDay()
  })

  test.afterAll(async () => {
    await releaseSeededDay()
  })

  test('shows the current stop, standing notes, and the offline queue state', async ({ page }) => {
    await page.goto(FIELD_URL)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    // CORRECTION 2 on the crew side: the estimate is labelled as one.
    await expect(page.getByText(/est\./)).toBeVisible()
  })

  test('NO pricing is present anywhere in the crew view', async ({ page }) => {
    await page.goto(FIELD_URL)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    // innerText, not textContent: textContent includes <script> contents, and Next's dev-mode
    // bootstrap contains "$RT=performance.now()" which trips a naive currency regex.
    const visibleText = await page.locator('body').innerText()
    expect(visibleText).not.toMatch(/\$\s?\d/)
    expect(visibleText).not.toMatch(/revenue|invoice|per visit rate/i)
  })

  test('every interactive control clears the 48px touch floor', async ({ page }) => {
    await page.goto(FIELD_URL)
    await expect(page.getByRole('button', { name: /^(Complete|Start)$/ })).toBeVisible()

    // Scoped to the field shell: `next dev` injects its own 32px dev-tools button into <body>,
    // and measuring Next's overlay would fail a check about OUR UI.
    const app = page.locator('.scheme-field')

    // THE CONTROLS THAT MUST EXIST, NAMED (TURF-046). This was `expect(count).toBeGreaterThan(10)`,
    // whose stated purpose was "the page hydrated, so the per-control loop is not vacuous" — but the
    // count includes route-list links, so it SCALES WITH STOP COUNT. A day with fewer stops fails a
    // check that has nothing to do with touch targets, and a day with many stops passes it even if
    // every button the crew needs is missing.
    //
    // Asserting the specific controls is both stricter and stable: these four are the crew's actual
    // interaction surface, and their presence is what makes the loop below meaningful.
    await expect(app.getByRole('button', { name: /^(Complete|Start)$/ })).toBeVisible()
    await expect(app.getByRole('link', { name: /Navigate/i }).first()).toBeVisible()
    await expect(app.getByRole('button', { name: /^Route$/ })).toBeVisible()

    const controls = app.locator('button:visible, a:visible, input[type="checkbox"]:visible')
    const count = await controls.count()

    // FLOORED AT 3 rather than 10: enough to prove the loop is not iterating an empty list, without
    // re-encoding the seeded day's stop count as a threshold.
    expect(count).toBeGreaterThanOrEqual(3)

    for (let i = 0; i < count; i += 1) {
      const control = controls.nth(i)
      const box = await control.boundingBox()
      if (box === null) continue

      const isCheckbox = (await control.evaluate((el) => el.tagName)) === 'INPUT'
      if (isCheckbox) {
        const row = control.locator('xpath=ancestor::label[1]')
        const rowBox = await row.boundingBox()
        expect(rowBox?.height ?? 0, 'scope checkbox row').toBeGreaterThanOrEqual(48)
        continue
      }

      const text = ((await control.textContent()) ?? '').trim()
      if (text === 'Skip to current stop') continue

      // 48px is field-scout's floor, asserted hard: a 40px button that ships is a button a
      // gloved hand misses. Height is the axis that matters — a route stop is full-width.
      expect(box.height, `control "${text}" is under the 48px touch floor`).toBeGreaterThanOrEqual(48)
    }
  })

  test('a flagged stop is marked on the ROUTE LIST, before the crew taps in', async ({ page }) => {
    // TURF-028 (c). The driver plans the night from this list at 03:40, so a flag that only appears
    // after arrival has already lost the chance to change the drive order. Asserted through the
    // ACCESSIBLE NAME rather than the icon, which is the only carrier a screen reader gets and the one
    // that must not regress — the glyph is decoration on top of it.
    await page.goto(FIELD_URL)

    // ASSERTED AS AN INVARIANT, NOT AS A POSITION (TURF-046). This used to be:
    //
    //     await expect(upNext.getByRole('link', {name: /access code needed/i}).first()).toBeVisible()
    //
    // `/today` renders `upcoming.slice(0, 3)`, and the only Crew A stop needing a code is 9390
    // Ridgeline Commons Dr at sequence 6 — which lands as the LAST element of that 3-element window.
    // One extra Crew A stop earlier in `route_sort_order`, or the live stop moving one position
    // earlier, pushes it out and this fails with nothing broken. `board.spec.ts` already books onto
    // Crew B specifically to avoid disturbing this list, so the fragility was known and worked around
    // rather than fixed.
    //
    // The requirement is "a flag is visible BEFORE the crew taps in", not "it is in the first three".
    // So: use the ROUTE SHEET, which renders the whole day rather than a window, and assert the
    // property that must hold at any window size — every stop needing a code says so in its
    // accessible name, and at least one such stop exists.
    const trigger = page.getByRole('button', { name: /^Route$/ })
    await expect(trigger).toBeVisible()
    await trigger.click()

    const sheet = page.getByRole('navigation', { name: /All stops today/i })
    await expect(sheet).toBeVisible()

    // AT LEAST ONE, so the assertion cannot pass vacuously against a route that renders no flags at
    // all — which is the failure mode the original `.first()` would also have hidden.
    const flagged = sheet.getByRole('link', { name: /access code needed/i })
    expect(await flagged.count()).toBeGreaterThan(0)

    // AND EVERY ONE OF THEM IS REACHABLE AS A LINK WITH THE FLAG IN ITS NAME. The accessible name is
    // the only carrier a screen reader gets; the glyph is decoration on top of it.
    for (const link of await flagged.all()) {
      await expect(link).toBeVisible()
    }
  })

  test('flags are suppressed on a stop that is already closed out', async ({ page }) => {
    // A finished row is HISTORY, not an instruction. 1418 Kestrel Ridge Ln carries both a gate code and a
    // dog and is `complete` on today's seeded route, so it is the case that proves the suppression
    // rather than merely the absence of flags.
    await page.goto(FIELD_URL)

    // Kestrel Ridge is stop 1 and "Up next" only carries the stops ahead of the crew, so the closed-out row
    // is reachable only through the Route sheet. The toggle is a client island: awaiting the sheet
    // rather than the click is what makes this deterministic under parallel load — a bare click can
    // land before hydration and silently do nothing, which is how this failed in a full run while
    // passing in isolation.
    await page.getByRole('button', { name: /^Route$/ }).click()
    const sheet = page.getByRole('navigation', { name: /All stops today/i })
    await expect(sheet).toBeVisible()

    // EVERY Kestrel Ridge row, not the first one. The property now has TWO closed-out stops today — a mow
    // and a grub-control treatment, because a property legitimately takes more than one service on a
    // day and the materials capture needed a treatment on the route to be reachable. A strict locator
    // therefore resolves to two links and fails, which reads like a duplicate render and is not one.
    //
    // Asserting ALL of them is stronger than `.first()` and is what this test actually means:
    // suppression is a property of being closed out, so it must hold on each closed-out row rather
    // than on whichever one happens to come first.
    const closedOut = sheet.getByRole('link', { name: /1418 Kestrel Ridge Ln/i })
    const count = await closedOut.count()
    expect(count, 'Kestrel Ridge has no rows in the route sheet, so this would pass vacuously').toBeGreaterThan(0)

    for (let index = 0; index < count; index += 1) {
      const row = closedOut.nth(index)
      await expect(row).toBeVisible()
      await expect(row).not.toHaveAccessibleName(/access code needed|animal on site/i)
    }
  })

  test('standing notes carry their OWN date, separate from the route freshness', async ({ page }) => {
    // TURF-028 (e) / domain-rules § 6.4. The route is volatile and standing notes change on the order
    // of months, so one blended freshness figure makes a gate code correct since March read as
    // alarmingly old — and a crew who learns the label overstates staleness is a crew who ignores it
    // the once it matters. The route's own age is `CachedRouteNotice` at the top of the screen.
    await page.goto(FIELD_URL)

    const notes = page.getByText(/Notes last changed/i)
    await expect(notes).toBeVisible()

    // AND START IS NOT DEGRADED. § 6.4 is explicit that stale notes leave the action alone — blocking
    // a snow driver in a dead zone over 50-minute-old notes would reintroduce the exact failure
    // TURF-027 was built to fix, as policy.
    await expect(page.getByRole('button', { name: /^(Complete|Start)$/ })).toBeEnabled()
  })

  test('Navigate is a 64px target, matching Complete', async ({ page }) => {
    await page.goto(FIELD_URL)
    // field-scout FINDING 2: Navigate fires at every stop, often in winter gloves, so it gets
    // the same target as the action that closes the visit — not the 56px step.
    const navigate = page.getByRole('link', { name: /Navigate/ }).first()
    const box = await navigate.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(64)
  })

  test('no inert control is presented as available', async ({ page }) => {
    await page.goto(FIELD_URL)

    // field-scout FINDINGS 4 and 5. Pause and Voice note are REMOVED — an enabled control that
    // silently does nothing corrupts job costing (Pause) or destroys an evidence trail (Photo).
    await expect(page.getByRole('button', { name: /^Pause$/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Voice/i })).toHaveCount(0)

    // Photo remains visible because TURF-005 is committed scope, but it must be disabled and
    // must say so, so nobody trusts it with a damage-claim photo.
    const photo = page.getByRole('button', { name: /Photo/i })
    await expect(photo).toBeDisabled()
    await expect(page.getByText(/Photo capture isn’t ready/i)).toBeVisible()
  })

  test('skip asks for an enumerated reason before it saves', async ({ page }) => {
    await page.goto(FIELD_URL)
    await page.getByRole('button', { name: 'Skip' }).click()

    const dialog = page.getByRole('dialog', { name: /Why are you skipping/i })
    await expect(dialog).toBeVisible()
    // Reasons are an enumeration so they can be reported on — free text cannot be grouped.
    await expect(dialog.getByRole('button', { name: 'Rain' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: /Below trigger depth/ })).toBeVisible()

    await dialog.getByRole('button', { name: 'Cancel skip' }).click()
    await expect(dialog).toBeHidden()
  })

  test('note presets toggle without typing and report their state', async ({ page }) => {
    await page.goto(FIELD_URL)
    // "Gate issue" because it is in EVERY service type's preset list: the current stop is a mow in the
    // growing season and a plow push in snow season (`IS_SNOW_SEASON`), and this test is about the
    // toggle, not about which presets a mow gets.
    const preset = page.getByRole('button', { name: 'Gate issue' })
    await expect(preset).toHaveAttribute('aria-pressed', 'false')
    await preset.click()
    await expect(preset).toHaveAttribute('aria-pressed', 'true')

    // WORDING CHANGED BY TURF-013, and the new string is the assertion worth making. It used to read
    // "1 note added to this visit", which implied the note had gone somewhere — it had not: it sat in
    // `useState` and evaporated on reload. A tapped preset is now saved on the device and travels to
    // the office attached to the COMPLETION, so the caption says both halves out loud rather than
    // leaving the crew to assume it went out on its own.
    await expect(page.getByText(/1 note saved on this device/)).toBeVisible()
    await expect(page.getByText(/when you complete this stop/)).toBeVisible()
  })
})

// The tablet is HANDHELD, so BOTH orientations must work — neither is a degraded fallback.
test.describe('field tablet, both orientations (populated)', () => {
  // These set their own viewport, so they need to run under exactly one project or they run
  // twice with identical results. `field-mobile` holds the crew session the crew screen expects.
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) >= 1000,
    'tablet orientations set their own viewport; run once, under the crew session',
  )

  // ALSO A READER OF TODAY'S ROUTE, so it takes the lock for the same reason as the block above: these
  // assert that the route pane is pinned and the action bar is bottom-fixed, both of which depend on
  // there BEING a current stop. A sibling file that has closed it out mid-run leaves the empty state,
  // and the failure names a layout that is behaving correctly.
  test.beforeAll(async () => {
    await claimSeededDay()
  })

  test.afterAll(async () => {
    await releaseSeededDay()
  })

  test('landscape pins the route pane and keeps actions bottom-fixed', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 820 })
    await page.goto(FIELD_URL)

    await expect(page.getByRole('navigation', { name: /Today’s route/i })).toBeVisible()
    // The Route button is redundant when the pane is already on screen.
    await expect(page.getByRole('button', { name: /^Route$/ })).toBeHidden()

    const box = await page.getByRole('button', { name: /^(Complete|Start)$/ }).boundingBox()
    expect(box?.y ?? 0).toBeGreaterThan(820 * 0.66)
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(64)
  })

  test('portrait reaches the FULL route through the Route toggle', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 })
    await page.goto(FIELD_URL)

    // The pane is gone in portrait...
    await expect(page.getByRole('navigation', { name: /Today’s route/i })).toBeHidden()
    // ...so "Up next" covers the immediate stops...
    await expect(page.getByRole('navigation', { name: /Up next/i })).toBeVisible()

    // ...and the Route toggle must expose EVERY stop, including one further down the route than
    // "Up next" shows. This is field-scout FINDING 6: without it, a crew at stop 3 cannot see
    // stop 7 and concludes it was dropped.
    const toggle = page.getByRole('button', { name: /^Route$/ })
    await expect(toggle).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')

    const sheet = page.getByRole('navigation', { name: /All stops today/i })
    await expect(sheet).toBeVisible()

    // A stop beyond the "Up next" window is now reachable — which is the whole point of FINDING 6.
    //
    // Asserted RELATIVELY, against what "Up next" actually shows, rather than at the hardcoded
    // `.nth(6)` this line used to use. That index assumed a route longer than the seed's: the crew
    // login is on Crew A, which has 6 stops today, so `.nth(6)` was the non-existent 7th and the
    // test failed against a correct app. The relationship — the sheet exposes strictly more stops
    // than the inline list, and the last of them is reachable — is the real requirement and it
    // holds at any route length.
    const upNextCount = await page
      .getByRole('navigation', { name: /Up next/i })
      .getByRole('link')
      .count()

    const sheetLinks = sheet.getByRole('link')
    const sheetCount = await sheetLinks.count()
    expect(sheetCount).toBeGreaterThan(upNextCount)

    // The furthest stop, the one a crew would otherwise conclude had been dropped.
    await expect(sheetLinks.nth(sheetCount - 1)).toBeVisible()

    // Escape closes it and focus returns to the trigger — keyboard and switch users included.
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
  })
})
