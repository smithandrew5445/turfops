import postgres from 'postgres'

/**
 * A CROSS-FILE MUTEX ON THE SEEDED DAY, because `mode: 'serial'` cannot provide one (TURF-046).
 *
 * THE RACE THIS CLOSES. Two spec files mutate today's seeded route — `offline-queue.spec.ts` and
 * `crew-size.spec.ts` — both in the `field-mobile` project. `fullyParallel: true` puts two FILES in
 * two WORKERS, and `test.describe.configure({ mode: 'serial' })` is file-scoped: it orders tests
 * within one worker and does nothing across workers. So:
 *
 *   worker A  crew-size: drives the current stop to `complete` ──────────────────────
 *   worker B  offline-queue: needs a startable stop ── finds none ── FAILS
 *
 * Measured, and the reason this file exists rather than a comment: running those two files together
 * failed 2 of 3 times (`crew-size.spec.ts` closing the stop `offline-queue.spec.ts:170` then could not
 * find), while `--workers=1` passed 3 of 3. The failing file alternated by timing, which is why the
 * suite's failing subset moved on every run and looked like flake rather than contention.
 *
 * `restore-visits.ts` is NOT at fault and needs no change — its rewrite from snapshot to
 * seed-derived is sound and idempotent. But a cleanup routine runs AFTER a test; it cannot stop two
 * tests from fighting over the same rows WHILE they run. That is a different problem and needs a lock.
 *
 * WHY A POSTGRES ADVISORY LOCK rather than a file lock or a merged spec file. Merging the two files
 * into one would work — same worker, genuinely serial — but it would fuse two unrelated features into
 * one 900-line spec purely to satisfy the runner, and the next spec that touches the seeded day would
 * have to be fused in too. The lock scales: any spec that mutates today's route wraps itself, and the
 * database is the one thing every worker already shares. `pg_advisory_lock` is session-scoped and
 * released explicitly, so a crashed worker's lock dies with its connection rather than wedging the
 * suite — which a lock file in the repo would not.
 *
 * Plain Postgres, no extension: advisory locks are core, so this costs the portability budget nothing.
 */

/**
 * An arbitrary but STABLE key. Any two callers must pick the same number to exclude each other, and
 * it must not collide with an advisory lock taken anywhere else — nothing else in this project takes
 * one, so the only requirement is that this constant is written once and imported, never retyped.
 */
const SEEDED_DAY_LOCK_KEY = 460_046

/**
 * Run `body` while holding the seeded-day lock. Releases it even if `body` throws — a failed test
 * must not hold the mutex for the rest of the run, which would turn one failure into a whole-suite
 * timeout and hide the original cause.
 *
 * Takes its own connection deliberately: the lock is session-scoped, so it must live on a connection
 * this function controls for exactly as long as the critical section.
 */
export async function withSeededDayLock<T>(body: () => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the seeded-day lock needs the demo database.')

  const sql = postgres(url, { max: 1, onnotice: () => {} })
  try {
    // BLOCKS rather than failing fast. A `try_advisory_lock` returning false would mean deciding what
    // to do about it in every caller, and the honest answer is always "wait" — these are tests, and
    // waiting a few seconds for a sibling to finish is the entire point.
    await sql`select pg_advisory_lock(${SEEDED_DAY_LOCK_KEY})`
    try {
      return await body()
    } finally {
      await sql`select pg_advisory_unlock(${SEEDED_DAY_LOCK_KEY})`
    }
  } finally {
    await sql.end()
  }
}

/**
 * The connection HOLDING the lock, when a whole spec file claims the seeded day for its duration.
 *
 * Module-scoped, and that is safe here in a way it would not be in application code: Playwright gives
 * each worker its own module registry, so this is per-worker state by construction — one file, one
 * holder, no sharing.
 */
let holder: ReturnType<typeof postgres> | null = null

/**
 * Claim the seeded day for an entire spec file — call in `beforeAll`, and pair with
 * `releaseSeededDay` in `afterAll`.
 *
 * FILE-DURATION RATHER THAN PER-TEST, deliberately. Per-test locking would let a sibling file
 * interleave between two of this file's tests, and both of these specs depend on the route's state
 * persisting across their own tests (they are `mode: 'serial'` for exactly that reason). Holding it
 * for the file is effectively `--workers=1` for the specs that mutate the seeded day, and full
 * parallelism for everything else — which is the trade this suite wants: the mutating crew specs are
 * a handful of tests, and the other ~120 keep their speed.
 */
export async function claimSeededDay(): Promise<void> {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the seeded-day lock needs the demo database.')
  if (holder !== null) return

  const sql = postgres(url, { max: 1, onnotice: () => {} })
  await sql`select pg_advisory_lock(${SEEDED_DAY_LOCK_KEY})`
  holder = sql
}

/**
 * ONE LINE FOR A SPEC THAT DEPENDS ON TODAY'S ROUTE — call at the top of a `describe`.
 *
 * WHY THIS SHORTHAND EXISTS rather than each file writing its own `beforeAll`/`afterAll`: patching
 * files one at a time was whack-a-mole. Adding `timestamp-correction.spec.ts` — a third mutator of the
 * seeded day — produced a different failing READER on almost every run: the touch-floor sweep, then a
 * tablet-orientation layout, then a board assertion. Each one passed alone, each looked like a
 * different bug, and each was the same contention.
 *
 * THE RULE IS NOT "WRITERS TAKE THE LOCK". It is "anything whose assertions depend on the seeded day's
 * SHAPE takes the lock" — because a reader that runs while a sibling has the current stop closed out
 * sees the empty state and fails on a control that is correctly absent. Readers are the majority of the
 * affected specs and were the last to be noticed.
 *
 * Costs the suite nothing measurable: the locked specs run one-at-a-time against one database, which
 * they effectively did anyway, while the ~110 specs that do not touch today's route keep full
 * parallelism.
 */
export function usesSeededDay(test: {
  beforeAll: (fn: () => Promise<void>) => void
  afterAll: (fn: () => Promise<void>) => void
}): void {
  test.beforeAll(async () => {
    await claimSeededDay()
  })
  test.afterAll(async () => {
    await releaseSeededDay()
  })
}

/** Release the file-duration claim. Safe to call when nothing is held. */
export async function releaseSeededDay(): Promise<void> {
  if (holder === null) return
  const sql = holder
  holder = null
  try {
    await sql`select pg_advisory_unlock(${SEEDED_DAY_LOCK_KEY})`
  } finally {
    // Ending the connection would release the lock anyway; the explicit unlock above is so the intent
    // is readable in a query log rather than inferred from a disconnect.
    await sql.end()
  }
}
