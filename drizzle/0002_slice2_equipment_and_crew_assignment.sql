CREATE TYPE "public"."equipment_category" AS ENUM('mower_zero_turn', 'mower_stander', 'mower_walk_behind', 'mower_push', 'trimmer', 'edger', 'blower', 'cutting_tool', 'aerator', 'dethatcher', 'sprayer', 'spreader', 'leaf_loader', 'plow', 'snow_pusher', 'salt_spreader', 'snow_blower', 'truck', 'trailer', 'skid_steer', 'other');--> statement-breakpoint
CREATE TYPE "public"."equipment_status" AS ENUM('active', 'in_repair', 'sold', 'retired');--> statement-breakpoint
CREATE TABLE "crew_equipment_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipment_id" uuid NOT NULL,
	"crew" text NOT NULL,
	"assigned_on" date NOT NULL,
	"released_on" date,
	"reason" text,
	"assigned_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crew_equipment_assignments_crew_not_blank" CHECK (length(btrim("crew_equipment_assignments"."crew")) > 0),
	CONSTRAINT "crew_equipment_assignments_range_ordered" CHECK ("crew_equipment_assignments"."released_on" is null or "crew_equipment_assignments"."released_on" >= "crew_equipment_assignments"."assigned_on")
);
--> statement-breakpoint
CREATE TABLE "equipment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"category" "equipment_category" NOT NULL,
	"parent_equipment_id" uuid,
	"division_id" uuid,
	"status" "equipment_status" DEFAULT 'active' NOT NULL,
	"make" text,
	"model" text,
	"year" integer,
	"serial_number" text,
	"deck_width_inches" integer,
	"purchase_price_micros" bigint,
	"purchase_date" date,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "equipment_name_not_blank" CHECK (length(btrim("equipment"."name")) > 0),
	CONSTRAINT "equipment_no_self_parent" CHECK ("equipment"."parent_equipment_id" is null or "equipment"."parent_equipment_id" <> "equipment"."id"),
	CONSTRAINT "equipment_deck_width_mowers_only" CHECK ("equipment"."deck_width_inches" is null
          or ("equipment"."category" in ('mower_zero_turn', 'mower_stander', 'mower_walk_behind', 'mower_push')
              and "equipment"."deck_width_inches" between 12 and 200)),
	CONSTRAINT "equipment_year_plausible" CHECK ("equipment"."year" is null or "equipment"."year" between 1900 and 2100),
	CONSTRAINT "equipment_purchase_price_non_negative" CHECK ("equipment"."purchase_price_micros" is null or "equipment"."purchase_price_micros" >= 0)
);
--> statement-breakpoint
ALTER TABLE "crew_equipment_assignments" ADD CONSTRAINT "crew_equipment_assignments_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "crew_equipment_assignments" ADD CONSTRAINT "crew_equipment_assignments_assigned_by_user_id_users_id_fk" FOREIGN KEY ("assigned_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_parent_equipment_id_equipment_id_fk" FOREIGN KEY ("parent_equipment_id") REFERENCES "public"."equipment"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_division_id_divisions_id_fk" FOREIGN KEY ("division_id") REFERENCES "public"."divisions"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "crew_equipment_assignments_equipment_idx" ON "crew_equipment_assignments" USING btree ("equipment_id","assigned_on" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "crew_equipment_assignments_crew_range_idx" ON "crew_equipment_assignments" USING btree ("crew","assigned_on","released_on");--> statement-breakpoint
CREATE UNIQUE INDEX "crew_equipment_assignments_one_open_per_equipment" ON "crew_equipment_assignments" USING btree ("equipment_id") WHERE "crew_equipment_assignments"."released_on" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "equipment_name_unique_ci" ON "equipment" USING btree (lower("name")) WHERE "equipment"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "equipment_list_idx" ON "equipment" USING btree ("deleted_at","status","category","name");--> statement-breakpoint
CREATE INDEX "equipment_division_idx" ON "equipment" USING btree ("division_id","deleted_at") WHERE "equipment"."division_id" is not null;--> statement-breakpoint
CREATE INDEX "equipment_deck_width_idx" ON "equipment" USING btree ("category","deck_width_inches") WHERE "equipment"."deck_width_inches" is not null;--> statement-breakpoint
CREATE INDEX "equipment_parent_idx" ON "equipment" USING btree ("parent_equipment_id","deleted_at") WHERE "equipment"."parent_equipment_id" is not null;