# Backup and restore

Owner: `sentinel`. Ticket: TURF-043. **This document is the sign-off artifact** — `sentinel` will not
clear the business instance against a restore that is *possible*, only against one that was
*performed*, so the § Verified restores log at the bottom is the deliverable rather than a courtesy.

A backup that has never been restored is not a backup, it is a file. The failure is always
discovered at the one moment it cannot be fixed.

## The two commands

```bash
# Requires a pg_dump at least as new as the server. See § Version skew.
PG_BIN_DIR=/opt/homebrew/opt/postgresql@18/bin npm run db:backup
PG_BIN_DIR=/opt/homebrew/opt/postgresql@18/bin npm run db:restore-check
```

`db:backup` writes `.backups/<database>-<utc-stamp>.dump` (pg_dump custom format, compression 6) plus
a `.json` manifest beside it. `.backups/` is gitignored and must stay that way — a dump contains
every session token and password hash in the database.

`db:restore-check` takes the newest dump, restores it into `turfops_restore_scratch`, and compares
the result against the live database. It exits non-zero on any mismatch.

### What the manifest holds, and why

| Field | Why it is recorded |
|---|---|
| `serverVersion`, `pgDumpVersion` | A dump is not portable across arbitrary version skew. The restore refuses a client too old for the archive |
| `sha256`, `byteSize` | Proves the file being restored is the file that was written. A truncated dump must not be discovered halfway through an outage |
| `tableCounts` | Exact `count(*)` per table at dump time. This is what makes the restore *verifiable* rather than merely completable |

Row counts are a real `count(*)`, not `pg_class.reltuples`. An estimate is fine for a query plan and
useless as evidence.

## What the restore check actually proves

1. **The archive restores** into an empty database, schema included.
2. **Every table's row count matches** what the dump recorded.
3. **Money round-trips value-for-value.** `revenue_micros` is `bigint` microdollars (ADR-0005), and
   it is compared **as text**. A bigint read through a JS number loses precision above 2^53 —
   microdollars reach that at about $9 billion, which is far away, and the entire reason money is a
   bigint here is to never depend on "far away".
4. **Timestamps round-trip to the microsecond.** Compared as epoch microseconds, not as formatted
   strings: two correct values print differently if the session `TimeZone` differs between the two
   connections, and a false failure there would be indistinguishable from the real corruption it is
   looking for.
5. **Check constraints came back.** A restore that produced the rows but not the constraints would
   look perfect and accept the next invalid write. TURF-020 is a fresh demonstration of how much of
   this schema's guarantees live in check constraints — 67 of them at the time of writing.

Both failure paths were deliberately provoked before this document was written, because a check that
cannot fail proves nothing:

- Row-count mismatch: manifest edited to claim 78 visits instead of 71 → `RESTORE CHECK FAILED —
  table "visits": 71 rows restored, manifest recorded 78`.
- Tampered archive: one byte appended → `does not match its manifest hash. Do not trust it.`

## The restore target is a scratch database, and the guard is not a new one

`turfops_restore_scratch`, dropped and recreated on every run. It is validated through
`describeDatabaseTarget` in `src/db/destructive/allowed-database.ts` — the **same allow-list the demo
reset uses**, as TURF-043 asked, not a second weaker copy. Two copies of that rule would drift, and
the copy that drifted is the one that drops the owner's data.

`turfops` and `turfops_demo` are additionally refused by name. Belt and braces, because the two
checks fail differently: a typo in the scratch constant would pass an "is it disposable" check while
pointing somewhere unintended.

The source database is opened **read-only** — the comparison needs its values. The only DDL this
script runs anywhere is against the scratch database.

## Version skew

**This is not hypothetical caution; it was the first thing that went wrong.** Neon runs PostgreSQL
18.6. The machine had `pg_dump` 16.12 first on `PATH` from `postgresql@16`, and pg_dump refuses
outright:

```
pg_dump: error: aborting because of server version mismatch
pg_dump: detail: server version: 18.6; pg_dump version: 16.12
```

