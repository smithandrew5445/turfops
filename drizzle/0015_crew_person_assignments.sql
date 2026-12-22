CREATE TABLE "crew_person_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"crew_id" uuid NOT NULL,
	"crew" text NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"employment_type" text NOT NULL,
	"assigned_on" date NOT NULL,
	"released_on" date,
	"assigned_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crew_person_assignments_names_normalized" CHECK ("crew_person_assignments"."first_name" <> '' and "crew_person_assignments"."last_name" <> ''
        and "crew_person_assignments"."first_name" = btrim(regexp_replace("crew_person_assignments"."first_name", '\s+', ' ', 'g'))
        and "crew_person_assignments"."last_name" = btrim(regexp_replace("crew_person_assignments"."last_name", '\s+', ' ', 'g'))),
	CONSTRAINT "crew_person_assignments_employment_type_known" CHECK (employment_type in ('employee', 'seasonal', 'subcontractor')),
	CONSTRAINT "crew_person_assignments_range_ordered" CHECK ("crew_person_assignments"."released_on" is null or "crew_person_assignments"."released_on" >= "crew_person_assignments"."assigned_on")
);
--> statement-breakpoint
ALTER TABLE "crew_person_assignments" ADD CONSTRAINT "crew_person_assignments_crew_id_crews_id_fk" FOREIGN KEY ("crew_id") REFERENCES "public"."crews"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "crew_person_assignments" ADD CONSTRAINT "crew_person_assignments_assigned_by_user_id_users_id_fk" FOREIGN KEY ("assigned_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "crew_person_assignments" ADD CONSTRAINT "crew_person_assignments_crew_fk" FOREIGN KEY ("crew_id","crew") REFERENCES "public"."crews"("id","name") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "crew_person_assignments_crew_range_idx" ON "crew_person_assignments" USING btree ("crew_id","assigned_on","released_on");--> statement-breakpoint
CREATE UNIQUE INDEX "crew_person_assignments_one_open_per_person" ON "crew_person_assignments" USING btree ("crew_id",lower("first_name"),lower("last_name")) WHERE "crew_person_assignments"."released_on" is null;