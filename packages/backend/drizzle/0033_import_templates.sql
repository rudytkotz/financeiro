-- Modelos de importação: como ler as colunas do CSV de cada banco
CREATE TABLE IF NOT EXISTS "import_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" varchar(60) NOT NULL,
  "signature" text NOT NULL,
  "mapping" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "import_templates_user_sig_idx" ON "import_templates" ("user_id", "signature");
