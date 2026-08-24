# TURF-043: there is no backup, and no tested restore

Slice: cross-cutting — reliability. **Blocks the business instance going live.**
Status: in progress — scripts done, a restore verified 2026-08-23, photo deletion protection enabled
and CLI-verified 2026-08-24. **What remains needs a VPS that does not exist yet**: nothing is
scheduled, and no restore has run against the business database. See § Where this stands.
Size: M

## Why

**No backup script exists anywhere in the repository.** Found during the 2026-08-22 deployment audit.

CLAUDE.md assigns `sentinel` ownership of backup verification, and `sentinel` will not sign off phase
2 without a **tested restore**. That wording is deliberate and it is the whole ticket: a backup that
has never been restored is not a backup, it is a file. The failure is always discovered at the only
moment it cannot be fixed.

This is not urgent for the demo — `turfops_demo` is disposable by construction, which is the entire
argument of TURF-036, and the nightly reset already proves the seed can rebuild it from nothing. It
is blocking for the deployment the owner runs their business on, where the data is a scheduling and
liability record: arrival and departure timestamps, photos, and snow documentation that exists
specifically to be produced months later if someone claims a slip-and-fall.

What makes it worth doing properly rather than with a cron one-liner:

- **Object storage is a second, separate store.** A Postgres dump restores rows that reference R2
  objects by key. Restoring the database alone gives back a liability record whose photographic
  evidence is gone — arguably worse than losing both, because it looks complete.
- **Money is `bigint` microdollars** (ADR-0005) and timestamps are `timestamptz`. Both survive
  `pg_dump` faithfully, but a restore that goes through anything lossier (a CSV round-trip, a
  spreadsheet) silently corrupts exactly the columns job costing divides by.
- The restore target must be a **scratch database**, never the live one. `TURF-034`'s
  `integration/harness.ts` already has the pattern: a hardcoded `_scratch` name, a refusal list
  naming `turfops` and `turfops_demo`, and the guard asserted directly because the failure mode is
  destroying the owner's data. Reuse that rather than inventing a second, weaker guard.

## Acceptance criteria

- [x] A backup script producing a `pg_dump` of the business database, with the dump format and
      `pg_dump`/server version recorded — a dump is not portable across arbitrary version skew
- [x] R2 objects included in the backup story, or their absence explicitly justified in writing
      (versioning on the bucket may be the right answer — if so, say so and say how it is verified)
      — **decision written, then CORRECTED: R2 has no object versioning. A bucket lock is the real
      control, and it is now enabled and CLI-verified**
- [x] A **restore script** that targets a scratch database and refuses `turfops` and `turfops_demo`
      by name, reusing the TURF-034 guard rather than a new one
- [x] The restore is **actually run and verified**: row counts per table match, and at least one
      money column and one `timestamptz` are compared value-for-value against the source
- [ ] Backups are scheduled, and the schedule is a plain crontab or an authenticated route handler —
      not a platform primitive (portability rule 3) — **crontab written, not installed: there is no
      VPS yet**
- [x] Retention stated, with the reasoning. Snow liability documentation has a long tail; a 7-day
      window that quietly discards a record needed in a spring dispute is a real loss
- [x] Restore time measured and written down, because "how long until we are running again" is the
      only number that matters during an outage
- [x] Documented in README, and `sentinel` signs off against a restore that was performed, not one
      that is possible — **documented; sign-off withheld, see below**

## Where this stands — 2026-08-23

`scripts/backup.ts`, `scripts/restore-check.ts`, `docs/backup-and-restore.md`, `npm run db:backup`,
`npm run db:restore-check`.

### A restore was actually performed

```
restored in 11.0s
tables      18/18 row counts match
money       51 revenue_micros values identical (bigint, compared as text)
timestamps  53 arrival/departure pairs identical to the microsecond
constraints 67 check constraints restored
```

**Against `turfops_demo`, which is disposable.** So this proves the *mechanism*, not the safety of
any real data — stated that way in the doc rather than presented as a business-database restore.

### The version-skew clause was not theoretical

It failed on the first run. Neon is PostgreSQL 18.6; `PATH` gave `pg_dump` 16.12 from
`postgresql@16`, and pg_dump aborts on a server newer than itself. The script now checks the pair
and prints the remedy, because pg_dump's own message names two version numbers and no fix.

