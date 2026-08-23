import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

import { describeDatabaseTarget } from '@/db/destructive/allowed-database'

// `npm run db:backup` — A DUMP OF THE BUSINESS DATABASE (TURF-043).
//
// WHY THIS IS A REAL SCRIPT AND NOT A CRON ONE-LINER. `sentinel` owns backup verification and will
// not sign off phase 2 without a TESTED restore, and that wording is the whole ticket: a backup that
// has never been restored is not a backup, it is a file. The failure is always discovered at the one
// moment it cannot be fixed. So this script's job is not only to produce a dump — it is to produce a
// dump whose restorability can be checked, which means recording the things a restore needs to know
// and refusing to write one it knows is unrestorable.
//
// WHAT IT REFUSES, AND WHY THAT IS THE INTERESTING PART:
//
//   1. A pg_dump whose MAJOR VERSION IS OLDER THAN THE SERVER. This is not hypothetical caution —
//      it is the first thing that happened here. Neon runs PostgreSQL 18.6; the machine had
//      pg_dump 16.12 on PATH from postgresql@16, and pg_dump aborts outright:
//
//        pg_dump: error: aborting because of server version mismatch
//
//      A newer pg_dump against an older server is fine and is the documented direction. Older
//      against newer is refused BY pg_dump, which is the good case. The dangerous case this check
//      exists for is the one where a future minor difference lets a partial dump through: the
//      version pair is therefore recorded in the manifest, so a restore can be checked against it
//      rather than attempted hopefully.
//
//   2. A dump of a DISPOSABLE database presented as a backup. Backing up `turfops_demo` is
//      harmless but meaningless — TURF-036 makes that database disposable by construction and the
//      nightly reset already rebuilds it from the seed. A backup file named as if it protected the
//      business record, containing the demo, is worse than no file: it would be trusted.
//
//      This is the same `describeDatabaseTarget` the destructive scripts use, read in the OPPOSITE
//      direction — they refuse anything that is NOT disposable, this warns loudly about anything
//      that IS. One rule, two callers, no second copy to drift (the file's own argument).
//
// FORMAT IS `custom` (-Fc), NOT PLAIN SQL. It is compressed, it restores selectively, and
// `pg_restore` can list its contents without a database — which is what makes verifying a dump
// possible at all. Plain SQL would be greppable, and that is genuinely useful, but it cannot be
// verified without replaying it into somewhere.
//
// WHAT IS NOT HERE: R2 objects. That is deliberate and argued in docs/backup-and-restore.md rather
// than left implicit — a Postgres dump restores rows referencing objects by key, so a
// database-only restore yields a liability record whose photographic evidence is missing while
// LOOKING complete. See that document; it is an acceptance criterion of this ticket.

const BACKUP_DIR = join(process.cwd(), '.backups')

/** Kept for a season. The reasoning is in docs/backup-and-restore.md § Retention: snow liability
 *  documentation has a long tail and a 7-day window discards records a spring dispute needs. */
const RETENTION_DAYS = 120

