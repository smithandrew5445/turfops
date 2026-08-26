ALTER TABLE "equipment" ADD CONSTRAINT "equipment_id_category_unique" UNIQUE("id","category");
--> statement-breakpointCREATE TYPE "public"."odometer_source" AS ENUM('manual', 'telematics');--> statement-breakpoint
CREATE TABLE "equipment_daily_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"equipment_id" uuid NOT NULL,
	"equipment_category" "equipment_category" NOT NULL,
	"log_date" date NOT NULL,
	"odometer_start_miles" integer,
	"odometer_start_source" "odometer_source",
	"odometer_end_miles" integer,
	"odometer_end_source" "odometer_source",
	"note" text,
	"recorded_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "equipment_daily_logs_equipment_date_unique" UNIQUE("equipment_id","log_date"),
	CONSTRAINT "equipment_daily_logs_category_has_odometer" CHECK ("equipment_daily_logs"."equipment_category" in ('truck', 'skid_steer')),
	CONSTRAINT "equipment_daily_logs_start_paired" CHECK (("equipment_daily_logs"."odometer_start_miles" is null) = ("equipment_daily_logs"."odometer_start_source" is null)),
	CONSTRAINT "equipment_daily_logs_end_paired" CHECK (("equipment_daily_logs"."odometer_end_miles" is null) = ("equipment_daily_logs"."odometer_end_source" is null)),
	CONSTRAINT "equipment_daily_logs_at_least_one_reading" CHECK (("equipment_daily_logs"."odometer_start_miles" is not null) or ("equipment_daily_logs"."odometer_end_miles" is not null)),
	CONSTRAINT "equipment_daily_logs_start_plausible" CHECK ("equipment_daily_logs"."odometer_start_miles" is null or ("equipment_daily_logs"."odometer_start_miles" >= 0 and "equipment_daily_logs"."odometer_start_miles" <= 2000000)),
	CONSTRAINT "equipment_daily_logs_end_plausible" CHECK ("equipment_daily_logs"."odometer_end_miles" is null or ("equipment_daily_logs"."odometer_end_miles" >= 0 and "equipment_daily_logs"."odometer_end_miles" <= 2000000)),
	CONSTRAINT "equipment_daily_logs_end_not_before_start" CHECK ("equipment_daily_logs"."odometer_start_miles" is null or "equipment_daily_logs"."odometer_end_miles" is null or "equipment_daily_logs"."odometer_end_miles" >= "equipment_daily_logs"."odometer_start_miles")
);
--> statement-breakpoint
ALTER TABLE "equipment_daily_logs" ADD CONSTRAINT "equipment_daily_logs_equipment_id_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipment"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "equipment_daily_logs" ADD CONSTRAINT "equipment_daily_logs_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "equipment_daily_logs" ADD CONSTRAINT "equipment_daily_logs_equipment_fk" FOREIGN KEY ("equipment_id","equipment_category") REFERENCES "public"."equipment"("id","category") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "equipment_daily_logs_date_equipment_idx" ON "equipment_daily_logs" USING btree ("log_date","equipment_id");