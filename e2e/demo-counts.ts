import postgres from 'postgres'

/**
 * "HOW MANY SEEDED VISITS ARE THERE" — one definition, shared, because two specs answering it
 * differently is what made the office suite flaky (TURF-046).
 *
 * THE BUG THIS EXISTS TO PREVENT, in full, because it cost a diagnosis twice. `board.spec.ts` had
 * this query right and documented why at length; `visit-scheduling.spec.ts` had its own copy that
 * read:
 *
 *     where crew_note is null or crew_note not like 'E2E-...%'
 *
 * `crew_note is null` is the defect. **A reschedule creates a REPLACEMENT visit, and the replacement
 * inherits no crew note** — by design, since a note about the rained-out attempt does not describe
 * the new one. So the replacement has a null note and a note-keyed filter counts it as SEEDED DATA.
 *
 * The suite is `fullyParallel`, so `board.spec.ts` is genuinely rescheduling its own visits in one
 * worker while `visit-scheduling.spec.ts` counts in another. Board's replacement row lands between
 * visit-scheduling's before and after reads, and the count comes back 72 against a demo it never
 * touched. Which spec fails depends on worker timing, so the failing subset moved on every run —
 * exactly the kind of red that gets rerun rather than read. Measured: instrumenting the database
 * mid-run caught the row in the act, `board-move`'s replacement with a null note.
 *
 * THE REPLACEMENT IS FOUND THE WAY THE CLEANUP FINDS IT — through the marked original's
 * `rescheduled_to_visit_id`, the one link between them, which is why cleanup must clear the pointer
 * before deleting its target.
 *
 * AND IT EXCLUDES EVERY SPEC'S ROWS, not only the calling file's — `E2E-%`, not one file's marker.
 * That is not sloppiness about ownership: the claim being made is "the SEEDED rows are unchanged",
 * and no seeded row's note begins with E2E. Scoping to one marker reintroduces the same intermittent
 * failure from the other direction.
 *
 * Deliberately raw `postgres` rather than the Drizzle client, matching every other e2e helper: that
 * module is `server-only` and carries the hot-reload pool singleton, neither of which belongs in a
 * Playwright worker.
 */
export async function countSeededVisits(): Promise<number> {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the e2e count helpers read the demo database.')
  const sql = postgres(url, { max: 1, onnotice: () => {} })
  try {
    const rows = await sql`
      with mine as (
        select id from visits where crew_note like 'E2E-%'
        union
        select rescheduled_to_visit_id from visits
          where crew_note like 'E2E-%' and rescheduled_to_visit_id is not null
      )
      select count(*)::int as n from visits where id not in (select id from mine)
    `
    return Number(rows[0]?.n ?? 0)
  } finally {
    await sql.end()
  }
}
