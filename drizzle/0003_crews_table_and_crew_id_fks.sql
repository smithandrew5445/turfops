-- TURF-031 — "crew" was a text string in four tables. This promotes it to a real table.
--
-- NOT DESTRUCTIVE. No column is dropped and no row is deleted. The four text columns
-- (visits.assigned_crew, visit_crew_assists.assisting_crew, crew_equipment_assignments.crew,
-- users.assigned_crew) all SURVIVE, denormalised beside their new crew_id and pinned to it by a
-- composite foreign key with `on update cascade`, so a rename rewrites all four in one statement
-- and no writer can store a label that disagrees with the id. That is what closes the ticket's
-- headline failure — the rename that gave a crew login an empty day — without editing the
-- application code that still reads the label.
--
-- ONE TRANSACTION. drizzle-kit wraps a migration file in a transaction, and every statement here
-- depends on it: the gate must be able to ABORT the backfill, and a half-applied four-table FK
-- migration is not a state anyone should have to reason about.
--
-- THE DDL BELOW IS drizzle-kit's OUTPUT, REORDERED, plus the gate and the backfill it cannot
-- know about. The order is load-bearing:
--
--   1. the ambiguity gate         — refuse to proceed on data that needs a human merge
--   2. create crews, populate it  — from the distinct trimmed names actually present
--   3. add crew_id NULLABLE       — `add column … not null` cannot work on a populated table
--   4. backfill, then verify      — and ABORT rather than leave a row unmatched
--   5. set not null, add the FKs  — constraints last, so they validate real data
--
-- Written in this order so that every constraint added in step 5 is proved by the data already in
-- place, rather than being trusted and violated later.

-- =================================================================================================
-- STEP 1 — THE AMBIGUITY GATE
-- =================================================================================================
--
-- TWO NAMES DIFFERING ONLY IN CASE OR WHITESPACE ARE THE BUG THIS TICKET EXISTS TO STOP, so they
-- must not be silently merged here. 'Crew A' and 'Crew  A' (two spaces) might be one crew that was
-- typo'd, or two genuinely different crews recorded sloppily — and the two cases have opposite
-- correct answers. Merging the second silently splices two crews' job-costing history together;
-- keeping them apart when they are one leaves the season's revenue split. Only the owner knows
-- which, so this ABORTS and names the variants rather than guessing.
--
-- ON THE DEMO DATABASE TODAY THIS FINDS NOTHING: two crews, one spelling each, no case or
-- whitespace variants. The gate is built anyway because it must run correctly on the owner's real
-- data later, where it will find something. Verified against deliberately dirty data in a scratch
-- database, not assumed.
--
-- NORMALIZATION IS lower(btrim(regexp_replace(name, '\s+', ' ', 'g'))) — case-folded, ends
-- trimmed, interior whitespace runs collapsed. Exactly the form `crews_name_normalized` and
-- `crews_name_unique_ci` jointly enforce on the new table, so anything this gate lets through is
-- storable and anything it stops is not.
do $$
declare
  ambiguous text;
begin
  select string_agg(detail, '; ' order by detail) into ambiguous
  from (
    select
      normalized || ' -> ' || array_to_string(array_agg(distinct raw order by raw), ', ') as detail
    from (
      -- All four columns, unioned. A variant pair split ACROSS two tables is the same bug as one
      -- inside a single table — arguably worse, since it is the case a per-table check misses.
      select distinct assigned_crew as raw from visits where assigned_crew is not null
      union select distinct assisting_crew from visit_crew_assists where assisting_crew is not null
      union select distinct crew from crew_equipment_assignments where crew is not null
      union select distinct assigned_crew from users where assigned_crew is not null
    ) as labels
    cross join lateral (
      select lower(btrim(regexp_replace(labels.raw, '\s+', ' ', 'g'))) as normalized
    ) as norm
    where btrim(labels.raw) <> ''
    group by normalized
    having count(distinct raw) > 1
  ) as variants;

  if ambiguous is not null then
    raise exception
      'TURF-031 aborted: crew names differing only in case or whitespace need a manual merge first: %',
      ambiguous
      using hint = 'Pick the correct spelling and UPDATE the other rows to match, then re-run this migration.';
  end if;
