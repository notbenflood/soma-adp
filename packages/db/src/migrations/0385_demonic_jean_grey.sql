ALTER TABLE "company_secrets" ALTER COLUMN "managed_mode" SET DEFAULT 'soma_managed';--> statement-breakpoint
ALTER TABLE "user_secret_definitions" ALTER COLUMN "managed_mode" SET DEFAULT 'soma_managed';--> statement-breakpoint
UPDATE "company_secrets" SET "managed_mode" = 'soma_managed' WHERE "managed_mode" = 'paperclip_managed';--> statement-breakpoint
UPDATE "user_secret_definitions" SET "managed_mode" = 'soma_managed' WHERE "managed_mode" = 'paperclip_managed';--> statement-breakpoint
UPDATE "plugins"
SET "package_name" = '@soma-adp/plugin-superclip'
WHERE "plugin_key" = 'soma.superclip'
  AND "package_path" IS NOT NULL
  AND "package_name" = '@paperclipai/plugin-superclip';
