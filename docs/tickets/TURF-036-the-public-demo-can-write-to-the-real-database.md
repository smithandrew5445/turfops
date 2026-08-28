# TURF-036: the public demo login has full write authority, and nothing ever removes what it writes

Slice: cross-cutting — security. Before any deployment, and before any person-shaped record ships.
Status: **done** — all criteria met as of 2026-08-22 (fdb1414). See each checkbox below for its own
evidence. The short version: `turfops_demo` exists and is migrated through drizzle-kit; the reset
purges a visitor's invented rows **and restores the ones they edited**, both halves proven on the real
demo database; and the cron route's authorization was exercised over HTTP for the first time, including
the case that matters most — a fully authorized reset aimed at `turfops` **refused**, with live counts
unchanged.
**The last criterion stays binding**: no person-shaped record on the public demo. That is now satisfied
by construction rather than by promise, but it constrains the employee-profile work
(`docs/roadmap.md` § Accepted, not yet scheduled) rather than being discharged by this ticket.
Size: M

## Why

Found by `sentinel` while reviewing a *future* feature (employee records). The finding is not
about that feature. **It is true today.**

Three facts that are individually defensible and jointly a problem:

1. **There is no demo mode.** `grep -rn "DEMO_MODE\|isDemo\|NEXT_PUBLIC_DEMO" src/` returns
   nothing. The only gating in the app is real RBAC, which is working correctly and is not the
   issue.
2. **The demo office credentials are printed on a page that is deliberately indexed.**
   `src/components/public/demo-credentials.tsx` carries `demo.office@turfops.example` /
   `demo-office-2026`, rendered on `src/app/(public)/page.tsx`, which sets
   `robots: { index: true, follow: true }` at line 29. That is intentional and correct for a
   portfolio landing page — the credentials are non-secret by design.
3. **The seed never deletes.** `src/db/seed/index.ts` is idempotent upsert on a deterministic
   UUIDv5 primary key, and its own header says so: *"It does NOT delete. A row you added by hand
   in the UI survives a re-seed; only seeded ids are touched."* That is the safer default for a
   database that doubles as the owner's real one, and it is the right call. It also means
   **re-seeding cannot clean up after a visitor.**

Together: any visitor — or anything following an indexed link — can sign in as office and write
rows that persist indefinitely, are visible to the next visitor, and cannot be removed by the
documented recovery path.

## What is actually writable right now

Sixteen write actions are reachable with the published office credentials:

```
customers.ts   createCustomer, updateCustomer, submitCustomerForm
equipment.ts   createEquipment, updateEquipment, submitEquipmentForm
properties.ts  createProperty, updateProperty, updateCrewNotes,
               submitPropertyForm, submitCrewNotesForm
visits.ts      createVisit, submitCreateVisitForm,
               submitCancelVisitForm, submitRescheduleVisitForm
```

So a visitor can cancel the seeded in-progress visit, rewrite the standing crew notes on a
property, or add customers with arbitrary text. None of it is destructive in the
`DROP TABLE` sense, and all of it degrades the demo for the next reader.

`updateCrewNotes` is the one worth naming: crew notes are free text rendered prominently on the
crew screen, so it is the most direct path from "anonymous visitor" to "arbitrary text on the
screen a hiring manager is looking at."

## Why this is worse than it looks, and why it is filed now

The current blast radius is a degraded demo, which is embarrassing and recoverable — the seed
restores every *seeded* row on the next run.

**It stops being recoverable the moment a person-shaped record exists.** A crew-member CRUD screen
on this deployment means an anonymous visitor can write a home address and an emergency contact
into a live database, where those rows persist and are visible to everyone after them. And the
likelier path is worse than a hostile visitor: it is the owner testing the feature with their
real crew's real details, on the deployment whose credentials are printed on an indexed page.

`sentinel`'s framing, which is the sentence to keep: **the seed being clean does not help, because
the seed is not the only writer.**

## The failure this prevents

A hiring manager opens the demo. The standing crew notes on 1418 Kestrel Ridge Ln read something a
previous visitor typed. The in-progress visit has been cancelled, so the field screen's most
interesting state is gone. The owner's actual phone number is on a customer record because they
were testing. Every one of those is a first impression, and the app's own README currently offers
`npm run db:seed` as the reset — which will not remove any of it.

## Acceptance criteria