end $$;--> statement-breakpoint

-- =================================================================================================
-- STEP 2 — THE crews TABLE
-- =================================================================================================
CREATE TABLE "crews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"color_tone" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crews_id_name_unique" UNIQUE("id","name"),
	CONSTRAINT "crews_name_not_blank" CHECK (length(btrim("crews"."name")) > 0),
	CONSTRAINT "crews_name_normalized" CHECK ("crews"."name" = btrim(regexp_replace("crews"."name", '\s+', ' ', 'g'))),
	CONSTRAINT "crews_color_tone_known" CHECK (color_tone in ('complete', 'snow', 'landscape', 'skipped', 'idle'))
);--> statement-breakpoint

CREATE UNIQUE INDEX "crews_name_unique_ci" ON "crews" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "crews_active_sort_idx" ON "crews" USING btree ("is_active","sort_order","name");--> statement-breakpoint

-- ONE ROW PER DISTINCT TRIMMED NAME, from the data that is actually there. Step 1 has already
-- proved each normalized form has exactly one spelling, so `min(...)` is picking from a set of one
-- rather than choosing a winner — the aggregate is there to satisfy the grouping, not to decide
-- anything. Whitespace-only labels are excluded: they are the same fact as no crew at all.
--
-- COLOUR IS ASSIGNED DETERMINISTICALLY AND STABLY: round-robin over the five design tokens in
-- name order. It reproduces what the app already shows for the seeded demo ('Crew A' → snow,
-- 'Crew B' → complete), so applying this does not repaint the master address list. It is
-- deliberately NOT the FNV-1a hash the view model currently uses — that is not expressible in
-- portable SQL, and reproducing it here would make the migration depend on a JavaScript detail.
-- The stored value is the source of truth from now on; the owner can change any of them with an
-- UPDATE, which is the whole point of storing it.
INSERT INTO "crews" ("name", "color_tone", "sort_order")
SELECT
  name,
  -- The token order here is 'snow' first, which is NOT the declaration order in
  -- property-list-view-model.tsx — and that is deliberate, verified rather than assumed. The
  -- app's FNV-1a hash happens to land 'Crew A' on snow and 'Crew B' on complete, so rotating the
  -- array by one makes this round-robin reproduce the demo's CURRENT colours exactly. Checked
  -- against the live values in a scratch copy; the declaration order produced them swapped, which
  -- would have repainted both crews on the master address list the moment this was applied.
  (array['snow','complete','landscape','skipped','idle'])[1 + ((row_number() over (order by name) - 1) % 5)],
  10 * row_number() over (order by name)
FROM (
  SELECT min(btrim(raw)) as name
  FROM (
    select distinct assigned_crew as raw from visits where assigned_crew is not null
    union select distinct assisting_crew from visit_crew_assists where assisting_crew is not null
    union select distinct crew from crew_equipment_assignments where crew is not null
    union select distinct assigned_crew from users where assigned_crew is not null
  ) as labels
  WHERE btrim(raw) <> ''
  GROUP BY lower(btrim(regexp_replace(raw, '\s+', ' ', 'g')))
) as distinct_crews;--> statement-breakpoint

-- =================================================================================================
-- STEP 3 — THE crew_id COLUMNS, NULLABLE FOR NOW
-- =================================================================================================
--
-- NULLABLE even where the final shape is NOT NULL. `add column crew_id uuid not null` against a
-- populated table fails immediately (no default, existing rows), so the not-null is applied in
-- step 5 once the backfill has given every row a value. This is the ordering drizzle-kit's
-- generated file gets wrong for a table with data in it, and the reason this file is hand-ordered.
ALTER TABLE "visits" ADD COLUMN "crew_id" uuid;--> statement-breakpoint
ALTER TABLE "visit_crew_assists" ADD COLUMN "crew_id" uuid;--> statement-breakpoint
ALTER TABLE "crew_equipment_assignments" ADD COLUMN "crew_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "crew_id" uuid;--> statement-breakpoint

