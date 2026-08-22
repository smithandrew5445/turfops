# TURF-043: there is no backup, and no tested restore

Slice: cross-cutting — reliability. **Blocks the business instance going live.**
Status: todo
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

- [ ] A backup script producing a `pg_dump` of the business database, with the dump format and
      `pg_dump`/server version recorded — a dump is not portable across arbitrary version skew
- [ ] R2 objects included in the backup story, or their absence explicitly justified in writing
      (versioning on the bucket may be the right answer — if so, say so and say how it is verified)
- [ ] A **restore script** that targets a scratch database and refuses `turfops` and `turfops_demo`
      by name, reusing the TURF-034 guard rather than a new one
- [ ] The restore is **actually run and verified**: row counts per table match, and at least one
      money column and one `timestamptz` are compared value-for-value against the source
- [ ] Backups are scheduled, and the schedule is a plain crontab or an authenticated route handler —
      not a platform primitive (portability rule 3)
- [ ] Retention stated, with the reasoning. Snow liability documentation has a long tail; a 7-day
      window that quietly discards a record needed in a spring dispute is a real loss
- [ ] Restore time measured and written down, because "how long until we are running again" is the
      only number that matters during an outage
- [ ] Documented in README, and `sentinel` signs off against a restore that was performed, not one
      that is possible

## Explicitly out of scope

Point-in-time recovery, streaming replication, and off-site redundancy beyond one copy. This is a
single-tenant business with roughly 150 properties; a nightly dump with a proven restore path is
proportionate, and the failure this prevents is total loss, not five minutes of it.

## Notes

Not blocking TURF-041 (the public demo). It **is** blocking the business instance, and it is filed
separately so that decision is explicit rather than something that quietly never happened — which is
the normal fate of backup work, and the reason `sentinel` was given the veto.
