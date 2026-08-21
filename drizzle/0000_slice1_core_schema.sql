CREATE TYPE "public"."user_role" AS ENUM('office', 'crew', 'customer');--> statement-breakpoint
CREATE TYPE "public"."customer_status" AS ENUM('active', 'suspended', 'inactive');--> statement-breakpoint
CREATE TYPE "public"."customer_type" AS ENUM('residential', 'commercial', 'government');--> statement-breakpoint
CREATE TYPE "public"."invoice_delivery" AS ENUM('email', 'mail', 'quickbooks');--> statement-breakpoint
CREATE TYPE "public"."payment_terms" AS ENUM('due_on_receipt', 'net_15', 'net_30', 'net_60', 'card_on_file');--> statement-breakpoint
CREATE TYPE "public"."geocode_source" AS ENUM('census', 'manual');--> statement-breakpoint
CREATE TYPE "public"."property_type" AS ENUM('residential', 'commercial', 'industrial', 'municipal');--> statement-breakpoint
CREATE TYPE "public"."cancel_reason" AS ENUM('customer_canceled_service', 'scheduling_error', 'crew_unavailable', 'duplicate', 'converted_to_different_service');--> statement-breakpoint
CREATE TYPE "public"."service_type" AS ENUM('mowing', 'cleanup_spring', 'cleanup_fall', 'snow', 'landscape', 'treatment');--> statement-breakpoint
CREATE TYPE "public"."skip_reason" AS ENUM('rain', 'snow_below_trigger', 'equipment_failure', 'customer_request', 'gate_locked_no_access', 'unsafe_conditions');--> statement-breakpoint
CREATE TYPE "public"."timestamp_source" AS ENUM('manual', 'geofence');--> statement-breakpoint
CREATE TYPE "public"."visit_status" AS ENUM('scheduled', 'in_progress', 'complete', 'skipped', 'canceled');--> statement-breakpoint
CREATE TYPE "public"."photo_moderation_status" AS ENUM('approved', 'pending', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."photo_source" AS ENUM('crew', 'customer');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"issuer" text NOT NULL,
	"provider_id" text NOT NULL,
	"account_id" text NOT NULL,
	"password" text,
	"access_token" text,
	"refresh_token" text,
	"access_token_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"last_request" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token" text NOT NULL,
	"role" "user_role" NOT NULL,
	"assigned_crew" text,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"role" "user_role" NOT NULL,
	"assigned_crew" text,
	"email_verified" boolean DEFAULT false NOT NULL,
	"disabled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_crew_has_assigned_crew" CHECK ("users"."role" <> 'crew' or ("users"."assigned_crew" is not null and length(btrim("users"."assigned_crew")) > 0)),
	CONSTRAINT "users_non_crew_has_no_assigned_crew" CHECK ("users"."role" = 'crew' or "users"."assigned_crew" is null),
	CONSTRAINT "users_email_not_blank" CHECK (length(btrim("users"."email")) > 0)
);
--> statement-breakpoint
CREATE TABLE "verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"billing_contact_name" text,
	"billing_email" text,
	"billing_phone" text,
	"billing_address_line1" text,
	"billing_address_line2" text,
	"billing_city" text,
	"billing_state" text,
	"billing_postal_code" text,
	"status" "customer_status" DEFAULT 'active' NOT NULL,
	"type" "customer_type" DEFAULT 'residential' NOT NULL,
	"terms" "payment_terms" DEFAULT 'due_on_receipt' NOT NULL,
	"invoice_delivery_method" "invoice_delivery" DEFAULT 'email' NOT NULL,
	"customer_since" date,
	"tax_exempt_certificate" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "customers_name_not_blank" CHECK (length(btrim("customers"."name")) > 0),
	CONSTRAINT "customers_tax_exempt_requires_org_type" CHECK ("customers"."tax_exempt_certificate" is null or "customers"."type" in ('commercial', 'government')),
	CONSTRAINT "customers_billing_email_shape" CHECK ("customers"."billing_email" is null or "customers"."billing_email" like '%_@_%'),
	CONSTRAINT "customers_email_delivery_requires_email" CHECK ("customers"."invoice_delivery_method" <> 'email' or "customers"."billing_email" is not null)
);
--> statement-breakpoint
CREATE TABLE "divisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "divisions_name_not_blank" CHECK (length(btrim("divisions"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "properties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"label" text,
	"address_line1" text NOT NULL,
	"address_line2" text,
	"city" text NOT NULL,
	"state" text NOT NULL,
	"postal_code" text NOT NULL,
	"latitude" numeric(9, 6),
	"longitude" numeric(9, 6),
	"geocoded_at" timestamp with time zone,
	"geocode_source" "geocode_source",
	"type" "property_type" DEFAULT 'residential' NOT NULL,
	"turf_area_sqft" integer,
	"estimated_service_minutes" integer,
	"gate_details" text,
	"obstacles" text,
	"slope_notes" text,
	"parking_notes" text,
	"crew_notes" text,
	"requires_access_code" boolean DEFAULT false NOT NULL,
	"has_animal_warning" boolean DEFAULT false NOT NULL,
	"is_no_salt" boolean DEFAULT false NOT NULL,
	"route_sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "properties_address_not_blank" CHECK (length(btrim("properties"."address_line1")) > 0),
	CONSTRAINT "properties_latitude_range" CHECK ("properties"."latitude" is null or "properties"."latitude" between -90 and 90),
	CONSTRAINT "properties_longitude_range" CHECK ("properties"."longitude" is null or "properties"."longitude" between -180 and 180),
	CONSTRAINT "properties_geocode_complete" CHECK (("properties"."latitude" is null and "properties"."longitude" is null and "properties"."geocoded_at" is null and "properties"."geocode_source" is null)
          or ("properties"."latitude" is not null and "properties"."longitude" is not null and "properties"."geocoded_at" is not null and "properties"."geocode_source" is not null)),
	CONSTRAINT "properties_turf_area_positive" CHECK ("properties"."turf_area_sqft" is null or "properties"."turf_area_sqft" > 0),
	CONSTRAINT "properties_estimated_minutes_positive" CHECK ("properties"."estimated_service_minutes" is null or "properties"."estimated_service_minutes" > 0)
);
--> statement-breakpoint
CREATE TABLE "visit_crew_assists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"visit_id" uuid NOT NULL,
	"assisting_crew" text NOT NULL,
	"labor_hours" numeric(6, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_crew_assists_visit_crew_unique" UNIQUE("visit_id","assisting_crew"),
	CONSTRAINT "visit_crew_assists_hours_positive" CHECK ("visit_crew_assists"."labor_hours" is null or "visit_crew_assists"."labor_hours" > 0)
);
--> statement-breakpoint
CREATE TABLE "visit_status_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"visit_id" uuid NOT NULL,
	"from_status" "visit_status",
	"to_status" "visit_status" NOT NULL,
	"actor_user_id" uuid,
	"idempotency_key" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_status_events_idempotency_unique" UNIQUE("visit_id","idempotency_key"),
	CONSTRAINT "visit_status_events_no_self_transition" CHECK ("visit_status_events"."from_status" is distinct from "visit_status_events"."to_status")
);
--> statement-breakpoint
CREATE TABLE "visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"property_id" uuid NOT NULL,
	"division_id" uuid NOT NULL,
	"agreement_id" uuid,
	"invoice_id" uuid,
	"service_type" "service_type" NOT NULL,
	"scheduled_date" date NOT NULL,
	"status" "visit_status" DEFAULT 'scheduled' NOT NULL,
	"assigned_crew" text,
	"arrival_at" timestamp with time zone,
	"arrival_source" timestamp_source,
	"departure_at" timestamp with time zone,
	"departure_source" timestamp_source,
	"labor_hours" numeric(6, 2),
	"equipment_used" text,
	"revenue_micros" bigint,
	"labor_cost_micros" bigint,
	"accumulation_inches" numeric(4, 1),
	"materials_used" text,
	"materials_cost_micros" bigint,
	"materials_billed_micros" bigint,
	"crew_note" text,
	"completed_at" timestamp with time zone,
	"skip_reason" "skip_reason",
	"skip_note" text,
	"is_billable" boolean,
	"rescheduled_to_visit_id" uuid,
	"cancel_reason" "cancel_reason",
	"cancel_note" text,
	"canceled_by_user_id" uuid,
	"canceled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "visits_labor_hours_positive" CHECK ("visits"."labor_hours" is null or "visits"."labor_hours" > 0),
	CONSTRAINT "visits_arrival_before_departure" CHECK ("visits"."arrival_at" is null or "visits"."departure_at" is null or "visits"."arrival_at" <= "visits"."departure_at"),
	CONSTRAINT "visits_arrival_source_present" CHECK (("visits"."arrival_at" is null) = ("visits"."arrival_source" is null)),
	CONSTRAINT "visits_departure_source_present" CHECK (("visits"."departure_at" is null) = ("visits"."departure_source" is null)),
	CONSTRAINT "visits_complete_requires_costing" CHECK ("visits"."status" <> 'complete' or (
            "visits"."arrival_at" is not null
        and "visits"."departure_at" is not null
        and "visits"."labor_hours" is not null
        and "visits"."assigned_crew" is not null
        and "visits"."completed_at" is not null
      )),
	CONSTRAINT "visits_skipped_requires_reason" CHECK ("visits"."status" <> 'skipped' or ("visits"."skip_reason" is not null and "visits"."is_billable" is not null)),
	CONSTRAINT "visits_never_billable_skip_reasons" CHECK ("visits"."skip_reason" is null
          or "visits"."skip_reason" not in ('rain', 'snow_below_trigger', 'equipment_failure', 'unsafe_conditions')
          or "visits"."is_billable" = false),
	CONSTRAINT "visits_canceled_requires_reason" CHECK ("visits"."status" <> 'canceled' or ("visits"."cancel_reason" is not null and "visits"."canceled_at" is not null)),
	CONSTRAINT "visits_skip_fields_only_when_skipped" CHECK ("visits"."status" = 'skipped' or ("visits"."skip_reason" is null and "visits"."skip_note" is null)),
	CONSTRAINT "visits_cancel_fields_only_when_canceled" CHECK ("visits"."status" = 'canceled' or ("visits"."cancel_reason" is null and "visits"."cancel_note" is null and "visits"."canceled_at" is null)),
	CONSTRAINT "visits_accumulation_snow_only" CHECK ("visits"."accumulation_inches" is null or ("visits"."service_type" = 'snow' and "visits"."accumulation_inches" >= 0)),
	CONSTRAINT "visits_revenue_non_negative" CHECK ("visits"."revenue_micros" is null or "visits"."revenue_micros" >= 0),
	CONSTRAINT "visits_labor_cost_non_negative" CHECK ("visits"."labor_cost_micros" is null or "visits"."labor_cost_micros" >= 0),
	CONSTRAINT "visits_materials_cost_non_negative" CHECK ("visits"."materials_cost_micros" is null or "visits"."materials_cost_micros" >= 0),
	CONSTRAINT "visits_materials_billed_non_negative" CHECK ("visits"."materials_billed_micros" is null or "visits"."materials_billed_micros" >= 0),
	CONSTRAINT "visits_no_self_reschedule" CHECK ("visits"."rescheduled_to_visit_id" <> "visits"."id" or "visits"."rescheduled_to_visit_id" is null)
);
--> statement-breakpoint
CREATE TABLE "photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"visit_id" uuid NOT NULL,
	"uploader_user_id" uuid NOT NULL,
	"source" "photo_source" NOT NULL,
	"moderation_status" "photo_moderation_status" DEFAULT 'approved' NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"caption" text,
	"taken_at" timestamp with time zone,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "photos_storage_key_not_blank" CHECK (length(btrim("photos"."storage_key")) > 0),
	CONSTRAINT "photos_byte_size_positive" CHECK ("photos"."byte_size" > 0),
	CONSTRAINT "photos_content_type_is_image" CHECK ("photos"."content_type" like 'image/%'),
	CONSTRAINT "photos_only_customer_photos_moderated" CHECK ("photos"."source" = 'customer' or "photos"."moderation_status" = 'approved')
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "visit_crew_assists" ADD CONSTRAINT "visit_crew_assists_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "visit_status_events" ADD CONSTRAINT "visit_status_events_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_division_id_divisions_id_fk" FOREIGN KEY ("division_id") REFERENCES "public"."divisions"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_rescheduled_to_visit_id_visits_id_fk" FOREIGN KEY ("rescheduled_to_visit_id") REFERENCES "public"."visits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_issuer_account_unique" ON "accounts" USING btree ("issuer","account_id");--> statement-breakpoint
CREATE INDEX "accounts_user_idx" ON "accounts" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_unique" ON "sessions" USING btree ("token");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_unique_ci" ON "users" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "users_role_idx" ON "users" USING btree ("role","disabled_at");--> statement-breakpoint
CREATE INDEX "verifications_identifier_idx" ON "verifications" USING btree ("identifier","expires_at");--> statement-breakpoint
CREATE INDEX "customers_active_name_idx" ON "customers" USING btree ("deleted_at","name");--> statement-breakpoint
CREATE INDEX "customers_status_idx" ON "customers" USING btree ("status","deleted_at","name");--> statement-breakpoint
CREATE INDEX "customers_type_idx" ON "customers" USING btree ("type","deleted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "divisions_name_unique_ci" ON "divisions" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "divisions_active_sort_idx" ON "divisions" USING btree ("is_active","sort_order","name");--> statement-breakpoint
CREATE INDEX "properties_customer_idx" ON "properties" USING btree ("customer_id","deleted_at","label");--> statement-breakpoint
CREATE INDEX "properties_address_idx" ON "properties" USING btree ("deleted_at","city","address_line1");--> statement-breakpoint
CREATE INDEX "properties_route_order_idx" ON "properties" USING btree ("is_active","deleted_at","route_sort_order");--> statement-breakpoint
CREATE INDEX "properties_geo_idx" ON "properties" USING btree ("latitude","longitude") WHERE "properties"."latitude" is not null and "properties"."longitude" is not null;--> statement-breakpoint
CREATE INDEX "visit_crew_assists_visit_idx" ON "visit_crew_assists" USING btree ("visit_id");--> statement-breakpoint
CREATE INDEX "visit_crew_assists_crew_idx" ON "visit_crew_assists" USING btree ("assisting_crew");--> statement-breakpoint
CREATE INDEX "visit_status_events_visit_idx" ON "visit_status_events" USING btree ("visit_id","occurred_at");--> statement-breakpoint
CREATE INDEX "visits_property_date_idx" ON "visits" USING btree ("property_id","deleted_at","scheduled_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "visits_schedule_idx" ON "visits" USING btree ("scheduled_date","status","deleted_at");--> statement-breakpoint
CREATE INDEX "visits_division_idx" ON "visits" USING btree ("division_id","scheduled_date");--> statement-breakpoint
CREATE INDEX "visits_agreement_idx" ON "visits" USING btree ("agreement_id","scheduled_date") WHERE "visits"."agreement_id" is not null;--> statement-breakpoint
CREATE INDEX "visits_invoice_idx" ON "visits" USING btree ("invoice_id") WHERE "visits"."invoice_id" is not null;--> statement-breakpoint
CREATE INDEX "visits_rescheduled_to_idx" ON "visits" USING btree ("rescheduled_to_visit_id") WHERE "visits"."rescheduled_to_visit_id" is not null;--> statement-breakpoint
CREATE INDEX "visits_status_idx" ON "visits" USING btree ("status","deleted_at");--> statement-breakpoint
CREATE INDEX "visits_skip_reason_idx" ON "visits" USING btree ("skip_reason","scheduled_date") WHERE "visits"."skip_reason" is not null;--> statement-breakpoint
CREATE INDEX "photos_visit_idx" ON "photos" USING btree ("visit_id","deleted_at","uploaded_at");--> statement-breakpoint
CREATE INDEX "photos_uploader_idx" ON "photos" USING btree ("uploader_user_id");--> statement-breakpoint
CREATE INDEX "photos_moderation_queue_idx" ON "photos" USING btree ("moderation_status","uploaded_at") WHERE "photos"."source" = 'customer';