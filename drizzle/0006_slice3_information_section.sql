CREATE TABLE "info_article_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"article_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"alt_text" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"uploader_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "info_article_images_storage_key_not_blank" CHECK (length(btrim("info_article_images"."storage_key")) > 0),
	CONSTRAINT "info_article_images_byte_size_positive" CHECK ("info_article_images"."byte_size" > 0),
	CONSTRAINT "info_article_images_content_type_is_image" CHECK ("info_article_images"."content_type" like 'image/%'),
	CONSTRAINT "info_article_images_alt_text_not_blank" CHECK (length(btrim("info_article_images"."alt_text")) > 0)
);
--> statement-breakpoint
CREATE TABLE "info_articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"body" text NOT NULL,
	"audience" text DEFAULT 'all' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_offline_pinned" boolean DEFAULT false NOT NULL,
	"video_provider" text,
	"video_id" text,
	"author_user_id" uuid NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "info_articles_slug_format" CHECK ("info_articles"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "info_articles_title_not_blank" CHECK (length(btrim("info_articles"."title")) > 0),
	CONSTRAINT "info_articles_published_has_body" CHECK ("info_articles"."status" = 'draft' or length(btrim("info_articles"."body")) > 0),
	CONSTRAINT "info_articles_published_at_matches_status" CHECK (("info_articles"."status" = 'published') = ("info_articles"."published_at" is not null)),
	CONSTRAINT "info_articles_video_pair" CHECK (("info_articles"."video_provider" is null) = ("info_articles"."video_id" is null)),
	CONSTRAINT "info_articles_audience_valid" CHECK ("info_articles"."audience" in ('all', 'crew', 'office')),
	CONSTRAINT "info_articles_status_valid" CHECK ("info_articles"."status" in ('draft', 'published')),
	CONSTRAINT "info_articles_video_provider_valid" CHECK ("info_articles"."video_provider" is null or "info_articles"."video_provider" in ('youtube', 'vimeo'))
);
--> statement-breakpoint
CREATE TABLE "info_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "info_categories_name_not_blank" CHECK (length(btrim("info_categories"."name")) > 0),
	CONSTRAINT "info_categories_slug_format" CHECK ("info_categories"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
ALTER TABLE "info_article_images" ADD CONSTRAINT "info_article_images_article_id_info_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."info_articles"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "info_articles" ADD CONSTRAINT "info_articles_category_id_info_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."info_categories"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "info_article_images_article_idx" ON "info_article_images" USING btree ("article_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "info_articles_slug_unique" ON "info_articles" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "info_articles_category_idx" ON "info_articles" USING btree ("category_id","status","sort_order","title");--> statement-breakpoint
CREATE INDEX "info_articles_offline_pinned_idx" ON "info_articles" USING btree ("sort_order") WHERE "info_articles"."is_offline_pinned" and "info_articles"."status" = 'published' and "info_articles"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "info_categories_slug_unique" ON "info_categories" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "info_categories_name_unique_ci" ON "info_categories" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "info_categories_active_sort_idx" ON "info_categories" USING btree ("is_active","sort_order","name");