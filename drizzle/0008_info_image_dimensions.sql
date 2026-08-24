-- Binder article images carry their intrinsic pixel dimensions (TURF-049).
--
-- WHY: without width and height the renderer cannot reserve space, so every image pops the text down
-- as it arrives. On a truck's connection that means a crew reading step 2 has it yanked from under
-- their thumb when the step-1 diagram loads — mis-taps on a screen designed for gloves and sunlight.
--
-- HAND-EDITED FROM THE GENERATED VERSION, for two reasons, both worth knowing:
--
-- 1. drizzle-kit emitted `ADD COLUMN ... NOT NULL` with no default. That works only because the table
--    is empty today (verified: 0 rows). It would fail outright against any populated database, which
--    includes a future restore-then-migrate. Added with a default, then the default is dropped — so
--    the column is NOT NULL going forward without the migration depending on emptiness. The default is
--    1 rather than 0 because the check constraints below require a positive value, and a migration that
--    adds a column violating its own constraint is not a migration.
--
-- 2. It also emitted a DROP and re-ADD of `visits_labor_hours_reconcile`, which is untouched by this
--    change — the live definition is semantically identical and differs only in whitespace, so the
--    churn came from re-serialising the expression. Removed: dropping a check constraint leaves the
--    table momentarily unconstrained, and doing that to the most carefully reasoned constraint in this
--    schema (TURF-020) as a side effect of an unrelated column addition is not a trade worth making
--    silently.

ALTER TABLE "info_article_images" ADD COLUMN "width" integer NOT NULL DEFAULT 1;--> statement-breakpoint
ALTER TABLE "info_article_images" ADD COLUMN "height" integer NOT NULL DEFAULT 1;--> statement-breakpoint

-- The default existed only to make the column addition safe on a populated table. Every real row gets
-- its dimensions from the transcoder, which returns them on every successful decode, so there is no
-- legitimate path that would want this default at insert time.
ALTER TABLE "info_article_images" ALTER COLUMN "width" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "info_article_images" ALTER COLUMN "height" DROP DEFAULT;--> statement-breakpoint

-- A zero or negative dimension is not a small image, it is a failed decode that got stored.
ALTER TABLE "info_article_images" ADD CONSTRAINT "info_article_images_width_positive" CHECK ("info_article_images"."width" > 0);--> statement-breakpoint
ALTER TABLE "info_article_images" ADD CONSTRAINT "info_article_images_height_positive" CHECK ("info_article_images"."height" > 0);
