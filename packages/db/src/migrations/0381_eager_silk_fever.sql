CREATE TABLE "issue_agent_role_pins" (
	"issue_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid,
	"snapshot" jsonb,
	CONSTRAINT "issue_agent_role_pins_assignment_check" CHECK (("issue_agent_role_pins"."agent_id" is null) = ("issue_agent_role_pins"."snapshot" is null))
);
--> statement-breakpoint
ALTER TABLE "issue_agent_role_pins" ADD CONSTRAINT "issue_agent_role_pins_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_agent_role_pins" ADD CONSTRAINT "issue_agent_role_pins_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_agent_role_pins" ADD CONSTRAINT "issue_agent_role_pins_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;