A **newer** client against an older server is the documented, supported direction. Older against
newer is refused. `scripts/backup.ts` checks the pair itself and prints the remedy, because
pg_dump's own message names two version numbers and no fix — and the fix is not obvious if you did
not know several majors were installed.

```bash
brew install postgresql@18
PG_BIN_DIR=/opt/homebrew/opt/postgresql@18/bin npm run db:backup
```

`PG_BIN_DIR` is unset on a VPS, where the client on `PATH` is the one installed alongside the server.

## R2 objects are NOT in the dump — the decision, in writing

TURF-043 requires this stated explicitly rather than left implicit, because the failure mode is
specific and nasty: **a Postgres dump restores rows that reference R2 objects by key. Restoring the
database alone gives back a liability record whose photographic evidence is gone — while looking
complete.** On a slip-and-fall claim that is arguably worse than losing both, because a record with
a broken image is trusted until someone clicks it.

### CORRECTION, 2026-08-24: R2 has no object versioning

This section previously specified **R2 object versioning plus a noncurrent-version lifecycle rule**.
**That feature does not exist.** I wrote it from assumption rather than from the documentation, and it
was the one acceptance criterion of TURF-043 that code could not test — so nothing caught it.

Verified two ways before correcting: the R2 bucket-features documentation lists no versioning page,
and a signed `GET /turfops-photos?versioning=` returns `403 AccessDenied` because the deployment's
`cfat` token is scoped to object operations only (which is correct least-privilege, and is also why
this is a dashboard action rather than something the backup script can do).

**The decision: an R2 BUCKET LOCK, not versioning and not a second copy pulled down by this script.**

Bucket locks are R2's retention mechanism: they prevent **deletion and overwriting** of matching
objects for a retention period. Configure at
**dashboard → R2 → `turfops-photos` → Settings → Bucket lock rules → Add rule**:

| Field | Value |
|---|---|
| Rule name | `liability-photos-retention` |
| Prefix | *(blank — every object; they are all service photos)* |
| Retention | **Specific duration: 120 days** |

**Why a lock is the right control here, and how it differs from what I originally wrote.** Versioning
recovers a *previous* copy of an overwritten object; a lock *refuses* the overwrite. For these photos
the lock is the better fit and the original recommendation was solving a problem this system does not
have:

- Photos are **write-once**. `uploadVisitPhoto` generates a server-side key with a random component
  (`buildVisitPhotoKey`), so nothing overwrites anything and there are **no previous versions to
  recover**. The realistic loss is *deletion* — a stray `delete` from a script, a mis-scoped cleanup,
  an accidental empty-bucket — and refusing the delete is a stronger answer than keeping a copy of it.
- Pulling every object to local disk each night would grow without bound (~1GB/season at 12 photos a
  day after transcoding) and put the only copy of the evidence on the same laptop as the dump, which
  is one spilled coffee away from being no copy at all.
- The bucket is `turfops-photos` on a personal Cloudflare account, independent of any employer
  infrastructure.

**120 days, not indefinite**, matching the dump retention and for the same reason: a slip-and-fall
claim about a January storm surfaces in March. Indefinite retention would mean a customer's photo
could never be deleted, which collides with a future deletion request and cannot be undone.

**Two caveats to know before enabling it.** A locked bucket **cannot be emptied while rules exist** —
remove the rule first — and **lock rules override lifecycle deletion rules**. `turfops-photos`
currently also holds the 14 seeded placeholder objects, so the lock makes the demo bucket less
convenient to reset. Worth accepting: the placeholders are regenerable and the protection is not.

**How it is verified, since "the lock is on" is a claim and not a check:**
`integration/object-storage.test.ts` performs a real round-trip against this bucket
(`put` → `getSignedUrl` → `fetch` → byte-compare → `delete`), and `npm run db:seed` uploads and then
verifies a placeholder object for all 14 seeded photo rows (TURF-044). Both prove the credentials,
signing and bucket are live. **Neither proves a lock exists.** That check is:

```bash
CLOUDFLARE_API_TOKEN=<a token with R2 admin scope> \
  npx wrangler r2 bucket lock list turfops-photos
```

which needs a **management** token — the `cfat` bucket token cannot read bucket configuration.