### Both failure paths were provoked, because a check that cannot fail proves nothing

| Provocation | Result |
|---|---|
| Manifest edited to claim 78 visits instead of 71 | `FAILED — table "visits": 71 rows restored, manifest recorded 78` |
| One byte appended to the archive | `does not match its manifest hash. Do not trust it.` |

### Design notes worth keeping

- **The guard is reused, not reimplemented.** `describeDatabaseTarget` — the same allow-list the demo
  reset uses — validates `turfops_restore_scratch`, exactly as this ticket asked. `turfops` and
  `turfops_demo` are additionally refused by name, because a typo in the scratch constant would pass
  an "is it disposable" check while pointing somewhere unintended.
- **Money is compared as text.** A `bigint` read through a JS number loses precision above 2^53;
  microdollars reach that around $9 billion. The point of a bigint is not depending on "far away".
- **Timestamps are compared as epoch microseconds**, not formatted strings — two correct values print
  differently if the session `TimeZone` differs between connections, and that false failure would be
  indistinguishable from real corruption.
- **Check constraints are counted.** A restore with the rows but not the constraints looks perfect
  and accepts the next invalid write. TURF-020 had just finished showing how much of this schema's
  guarantees live there.
- **Retention is 120 days, not 7.** A slip-and-fall claim about a January storm surfaces in March.
- **Pruning runs after a successful dump**, never before — pruning first then failing to write is how
  a retention policy becomes data loss.

### Still open, and why `sentinel` does not sign off yet

1. **No deletion protection on the photo bucket**, and the original recommendation here was wrong.

   I specified "R2 object versioning plus a noncurrent-version lifecycle rule". **R2 has no object
   versioning.** I wrote it from assumption rather than the documentation, and because it was the one
   criterion code could not test, nothing caught it — the ticket asked for the answer to be written
   down *and how it is verified*, and I supplied the first without the second.

   Verified before correcting: the R2 bucket-features docs list no versioning page, and a signed
   `GET /turfops-photos?versioning=` returns `403 AccessDenied` (the `cfat` token is scoped to object
   operations only, which is correct least-privilege and also why this cannot be scripted).

   **The real control is an R2 bucket lock** — 120-day retention, no prefix, added at
   dashboard → R2 → `turfops-photos` → Settings → Bucket lock rules. It prevents deletion AND
   overwriting, which is a better fit than versioning would have been: `buildVisitPhotoKey` generates
   a random key component per upload, so nothing overwrites anything and there were never any previous
   versions to recover. The realistic loss was always deletion.

   Two caveats now recorded in the doc: a locked bucket cannot be emptied while rules exist, and lock
   rules override lifecycle deletion rules.

   **CLOSED 2026-08-24.** The lock is enabled and verified from the CLI — `liability-photos-retention`,
   all prefixes, after 120 days — using a second, Read-scope Cloudflare management token kept out of
   the app's environment entirely. Output recorded in `docs/backup-and-restore.md`. So this criterion
   is now satisfied *with* the verification the ticket asked for, which is what the first attempt
   lacked.
2. **Nothing is scheduled.** The crontab for both the nightly dump and the *weekly restore check* is
   written in the doc. There is no VPS to install it on, and the phase-1 demo database is disposable
   by construction (TURF-036), so there is nothing on the deployment worth backing up yet.
3. **No restore has been verified against the business database**, only against the demo.
4. ~~No Cloudflare management API token exists.~~ **CLOSED 2026-08-24** — a Read-scope token exists in
   `.env.admin` and `npx wrangler r2 bucket lock list turfops-photos` now runs. Read, not Edit,
   deliberately: the credential that verifies the deletion protection should not be able to remove it.
   One follow-up remains — the token value was disclosed in a working transcript on creation day and
   needs rolling.

These are listed as open rather than folded into a "done" because a backup document that overstates
its coverage is the specific failure this ticket exists to prevent.

## Explicitly out of scope

Point-in-time recovery, streaming replication, and off-site redundancy beyond one copy. This is a
single-tenant business with roughly 150 properties; a nightly dump with a proven restore path is
proportionate, and the failure this prevents is total loss, not five minutes of it.

## Notes

Not blocking TURF-041 (the public demo). It **is** blocking the business instance, and it is filed
separately so that decision is explicit rather than something that quietly never happened — which is
the normal fate of backup work, and the reason `sentinel` was given the veto.