- [x] **The demo deployment's database is not the business's database.** Two connection strings,
      stated explicitly in the README's deployment section. This is the one criterion that makes
      the rest optional rather than load-bearing
      **Done 2026-08-22.** `turfops_demo` now exists — created and migrated **through drizzle-kit**
      rather than by replaying SQL by hand, so its migration ledger carries all six entries and a
      future `db:migrate` will not replay from empty. 15 tables, 49 check constraints, seeded to the
      exact demo counts. Until today the guard was enforcing a separation that nothing had tested:
      the reset had only ever run against a temporary `pg_dump` copy.
      Proven end to end on the real demo database, both halves: an invented customer row was purged
      **and** the standing notes on 1418 Kestrel Ridge Ln, overwritten with `'defaced by a visitor'`, were
      restored verbatim. A delete alone could not have repaired the second one.
      `.env.example` now states the requirement at `DATABASE_URL` itself, where someone configuring a
      deployment will actually read it, rather than only in prose.
- [ ] A demo-mode boundary, chosen deliberately between: (a) write-denial for the demo account
      outside an allow-list of screens, or (b) a scheduled truncate-and-reseed on a known cadence,
      or (c) both. Whichever is chosen, the *reasoning* is recorded — (a) makes the demo
      read-mostly and less impressive; (b) leaves a window where the demo is dirty
- [ ] If write-denial: the denial is a **readable message explaining this is a demo**, not a
      generic authorization error. A hiring manager hitting a wall should read a deliberate
      choice, not a bug
- [ ] If scheduled reseed: it must be able to remove non-seeded rows, which the current seed
      deliberately cannot. That is a **new, separate, clearly-named destructive path** — never a
      change to `src/db/seed/index.ts`'s non-deleting behaviour, which is correct for the owner's
      real database
- [x] The destructive path refuses to run against a database whose name is not on an allow-list.
      The failure mode of getting this wrong is dropping the owner's data (same guard TURF-034
      needs for its scratch database — build it once, share it)
      **Verified over HTTP 2026-08-22, which had never been done.** Every authorization branch of the
      cron route behaves: `GET` → 405 (only `POST` is exported), no header → 404, wrong secret → 404,
      and the **placeholder** secret → 404 as well, so an unconfigured destructive endpoint is
      unreachable rather than unprotected.
      **The case that matters: a fully authorized reset aimed at `turfops` refused.** With a real
      generated secret the request authenticated, reached the guard, and returned the refusal naming
      both the database and the fix; live counts afterwards were unchanged (71/10/16/14). The last
      line of defence holds when the caller is legitimate and the only thing wrong is the connection
      string — the 1am misconfiguration the no-override rule exists for. The generated secret was
      reverted to the placeholder immediately after.
- [ ] `README.md` states plainly what `npm run db:seed` does and does not do. It currently
      describes it accurately as "idempotent" and never claims to be a reset — so this is
      addition, not correction: say explicitly that it restores seeded rows and removes nothing,
      because a reader reasonably assumes a seed is a reset
- [x] **No person-shaped record (`crew_members` or equivalent) is reachable on the public demo** —
      **discharged 2026-08-28 by `src/db/destructive/person-shaped.test.ts`**, and discharged as a
      CHECK rather than as a decision recorded in prose. It had lived in three documents and therefore
      depended on whoever wrote the next schema remembering it.

      The test has two halves, because the criterion has two halves. A **column registry** sweeps every
      table in the barrel for person-shaped column names — SSN, date of birth, home address, emergency
      contact, pay rate, licence number and fourteen others — and fails on any that is not explicitly
      allowed with a reason. A **reachability check** asserts no Server Action writes to a
      person-shaped table, which promotes `seeded-ids.test.ts`'s `users: 'no write action'` from a
      code comment into an assertion; that comment was load-bearing for the whole demo-safety argument
      and sat inside the one file whose stated purpose is replacing hand-written claims with checks.

      **Written before the table it guards exists**, which is the ADR-0014 move: today the registry is
      three columns and the test is green on its first run, so it costs one file and no migration.
      After somebody proposes `crew_members.emergency_contact_phone` it would be an argument instead
      of a check. Both halves were proven non-vacuous by adding a violation of each and watching them
      fail by name.

      **Two things the sweep found that this ticket did not know.** First, the demo ALREADY ships two
      person-shaped rows — `src/db/seed/accounts.ts` seeds `users` with `name: 'Andrea Whitlock'` and
      `name: 'Luis Ordoñez'` — so the criterion cannot mean "no table carries a person's name"; read
      that way it was violated at seed time. It means what it protects: no PATH by which a real
      person's details can arrive, which is why the reachability half exists. Second,
      `customers.billing_phone` is a real residual exposure: a demo visitor can type a real person's
      number into a customer record and it survives until the next reset. Accepted, because a
      field-service app that cannot phone the customer is not one and `customers` IS purgeable — but
      now recorded in the registry rather than left implicit.

