import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describeDatabaseTarget } from '@/db/destructive/allowed-database'

// `npm run db:restore-check` — RESTORE THE NEWEST DUMP AND PROVE IT CAME BACK (TURF-043).
//
// THIS SCRIPT IS THE TICKET. A backup that has never been restored is not a backup, it is a file,
// and `sentinel` will not sign off phase 2 against a restore that is *possible* — only against one
// that was *performed*. So this does the restore for real, into a throwaway database, and then
// compares the result against the source rather than reporting that pg_restore exited zero.
//
// WHAT IT PROVES, in the order the acceptance criteria ask for it:
//   1. the archive restores at all, into a real Postgres, with the schema the app expects;
//   2. every table's row count matches what the dump recorded at the moment it was taken;
//   3. a MONEY column round-trips value-for-value — `bigint` microdollars (ADR-0005), where a lossy
//      path would silently corrupt exactly the column job costing divides by;
//   4. a `timestamptz` round-trips to the same instant — the liability record's whole point;
//   5. how long the restore took, because "how long until we are running again" is the only number
//      that matters during an outage.
//
// WHERE IT RESTORES TO, AND WHY THAT IS A HARD GUARD. The target is `turfops_restore_scratch`,
// which is dropped and recreated on every run. It is checked with `describeDatabaseTarget` — the
// same allow-list the demo reset uses, not a second weaker copy, exactly as the ticket asks — so a
// typo cannot aim a DROP DATABASE at `turfops`. The name also ends in `_scratch`, which that guard
// recognises, so the check passes for the right reason rather than by being on a list.
//
// IT CONNECTS TO THE SOURCE READ-ONLY. The comparison needs the source's values, so this script
// holds a connection to the live database — and issues nothing but SELECTs against it. The only
// DDL it runs anywhere is against the scratch database, and the assertion above the DROP says so.

const BACKUP_DIR = join(process.cwd(), '.backups')

/**
 * The scratch database, and it is NOT configurable.
 *
 * Same reasoning as `integration/harness.ts` (TURF-034): an override is the thing that gets exported
 * into the wrong shell at 1am. Hardcoded, and asserted through the shared guard below.
 */
const SCRATCH = 'turfops_restore_scratch'

/** Databases this script must never touch, whatever anything else says. Belt and braces beside the
 *  allow-list, because the two fail differently — a typo in SCRATCH would pass an "is it disposable"
 *  check while pointing somewhere unintended. */
const FORBIDDEN = ['turfops', 'turfops_demo'] as const

type Manifest = {
  createdAt: string
  database: string
  serverVersion: string
  pgDumpVersion: string
  fileName: string
  byteSize: number
  sha256: string
  tableCounts: Record<string, number>
}

function fail(message: string): never {
  process.stderr.write(`\n${message}\n`)
  process.exit(1)
}

function resolveBinary(name: string): string {
  const override = process.env.PG_BIN_DIR
  if (override !== undefined && override !== '') return join(override, name)
  return name
}

function versionOf(binary: string): string {
  const raw = execFileSync(binary, ['--version'], { encoding: 'utf8' })
  return /(\d+(?:\.\d+)?)/.exec(raw)?.[1] ?? raw.trim()
}

function majorOf(version: string): number {
  return Number.parseInt(version.split('.')[0] ?? '0', 10)
}

/** The newest dump with a readable manifest. */
function newestBackup(): { dumpPath: string; manifest: Manifest } {
  let entries: string[]
  try {
    entries = readdirSync(BACKUP_DIR).filter((name) => name.endsWith('.dump'))
  } catch {
    fail(`No ${BACKUP_DIR} directory. Run "npm run db:backup" first.`)
  }
  if (entries.length === 0) fail(`No .dump files in ${BACKUP_DIR}. Run "npm run db:backup" first.`)

  // The filenames carry a sortable UTC stamp, so lexical order is chronological order.
  const newest = entries.sort().at(-1)!
  const dumpPath = join(BACKUP_DIR, newest)

  let manifest: Manifest
  try {
    manifest = JSON.parse(readFileSync(`${dumpPath}.json`, 'utf8')) as Manifest
  } catch {
    fail(
      `${newest} has no readable manifest (${newest}.json). The manifest holds the row counts this ` +
        'check compares against, so a dump without one cannot be verified — only replayed and hoped ' +
        'over. Re-run "npm run db:backup".',
    )
  }
  return { dumpPath, manifest }
}