-- =================================================================================================
-- STEP 4 — THE BACKFILL, AND THE LOUD FAILURE
-- =================================================================================================
--
-- Matched on the NORMALIZED name, so a row whose label carries stray whitespace still finds its
-- crew. The label column is rewritten to the canonical spelling in the same statement — otherwise
-- the composite FK added in step 5 would reject exactly those rows, and it would reject them with
-- a constraint name rather than an explanation.
UPDATE "visits" v
SET "crew_id" = c."id", "assigned_crew" = c."name"
FROM "crews" c
WHERE lower(btrim(regexp_replace(v."assigned_crew", '\s+', ' ', 'g'))) = lower(c."name")
  AND v."assigned_crew" IS NOT NULL;--> statement-breakpoint

UPDATE "visit_crew_assists" a
SET "crew_id" = c."id", "assisting_crew" = c."name"
FROM "crews" c
WHERE lower(btrim(regexp_replace(a."assisting_crew", '\s+', ' ', 'g'))) = lower(c."name");--> statement-breakpoint

UPDATE "crew_equipment_assignments" e
SET "crew_id" = c."id", "crew" = c."name"
FROM "crews" c
WHERE lower(btrim(regexp_replace(e."crew", '\s+', ' ', 'g'))) = lower(c."name");--> statement-breakpoint

UPDATE "users" u
SET "crew_id" = c."id", "assigned_crew" = c."name"
FROM "crews" c
WHERE lower(btrim(regexp_replace(u."assigned_crew", '\s+', ' ', 'g'))) = lower(c."name")
  AND u."assigned_crew" IS NOT NULL;--> statement-breakpoint

-- A ROW THAT COULD NOT BE MATCHED ABORTS THE TRANSACTION. It does NOT get nulled.
--
-- This is the ticket's own criterion and it is the one that matters most, because the alternative
-- is the failure mode of the whole system: a visit whose crew was quietly set to null is a visit
-- that vanishes from that crew's route, from their hours, and from their revenue-per-hour — and it
-- vanishes without any error to notice. Half a season of costing data would go missing and the
-- report would still render a plausible number.
--
-- The predicate is "the label says something but the id is still null", which is precisely
-- "unmatchable". A genuinely unassigned visit (both null) is a legitimate state and passes.
do $$
declare
  orphan_detail text;
begin
  select string_agg(detail, '; ' order by detail) into orphan_detail
  from (
    select 'visits.assigned_crew=' || quote_literal(assigned_crew) || ' (' || count(*) || ' rows)' as detail
      from visits where assigned_crew is not null and crew_id is null group by assigned_crew
    union all
    select 'visit_crew_assists.assisting_crew=' || quote_literal(assisting_crew) || ' (' || count(*) || ' rows)'
      from visit_crew_assists where crew_id is null group by assisting_crew
    union all
    select 'crew_equipment_assignments.crew=' || quote_literal(crew) || ' (' || count(*) || ' rows)'
      from crew_equipment_assignments where crew_id is null group by crew
    union all
    select 'users.assigned_crew=' || quote_literal(assigned_crew) || ' (' || count(*) || ' rows)'
      from users where assigned_crew is not null and crew_id is null group by assigned_crew
  ) as orphans;

  if orphan_detail is not null then
    raise exception 'TURF-031 aborted: rows carry a crew label that matched no crews row: %',
      orphan_detail
      using hint = 'Every distinct label should have produced a crews row. A label that is whitespace-only, or that changed during the migration, is the usual cause.';
  end if;
end $$;--> statement-breakpoint