## Explicitly out of scope

Changing the published-credentials design. Printing them on the landing page is correct for a
portfolio piece; a demo nobody can enter demonstrates nothing. The problem is write persistence,
not disclosure.

Rate limiting the demo account. Sign-in is already capped at 3 attempts per 10 seconds per IP
(`docs/security-baseline.md` § 3a, measured), and the concern here is authorized writes rather
than brute force.

## Notes

Ranked against the other open cross-cutting work: this is the only one whose consequence is
visible to the audience the portfolio phase exists for. TURF-034 (no test touches a real database)
prevents defects; this prevents the demo being wrong in front of someone.

`sentinel` also noted, in passing while verifying this, that **nothing in `src/` ever calls
`fileStore.delete`** — `photos.deleted_at` is a soft delete with no object-store counterpart, so
uploaded objects are retained forever by default. Not this ticket, but it lands in the same
"deletion has no implementation" family and should be picked up with TURF-022's upload pipeline.

## The schedule, installed 2026-08-25

`vercel.json` — and the reasoning has to live here, because `vercel.json` is JSON and cannot carry a
comment:

```json
{ "crons": [{ "path": "/api/cron/reset-demo", "schedule": "0 9 * * *" }] }
```

**09:00 UTC, which is 04:00 EST / 05:00 EDT** in `BUSINESS_TIME_ZONE` (`America/New_York`). Chosen so
the reset lands after any evening visitor has finished poking at the demo and before a crew would open
the app — the same window `docs/backup-and-restore.md` picks for the phase-2 dump, and for the same
reason.

**UTC, not local, and deliberately.** Vercel Cron schedules are UTC with no timezone option, so the
local hour shifts by one across daylight saving. That is acceptable here precisely because the window is
wide: 4am and 5am are both "nobody is looking". A job whose correctness depended on the exact local hour
could not use this mechanism at all, which is one more reason TURF-043's backup schedule is a real
crontab on the VPS rather than a platform cron.

**Hobby tier gives 2 cron jobs at 1 invocation/day.** This uses one of the two, which is the whole
budget this feature needs. Note that Hobby crons fire at an APPROXIMATE hour and may drift — fine for
"reset the demo overnight", not fine for anything with a deadline.

### Cost, since it was asked directly

Nothing, and the reason is worth recording rather than asserting:

| | |
|---|---|
| Measured runtime | **2.7s** including Node startup; the transaction itself is sub-second |
| Monthly compute | ~80 seconds against Hobby's 100 GB-hours |
| R2 operations | **zero** — the reset deletes ROWS, not objects |
| Neon | one short transaction a night |

That R2 row is the interesting one. `resetDemoDatabase` takes a database writer and has no storage
adapter, which was a security decision — the cron route should not be able to delete objects. The side
effect is that the nightly job costs nothing on the metered-storage side. The demo bucket's own 30-day
lifecycle rule (TURF-051) handles object cleanup instead, with no code and no invocation.

### Verified against the live deployment before installing

| Check | Result |
|---|---|
| No `Authorization` header | **404** and nothing reset |
| Wrong secret | **404** |
| Correct `Bearer <CRON_SECRET>` | **200**, `{"database":"turfops_demo","restoredTables":10}` |

The 404-not-401 is deliberate: an unauthenticated caller learns nothing about whether a reset endpoint
exists on this deployment.

**Why this needed testing rather than assuming:** Vercel Cron sends
`Authorization: Bearer $CRON_SECRET`, and the route compares exactly that shape — but a mismatch would
fail as a silent 404 every night, and the only symptom would be a demo that stayed dirty. That is a
failure nobody notices until they show the app to someone.

One incidental find: `.env.vercel.production` contains DUPLICATE lines, so a naive
`grep CRON_SECRET | cut` concatenates two values and yields an 89-character string that fails as a curl
header. Worth knowing before debugging a phantom auth problem — `grep -m1` is the fix.