### DONE and verified, 2026-08-24

The lock is enabled, and this is the command's own output rather than a report of it:

```
Listing lock rules for bucket 'turfops-photos'...
name:       liability-photos-retention
enabled:    Yes
prefix:     (all prefixes)
condition:  after 120 days
```

**The management token is a SECOND, separate credential and must stay that way.** It lives in
`.env.admin` (gitignored via `.env.*`, mode 600) as `CLOUDFLARE_API_TOKEN`, with **Read** on Workers
R2 Storage and nothing else — Read is sufficient to list lock rules, so the verification path needs no
authority to change them. It is **never loaded into the Next process**: the app's `cfat` token is
object-scoped on one bucket, and an account-scoped credential in a web server's environment is a much
larger blast radius than anything the app needs.

Read scope has a real consequence worth stating: this token can *confirm* the lock and cannot
*restore* it. If the rule is ever removed, re-adding it is a dashboard action again. That is the
correct trade — the credential that runs in automation should not be able to remove the deletion
protection it exists to check.

The value was disclosed in a working transcript on the day it was created and should be rolled
(API Tokens → ⋯ → Roll, which reissues without rebuilding the permissions).

## Retention: 120 days

Longer than the reflexive 7, and the reason is the domain rather than caution. **Snow liability
documentation has a long tail.** A slip-and-fall claim about a January storm can surface in March or
April; a 7-day window quietly discards the record a spring dispute turns on. 120 days carries a
winter event past the end of the season it happened in.

Pruning happens **after** a successful dump, never before. Pruning first and then failing to write a
new one is how a retention policy becomes data loss. Files are aged by their own `mtime` rather than
by parsing the timestamp out of the filename — a name is a label, an mtime is a fact.

## Scheduling

Not a platform primitive (portability budget rule 3). On the phase-2 VPS this is a crontab entry:

```cron
# 03:15 local, after the day's work is recorded and before anyone is awake.
15 3 * * * cd /srv/turfops && PG_BIN_DIR=/usr/bin npm run db:backup >> /var/log/turfops-backup.log 2>&1
# Restore-verify weekly. A dump nobody restores is the thing this whole document is against.
30 4 * * 0 cd /srv/turfops && PG_BIN_DIR=/usr/bin npm run db:restore-check >> /var/log/turfops-restore.log 2>&1
```

The weekly restore is the line that matters. A daily dump with no restore is the normal way this
work rots.

**Not yet scheduled anywhere** — phase 1 has no VPS and the demo database is disposable by
construction (TURF-036), so there is nothing on the deployment worth backing up yet. The schedule
goes in when the business instance does; see the checklist below.

## Before the business instance goes live

- [x] R2 **bucket lock** on `turfops-photos` — 120-day retention, no prefix — **enabled and verified
      2026-08-24**, output recorded above
- [x] A Cloudflare **management** API token exists, so the lock is verifiable from the CLI rather than
      only in the dashboard (`wrangler r2 bucket lock list`). The `cfat` bucket token cannot read it —
      **done: Read-scope token in `.env.admin`, never loaded by the app**
- [ ] The disclosed management token is **rolled** (it appeared in a working transcript on creation day)
- [ ] Crontab installed for both the dump and the weekly restore check
- [ ] One restore verified against the **business** database, not only the demo
- [ ] Restore time measured on the VPS — 11s against a 402-row demo says nothing about a season of
      real data
- [ ] A copy of the newest dump held somewhere that is not the same machine as the database

## Verified restores

Each row is a restore that was actually performed and passed every check above.

| Date | Source | Archive | Rows | Restore time | Result |
|---|---|---|---|---|---|
| 2026-08-23 | `turfops_demo` (Neon, PG 18.6) | 98 KB custom | 402 across 18 tables | **11.0s** | PASS — 18/18 row counts, 51 money values, 53 timestamp pairs, 67 check constraints |

The demo database is disposable, so this run proves the **mechanism**, not the safety of any real
data. It is the dry run the scripts were written against, and it is honest about being that. The
business-database row above it is what `sentinel` signs off on.
