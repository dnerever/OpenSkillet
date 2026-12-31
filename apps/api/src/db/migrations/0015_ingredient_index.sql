ALTER TABLE "recipes" ADD COLUMN "ingredients_cache" text;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "ingredient_vector" "tsvector" GENERATED ALWAYS AS (to_tsvector('english', coalesce(ingredients_cache, ''))) STORED;--> statement-breakpoint
CREATE INDEX "recipes_ingredients_idx" ON "recipes" USING gin ("ingredient_vector");