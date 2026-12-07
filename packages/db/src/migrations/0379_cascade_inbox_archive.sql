ALTER TABLE "issue_inbox_archives" ADD COLUMN "parent_archive_id" uuid;
--> statement-breakpoint
CREATE INDEX "issue_inbox_archives_parent_archive_idx" ON "issue_inbox_archives" ("parent_archive_id");