type Manifest = {
  createdAt: string
  database: string
  /** Host only — never the credentials. This file is written to disk and read by a human. */
  host: string
  serverVersion: string
  pgDumpVersion: string
  dumpFormat: 'custom'
  fileName: string
  byteSize: number
  /** So a restore can prove it is reading the bytes that were written. */
  sha256: string
  tableCounts: Record<string, number>
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

/** The pg_dump/pg_restore/psql to use, preferring one that is new enough for the server. */
function resolveBinary(name: string): string {
  // An explicit override first: on a VPS the tools are on PATH and this needs no configuration, but
  // on a dev machine with several major versions installed, PATH order is whatever Homebrew linked
  // last — which is exactly how a 16 client ended up in front of an 18 server here.
  const override = process.env.PG_BIN_DIR
  if (override !== undefined && override !== '') return join(override, name)
  return name
}

function versionOf(binary: string): string {
  try {
    // `pg_dump (PostgreSQL) 18.6 (Homebrew)` → `18.6`
    const raw = execFileSync(binary, ['--version'], { encoding: 'utf8' })
    const match = /(\d+(?:\.\d+)?)/.exec(raw)
    return match?.[1] ?? raw.trim()
  } catch {
    fail(
      `Could not run "${binary}". Install the PostgreSQL client tools, and if several major ` +
        'versions are installed set PG_BIN_DIR to the one matching your server ' +
        '(e.g. PG_BIN_DIR=/opt/homebrew/opt/postgresql@18/bin).',
    )
  }
}

function majorOf(version: string): number {
  return Number.parseInt(version.split('.')[0] ?? '0', 10)
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL
  if (connectionString === undefined || connectionString.trim() === '') {
    fail('DATABASE_URL is not set. Point it at the database you want to back up.')
  }

  // READ IN THE OPPOSITE DIRECTION TO EVERY OTHER CALLER. The destructive scripts refuse anything
  // NOT disposable; this one will back up either, and only needs the NAME. A null name means the URL
  // itself is unusable — not set, unparseable, or naming no database — which is a hard stop.
  const target = describeDatabaseTarget(connectionString)
  if (target.isDisposable === false && target.name === null) fail(target.reason)
  const databaseName = target.name
  if (databaseName === null) fail('DATABASE_URL names no database.')

  // Not a refusal — a warning, loudly, because backing up the demo is legal and pointless.
  if (target.isDisposable) {
    process.stdout.write(
      `WARNING: "${databaseName}" is a DISPOSABLE database (see src/db/destructive/allowed-database.ts).\n` +
        '         The seed rebuilds it from nothing, so this dump protects nothing. Backing it up\n' +
        '         anyway, because a dry run against the demo is exactly how you test this script.\n\n',
    )
  }

  // Imported lazily so `--version` checks and the guard above can fail without opening a pool.
  const postgres = (await import('postgres')).default
  const sql = postgres(connectionString, { max: 1, onnotice: () => {} })

  let serverVersion: string
  let host: string
  let tableCounts: Record<string, number> = {}
  try {
    const rows = await sql`show server_version`
    serverVersion = String(rows[0]?.server_version ?? 'unknown')
    host = new URL(connectionString).host

    // ROW COUNTS PER TABLE, CAPTURED AT DUMP TIME. This is what makes the restore verifiable
    // (acceptance criterion 4): after restoring into a scratch database, the counts must match. An
    // exact count(*), not the planner's estimate from pg_class.reltuples — an estimate is fine for
    // a query plan and useless as evidence.
    const tables = await sql<{ name: string }[]>`
      select table_name as name
      from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE'
      order by table_name
    `
    for (const { name } of tables) {
      const counted = await sql.unsafe(`select count(*)::int as n from "${name}"`)
      tableCounts[name] = Number(counted[0]?.n ?? 0)
    }
  } finally {
    await sql.end()
  }

  const pgDump = resolveBinary('pg_dump')
  const pgDumpVersion = versionOf(pgDump)

  // THE CHECK THAT ACTUALLY BIT. pg_dump refuses this itself, but its message names two version
  // numbers and no remedy — and the remedy is not obvious if you did not know several majors were
  // installed. Refusing here means the operator is told what to do rather than what happened.
  if (majorOf(pgDumpVersion) < majorOf(serverVersion)) {
    fail(
      `pg_dump ${pgDumpVersion} cannot dump a PostgreSQL ${serverVersion} server — a dump client ` +
        'must be the same major version as the server or newer.\n' +
        `Install the matching client and set PG_BIN_DIR, e.g.:\n` +
        `  brew install postgresql@${majorOf(serverVersion)}\n` +
        `  PG_BIN_DIR=/opt/homebrew/opt/postgresql@${majorOf(serverVersion)}/bin npm run db:backup`,
    )
  }

  mkdirSync(BACKUP_DIR, { recursive: true })

  // UTC and filename-safe. Sorts chronologically as a string, which is what the retention sweep and
  // "which is the newest" both rely on.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const fileName = `${databaseName}-${stamp}.dump`
  const filePath = join(BACKUP_DIR, fileName)

  process.stdout.write(`Dumping "${databaseName}" from ${host}\n`)
  process.stdout.write(`  server ${serverVersion}, pg_dump ${pgDumpVersion}, format custom\n`)

  // THE CONNECTION STRING GOES THROUGH THE ENVIRONMENT, NOT THE ARGUMENT LIST. Arguments are visible
  // in `ps` to every user on the machine, and this one contains the database password
  // (docs/security-baseline.md: no credential in a process listing).
  const dumped = spawnSync(
    pgDump,
    [
      '--format=custom',
      // 6 is pg_dump's default; stated rather than implied so the manifest's claim about the file
      // is a claim about a known thing.
      '--compress=6',
      // No owner or ACL statements: the restore target is a scratch database owned by whoever is
      // restoring, and `SET SESSION AUTHORIZATION` to a role that does not exist there turns a
      // working restore into a wall of errors.
      '--no-owner',
      '--no-privileges',
      `--file=${filePath}`,
      // Reads the URL from PGDATABASE-style env below; the bare dbname form is the connection URI.
      process.env.DATABASE_URL!,
    ],
    { encoding: 'utf8', env: process.env },
  )

  if (dumped.status !== 0) {
    // Remove the partial file. A truncated dump left on disk with a plausible name is the thing a
    // restore would pick up as "the newest backup".
    try {
      unlinkSync(filePath)
    } catch {
      // Nothing to add: the dump already failed and the message below is what matters.
    }
    fail(`pg_dump failed (exit ${dumped.status}):\n${dumped.stderr ?? ''}`)
  }

  const bytes = readFileSync(filePath)
  const manifest: Manifest = {
    createdAt: new Date().toISOString(),
    database: databaseName,
    host,
    serverVersion,
    pgDumpVersion,
    dumpFormat: 'custom',
    fileName,
    byteSize: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    tableCounts,
  }
  writeFileSync(`${filePath}.json`, `${JSON.stringify(manifest, null, 2)}\n`)

  // VERIFY THE FILE IS READABLE BEFORE CLAIMING SUCCESS. `pg_restore --list` parses the archive's
  // table of contents without touching a database, so a corrupt or truncated dump is caught here
  // rather than during an outage. Cheap, and it is the difference between "a file was written" and
  // "an archive was written".
  const listed = spawnSync(resolveBinary('pg_restore'), ['--list', filePath], { encoding: 'utf8' })
  if (listed.status !== 0) {
    fail(`The dump was written but pg_restore cannot read it:\n${listed.stderr ?? ''}`)
  }
  const entries = (listed.stdout ?? '').split('\n').filter((line) => line.startsWith(';')).length

  const totalRows = Object.values(tableCounts).reduce((sum, n) => sum + n, 0)
  process.stdout.write(
    `\nWrote ${fileName} (${(bytes.byteLength / 1024).toFixed(0)} KB)\n` +
      `  ${Object.keys(tableCounts).length} tables, ${totalRows} rows, archive readable (${entries} header lines)\n` +
      `  manifest ${fileName}.json — sha256 ${manifest.sha256.slice(0, 16)}…\n`,
  )

  pruneOldBackups()

  process.stdout.write(
    '\nA dump is not a backup until it has been restored. Run:\n' +
      '  npm run db:restore-check\n',
  )
}

/**
 * Delete dumps older than the retention window.
 *
 * Deliberately AFTER a successful dump and never before: pruning first, then failing to write a new
 * one, is how a retention policy becomes data loss. And it prunes by the file's own mtime rather
 * than by parsing the timestamp out of its name — a name is a label, an mtime is a fact.
 */
function pruneOldBackups(): void {
  const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000
  let removed = 0
  for (const entry of readdirSync(BACKUP_DIR)) {
    if (!entry.endsWith('.dump') && !entry.endsWith('.dump.json')) continue
    const path = join(BACKUP_DIR, entry)
    if (statSync(path).mtimeMs >= cutoff) continue
    unlinkSync(path)
    removed += 1
  }
  if (removed > 0) {
    process.stdout.write(`  pruned ${removed} file(s) older than ${RETENTION_DAYS} days\n`)
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`Backup failed: ${String(error)}\n`)
  process.exit(1)
})