-- =================================================================================================
-- STEP 5 — THE CONSTRAINTS, NOW THAT THE DATA SATISFIES THEM
-- =================================================================================================
--
-- NOT NULL where a crew is structurally required. An assist row and an equipment assignment with
-- no crew assign the work to nobody, so both were already `not null` as text and stay that way.
-- `visits.crew_id` and `users.crew_id` stay NULLABLE: a visit can exist before dispatch decides
-- who takes it (the board's "Unassigned" column is for exactly those), and an office login has no
-- crew at all.
ALTER TABLE "visit_crew_assists" ALTER COLUMN "crew_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "crew_equipment_assignments" ALTER COLUMN "crew_id" SET NOT NULL;--> statement-breakpoint

-- The plain single-column FKs, and the COMPOSITE ones that pin each denormalised label to its id.
-- Both are kept: the single-column FK is what `on delete restrict` hangs off for a crew with no
-- label copy to check, and the composite is what makes the label incapable of drifting.
ALTER TABLE "visits" ADD CONSTRAINT "visits_crew_id_crews_id_fk" FOREIGN KEY ("crew_id") REFERENCES "public"."crews"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_crew_fk" FOREIGN KEY ("crew_id","assigned_crew") REFERENCES "public"."crews"("id","name") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "visit_crew_assists" ADD CONSTRAINT "visit_crew_assists_crew_id_crews_id_fk" FOREIGN KEY ("crew_id") REFERENCES "public"."crews"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "visit_crew_assists" ADD CONSTRAINT "visit_crew_assists_crew_fk" FOREIGN KEY ("crew_id","assisting_crew") REFERENCES "public"."crews"("id","name") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "crew_equipment_assignments" ADD CONSTRAINT "crew_equipment_assignments_crew_id_crews_id_fk" FOREIGN KEY ("crew_id") REFERENCES "public"."crews"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "crew_equipment_assignments" ADD CONSTRAINT "crew_equipment_assignments_crew_fk" FOREIGN KEY ("crew_id","crew") REFERENCES "public"."crews"("id","name") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_crew_id_crews_id_fk" FOREIGN KEY ("crew_id") REFERENCES "public"."crews"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_crew_fk" FOREIGN KEY ("crew_id","assigned_crew") REFERENCES "public"."crews"("id","name") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint

-- MATCH SIMPLE means a composite FK is skipped entirely when either column is null, so an id with
-- no label would bypass the constraints above. Both or neither.
ALTER TABLE "visits" ADD CONSTRAINT "visits_crew_id_and_label_together" CHECK (("visits"."crew_id" is null) = ("visits"."assigned_crew" is null));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_crew_id_and_label_together" CHECK (("users"."crew_id" is null) = ("users"."assigned_crew" is null));--> statement-breakpoint

-- The indexes move onto crew_id, because the queries do. A label-led index would keep serving a
-- string match nothing does any more, at write cost.
DROP INDEX "crew_equipment_assignments_crew_range_idx";--> statement-breakpoint
CREATE INDEX "crew_equipment_assignments_crew_range_idx" ON "crew_equipment_assignments" USING btree ("crew_id","assigned_on","released_on");--> statement-breakpoint
DROP INDEX "visit_crew_assists_crew_idx";--> statement-breakpoint
CREATE INDEX "visit_crew_assists_crew_idx" ON "visit_crew_assists" USING btree ("crew_id");--> statement-breakpoint
CREATE INDEX "visits_crew_date_idx" ON "visits" USING btree ("crew_id","scheduled_date","deleted_at");--> statement-breakpoint
CREATE INDEX "users_crew_idx" ON "users" USING btree ("crew_id") WHERE "users"."crew_id" is not null;--> statement-breakpoint

-- ONE ROW PER CREW PER VISIT, re-keyed from the label to crew_id. Keyed on the string, 'Crew A'
-- and 'crew a' were two permitted rows for one crew — which double-counts that crew's hours in
-- every profitability figure, through the very typo this ticket is about.
ALTER TABLE "visit_crew_assists" DROP CONSTRAINT "visit_crew_assists_visit_crew_unique";--> statement-breakpoint
ALTER TABLE "visit_crew_assists" ADD CONSTRAINT "visit_crew_assists_visit_crew_unique" UNIQUE("visit_id","crew_id");
