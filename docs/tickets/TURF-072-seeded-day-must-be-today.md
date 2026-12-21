# TURF-072: a stale seed fails the e2e suite in a way that looks like a code regression

Slice: tooling / test infrastructure
Status: done — 2026-12-21. Filed 2026-08-31 after it cost a wrong diagnosis.
Size: XS. One test, or one line in an existing spec.

## What happened

`crew-size.spec.ts` failed in a full suite run and passed in isolation. The classic signature of a
shared-database race, which is what I first suspected — `e2e/seeded-day-lock.ts` exists precisely
because that race is real here, so the wrong explanation was also the plausible one.

The actual cause: the seed derives "today" **at seed time**. The calendar had rolled from Aug 29 to
Aug 31 while the seeded route stayed on Aug 29, so `/today` legitimately rendered an empty route and
every crew-facing spec asserted against nothing. `npm run db:seed` fixed it with no code change.

## Why it deserves a check rather than a note

This is the fifth variant of the same family already recorded in the handoff: a feature that is
correct, tested, and invisible because the data it needs is not on the day being looked at. The
existing guards each pin one instance —`materials.spec.ts` asserts the seeded day carries a
materials-consuming stop, `stale-anchor-purge.test.ts` catches drifting anchors — but none asserts the
premise they all rest on.

A stale seed also fails *many* specs at once with unrelated-looking messages, which is exactly the
condition under which a real regression gets misattributed to the environment, or an environment
problem gets misattributed to the work in flight. Both happened in one session.

## The fix

One assertion, run early enough to short-circuit the confusion:

```ts
test('the seeded route is TODAY, not the day the seed was last run', async () => {
  // Fails by name so nobody debugs an empty route. `npm run db:seed` is the fix.
  const [row] = await sql`select count(*)::int as n from visits
                          where scheduled_date = ${businessLocalDate()} and deleted_at is null`
  expect(row?.n ?? 0,
    'the seeded day is stale — run `npm run db:seed`, this is not a code failure'
  ).toBeGreaterThan(0)
})
```

Where it goes: its own tiny spec file that the other crew-facing specs can be read as depending on,
rather than buried inside one of them. `smoke.spec.ts` is the natural home if a new file is not wanted.

**Also worth considering:** a `pretest:e2e` script that re-seeds automatically. Rejected as the primary
fix because it hides the condition rather than naming it, and silently re-seeding under someone
debugging against deliberately-modified rows is the same class of surprise the `E2E_DATABASE_URL`
opt-in was designed to avoid (see `playwright.config.ts`). A named failure that tells you the one
command to run is better than a fix you did not ask for.

## Resolution — 2026-12-21

Built as `e2e/seed-freshness.setup.ts`, in the `setup` project rather than as a spec, so every
signed-in project depends on it and a stale seed fails ONCE, by name, before any crew spec runs.

It is stricter than the sketch above: rather than counting any visit dated today (which a one-off job
booked by `visit-scheduling.spec.ts` could satisfy), it asks for the rows the seed would write today,
by id AND date. Some seeded visits keep a fixed id across days, so id alone would match a stale row.

Verified both ways against a local database: green on a fresh seed; with today's visits moved back two
days it fails with "the seeded day is stale: none of the seed's 13 visits for 2026-12-21 are in the
database. Run `npm run db:seed`."; green again after `npm run db:seed`.
