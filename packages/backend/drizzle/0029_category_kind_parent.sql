-- Categorias por tipo (despesa/receita) e um nível de subcategoria
ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "kind" varchar(10) NOT NULL DEFAULT 'despesa';
--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "parent_id" uuid REFERENCES "categories"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "categories_parent_idx" ON "categories" ("parent_id");
--> statement-breakpoint
-- Categorias usadas só em receitas passam a ser de receita
UPDATE "categories" c SET "kind" = 'receita'
WHERE EXISTS (SELECT 1 FROM "transactions" t WHERE t.category_id = c.id AND t.kind = 'receita' AND t.deleted_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM "transactions" t WHERE t.category_id = c.id AND t.kind <> 'receita' AND t.deleted_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM "budgets" b WHERE b.category_id = c.id);
