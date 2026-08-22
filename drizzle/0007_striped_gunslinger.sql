-- TURF-020: crew size, so `labor_hours` can be reconciled with the timestamps that define it.
--
-- `labor_hours` is DEFINED as (departure - arrival) x crew size, and crew size was nowhere in the
-- database. This adds it, on the VISIT rather than on `crews` (decided by TURF-031: crew
-- composition changes daily, and the question "two people for 3 hours or three for 2?" is a
-- question about one visit).
--
-- ORDER MATTERS IN THIS FILE, and it is why this migration is hand-edited rather than left as
-- drizzle-kit generated it. The generated version added `crew_size` and then immediately added
-- `visits_complete_requires_costing` demanding it be non-null on completed visits — with 53
-- completed rows still holding NULL. That fails on execution, and neither a mock nor
-- `drizzle-kit check` would catch it; only replaying the migration does (TURF-034). So the order is:
-- add the column, BACKFILL, then constrain.

-- 1. The columns.
ALTER TABLE "visits" ADD COLUMN "crew_size" smallint;--> statement-breakpoint
ALTER TABLE "visit_crew_assists" ADD COLUMN "assisting_crew_size" smallint;--> statement-breakpoint

-- 2. THE BACKFILL — recovered, not guessed.
--
-- This is the backfill decision the ticket asks to be recorded explicitly rather than left implicit
-- (criterion 7). Because `labor_hours = elapsed x crew_size` held by construction when these rows
-- were written, crew size is RECOVERABLE by inverting it: crew_size = labor_hours / elapsed_hours.
-- Verified against the 53 completed rows before writing this — every one recovers to a clean 1, 2
-- or 3, with a maximum drift from the nearest integer of 0.009, which is the numeric(6,2) rounding
-- of the original value and nothing else. No row is ambiguous.
--
-- A DEFAULT OF 1 WOULD HAVE BEEN THE WRONG ANSWER, and it is worth saying why: it would silently
-- assert every historical visit was a one-person job, which for the 47 two- and three-person rows
-- overstates those crews' revenue per worker-hour by 2-3x. That is exactly the unauditable number
-- TURF-020 exists to remove, reintroduced by the migration meant to fix it.
--
-- Zero-duration visits are excluded from the division and handled below. They are LEGAL — a
-- salt-only de-ice pass is 2-5 minutes and Start/Complete inside one minute truncates to 0.00
-- honestly (see resolveCompletion in src/domain/visits/status.ts) — but 0/0 recovers nothing, so
-- there is nothing to infer. None exist today; the guard is here so this file is correct against any
-- database, not only this one.
UPDATE "visits"
SET "crew_size" = GREATEST(1, LEAST(20, ROUND(
      "labor_hours" / (EXTRACT(epoch FROM ("departure_at" - "arrival_at")) / 3600.0)
    )))::smallint
WHERE "status" = 'complete'
  AND "crew_size" IS NULL
  AND "labor_hours" IS NOT NULL
  AND "arrival_at" IS NOT NULL
  AND "departure_at" IS NOT NULL
  AND "departure_at" > "arrival_at";--> statement-breakpoint

-- A completed visit that could not be recovered above (zero duration, or a missing timestamp) would
-- now fail `visits_complete_requires_costing`. Rather than let the migration die on a row it cannot
-- reason about, record the honest minimum: at least one person was there, because the visit
-- completed. Scoped to rows where recovery was impossible, so it never overwrites a real value.
UPDATE "visits"
SET "crew_size" = 1
WHERE "status" = 'complete' AND "crew_size" IS NULL;--> statement-breakpoint

-- 3. NOW the constraints, against data that already satisfies them.
ALTER TABLE "visits" ADD CONSTRAINT "visits_crew_size_plausible" CHECK ("visits"."crew_size" is null or ("visits"."crew_size" >= 1 and "visits"."crew_size" <= 20));--> statement-breakpoint

-- The reconciliation guard, and the point of the ticket. Asymmetric on purpose: below the product is
-- normal (breaks, a hand leaving early, travel inside the window all make true worked time LESS),
-- above it is impossible.
--
-- The tolerance has two measured parts. `5.0/60.0` INSIDE the multiplication, because arrival and
-- departure are themselves foreman-rounded to the nearest few minutes — a 4-minute salt pass can
-- round to a span of zero while three people honestly worked 0.20 hours, and that error scales with
-- headcount, so the term must be per-worker. `0.01` OUTSIDE it for numeric(6,2) storage rounding
-- (measured worst case 0.0034). Still refuses the ticket's own scenarios: 6.00 hours on a 3-hour
-- one-person visit, and 8.00 on a 2-hour three-person visit.
--
-- See the column comment in src/db/schema/visits.ts for the full reasoning.
ALTER TABLE "visits" ADD CONSTRAINT "visits_labor_hours_reconcile" CHECK ("visits"."labor_hours" is null
        or "visits"."crew_size" is null
        or "visits"."arrival_at" is null
        or "visits"."departure_at" is null
        or "visits"."labor_hours" <= (
          extract(epoch from ("visits"."departure_at" - "visits"."arrival_at")) / 3600.0 + 5.0 / 60.0
        ) * "visits"."crew_size" + 0.01);--> statement-breakpoint

ALTER TABLE "visit_crew_assists" ADD CONSTRAINT "visit_crew_assists_size_plausible" CHECK ("visit_crew_assists"."assisting_crew_size" is null or ("visit_crew_assists"."assisting_crew_size" >= 1 and "visit_crew_assists"."assisting_crew_size" <= 20));--> statement-breakpoint
ALTER TABLE "visit_crew_assists" ADD CONSTRAINT "visit_crew_assists_size_needs_hours" CHECK ("visit_crew_assists"."assisting_crew_size" is null or "visit_crew_assists"."labor_hours" is not null);--> statement-breakpoint

-- 4. Replace the costing guard so `crew_size` is required at `complete`.
ALTER TABLE "visits" DROP CONSTRAINT "visits_complete_requires_costing";--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_complete_requires_costing" CHECK ("visits"."status" <> 'complete' or (
            "visits"."arrival_at" is not null
        and "visits"."departure_at" is not null
        and "visits"."labor_hours" is not null
        and "visits"."crew_size" is not null
        and "visits"."assigned_crew" is not null
        and "visits"."completed_at" is not null
      ));
