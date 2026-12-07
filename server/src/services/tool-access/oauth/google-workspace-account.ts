import { googleWorkspaceAccountBindingSchema } from "@paperclipai/shared";
import { heartbeatRuns, issues, projects, type Db } from "@paperclipai/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { unprocessable } from "../../../errors.js";
import { boundRunIssueIdSql } from "../../run-task-binding.js";

export const GOOGLE_WORKSPACE_IDENTITY_SCOPE = "https://www.googleapis.com/auth/userinfo.email";

export function googleWorkspaceAccount(config: Record<string, unknown>) {
  if (config.workspaceAccount === undefined) return null;
  const binding = googleWorkspaceAccountBindingSchema.safeParse(config.workspaceAccount);
  if (!binding.success || config.sourceTemplateKey !== "google-workspace"
    || config.connectionMethodKey !== "customer-workspace-oauth") {
    throw unprocessable("The Google Workspace project account binding is invalid.");
  }
  return binding.data;
}

export function withoutGoogleWorkspaceIdentityScopes(scopes: readonly string[]): string[] {
  return scopes.filter(scope => ![GOOGLE_WORKSPACE_IDENTITY_SCOPE, "email", "openid"].includes(scope));
}

export async function verifyGoogleWorkspaceAccount(expectedEmail: string, accessToken: string) {
  let identity: { email?: unknown; verified_email?: unknown } | null = null;
  try {
    const response = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) identity = await response.json() as { email?: unknown; verified_email?: unknown } | null;
  } catch {
    // Keep provider response bodies and credentials out of authorization errors.
  }
  if (typeof identity?.email !== "string" || identity.email.toLowerCase() !== expectedEmail || identity.verified_email !== true) {
    throw unprocessable("Google did not verify the account assigned to this Paperclip project. Sign in with that account.", {
      code: "google_workspace_account_mismatch",
    });
  }
}

export async function googleWorkspaceRunScopeMatches(db: Db, config: Record<string, unknown>, context: {
  companyId: string;
  agentId: string | null;
  runId: string | null;
  issueId: string | null;
  projectId: string | null;
}): Promise<boolean> {
  const binding = googleWorkspaceAccount(config);
  if (!binding) return true;
  const { companyId, agentId, runId, issueId, projectId } = context;
  if (!agentId || !runId || !issueId || projectId !== binding.projectId) return false;
  const [run] = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns)
    .innerJoin(issues, and(sql`${issues.id}::text = ${boundRunIssueIdSql()}`, eq(issues.id, issueId), eq(issues.companyId, companyId)))
    .innerJoin(projects, and(eq(projects.id, issues.projectId), eq(projects.id, projectId), eq(projects.companyId, companyId), isNull(projects.archivedAt)))
    .where(and(eq(heartbeatRuns.id, runId), eq(heartbeatRuns.agentId, agentId), eq(heartbeatRuns.companyId, companyId), eq(heartbeatRuns.status, "running")))
    .limit(1);
  return Boolean(run);
}
