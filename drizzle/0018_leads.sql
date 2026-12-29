CREATE TABLE "lead_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"note" text,
	"to_stage" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid,
	CONSTRAINT "lead_events_stage_known" CHECK ("lead_events"."to_stage" is null or to_stage in ('new', 'contacted', 'quoted', 'won', 'lost')),
	CONSTRAINT "lead_events_says_something" CHECK ("lead_events"."to_stage" is not null or length(btrim("lead_events"."note")) > 0)
);
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"address_line1" text,
	"city" text,
	"state" text,
	"postal_code" text,
	"property_type" "property_type" DEFAULT 'residential' NOT NULL,
	"request" text,
	"source" text NOT NULL,
	"source_detail" text,
	"stage" text DEFAULT 'new' NOT NULL,
	"follow_up_on" date,
	"lost_reason" text,
	"received_on" date NOT NULL,
	"customer_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leads_name_not_blank" CHECK (length(btrim("leads"."name")) > 0),
	CONSTRAINT "leads_reachable" CHECK ("leads"."phone" is not null or "leads"."email" is not null),
	CONSTRAINT "leads_source_known" CHECK (source in ('referral', 'web_search', 'social', 'flyer', 'sign_or_truck', 'repeat', 'other')),
	CONSTRAINT "leads_stage_known" CHECK (stage in ('new', 'contacted', 'quoted', 'won', 'lost')),
	CONSTRAINT "leads_lost_reason_known" CHECK ("leads"."lost_reason" is null or lost_reason in ('price', 'chose_someone_else', 'no_response', 'outside_area', 'not_our_work', 'other')),
	CONSTRAINT "leads_lost_has_reason" CHECK (("leads"."stage" = 'lost') = ("leads"."lost_reason" is not null)),
	CONSTRAINT "leads_closed_has_no_follow_up" CHECK ("leads"."stage" not in ('won', 'lost') or "leads"."follow_up_on" is null)
);
--> statement-breakpoint
ALTER TABLE "lead_events" ADD CONSTRAINT "lead_events_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "lead_events" ADD CONSTRAINT "lead_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "lead_events_lead_idx" ON "lead_events" USING btree ("lead_id","occurred_at");--> statement-breakpoint
CREATE INDEX "leads_stage_follow_up_idx" ON "leads" USING btree ("stage","follow_up_on");--> statement-breakpoint
CREATE INDEX "leads_customer_idx" ON "leads" USING btree ("customer_id");