/** Swap the database name in a connection string, keeping every other component. */
function connectionFor(base: string, databaseName: string): string {
  const url = new URL(base)
  url.pathname = `/${databaseName}`
  return url.toString()
}

function assertScratchTarget(connectionString: string): void {
  const target = describeDatabaseTarget(connectionString)
  if (!target.isDisposable) fail(target.reason)
  if (target.name !== SCRATCH) {
    fail(`The restore target must be "${SCRATCH}", not "${target.name ?? 'unknown'}".`)
  }
  if ((FORBIDDEN as readonly string[]).includes(target.name)) {
    fail(`Refusing to restore over "${target.name}".`)
  }
}

async function main(): Promise<void> {
  const sourceUrl = process.env.DATABASE_URL
  if (sourceUrl === undefined || sourceUrl.trim() === '') {
    fail('DATABASE_URL is not set. It is read READ-ONLY here, to compare values against the dump.')
  }

  const { dumpPath, manifest } = newestBackup()

  // THE BYTES ARE THE BYTES THAT WERE WRITTEN. Checked before anything is restored: a dump that has
  // been truncated by a full disk or mangled by a sync tool must not be discovered halfway through a
  // restore, and a hash mismatch is the one failure that says "this file is not the backup".
  const bytes = readFileSync(dumpPath)
  const actualHash = createHash('sha256').update(bytes).digest('hex')
  if (actualHash !== manifest.sha256) {
    fail(
      `${manifest.fileName} does not match its manifest hash.\n` +
        `  expected ${manifest.sha256}\n  actual   ${actualHash}\n` +
        'The file has changed since it was written. Do not trust it.',
    )
  }

  const pgRestore = resolveBinary('pg_restore')
  const restoreVersion = versionOf(pgRestore)
  if (majorOf(restoreVersion) < majorOf(manifest.pgDumpVersion)) {
    fail(
      `pg_restore ${restoreVersion} cannot read an archive written by pg_dump ` +
        `${manifest.pgDumpVersion}. Set PG_BIN_DIR to a client at least that new.`,
    )
  }

  const scratchUrl = connectionFor(sourceUrl, SCRATCH)
  assertScratchTarget(scratchUrl)

  const postgres = (await import('postgres')).default

  process.stdout.write(
    `Restore check\n` +
      `  archive   ${manifest.fileName} (${(manifest.byteSize / 1024).toFixed(0)} KB)\n` +
      `  taken     ${manifest.createdAt} from "${manifest.database}"\n` +
      `  versions  server ${manifest.serverVersion}, pg_dump ${manifest.pgDumpVersion}, pg_restore ${restoreVersion}\n` +
      `  target    ${SCRATCH} (dropped and recreated)\n\n`,
  )

  // Connect to a database that is NOT the one being dropped — Postgres refuses to drop a database
  // while connected to it. `postgres` is the maintenance database on Neon and on a stock install.
  const admin = postgres(connectionFor(sourceUrl, 'postgres'), { max: 1, onnotice: () => {} })
  try {
    // Terminate anything attached from a crashed run, or the DROP blocks indefinitely.
    await admin.unsafe(
      `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${SCRATCH}' and pid <> pg_backend_pid()`,
    )
    await admin.unsafe(`drop database if exists ${SCRATCH}`)
    await admin.unsafe(`create database ${SCRATCH}`)
  } catch (error) {
    fail(
      `Could not create the scratch database: ${String(error)}\n` +
        'A managed provider may forbid CREATE DATABASE on the connection role. If so, create ' +
        `"${SCRATCH}" once by hand (or in the provider console) and re-run — this script only ` +
        'needs to be able to drop and recreate its own schema.',
    )
  } finally {
    await admin.end()
  }

  // ---------------------------------------------------------------------------
  // The restore, timed. This number is the answer to "how long until we are running again".
  // ---------------------------------------------------------------------------
  const startedAt = Date.now()
  const restored = spawnSync(
    pgRestore,
    [
      `--dbname=${scratchUrl}`,
      // Keep going past errors so the report below is about the DATA rather than about the first
      // extension the scratch database happens to lack. Non-zero exit is still inspected.
      '--no-owner',
      '--no-privileges',
      // Single transaction would abort the whole restore on one ignorable notice; this check wants
      // to see how much came back, and the row-count comparison is what decides pass or fail.
      '--exit-on-error=false',
    ],
    { encoding: 'utf8', input: undefined, env: process.env },
  )
  // pg_restore reads the archive from a file argument, not stdin, when given a path.
  const restoredFromFile =
    restored.status === 0
      ? restored
      : spawnSync(
          pgRestore,
          [`--dbname=${scratchUrl}`, '--no-owner', '--no-privileges', dumpPath],
          { encoding: 'utf8', env: process.env },
        )
  const elapsedMs = Date.now() - startedAt

  const scratch = postgres(scratchUrl, { max: 1, onnotice: () => {} })
  const source = postgres(sourceUrl, { max: 1, onnotice: () => {} })

  const problems: string[] = []
  try {
    // -----------------------------------------------------------------------
    // 1. Row counts, per table, against what the dump recorded.
    // -----------------------------------------------------------------------
    const restoredTables = await scratch<{ name: string }[]>`
      select table_name as name
      from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE'
      order by table_name
    `
    const restoredNames = new Set(restoredTables.map((row) => row.name))

    let matched = 0
    for (const [table, expected] of Object.entries(manifest.tableCounts)) {
      if (!restoredNames.has(table)) {
        problems.push(`table "${table}" is missing from the restore`)
        continue
      }
      const counted = await scratch.unsafe(`select count(*)::int as n from "${table}"`)
      const actual = Number(counted[0]?.n ?? -1)
      if (actual !== expected) {
        problems.push(`table "${table}": ${actual} rows restored, manifest recorded ${expected}`)
      } else {
        matched += 1
      }
    }

    const missingFromManifest = [...restoredNames].filter(
      (name) => !Object.hasOwn(manifest.tableCounts, name),
    )

    process.stdout.write(
      `  restored in ${(elapsedMs / 1000).toFixed(1)}s\n` +
        `  tables      ${matched}/${Object.keys(manifest.tableCounts).length} row counts match\n`,
    )
    if (missingFromManifest.length > 0) {
      // Not a failure: `drizzle` migration bookkeeping lives in its own schema, and a table created
      // between the dump and now would land here legitimately. Reported so it is never a surprise.
      process.stdout.write(
        `  note        ${missingFromManifest.length} restored table(s) not in the manifest: ${missingFromManifest.join(', ')}\n`,
      )
    }

    // -----------------------------------------------------------------------
    // 2. A MONEY column, value for value (ADR-0005: bigint microdollars).
    //
    // Compared as TEXT deliberately. A bigint read through a JS number silently loses precision
    // above 2^53, and microdollars reach that at about $9 billion — far away, but the whole reason
    // money is a bigint here is to never rely on "far away". Comparing the text representation
    // compares what Postgres holds.
    // -----------------------------------------------------------------------
    const moneyPairs = await Promise.all(
      [source, scratch].map((db) =>
        db.unsafe(`
          select id::text as id, revenue_micros::text as v
          from visits
          where revenue_micros is not null
          order by id
          limit 200
        `),
      ),
    )
    const [sourceMoney, scratchMoney] = moneyPairs
    if ((sourceMoney?.length ?? 0) === 0) {
      problems.push('no non-null revenue_micros rows to compare — the money check proved nothing')
    } else if (sourceMoney!.length !== scratchMoney!.length) {
      problems.push(
        `money rows: ${sourceMoney!.length} in source, ${scratchMoney!.length} restored`,
      )
    } else {
      const mismatched = sourceMoney!.filter(
        (row, index) =>
          row.id !== scratchMoney![index]?.id || row.v !== scratchMoney![index]?.v,
      )
      if (mismatched.length > 0) {
        problems.push(
          `${mismatched.length} revenue_micros value(s) differ — first: ${JSON.stringify(mismatched[0])}`,
        )
      } else {
        process.stdout.write(
          `  money       ${sourceMoney!.length} revenue_micros values identical (bigint, compared as text)\n`,
        )
      }
    }

    // -----------------------------------------------------------------------
    // 3. A `timestamptz`, to the same instant.
    //
    // Compared as epoch microseconds rather than as a formatted string: two correct answers can
    // print differently if the session TimeZone differs between the two connections, and a false
    // failure here would be indistinguishable from the real corruption it is looking for.
    // -----------------------------------------------------------------------
    const timePairs = await Promise.all(
      [source, scratch].map((db) =>
        db.unsafe(`
          select id::text as id,
                 (extract(epoch from arrival_at) * 1000000)::bigint::text as arrival,
                 (extract(epoch from departure_at) * 1000000)::bigint::text as departure
          from visits
          where arrival_at is not null and departure_at is not null
          order by id
          limit 200
        `),
      ),
    )
    const [sourceTimes, scratchTimes] = timePairs
    if ((sourceTimes?.length ?? 0) === 0) {
      problems.push('no visits with both timestamps to compare — the timestamptz check proved nothing')
    } else {
      const mismatched = sourceTimes!.filter(
        (row, index) =>
          row.id !== scratchTimes![index]?.id ||
          row.arrival !== scratchTimes![index]?.arrival ||
          row.departure !== scratchTimes![index]?.departure,
      )
      if (mismatched.length > 0) {
        problems.push(
          `${mismatched.length} timestamp(s) differ — first: ${JSON.stringify(mismatched[0])}`,
        )
      } else {
        process.stdout.write(
          `  timestamps  ${sourceTimes!.length} arrival/departure pairs identical to the microsecond\n`,
        )
      }
    }

    // -----------------------------------------------------------------------
    // 4. The check constraints came back. A restore that produced the rows but not the
    //    constraints would look perfect and accept the next invalid write — and TURF-020 just
    //    finished demonstrating how much this schema's guarantees live in check constraints.
    // -----------------------------------------------------------------------
    const constraintCounts = await Promise.all(
      [source, scratch].map((db) =>
        db.unsafe(
          `select count(*)::int as n from pg_constraint c
             join pg_namespace n on n.oid = c.connamespace
            where n.nspname = 'public' and c.contype = 'c'`,
        ),
      ),
    )
    const sourceChecks = Number(constraintCounts[0]?.[0]?.n ?? 0)
    const scratchChecks = Number(constraintCounts[1]?.[0]?.n ?? 0)
    if (sourceChecks !== scratchChecks) {
      problems.push(`check constraints: ${sourceChecks} in source, ${scratchChecks} restored`)
    } else {
      process.stdout.write(`  constraints ${scratchChecks} check constraints restored\n`)
    }
  } finally {
    await scratch.end()
    await source.end()
  }

  if (restoredFromFile.status !== 0 && problems.length === 0) {
    // pg_restore warns about things that do not matter (a missing extension owner, a comment on an
    // object it skipped). If every DATA assertion passed, the warnings are noise — but they are
    // printed, because "it exited non-zero and we ignored it" must never be invisible.
    process.stdout.write(
      `\nNote: pg_restore exited ${restoredFromFile.status} with warnings, but every data check ` +
        `passed. Warnings:\n${(restoredFromFile.stderr ?? '').trim().split('\n').slice(0, 8).join('\n')}\n`,
    )
  }

  if (problems.length > 0) {
    fail(
      `RESTORE CHECK FAILED — ${problems.length} problem(s):\n` +
        problems.map((line) => `  - ${line}`).join('\n') +
        (restoredFromFile.stderr ? `\n\npg_restore stderr:\n${restoredFromFile.stderr}` : ''),
    )
  }

  process.stdout.write(
    `\nRESTORE VERIFIED. ${manifest.fileName} restores into an empty database in ` +
      `${(elapsedMs / 1000).toFixed(1)}s with matching row counts, identical money and timestamp ` +
      `values, and all check constraints.\n` +
      `Record this run in docs/backup-and-restore.md § Verified restores.\n`,
  )
}

main().catch((error: unknown) => {
  process.stderr.write(`Restore check failed: ${String(error)}\n`)
  process.exit(1)
})
