CREATE TABLE "quickbooks_connection" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"file_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"password_hash" text,
	"connected_at" timestamp with time zone,
	"company_file" text,
	"last_checked_at" timestamp with time zone,
	"last_problem" text,
	"session_ticket_hash" text,
	"session_started_at" timestamp with time zone,
	"session_company_file" text,
	"session_state" jsonb,
	CONSTRAINT "quickbooks_connection_one_row" CHECK ("quickbooks_connection"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_number_unique";--> statement-breakpoint
ALTER TABLE "message_deliveries" DROP CONSTRAINT "message_deliveries_invoice_id_invoices_id_fk";
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "quickbooks_id" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "quickbooks_email" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "quickbooks_id" text;--> statement-breakpoint
ALTER TABLE "message_deliveries" ADD CONSTRAINT "message_deliveries_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_number_unique" ON "invoices" USING btree ("number") WHERE "invoices"."quickbooks_id" is null;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_quickbooks_id_unique" UNIQUE("quickbooks_id");--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_quickbooks_id_unique" UNIQUE("quickbooks_id");